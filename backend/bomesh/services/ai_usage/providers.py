"""The AI providers in use, as their own APIs report them (``api_design.md`` "AiProvider").

One adapter per provider reads spend, the limit that blocks first and credit:

- OpenRouter: ``GET /key`` (https://openrouter.ai/docs/api_reference/limits) and
  ``GET /credits`` (refused to keys that are not the account's: then no credit);
- OpenAI: ``GET /organization/costs`` and ``GET /organization/spend_limit`` with
  ``OPENAI_ADMIN_KEY``, else ``OPENAI_API_KEY``; whether the key that calls models works is
  read from ``GET /models``;
- OpenCode publishes none: only whether it answers and takes the key.

None of these calls a model or costs anything. :class:`AiProviderReader` keeps each answer
for :data:`FRESH_SECONDS`, and callers that come together share one read. Keys, key labels
and the providers' own error texts are never returned or logged.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from datetime import time as clock
from typing import TYPE_CHECKING, Any, Literal

import httpx

from bomesh.errors import NotFound
from bomesh.iam.authorizer import PlatformRef
from bomesh.provider_gate import refusal_reason
from bomesh.services.ai_usage.limits import QuotaMonth
from bomesh.services.kernel.context import RequestContext

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime
    from config.env_config import AppConfig, ModelProvider

log = logging.getLogger(__name__)

ProviderState = Literal["ACTIVE", "NEAR_LIMIT", "LIMIT_REACHED", "KEY_REJECTED", "UNREACHABLE"]
ReportingState = Literal["AVAILABLE", "ACCESS_MISSING", "UNSUPPORTED"]
ModelPurpose = Literal["CHAT", "DOCUMENT_CONTEXT", "DOCUMENT_VISION", "EMBEDDING", "RERANKING"]
Period = Literal["DAY", "WEEK", "MONTH", "TOTAL"]

#: How long a provider's answer is served before it is asked again.
FRESH_SECONDS = 300.0
#: RefreshAiProvider asks a provider at most this often.
REFRESH_SECONDS = 10.0
REQUEST_TIMEOUT_SECONDS = 10.0
#: Under this share of a limit or of the credit left, the state is NEAR_LIMIT.
_NEAR_SHARE = 0.2
#: Daily cost buckets a page asks for: a month and the week it starts in.
_COST_DAYS = 40
_COST_PAGES = 10

_NAMES: dict[str, str] = {"openai": "OpenAI", "openrouter": "OpenRouter", "opencode": "OpenCode"}
_CONSOLES: dict[str, str] = {
    "openai": "https://platform.openai.com/settings/organization/billing",
    "openrouter": "https://openrouter.ai/settings/credits",
    "opencode": "https://opencode.ai/auth",
}
_PERIODS: dict[str | None, Period] = {
    "daily": "DAY",
    "weekly": "WEEK",
    "monthly": "MONTH",
    None: "TOTAL",
}


@dataclass(frozen=True, slots=True)
class ProviderModel:
    purpose: ModelPurpose
    model: str
    setting: str


@dataclass(frozen=True, slots=True)
class ConfiguredProvider:
    """A provider with a key and at least one configured model."""

    id: ModelProvider
    base_url: str
    api_key: str = field(repr=False)
    models: tuple[ProviderModel, ...]
    #: OpenAI's key for the organization's numbers, when there is one.
    admin_key: str | None = field(default=None, repr=False)


@dataclass(frozen=True, slots=True)
class ProviderSpend:
    day_usd: float
    week_usd: float
    month_usd: float
    scope: Literal["KEY", "ORGANIZATION"]


@dataclass(frozen=True, slots=True)
class ProviderLimit:
    amount_usd: float
    remaining_usd: float
    period: Period
    reset_time: datetime | None


@dataclass(frozen=True, slots=True)
class ProviderCredit:
    purchased_usd: float
    remaining_usd: float


@dataclass(frozen=True, slots=True)
class ProviderReport:
    """What one provider said about itself at ``check_time``."""

    id: ModelProvider
    models: tuple[ProviderModel, ...]
    state: ProviderState
    reporting: ReportingState
    check_time: datetime
    spend: ProviderSpend | None = None
    limit: ProviderLimit | None = None
    credit: ProviderCredit | None = None
    access_setting: str | None = None

    @property
    def display_name(self) -> str:
        return _NAMES[self.id]

    @property
    def console_uri(self) -> str:
        return _CONSOLES[self.id]


def model_uses(config: AppConfig) -> tuple[tuple[ModelProvider, ProviderModel], ...]:
    """Every configured model with who serves it, in the order of :data:`ModelPurpose`."""

    model = config.model
    uses: list[tuple[ModelProvider, ModelPurpose, str | None, str]] = [
        (model.agent_provider, "CHAT", model.chat_model, model.chat_model_setting),
        (
            "openrouter",
            "DOCUMENT_CONTEXT",
            model.contextualization_model if model.contextualization_enabled else None,
            "BOMESH_CONTEXTUALIZATION_MODEL",
        ),
        ("openrouter", "DOCUMENT_VISION", model.docling_model, "BOMESH_DOCLING_MODEL"),
        (model.embedding_provider, "EMBEDDING", model.embedding_model, "EMBEDDING_MODEL"),
        (
            "openrouter",
            "RERANKING",
            model.reranker_model if config.retrieval.reranking_enabled else None,
            "BOMESH_RERANKER_MODEL",
        ),
    ]
    return tuple(
        (provider, ProviderModel(purpose, name, setting))
        for provider, purpose, name, setting in uses
        if name
    )


def configured_providers(config: AppConfig) -> tuple[ConfiguredProvider, ...]:
    """The providers this deployment has a key for and uses for some model."""

    model = config.model
    access: tuple[tuple[ModelProvider, str, str | None], ...] = (
        ("openai", model.openai_base_url, model.openai_api_key),
        ("openrouter", model.openrouter_base_url, model.openrouter_api_key),
        ("opencode", model.opencode_base_url, model.opencode_api_key),
    )
    uses = model_uses(config)
    return tuple(
        ConfiguredProvider(
            id=provider,
            base_url=base_url.rstrip("/"),
            api_key=api_key,
            models=models,
            admin_key=model.openai_admin_key if provider == "openai" else None,
        )
        for provider, base_url, api_key in access
        if api_key and (models := tuple(use for owner, use in uses if owner == provider))
    )


# -- Reading, cached ------------------------------------------------------------------------


@dataclass(slots=True)
class _Kept:
    report: ProviderReport
    read_at: float


class AiProviderReader:
    """The providers' reports, one read at a time per provider, kept for a while."""

    def __init__(
        self,
        providers: tuple[ConfiguredProvider, ...],
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        now: Callable[[], float] = time.monotonic,
    ) -> None:
        self._providers = {provider.id: provider for provider in providers}
        self._transport = transport
        self._now = now
        self._kept: dict[str, _Kept] = {}
        self._reading: dict[str, asyncio.Task[ProviderReport]] = {}

    async def list(self) -> list[ProviderReport]:
        return list(await asyncio.gather(*(self._report(id, FRESH_SECONDS) for id in self._providers)))

    async def get(self, provider_id: str) -> ProviderReport | None:
        """``None`` when this deployment does not use the provider."""

        if provider_id not in self._providers:
            return None
        return await self._report(provider_id, FRESH_SECONDS)

    async def refresh(self, provider_id: str) -> ProviderReport | None:
        """Ask the provider now, unless it answered :data:`REFRESH_SECONDS` ago or less."""

        if provider_id not in self._providers:
            return None
        return await self._report(provider_id, REFRESH_SECONDS)

    async def _report(self, provider_id: str, max_age: float) -> ProviderReport:
        kept = self._kept.get(provider_id)
        if kept is not None and self._now() - kept.read_at < max_age:
            return kept.report
        reading = self._reading.get(provider_id)
        if reading is None:
            reading = asyncio.create_task(self._read(self._providers[provider_id]))
            self._reading[provider_id] = reading
            reading.add_done_callback(lambda _: self._reading.pop(provider_id, None))
        # Shielded: a caller that goes away leaves the read to the others sharing it.
        return await asyncio.shield(reading)

    async def _read(self, provider: ConfiguredProvider) -> ProviderReport:
        # The environment's proxy settings apply, as they do to the model transports.
        async with httpx.AsyncClient(
            timeout=REQUEST_TIMEOUT_SECONDS, transport=self._transport
        ) as client:
            try:
                report = await _ADAPTERS[provider.id](_Api(client, provider), provider)
            except (AttributeError, KeyError, TypeError, ValueError) as exc:
                log.warning("AI provider %s answered in an unknown shape: %r", provider.id, type(exc))
                report = ProviderReport(
                    id=provider.id,
                    models=provider.models,
                    state="UNREACHABLE",
                    reporting="AVAILABLE",
                    check_time=datetime.now(UTC),
                )
        self._kept[provider.id] = _Kept(report, self._now())
        return report

    async def aclose(self) -> None:
        for reading in list(self._reading.values()):
            reading.cancel()
        await asyncio.gather(*self._reading.values(), return_exceptions=True)


class _Api:
    """``GET`` requests to one provider."""

    def __init__(self, client: httpx.AsyncClient, provider: ConfiguredProvider) -> None:
        self._client = client
        self._provider = provider

    async def get(
        self, path: str, *, key: str | None = None, params: dict[str, Any] | None = None
    ) -> httpx.Response | None:
        """The provider's answer, whatever its status; ``None`` when it gave none in time."""

        try:
            async with asyncio.timeout(REQUEST_TIMEOUT_SECONDS):
                return await self._client.get(
                    f"{self._provider.base_url}{path}",
                    params=params,
                    headers={"Authorization": f"Bearer {key or self._provider.api_key}"},
                )
        except (TimeoutError, httpx.HTTPError) as exc:
            log.warning(
                "AI provider %s did not answer %s: %s", self._provider.id, path, type(exc).__name__
            )
            return None


def _object(response: httpx.Response | None) -> dict[str, Any] | None:
    """The JSON object of a successful answer."""

    if response is None or not response.is_success:
        return None
    try:
        body = response.json()
    except ValueError:
        return None
    return body if isinstance(body, dict) else None


def _key_state(response: httpx.Response | None) -> ProviderState:
    """What an authenticated read that needs no scope or money says about the key."""

    if response is None or response.status_code >= 500:
        return "UNREACHABLE"
    if response.is_success:
        return "ACTIVE"
    # A restricted key that may not list models still calls them.
    if response.status_code == 403 and "scope" in response.text.casefold():
        return "ACTIVE"
    refusal = refusal_reason(
        httpx.HTTPStatusError("refused", request=response.request, response=response)
    )
    return {"quota": "LIMIT_REACHED", "auth": "KEY_REJECTED", None: "ACTIVE"}[refusal]  # type: ignore[return-value]


def _money_state(limit: ProviderLimit | None, credit: ProviderCredit | None) -> ProviderState:
    left = [
        (part.remaining_usd, total)
        for part, total in (
            (limit, limit.amount_usd if limit is not None else 0.0),
            (credit, credit.purchased_usd if credit is not None else 0.0),
        )
        if part is not None
    ]
    if any(remaining <= 0 for remaining, _ in left):
        return "LIMIT_REACHED"
    if any(remaining < total * _NEAR_SHARE for remaining, total in left):
        return "NEAR_LIMIT"
    return "ACTIVE"


# -- OpenRouter ---------------------------------------------------------------------------------


async def _openrouter(api: _Api, provider: ConfiguredProvider) -> ProviderReport:
    key, credits = await asyncio.gather(api.get("/key"), api.get("/credits"))
    report = ProviderReport(
        id=provider.id,
        models=provider.models,
        state=_key_state(key),
        reporting="AVAILABLE",
        check_time=datetime.now(UTC),
    )
    if key is not None and key.status_code == 404:
        # Another OpenAI-compatible endpoint behind OPEN_ROUTER_BASE_URL.
        return replace(report, reporting="UNSUPPORTED")
    data = (_object(key) or {}).get("data")
    if not isinstance(data, dict):
        return report
    limit = _openrouter_limit(data)
    credit = _openrouter_credit((_object(credits) or {}).get("data"))
    return replace(
        report,
        state=_money_state(limit, credit),
        spend=ProviderSpend(
            day_usd=_usd(data.get("usage_daily")),
            week_usd=_usd(data.get("usage_weekly")),
            month_usd=_usd(data.get("usage_monthly")),
            scope="KEY",
        ),
        limit=limit,
        credit=credit,
    )


def _openrouter_limit(data: dict[str, Any]) -> ProviderLimit | None:
    """The budget that blocks requests first, else the key's own limit."""

    budget = data.get("effective_budget")
    if isinstance(budget, dict) and budget.get("limit_usd") is not None:
        amount, remaining = budget["limit_usd"], budget.get("remaining_usd")
        interval, resets_at = budget.get("reset_interval"), _instant(budget.get("resets_at"))
    elif data.get("limit") is not None:
        amount, remaining = data["limit"], data.get("limit_remaining")
        interval, resets_at = data.get("limit_reset"), None
    else:
        return None
    period = _PERIODS.get(interval, "TOTAL")
    return ProviderLimit(
        amount_usd=_usd(amount),
        remaining_usd=max(0.0, _usd(remaining)),
        period=period,
        reset_time=resets_at or _next_reset(period),
    )


def _openrouter_credit(data: Any) -> ProviderCredit | None:
    if not isinstance(data, dict) or data.get("total_credits") is None:
        return None
    bought = _usd(data["total_credits"])
    return ProviderCredit(bought, max(0.0, _usd(bought - _usd(data.get("total_usage")))))


# -- OpenAI -----------------------------------------------------------------------------------------


async def _openai(api: _Api, provider: ConfiguredProvider) -> ProviderReport:
    month = QuotaMonth.current()
    reporting_key = provider.admin_key or provider.api_key
    models, (reporting, spend), limit_answer = await asyncio.gather(
        api.get("/models"),
        _openai_spend(api, reporting_key, month),
        api.get("/organization/spend_limit", key=reporting_key),
    )
    state = _key_state(models)
    limit = None
    blocked = False
    if spend is not None:
        limit, blocked = _openai_limit(_object(limit_answer), spend, month)
    if state == "ACTIVE" and limit is not None:
        state = "LIMIT_REACHED" if blocked else _money_state(limit, None)
    return ProviderReport(
        id=provider.id,
        models=provider.models,
        state=state,
        reporting=reporting,
        check_time=datetime.now(UTC),
        spend=spend,
        limit=limit,
        access_setting="OPENAI_ADMIN_KEY" if reporting == "ACCESS_MISSING" else None,
    )


async def _openai_spend(
    api: _Api, key: str, month: QuotaMonth
) -> tuple[ReportingState, ProviderSpend | None]:
    """The organization's costs today, this week (from Monday) and this month, UTC."""

    today = datetime.now(UTC).date()
    monday = today - timedelta(days=today.weekday())
    first = min(monday, month.first_day)
    params: dict[str, Any] = {
        "start_time": int(datetime.combine(first, clock(), UTC).timestamp()),
        "bucket_width": "1d",
        "limit": _COST_DAYS,
    }
    day = week = whole = 0.0
    for _ in range(_COST_PAGES):
        answer = await api.get("/organization/costs", key=key, params=params)
        if answer is not None and answer.status_code in (401, 403):
            return "ACCESS_MISSING", None
        body = _object(answer)
        if body is None:
            return "AVAILABLE", None
        for bucket in body.get("data") or ():
            when = datetime.fromtimestamp(bucket["start_time"], UTC).date()
            cost = sum(
                float((result.get("amount") or {}).get("value") or 0)
                for result in bucket.get("results") or ()
            )
            day += cost if when == today else 0
            week += cost if when >= monday else 0
            whole += cost if when >= month.first_day else 0
        if not body.get("has_more") or not body.get("next_page"):
            break
        params["page"] = body["next_page"]
    return "AVAILABLE", ProviderSpend(_usd(day), _usd(week), _usd(whole), "ORGANIZATION")


def _openai_limit(
    body: dict[str, Any] | None, spend: ProviderSpend, month: QuotaMonth
) -> tuple[ProviderLimit | None, bool]:
    """The organization's hard monthly limit and whether it blocks requests now."""

    cents = (body or {}).get("threshold_amount")
    if not isinstance(cents, int | float):
        return None, False
    amount = _usd(cents / 100)
    blocked = (body.get("enforcement") or {}).get("status") == "enforcing" if body else False
    remaining = 0.0 if blocked else max(0.0, _usd(amount - spend.month_usd))
    return ProviderLimit(amount, remaining, "MONTH", month.reset), blocked


# -- OpenCode ------------------------------------------------------------------------------------------


async def _opencode(api: _Api, provider: ConfiguredProvider) -> ProviderReport:
    return ProviderReport(
        id=provider.id,
        models=provider.models,
        state=_key_state(await api.get("/models")),
        reporting="UNSUPPORTED",
        check_time=datetime.now(UTC),
    )


_ADAPTERS: dict[str, Callable[[_Api, ConfiguredProvider], Awaitable[ProviderReport]]] = {
    "openai": _openai,
    "openrouter": _openrouter,
    "opencode": _opencode,
}


def _usd(value: Any) -> float:
    return round(float(value or 0), 6)


def _instant(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def _next_reset(period: Period) -> datetime | None:
    """When a UTC window of ``period`` rolls over (weeks start on Monday)."""

    if period == "TOTAL":
        return None
    if period == "MONTH":
        return QuotaMonth.current().reset
    today = datetime.now(UTC).date()
    days = 1 if period == "DAY" else 7 - today.weekday()
    return datetime.combine(today + timedelta(days=days), clock(), UTC)


# -- The resource -------------------------------------------------------------------------------------------


class AiProviderService:
    """Get, List and Refresh of ``aiProviders`` (platform permissions)."""

    def __init__(self, reader: AiProviderReader) -> None:
        self._reader = reader

    @classmethod
    def from_runtime(cls, runtime: AppRuntime) -> AiProviderService:
        return cls(runtime.ai_provider_reader())

    async def list(self, ctx: RequestContext) -> list[ProviderReport]:
        await ctx.authorizer.require(ctx.principal, "aiProviders.list", PlatformRef())
        return await self._reader.list()

    async def get(self, ctx: RequestContext, provider_id: str) -> ProviderReport:
        await ctx.authorizer.require(ctx.principal, "aiProviders.get", PlatformRef())
        return _found(provider_id, await self._reader.get(provider_id))

    async def refresh(self, ctx: RequestContext, provider_id: str) -> ProviderReport:
        await ctx.authorizer.require(ctx.principal, "aiProviders.refresh", PlatformRef())
        return _found(provider_id, await self._reader.refresh(provider_id))


def _found(provider_id: str, report: ProviderReport | None) -> ProviderReport:
    if report is None:
        raise NotFound(f"Resource 'aiProviders/{provider_id}' was not found.")
    return report


__all__ = [
    "AiProviderReader",
    "AiProviderService",
    "ConfiguredProvider",
    "ProviderCredit",
    "ProviderLimit",
    "ProviderModel",
    "ProviderReport",
    "ProviderSpend",
    "configured_providers",
    "model_uses",
]
