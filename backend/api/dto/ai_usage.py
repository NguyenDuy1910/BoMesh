"""AI quota (Workspaces) and AI provider (Operations) messages."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Literal

from sqlalchemy.sql import Subquery

from api.aip import filtering
from api.aip.fieldmask import MutableFields
from api.aip.filtering import FilterSchema
from api.aip.messages import Int64, ProtoMessage, Timestamp
from api.aip.ordering import OrderSchema
from bomesh.db.models.operations import AI_COUNTED_PURPOSES
from bomesh.services.ai_usage.metering import UsageCount
from bomesh.services.ai_usage.providers import ProviderReport
from bomesh.services.ai_usage.quotas import (
    DailyAiUsage,
    MemberQuotaRecord,
    PlatformAiUsageRecord,
    WorkspaceQuotaRecord,
    tokens,
)
from bomesh.services.kernel.workspaces import workspace_name
from bomesh.services.workspaces.records import member_name

QuotaStateName = Literal["OK", "NEAR_LIMIT", "LIMIT_REACHED"]
QUOTA_STATES = ("OK", "NEAR_LIMIT", "LIMIT_REACHED")

# -- Use ------------------------------------------------------------------------


class AiUsageCountMessage(ProtoMessage):
    request_count: Int64 | None = None
    input_token_count: Int64 | None = None
    cached_input_token_count: Int64 | None = None
    output_token_count: Int64 | None = None
    total_token_count: Int64 | None = None
    cost_usd: float | None = None


class AiPurposeUsageMessage(ProtoMessage):
    purpose: str | None = None
    counts_toward_limit: bool | None = None
    usage: AiUsageCountMessage | None = None


class AiDailyUsageMessage(ProtoMessage):
    date: str | None = None
    usage: AiUsageCountMessage | None = None
    purpose_usages: list[AiPurposeUsageMessage] | None = None


class AiModelUsageMessage(ProtoMessage):
    ai_provider: str | None = None
    model: str | None = None
    usage: AiUsageCountMessage | None = None


def _count(count: UsageCount) -> AiUsageCountMessage:
    return AiUsageCountMessage(
        request_count=count.requests,
        input_token_count=count.input_tokens,
        cached_input_token_count=count.cached_input_tokens,
        output_token_count=count.output_tokens,
        total_token_count=tokens(count),
        cost_usd=float(count.cost_usd) if count.cost_usd is not None else None,
    )


def _purposes(usages: Iterable[tuple[str, UsageCount]]) -> list[AiPurposeUsageMessage]:
    return [
        AiPurposeUsageMessage(
            purpose=purpose.upper(),
            counts_toward_limit=purpose in AI_COUNTED_PURPOSES,
            usage=_count(count),
        )
        for purpose, count in usages
    ]


def _days(days: Iterable[DailyAiUsage]) -> list[AiDailyUsageMessage]:
    return [
        AiDailyUsageMessage(
            date=day.day.isoformat(),
            usage=_count(day.usage),
            purpose_usages=_purposes(day.purposes),
        )
        for day in days
    ]


def _models(usages: Iterable[tuple[tuple[str, str], UsageCount]]) -> list[AiModelUsageMessage]:
    return [
        AiModelUsageMessage(
            ai_provider=f"aiProviders/{provider}", model=model, usage=_count(count)
        )
        for (provider, model), count in usages
    ]


# -- Quotas ------------------------------------------------------------------------


class WorkspaceAiQuotaMessage(ProtoMessage):
    name: str | None = None
    monthly_token_limit: Int64 | None = None
    member_monthly_token_limit: Int64 | None = None
    used_token_count: Int64 | None = None
    state: QuotaStateName | None = None
    start_time: Timestamp | None = None
    reset_time: Timestamp | None = None
    limited_member_count: int | None = None
    daily_usages: list[AiDailyUsageMessage] | None = None
    purpose_usages: list[AiPurposeUsageMessage] | None = None
    model_usages: list[AiModelUsageMessage] | None = None


class MemberAiQuotaMessage(ProtoMessage):
    name: str | None = None
    member: str | None = None
    display_name: str | None = None
    email: str | None = None
    monthly_token_limit: Int64 | None = None
    effective_monthly_token_limit: Int64 | None = None
    used_token_count: Int64 | None = None
    used_percent: int | None = None
    state: QuotaStateName | None = None
    limit_scope: Literal["MEMBER", "WORKSPACE"] | None = None
    reset_time: Timestamp | None = None
    last_use_time: Timestamp | None = None


class ListMemberAiQuotasResponse(ProtoMessage):
    member_ai_quotas: list[MemberAiQuotaMessage]
    next_page_token: str | None = None
    total_size: int | None = None


class WorkspaceAiUsageMessage(ProtoMessage):
    workspace: str
    display_name: str
    used_token_count: Int64
    monthly_token_limit: Int64 | None = None
    state: QuotaStateName
    usage: AiUsageCountMessage


class SummarizeAiUsageResponse(ProtoMessage):
    start_time: Timestamp
    reset_time: Timestamp
    total: AiUsageCountMessage
    daily_usages: list[AiDailyUsageMessage]
    workspace_usages: list[WorkspaceAiUsageMessage]
    purpose_usages: list[AiPurposeUsageMessage]
    model_usages: list[AiModelUsageMessage]


WORKSPACE_AI_QUOTA_FIELDS = MutableFields(("monthlyTokenLimit", "memberMonthlyTokenLimit"))
MEMBER_AI_QUOTA_FIELDS = MutableFields(("monthlyTokenLimit",))


def workspace_ai_quota_message(record: WorkspaceQuotaRecord) -> WorkspaceAiQuotaMessage:
    usage = record.usage
    return WorkspaceAiQuotaMessage(
        name=f"{workspace_name(record.workspace_id)}/aiQuota",
        monthly_token_limit=record.limit,
        member_monthly_token_limit=record.member_limit,
        used_token_count=usage.counted,
        state=record.state,
        start_time=usage.month.start,
        reset_time=usage.month.reset,
        limited_member_count=record.limited_member_count,
        daily_usages=_days(usage.daily(counted_only=True)),
        purpose_usages=_purposes(usage.by_purpose()),
        model_usages=_models(usage.by_model()),
    )


def member_ai_quota_message(record: MemberQuotaRecord) -> MemberAiQuotaMessage:
    """Of the workspace's own limit only its share, state and scope: never its token counts."""
    member = member_name(record.workspace_id, record.user_id)
    standing = record.standing
    return MemberAiQuotaMessage(
        name=f"{member}/aiQuota",
        member=member,
        display_name=record.display_name,
        email=record.email,
        monthly_token_limit=record.own_limit,
        effective_monthly_token_limit=standing.limit,
        used_token_count=standing.used,
        used_percent=standing.percent,
        state=standing.state,
        limit_scope=standing.scope,
        reset_time=record.month.reset,
        last_use_time=record.last_use_time,
    )


def summarize_ai_usage_response(record: PlatformAiUsageRecord) -> SummarizeAiUsageResponse:
    usage = record.usage
    return SummarizeAiUsageResponse(
        start_time=usage.month.start,
        reset_time=usage.month.reset,
        total=_count(usage.total),
        daily_usages=_days(usage.daily(counted_only=False)),
        workspace_usages=[
            WorkspaceAiUsageMessage(
                workspace=workspace_name(entry.workspace_id),
                display_name=entry.display_name,
                used_token_count=entry.counted,
                monthly_token_limit=entry.limit,
                state=entry.state,
                usage=_count(entry.usage),
            )
            for entry in record.workspaces
        ],
        purpose_usages=_purposes(usage.by_purpose()),
        model_usages=_models(usage.by_model()),
    )


def member_ai_quota_filters(table: Subquery) -> FilterSchema:
    return FilterSchema(
        {
            "displayName": filtering.string(table.c.display_name),
            "state": filtering.enum(table.c.state, QUOTA_STATES),
        }
    )


def member_ai_quota_order(table: Subquery) -> OrderSchema:
    return OrderSchema(
        {
            "usedTokenCount": table.c.used,
            "displayName": table.c.display_name,
            "lastUseTime": table.c.last_use_order,
        },
        tie_breaker=[table.c.user_id],
        default="usedTokenCount desc",
    )


# -- Providers ------------------------------------------------------------------------


class AiProviderModelMessage(ProtoMessage):
    purpose: str
    model: str
    setting: str


class AiProviderSpendMessage(ProtoMessage):
    day_usd: float
    week_usd: float
    month_usd: float
    scope: Literal["KEY", "ORGANIZATION"]


class AiProviderLimitMessage(ProtoMessage):
    amount_usd: float
    remaining_usd: float
    period: Literal["DAY", "WEEK", "MONTH", "TOTAL"]
    reset_time: Timestamp | None = None


class AiProviderCreditMessage(ProtoMessage):
    purchased_usd: float
    remaining_usd: float


class AiProviderMessage(ProtoMessage):
    name: str
    display_name: str
    models: list[AiProviderModelMessage]
    state: Literal["ACTIVE", "NEAR_LIMIT", "LIMIT_REACHED", "KEY_REJECTED", "UNREACHABLE"]
    spend: AiProviderSpendMessage | None = None
    limit: AiProviderLimitMessage | None = None
    credit: AiProviderCreditMessage | None = None
    reporting_state: Literal["AVAILABLE", "ACCESS_MISSING", "UNSUPPORTED"]
    access_setting: str | None = None
    console_uri: str
    check_time: Timestamp


class ListAiProvidersResponse(ProtoMessage):
    ai_providers: list[AiProviderMessage]
    next_page_token: str | None = None


class RefreshAiProviderRequest(ProtoMessage):
    """Empty body; the provider is named by the path."""


def ai_provider_message(report: ProviderReport) -> AiProviderMessage:
    spend, limit, credit = report.spend, report.limit, report.credit
    return AiProviderMessage(
        name=f"aiProviders/{report.id}",
        display_name=report.display_name,
        models=[
            AiProviderModelMessage(purpose=use.purpose, model=use.model, setting=use.setting)
            for use in report.models
        ],
        state=report.state,
        spend=(
            AiProviderSpendMessage(
                day_usd=spend.day_usd,
                week_usd=spend.week_usd,
                month_usd=spend.month_usd,
                scope=spend.scope,
            )
            if spend is not None
            else None
        ),
        limit=(
            AiProviderLimitMessage(
                amount_usd=limit.amount_usd,
                remaining_usd=limit.remaining_usd,
                period=limit.period,
                reset_time=limit.reset_time,
            )
            if limit is not None
            else None
        ),
        credit=(
            AiProviderCreditMessage(
                purchased_usd=credit.purchased_usd, remaining_usd=credit.remaining_usd
            )
            if credit is not None
            else None
        ),
        reporting_state=report.reporting,
        access_setting=report.access_setting,
        console_uri=report.console_uri,
        check_time=report.check_time,
    )


__all__ = [
    "MEMBER_AI_QUOTA_FIELDS",
    "WORKSPACE_AI_QUOTA_FIELDS",
    "AiProviderMessage",
    "ListAiProvidersResponse",
    "ListMemberAiQuotasResponse",
    "MemberAiQuotaMessage",
    "RefreshAiProviderRequest",
    "SummarizeAiUsageResponse",
    "WorkspaceAiQuotaMessage",
    "ai_provider_message",
    "member_ai_quota_filters",
    "member_ai_quota_message",
    "member_ai_quota_order",
    "summarize_ai_usage_response",
    "workspace_ai_quota_message",
]
