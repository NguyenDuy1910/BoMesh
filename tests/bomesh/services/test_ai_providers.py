"""The provider adapters on the payload shapes OpenRouter and OpenAI answer with."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from bomesh.health import HealthService, HealthSettings, platform_components
from bomesh.services.ai_usage.providers import (
    AiProviderReader,
    configured_providers,
    model_uses,
)
from config.env_config import AppConfig, ModelConfig

pytestmark = pytest.mark.asyncio

CONFIG = AppConfig(
    model=ModelConfig(
        openai_api_key="sk-chat-secret",
        openrouter_api_key="sk-or-secret",
        chat_model="chat-1",
        embedding_model="openai/embed-1",
        embedding_provider="openai",
        contextualization_model="context-1",
        docling_model="vision-1",
        reranker_model="rerank-1",
    )
)
#: ``GET /key`` of a key whose lifetime limit is spent, as recorded (identifiers removed).
SPENT_KEY = {
    "data": {
        "label": "sk-or-v1-abc...123",
        "limit": 30,
        "limit_reset": None,
        "limit_remaining": 0,
        "budgets": [],
        "effective_budget": {
            "scope": "key_limit",
            "limit_usd": 30,
            "spend_usd": 30.109,
            "remaining_usd": -0.109,
            "reset_interval": None,
            "resets_at": None,
        },
        "usage": 30.109,
        "usage_daily": 0,
        "usage_weekly": 1.5,
        "usage_monthly": 12.25,
    }
}
CREDITS = {"data": {"total_credits": 45, "total_usage": 44.729919}}
MISSING_SCOPE = {
    "error": {
        "message": "You have insufficient permissions for this operation. Missing scopes: api.usage.read.",
        "type": "invalid_request_error",
        "code": None,
    }
}

Answers = dict[str, tuple[int, Any] | Callable[[httpx.Request], httpx.Response]]


def _reader(answers: Answers, seen: list[httpx.Request] | None = None, *, config: AppConfig = CONFIG,
            now: Callable[[], float] | None = None) -> AiProviderReader:
    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        answer = answers.get(f"{request.url.host}{request.url.path}")
        if answer is None:
            return httpx.Response(404, json={"error": {"message": "not found"}})
        if callable(answer):
            return answer(request)
        status, body = answer
        return httpx.Response(status, json=body)

    clock = {"now": now} if now is not None else {}
    return AiProviderReader(configured_providers(config), transport=httpx.MockTransport(handler), **clock)


OPENROUTER: Answers = {
    "openrouter.ai/api/v1/key": (200, SPENT_KEY),
    "openrouter.ai/api/v1/credits": (200, CREDITS),
}
OPENAI: Answers = {
    "api.openai.com/v1/models": (200, {"data": []}),
    "api.openai.com/v1/organization/costs": (403, MISSING_SCOPE),
    "api.openai.com/v1/organization/spend_limit": (403, MISSING_SCOPE),
}


async def test_only_providers_with_a_key_and_a_model_are_listed() -> None:
    openai, openrouter = configured_providers(CONFIG)
    assert openai.id == "openai" and openrouter.id == "openrouter"
    assert [(use.purpose, use.model, use.setting) for use in openai.models] == [
        ("CHAT", "chat-1", "OPENAI_MODEL"), ("EMBEDDING", "openai/embed-1", "EMBEDDING_MODEL")
    ]
    # Reranking is off, so its model is not in use.
    assert [use.purpose for use in openrouter.models] == ["DOCUMENT_CONTEXT", "DOCUMENT_VISION"]
    assert "secret" not in repr(openai) + repr(openrouter)
    assert configured_providers(AppConfig(model=ModelConfig(chat_model="chat-1"))) == ()


async def test_a_spent_openrouter_key_is_at_its_limit_with_the_credit_left() -> None:
    report = await _reader(OPENROUTER).get("openrouter")

    assert report is not None and report.state == "LIMIT_REACHED"
    assert report.reporting == "AVAILABLE"
    assert report.spend is not None and report.limit is not None and report.credit is not None
    assert (report.spend.day_usd, report.spend.week_usd, report.spend.month_usd) == (0, 1.5, 12.25)
    assert report.spend.scope == "KEY"
    assert (report.limit.amount_usd, report.limit.remaining_usd) == (30, 0)
    assert (report.limit.period, report.limit.reset_time) == ("TOTAL", None)
    assert (report.credit.purchased_usd, report.credit.remaining_usd) == (45, 0.270081)
    assert "sk-or" not in repr(report)


async def test_the_openrouter_budget_that_blocks_first_is_the_limit() -> None:
    key = {
        "data": {
            "limit": None,
            "limit_remaining": None,
            "effective_budget": {
                "limit_usd": 50, "remaining_usd": 9, "reset_interval": "weekly",
                "resets_at": "2027-01-04T00:00:00.000Z",
            },
            "usage_daily": 1, "usage_weekly": 41, "usage_monthly": 60,
        }
    }
    report = await _reader(
        {"openrouter.ai/api/v1/key": (200, key), "openrouter.ai/api/v1/credits": (403, {})}
    ).get("openrouter")

    assert report is not None and report.limit is not None
    assert (report.state, report.credit) == ("NEAR_LIMIT", None)
    assert report.limit.period == "WEEK"
    assert report.limit.reset_time == datetime(2027, 1, 4, tzinfo=UTC)


async def test_a_key_limit_without_a_budget_resets_with_its_window() -> None:
    key = {"data": {"limit": 10, "limit_remaining": 10, "limit_reset": "daily"}}
    report = await _reader({"openrouter.ai/api/v1/key": (200, key)}).get("openrouter")

    assert report is not None and report.limit is not None and report.state == "ACTIVE"
    assert report.limit.period == "DAY"
    assert report.limit.reset_time is not None
    assert report.limit.reset_time > datetime.now(UTC)
    assert report.limit.reset_time.time() == datetime.min.time()


@pytest.mark.parametrize(
    ("status", "body", "state"),
    [(401, {"error": {"message": "No auth credentials found", "code": 401}}, "KEY_REJECTED"),
     (503, {}, "UNREACHABLE"), (200, {"data": {"limit": "?"}}, "UNREACHABLE")],
)
async def test_an_openrouter_key_that_does_not_answer_well(status: int, body: Any, state: str) -> None:
    report = await _reader({"openrouter.ai/api/v1/key": (status, body)}).get("openrouter")
    assert report is not None and (report.state, report.spend) == (state, None)


async def test_openai_without_the_usage_scope_is_active_with_access_missing() -> None:
    report = await _reader(OPENAI).get("openai")

    assert report is not None
    assert (report.state, report.reporting) == ("ACTIVE", "ACCESS_MISSING")
    assert report.access_setting == "OPENAI_ADMIN_KEY"
    assert (report.spend, report.limit, report.credit) == (None, None, None)


async def test_openai_costs_are_added_up_over_pages_with_the_admin_key() -> None:
    today = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    before_the_month_and_week = min(today.replace(day=1), today - timedelta(days=today.weekday())) - timedelta(days=1)

    def bucket(day: datetime, *values: Any) -> dict[str, Any]:
        return {
            "object": "bucket",
            "start_time": int(day.timestamp()),
            "end_time": int((day + timedelta(days=1)).timestamp()),
            "results": [
                {"object": "organization.costs.result", "amount": {"value": value, "currency": "usd"}}
                for value in values
            ],
        }

    pages = {
        None: {"data": [bucket(before_the_month_and_week, 100)], "has_more": True, "next_page": "p2"},
        "p2": {"data": [bucket(today, 0.054, "1.5")], "has_more": False, "next_page": None},
    }
    seen: list[httpx.Request] = []
    config = AppConfig(
        model=ModelConfig(openai_api_key="sk-chat-secret", openai_admin_key="sk-admin", chat_model="chat-1")
    )
    report = await _reader(
        {
            "api.openai.com/v1/models": (200, {"data": []}),
            "api.openai.com/v1/organization/costs": lambda request: httpx.Response(
                200, json=pages[request.url.params.get("page")]
            ),
            "api.openai.com/v1/organization/spend_limit": (
                200,
                {"object": "organization.spend_limit", "threshold_amount": 10000, "currency": "USD",
                 "interval": "month", "enforcement": {"status": "inactive"}},
            ),
        },
        seen,
        config=config,
    ).get("openai")

    assert report is not None and report.spend is not None and report.limit is not None
    assert (report.state, report.reporting, report.access_setting) == ("ACTIVE", "AVAILABLE", None)
    assert (report.spend.day_usd, report.spend.week_usd, report.spend.month_usd) == (1.554, 1.554, 1.554)
    assert report.spend.scope == "ORGANIZATION"
    assert (report.limit.amount_usd, report.limit.remaining_usd, report.limit.period) == (100, 98.446, "MONTH")
    keys = {request.url.path: request.headers["authorization"] for request in seen}
    assert keys["/v1/organization/costs"] == keys["/v1/organization/spend_limit"] == "Bearer sk-admin"
    assert keys["/v1/models"] == "Bearer sk-chat-secret"


async def test_an_openai_spend_limit_that_blocks_is_reached() -> None:
    report = await _reader(
        {
            "api.openai.com/v1/models": (200, {"data": []}),
            "api.openai.com/v1/organization/costs": (200, {"data": [], "has_more": False}),
            "api.openai.com/v1/organization/spend_limit": (
                200, {"threshold_amount": 5000, "enforcement": {"status": "enforcing"}}
            ),
        }
    ).get("openai")
    assert report is not None and report.state == "LIMIT_REACHED"
    assert report.limit is not None and report.limit.remaining_usd == 0


@pytest.mark.parametrize(
    ("status", "state"), [(200, "ACTIVE"), (401, "KEY_REJECTED"), (500, "UNREACHABLE"), (429, "ACTIVE")]
)
async def test_opencode_reports_no_numbers(status: int, state: str) -> None:
    config = AppConfig(
        model=ModelConfig(agent_provider="opencode", opencode_api_key="oc-secret", chat_model="openai/chat-1")
    )
    [report] = await _reader(
        {"opencode.ai/inference/openai/v1/models": (status, {})}, config=config
    ).list()
    assert (report.id, report.state, report.reporting) == ("opencode", state, "UNSUPPORTED")


async def test_answers_are_kept_shared_and_refreshed_at_most_every_ten_seconds(
    caplog: pytest.LogCaptureFixture,
) -> None:
    clock = [1000.0]
    seen: list[httpx.Request] = []
    reader = _reader(OPENROUTER, seen, now=lambda: clock[0])

    def asked() -> int:
        return sum(request.url.path.endswith("/key") for request in seen)

    with caplog.at_level(logging.DEBUG, logger="bomesh"):
        await asyncio.gather(*(reader.get("openrouter") for _ in range(5)), reader.refresh("openrouter"))
        assert asked() == 1
        clock[0] += 9
        await reader.refresh("openrouter")
        assert asked() == 1
        clock[0] += 2
        await reader.refresh("openrouter")
        assert asked() == 2
        clock[0] += 299
        await reader.get("openrouter")
        assert asked() == 2
        clock[0] += 2
        await reader.get("openrouter")
        assert asked() == 3
    assert await reader.get("opencode") is None and await reader.refresh("nope") is None
    assert "secret" not in caplog.text and "sk-or" not in caplog.text


async def test_a_caller_that_leaves_does_not_stop_the_shared_read() -> None:
    release = asyncio.Event()

    class Slow(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            await release.wait()
            return httpx.Response(200, json=SPENT_KEY if request.url.path.endswith("/key") else CREDITS)

    reader = AiProviderReader(configured_providers(CONFIG), transport=Slow())
    leaving = asyncio.create_task(reader.get("openrouter"))
    staying = asyncio.create_task(reader.get("openrouter"))
    await asyncio.sleep(0)
    leaving.cancel()
    await asyncio.gather(leaving, return_exceptions=True)
    release.set()
    report = await staying
    assert report is not None and report.state == "LIMIT_REACHED"


async def test_models_of_a_provider_at_its_limit_are_degraded_components() -> None:
    health = HealthService(
        HealthSettings(
            qdrant_url=None, qdrant_api_key=None, qdrant_collection=None,
            openai_base_url="https://api.openai.com/v1", openai_api_key="sk-chat-secret",
            openrouter_base_url="https://openrouter.ai/api/v1", openrouter_api_key="sk-or-secret",
            chat_model="chat-1", embedding_model="openai/embed-1", embedding_provider="openai",
            langfuse_base_url="https://langfuse.test", langfuse_public_key=None, langfuse_secret_key=None,
        ),
        transport=httpx.MockTransport(
            lambda request: httpx.Response(200, json={"id": request.url.path.rsplit("/", 1)[-1]})
        ),
        providers=_reader({**OPENROUTER, **OPENAI}),
        models=model_uses(CONFIG),
    )

    services = {service.name: service for service in (await health.check()).services}

    assert services["openai_chat"].status == services["embeddings"].status == "healthy"
    for name in ("document_context", "document_vision"):
        assert (services[name].status, services[name].error_category) == ("degraded", "limit_reached")
    components = {spec.id: spec for spec in platform_components(CONFIG)}
    assert components["document-vision-model"].probe == "document_vision"
    assert components["document-context-model"].model == "context-1"
    assert "reranking-model" not in components


async def test_a_chat_model_its_provider_refuses_to_run_is_degraded() -> None:
    config = AppConfig(
        model=ModelConfig(agent_provider="openrouter", openrouter_api_key="sk-or-secret", chat_model="chat-1")
    )
    health = HealthService(
        HealthSettings(
            qdrant_url=None, qdrant_api_key=None, qdrant_collection=None,
            openai_base_url="https://api.openai.com/v1", openai_api_key="sk-chat-secret",
            openrouter_base_url="https://openrouter.ai/api/v1", openrouter_api_key="sk-or-secret",
            chat_model="chat-1", embedding_model=None,
            langfuse_base_url="https://langfuse.test", langfuse_public_key=None, langfuse_secret_key=None,
        ),
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"id": "chat-1"})),
        providers=_reader(OPENROUTER, config=config),
        models=model_uses(config),
    )
    chat = next(s for s in (await health.check()).services if s.name == "openai_chat")
    assert (chat.status, chat.error_category) == ("degraded", "limit_reached")
