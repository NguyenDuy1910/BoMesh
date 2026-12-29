"""The AI quota of a workspace and of its members, and AI use across the platform.

Every read first writes what this process has counted (:class:`~.ledger.AiUsageLedger`),
so the numbers come from ``ai_usage_days`` alone.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import Date, case, func, literal, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Subquery

from bomesh.db.engine import SessionFactory, transaction_scope
from bomesh.db.models import AiUsageDay, Tenant, TenantMembership, User
from bomesh.db.models.operations import AI_COUNTED_PURPOSES, AI_USAGE_PURPOSES
from bomesh.errors import InvalidArgument, NotFound
from bomesh.iam.authorizer import PlatformRef, WorkspaceRef
from bomesh.services.ai_usage.ledger import AiUsageLedger
from bomesh.services.ai_usage.limits import (
    NEAR_LIMIT_PERCENT,
    TOKENS,
    MemberStanding,
    QuotaMonth,
    QuotaState,
    member_standing,
    quota_state,
)
from bomesh.services.ai_usage.metering import UsageCount
from bomesh.services.kernel.audit import Audit
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.listing import ListQuery
from bomesh.services.kernel.workspaces import WorkspaceResolver, workspace_name
from bomesh.services.workspaces.records import member_name, parse_member_name
from bomesh.services.workspaces.support import lock_workspace

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime

_WORKSPACES = PlatformRef("workspaces")
_MAX_LIMIT = 2**63 - 1


@dataclass(frozen=True, slots=True)
class DailyAiUsage:
    day: date
    usage: UsageCount
    purposes: tuple[tuple[str, UsageCount], ...]


@dataclass(slots=True)
class UsageSummary:
    """The use of one month added up by day, purpose and model."""

    month: QuotaMonth
    total: UsageCount = field(default_factory=UsageCount)
    #: Tokens that count toward limits.
    counted: int = 0
    days: dict[date, dict[str, UsageCount]] = field(default_factory=dict)
    purposes: dict[str, UsageCount] = field(default_factory=dict)
    models: dict[tuple[str, str], UsageCount] = field(default_factory=dict)

    def add(self, day: date, provider: str, model: str, purpose: str, count: UsageCount) -> None:
        self.total.add(count)
        if purpose in AI_COUNTED_PURPOSES:
            self.counted += tokens(count)
        self.days.setdefault(day, {}).setdefault(purpose, UsageCount()).add(count)
        self.purposes.setdefault(purpose, UsageCount()).add(count)
        self.models.setdefault((provider, model), UsageCount()).add(count)

    def daily(self, *, counted_only: bool, now: datetime | None = None) -> list[DailyAiUsage]:
        """Every day of the month so far, oldest first, days without use included."""

        today = (now or datetime.now(UTC)).date()
        wanted = AI_COUNTED_PURPOSES if counted_only else AI_USAGE_PURPOSES
        days = []
        for offset in range((today - self.month.first_day).days + 1):
            day = self.month.first_day + timedelta(days=offset)
            used = self.days.get(day, {})
            split = tuple((purpose, used[purpose]) for purpose in wanted if purpose in used)
            total = UsageCount()
            for _, count in split:
                total.add(count)
            days.append(DailyAiUsage(day, total, split))
        return days

    def by_purpose(self) -> list[tuple[str, UsageCount]]:
        return _most_used(self.purposes)

    def by_model(self) -> list[tuple[tuple[str, str], UsageCount]]:
        return _most_used(self.models)


@dataclass(frozen=True, slots=True)
class WorkspaceQuotaRecord:
    workspace_id: UUID
    limit: int | None
    member_limit: int | None
    limited_member_count: int
    usage: UsageSummary

    @property
    def state(self) -> QuotaState:
        return quota_state(self.usage.counted, self.limit)


@dataclass(frozen=True, slots=True)
class MemberQuotaRecord:
    workspace_id: UUID
    user_id: UUID
    display_name: str
    #: Only in the list of members.
    email: str | None
    own_limit: int | None
    standing: MemberStanding
    last_use_time: datetime | None
    month: QuotaMonth


@dataclass(frozen=True, slots=True)
class WorkspaceAiUsageRecord:
    workspace_id: UUID
    display_name: str
    limit: int | None
    counted: int
    usage: UsageCount

    @property
    def state(self) -> QuotaState:
        return quota_state(self.counted, self.limit)


@dataclass(frozen=True, slots=True)
class PlatformAiUsageRecord:
    usage: UsageSummary
    workspaces: list[WorkspaceAiUsageRecord]


def tokens(count: UsageCount) -> int:
    """What limits count: input (cached included) and output."""

    return count.input_tokens + count.output_tokens


def _most_used[K](counts: Mapping[K, UsageCount]) -> list[tuple[K, UsageCount]]:
    return sorted(counts.items(), key=lambda entry: (-tokens(entry[1]), entry[0]))


class AiQuotaService:
    """``…/aiQuota`` of workspaces and members, and ``workspaces:summarizeAiUsage``."""

    def __init__(self, sessions: SessionFactory, ledger: AiUsageLedger) -> None:
        self._sessions = sessions
        self._ledger = ledger
        self._resolver = WorkspaceResolver()

    @classmethod
    def from_runtime(cls, runtime: AppRuntime) -> AiQuotaService:
        return cls(runtime.sessions(), runtime.ai_usage_ledger())

    # -- The workspace ------------------------------------------------------------

    async def get_workspace(self, ctx: RequestContext, workspace_id: UUID) -> WorkspaceQuotaRecord:
        await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "workspaces.getAiQuota", write=False
        )
        return await self._workspace_record(workspace_id)

    async def update_workspace(
        self, ctx: RequestContext, workspace_id: UUID, changes: Mapping[str, Any]
    ) -> WorkspaceQuotaRecord:
        """``changes`` by mask path (``None`` removes the limit). ``monthlyTokenLimit`` is
        the platform's: the permission must be held there, not on the workspace."""

        await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "workspaces.updateAiQuota", write=True
        )
        if "monthlyTokenLimit" in changes:
            await ctx.authorizer.require(ctx.principal, "workspaces.updateAiQuota", _WORKSPACES)
        limits = {path: _limit(path, value) for path, value in changes.items()}
        if limits:
            async with transaction_scope(self._sessions) as session:
                workspace = await lock_workspace(session, workspace_id)
                before = _workspace_limits(workspace)
                if "monthlyTokenLimit" in limits:
                    workspace.monthly_ai_token_limit = limits["monthlyTokenLimit"]
                if "memberMonthlyTokenLimit" in limits:
                    workspace.member_monthly_ai_token_limit = limits["memberMonthlyTokenLimit"]
                await session.flush()
                await Audit(session).record(
                    ctx,
                    workspace_id=workspace_id,
                    category="settings",
                    action="UpdateWorkspaceAiQuota",
                    target=f"{workspace_name(workspace_id)}/aiQuota",
                    details={"before": before, "after": _workspace_limits(workspace)},
                )
        return await self._workspace_record(workspace_id)

    async def _workspace_record(self, workspace_id: UUID) -> WorkspaceQuotaRecord:
        await self._ledger.flush()
        month = QuotaMonth.current()
        async with transaction_scope(self._sessions) as session:
            limit, member_limit = (
                await session.execute(
                    select(
                        Tenant.monthly_ai_token_limit, Tenant.member_monthly_ai_token_limit
                    ).where(Tenant.id == workspace_id)
                )
            ).one()
            usage = UsageSummary(month)
            for _, day, provider, model, purpose, count in await _month_rows(
                session, month, workspace_id
            ):
                usage.add(day, provider, model, purpose, count)
            members = _members(workspace_id, month)
            limited = await session.scalar(
                select(func.count())
                .select_from(members)
                .where(members.c.used >= members.c.effective_limit)
            )
        return WorkspaceQuotaRecord(
            workspace_id=workspace_id,
            limit=limit,
            member_limit=member_limit,
            limited_member_count=int(limited or 0),
            usage=usage,
        )

    # -- Members --------------------------------------------------------------------

    async def get_member(
        self, ctx: RequestContext, workspace_id: UUID, member: str
    ) -> MemberQuotaRecord:
        """``member`` is a user ID or ``me``; anyone else's needs ``workspaces.getAiQuota``."""

        ref = WorkspaceRef(workspace_id)
        await self._resolver.open(ctx, ref, "members.getAiQuota", write=False)
        user_id = _member_id(ctx, workspace_id, member)
        if user_id != ctx.user_id:
            await ctx.authorizer.require(ctx.principal, "workspaces.getAiQuota", ref)
        return await self._member_record(workspace_id, user_id)

    async def update_member(
        self, ctx: RequestContext, workspace_id: UUID, member: str, changes: Mapping[str, Any]
    ) -> MemberQuotaRecord:
        """``monthlyTokenLimit``: the member's own limit; ``None`` returns them to the default."""

        await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "members.updateAiQuota", write=True
        )
        user_id = _member_id(ctx, workspace_id, member)
        if "monthlyTokenLimit" in changes:
            limit = _limit("monthlyTokenLimit", changes["monthlyTokenLimit"])
            async with transaction_scope(self._sessions) as session:
                membership = await session.scalar(
                    select(TenantMembership)
                    .where(
                        TenantMembership.tenant_id == workspace_id,
                        TenantMembership.user_id == user_id,
                        TenantMembership.deleted_at.is_(None),
                    )
                    .with_for_update()
                )
                if membership is None:
                    raise _member_not_found(workspace_id, user_id)
                before = membership.monthly_ai_token_limit
                membership.monthly_ai_token_limit = limit
                await session.flush()
                await Audit(session).record(
                    ctx,
                    workspace_id=workspace_id,
                    category="people",
                    action="UpdateMemberAiQuota",
                    target=f"{member_name(workspace_id, user_id)}/aiQuota",
                    details={"before": before, "after": limit},
                )
        return await self._member_record(workspace_id, user_id)

    async def _member_record(self, workspace_id: UUID, user_id: UUID) -> MemberQuotaRecord:
        await self._ledger.flush()
        month = QuotaMonth.current()
        async with transaction_scope(self._sessions) as session:
            row = (
                await session.execute(
                    select(
                        TenantMembership.monthly_ai_token_limit,
                        func.coalesce(User.user_name, User.email),
                        select(func.max(AiUsageDay.usage_date))
                        .where(*_counted(month), AiUsageDay.tenant_id == workspace_id)
                        .where(AiUsageDay.user_id == user_id)
                        .scalar_subquery(),
                    )
                    .join(User, User.id == TenantMembership.user_id)
                    .where(
                        TenantMembership.tenant_id == workspace_id,
                        TenantMembership.user_id == user_id,
                        TenantMembership.deleted_at.is_(None),
                    )
                )
            ).first()
            if row is None:
                raise _member_not_found(workspace_id, user_id)
            standing = await member_standing(session, workspace_id, user_id, month)
        own_limit, name, last_day = row
        return MemberQuotaRecord(
            workspace_id=workspace_id,
            user_id=user_id,
            display_name=name,
            email=None,
            own_limit=own_limit,
            standing=standing,
            last_use_time=_midnight(last_day),
            month=month,
        )

    def members_table(self, workspace_id: UUID) -> Subquery:
        """Active members with their use this month: ``display_name``, ``used``,
        ``last_use_order`` and ``state`` to filter and order BrowseMemberAiQuotas by."""

        return _members(workspace_id, QuotaMonth.current())

    async def list_members(
        self, ctx: RequestContext, workspace_id: UUID, query: ListQuery, table: Subquery
    ) -> tuple[list[MemberQuotaRecord], int]:
        await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "workspaces.getAiQuota", write=False
        )
        await self._ledger.flush()
        month = QuotaMonth.current()
        async with transaction_scope(self._sessions) as session:
            rows = (await session.execute(query.apply(select(table)))).all()
            total = await session.scalar(query.count(select(table)))
        return [
            MemberQuotaRecord(
                workspace_id=workspace_id,
                user_id=row.user_id,
                display_name=row.display_name,
                email=row.email,
                own_limit=row.own_limit,
                standing=MemberStanding(
                    limit=row.effective_limit,
                    used=int(row.used),
                    workspace_limit=row.workspace_limit,
                    workspace_used=int(row.workspace_used),
                ),
                last_use_time=_midnight(row.last_use_date),
                month=month,
            )
            for row in rows
        ], int(total or 0)

    # -- The platform ------------------------------------------------------------------

    async def summarize(self, ctx: RequestContext) -> PlatformAiUsageRecord:
        """Every active workspace's use this month, most used first, and all use added up."""

        await ctx.authorizer.require(ctx.principal, "workspaces.summarizeAiUsage", _WORKSPACES)
        await self._ledger.flush()
        month = QuotaMonth.current()
        async with transaction_scope(self._sessions) as session:
            tenants = (
                await session.execute(
                    select(Tenant.id, Tenant.tenant_name, Tenant.monthly_ai_token_limit).where(
                        Tenant.status == "active"
                    )
                )
            ).all()
            rows = await _month_rows(session, month)
        usage = UsageSummary(month)
        counted: dict[UUID | None, int] = {}
        totals: dict[UUID | None, UsageCount] = {}
        for tenant_id, day, provider, model, purpose, count in rows:
            usage.add(day, provider, model, purpose, count)
            totals.setdefault(tenant_id, UsageCount()).add(count)
            if purpose in AI_COUNTED_PURPOSES:
                counted[tenant_id] = counted.get(tenant_id, 0) + tokens(count)
        workspaces = [
            WorkspaceAiUsageRecord(
                workspace_id=tenant_id,
                display_name=name,
                limit=limit,
                counted=counted.get(tenant_id, 0),
                usage=totals.get(tenant_id, UsageCount()),
            )
            for tenant_id, name, limit in tenants
        ]
        workspaces.sort(
            key=lambda entry: (-entry.counted, -tokens(entry.usage), entry.display_name)
        )
        return PlatformAiUsageRecord(usage=usage, workspaces=workspaces)


# -- Queries ----------------------------------------------------------------------------


def _counted(month: QuotaMonth) -> tuple[Any, ...]:
    return (
        AiUsageDay.usage_date >= month.first_day,
        AiUsageDay.purpose.in_(AI_COUNTED_PURPOSES),
    )


async def _month_rows(
    session: AsyncSession, month: QuotaMonth, workspace_id: UUID | None = None
) -> Iterable[tuple[UUID | None, date, str, str, str, UsageCount]]:
    """The month added up over people: per workspace, day, provider, model and purpose."""

    keys = (
        AiUsageDay.tenant_id,
        AiUsageDay.usage_date,
        AiUsageDay.provider,
        AiUsageDay.model,
        AiUsageDay.purpose,
    )
    statement = (
        select(
            *keys,
            func.sum(AiUsageDay.request_count),
            func.sum(AiUsageDay.input_tokens),
            func.sum(AiUsageDay.cached_input_tokens),
            func.sum(AiUsageDay.output_tokens),
            func.sum(AiUsageDay.cost_usd),
        )
        .where(AiUsageDay.usage_date >= month.first_day)
        .group_by(*keys)
    )
    if workspace_id is not None:
        statement = statement.where(AiUsageDay.tenant_id == workspace_id)
    return [
        (
            tenant_id,
            day,
            provider,
            model,
            purpose,
            UsageCount(int(requests), int(read), int(cached), int(written), cost),
        )
        for tenant_id, day, provider, model, purpose, requests, read, cached, written, cost
        in await session.execute(statement)
    ]


def _members(workspace_id: UUID, month: QuotaMonth) -> Subquery:
    """One row per active member. ``state`` is the worse of the member's limit and the
    workspace's, as :attr:`MemberStanding.state` tells it."""

    used = (
        select(
            AiUsageDay.user_id,
            func.sum(TOKENS).label("used"),
            func.max(AiUsageDay.usage_date).label("last_use_date"),
        )
        .where(AiUsageDay.tenant_id == workspace_id, *_counted(month))
        .group_by(AiUsageDay.user_id)
        .subquery("used")
    )
    everyone = (
        select(func.coalesce(func.sum(TOKENS), 0))
        .where(AiUsageDay.tenant_id == workspace_id, *_counted(month))
        .scalar_subquery()
    )
    figures = (
        select(
            TenantMembership.user_id,
            func.coalesce(User.user_name, User.email).label("display_name"),
            User.email,
            TenantMembership.monthly_ai_token_limit.label("own_limit"),
            func.coalesce(
                TenantMembership.monthly_ai_token_limit, Tenant.member_monthly_ai_token_limit
            ).label("effective_limit"),
            func.coalesce(used.c.used, 0).label("used"),
            used.c.last_use_date,
            Tenant.monthly_ai_token_limit.label("workspace_limit"),
            everyone.label("workspace_used"),
        )
        .join(User, User.id == TenantMembership.user_id)
        .join(Tenant, Tenant.id == TenantMembership.tenant_id)
        .outerjoin(used, used.c.user_id == TenantMembership.user_id)
        .where(
            TenantMembership.tenant_id == workspace_id,
            TenantMembership.status == "active",
            TenantMembership.deleted_at.is_(None),
        )
        .subquery("figures")
    )
    own, shared = (
        (figures.c.used, figures.c.effective_limit),
        (figures.c.workspace_used, figures.c.workspace_limit),
    )
    return select(
        figures,
        # Members who never used it come last with ``lastUseTime desc``.
        func.coalesce(figures.c.last_use_date, literal(date.min, Date)).label("last_use_order"),
        case(
            *((amount >= limit, literal("LIMIT_REACHED")) for amount, limit in (own, shared)),
            *(
                (amount * 100 >= limit * NEAR_LIMIT_PERCENT, literal("NEAR_LIMIT"))
                for amount, limit in (own, shared)
            ),
            else_=literal("OK"),
        ).label("state"),
    ).subquery("member_quotas")


# -- Rules --------------------------------------------------------------------------------


def _limit(path: str, value: Any) -> int | None:
    if value is None:
        return None
    if not 0 <= value <= _MAX_LIMIT:
        raise InvalidArgument.for_field(path, f"{path} must not be negative.")
    return int(value)


def _workspace_limits(workspace: Tenant) -> dict[str, int | None]:
    # Named without "token": audit details with that word are redacted as secrets.
    return {
        "monthly_limit": workspace.monthly_ai_token_limit,
        "member_monthly_limit": workspace.member_monthly_ai_token_limit,
    }


def _member_id(ctx: RequestContext, workspace_id: UUID, member: str) -> UUID:
    return parse_member_name(
        f"{workspace_name(workspace_id)}/members/{member}",
        workspace_id,
        field="name",
        me=ctx.user_id,
    )


def _member_not_found(workspace_id: UUID, user_id: UUID) -> NotFound:
    return NotFound(f"Resource '{member_name(workspace_id, user_id)}' was not found.")


def _midnight(day: date | None) -> datetime | None:
    return datetime.combine(day, time(), UTC) if day is not None else None


__all__ = [
    "AiQuotaService",
    "DailyAiUsage",
    "MemberQuotaRecord",
    "PlatformAiUsageRecord",
    "UsageSummary",
    "WorkspaceAiUsageRecord",
    "WorkspaceQuotaRecord",
    "tokens",
]
