"""The monthly AI limits (``api_design.md`` "AI quota").

A limit counts input and output tokens of :data:`COUNTED_PURPOSES` in one calendar month
(UTC). A member's limit is their own (0 stops them) or else the workspace's default for
members; the workspace's own limit holds for everyone together. The check runs before a
turn, a creation or a change starts; what has started finishes.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time
from typing import Literal
from uuid import UUID

from sqlalchemy import and_, case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.models import AiUsageDay, Tenant, TenantMembership
from bomesh.db.models.operations import AI_COUNTED_PURPOSES
from bomesh.errors import ResourceExhausted
from bomesh.services.ai_usage.metering import AI_USAGE

QuotaState = Literal["OK", "NEAR_LIMIT", "LIMIT_REACHED"]
LimitScope = Literal["MEMBER", "WORKSPACE"]

#: From this share of a limit on, its state is NEAR_LIMIT.
NEAR_LIMIT_PERCENT = 80
AI_LIMIT_REACHED = "AI_LIMIT_REACHED"

#: What a limit counts of one ``ai_usage_days`` row.
TOKENS = AiUsageDay.input_tokens + AiUsageDay.output_tokens


@dataclass(frozen=True, slots=True)
class QuotaMonth:
    """The calendar month (UTC) limits count in."""

    start: datetime
    reset: datetime

    @classmethod
    def current(cls, now: datetime | None = None) -> QuotaMonth:
        first = (now or datetime.now(UTC)).astimezone(UTC).date().replace(day=1)
        following = (
            first.replace(year=first.year + 1, month=1)
            if first.month == 12
            else first.replace(month=first.month + 1)
        )
        return cls(_midnight(first), _midnight(following))

    @property
    def first_day(self) -> date:
        return self.start.date()

    @property
    def reset_time(self) -> str:
        return self.reset.isoformat().replace("+00:00", "Z")


@dataclass(frozen=True, slots=True)
class MemberStanding:
    """Where one member stands: their own limit and the workspace's."""

    #: The limit that applies to the member alone; ``None``: none.
    limit: int | None
    used: int
    workspace_limit: int | None
    #: 0 unless the workspace has a limit: only then is it added up.
    workspace_used: int

    @property
    def scope(self) -> LimitScope | None:
        """Whose limit is nearest to being reached; the member's own on a tie."""

        if self.limit is None and self.workspace_limit is None:
            return None
        if self.workspace_limit is None:
            return "MEMBER"
        if self.limit is None:
            return "WORKSPACE"
        own, shared = (
            _share(self.used, self.limit),
            _share(self.workspace_used, self.workspace_limit),
        )
        return "MEMBER" if own >= shared else "WORKSPACE"

    @property
    def _nearest(self) -> tuple[int, int | None]:
        if self.scope == "WORKSPACE":
            return self.workspace_used, self.workspace_limit
        return self.used, self.limit

    @property
    def state(self) -> QuotaState:
        return quota_state(*self._nearest)

    @property
    def percent(self) -> int | None:
        used, limit = self._nearest
        if limit is None:
            return None
        return 100 if used >= limit else used * 100 // limit


def quota_state(used: int, limit: int | None) -> QuotaState:
    if limit is None:
        return "OK"
    if used >= limit:
        return "LIMIT_REACHED"
    return "NEAR_LIMIT" if used * 100 >= limit * NEAR_LIMIT_PERCENT else "OK"


def _share(used: int, limit: int) -> float:
    """The used share of a limit, at most 1; a limit of 0 is always reached."""

    return 1.0 if used >= limit else used / limit


def _midnight(day: date) -> datetime:
    return datetime.combine(day, time(), UTC)


async def member_standing(
    session: AsyncSession, tenant_id: UUID, user_id: UUID, month: QuotaMonth
) -> MemberStanding:
    """The member's limits and use this month, what is not written yet included.

    One query on ``uq_ai_usage_days_key``; the whole workspace is added up only
    when it has a limit.
    """

    def used(*mine: object) -> object:
        return (
            select(func.coalesce(func.sum(TOKENS), 0))
            .where(
                AiUsageDay.tenant_id == tenant_id,
                AiUsageDay.usage_date >= month.first_day,
                AiUsageDay.purpose.in_(AI_COUNTED_PURPOSES),
                *mine,
            )
            .scalar_subquery()
        )

    row = (
        await session.execute(
            select(
                func.coalesce(
                    TenantMembership.monthly_ai_token_limit, Tenant.member_monthly_ai_token_limit
                ),
                used(AiUsageDay.user_id == user_id),
                Tenant.monthly_ai_token_limit,
                case((Tenant.monthly_ai_token_limit.is_not(None), used()), else_=0),
            )
            .select_from(Tenant)
            .outerjoin(
                TenantMembership,
                and_(
                    TenantMembership.tenant_id == Tenant.id,
                    TenantMembership.user_id == user_id,
                    TenantMembership.deleted_at.is_(None),
                ),
            )
            .where(Tenant.id == tenant_id)
        )
    ).one()
    limit, mine, workspace_limit, everyone = row
    unwritten = AI_USAGE.tokens(
        tenant_id, since=month.first_day, purposes=AI_COUNTED_PURPOSES
    )
    return MemberStanding(
        limit=limit,
        used=int(mine) + unwritten.get(user_id, 0),
        workspace_limit=workspace_limit,
        workspace_used=(
            int(everyone) + sum(unwritten.values()) if workspace_limit is not None else 0
        ),
    )


async def ensure_ai_allowed(session: AsyncSession, tenant_id: UUID, user_id: UUID) -> None:
    """RESOURCE_EXHAUSTED ``AI_LIMIT_REACHED`` when the member's or the workspace's limit is
    reached. Call it before anything that will call a model stores or starts something."""

    month = QuotaMonth.current()
    standing = await member_standing(session, tenant_id, user_id, month)
    if standing.state != "LIMIT_REACHED":
        return
    scope = standing.scope
    assert scope is not None
    raise ResourceExhausted(
        (
            "You have used all of your AI quota for this month."
            if scope == "MEMBER"
            else "This workspace has used all of its AI quota for this month."
        ),
        reason=AI_LIMIT_REACHED,
        metadata={"limitScope": scope, "resetTime": month.reset_time},
    )


__all__ = [
    "AI_LIMIT_REACHED",
    "NEAR_LIMIT_PERCENT",
    "TOKENS",
    "LimitScope",
    "MemberStanding",
    "QuotaMonth",
    "QuotaState",
    "ensure_ai_allowed",
    "member_standing",
    "quota_state",
]
