"""AI use without a database: what a response counts for, the month, and whose limit speaks."""

from __future__ import annotations

import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import get_args
from uuid import uuid4

import httpx
import pytest

from bomesh.agent.transports.openrouter import OpenRouterTransport
from bomesh.connector.processing.vision import VisionClient, VisionModel
from bomesh.db.models.operations import AI_COUNTED_PURPOSES, AI_USAGE_PURPOSES
from bomesh.services.ai_usage.limits import MemberStanding, QuotaMonth, quota_state
from bomesh.services.ai_usage.metering import (
    AI_USAGE,
    AiPurpose,
    UsageCount,
    UsageKey,
    ai_usage_scope,
    record_usage,
)

TENANT, USER = uuid4(), uuid4()


def _counted() -> dict[UsageKey, UsageCount]:
    counts = dict(AI_USAGE.take())
    AI_USAGE.written()
    return counts


def test_the_purposes_are_the_tables() -> None:
    assert get_args(AiPurpose) == AI_USAGE_PURPOSES


def test_each_response_shape_is_counted_under_the_scope_it_ran_in() -> None:
    with ai_usage_scope(tenant_id=TENANT, user_id=USER, purpose="chat"):
        record_usage(
            "openrouter",
            {
                "input_tokens": 100,
                "input_tokens_details": {"cached_tokens": 60},
                "output_tokens": 20,
                "cost": 0.00125,
            },
            model="m",
        )
        with ai_usage_scope(tenant_id=str(TENANT), user_id=str(USER), purpose="search"):
            record_usage("openai", {"prompt_tokens": 7, "total_tokens": 7}, model="e")
        record_usage(
            "openrouter",
            {
                "prompt_tokens": 10,
                "completion_tokens": 5,
                "prompt_tokens_details": {"cached_tokens": 2},
            },
            model="m",
        )
        # A response without usage counts nothing, a broken one never fails the call.
        record_usage("openai", None, model="m")
        record_usage("openai", {"input_tokens": object()}, model="m")
    record_usage("openai", {"input_tokens": 1, "output_tokens": 1}, model="m")

    counts = {(key.tenant_id, key.user_id, key.purpose): value for key, value in _counted().items()
              if value.input_tokens}
    chat = counts[(TENANT, USER, "chat")]
    assert (chat.requests, chat.input_tokens, chat.cached_input_tokens, chat.output_tokens) == (2, 110, 62, 25)
    assert chat.cost_usd == Decimal("0.00125")
    assert counts[(TENANT, USER, "search")].input_tokens == 7
    assert counts[(None, None, "other")].requests == 1


def test_a_stream_closed_from_another_context_ends_its_scope_quietly() -> None:
    async def turn():
        with ai_usage_scope(tenant_id=TENANT, user_id=USER, purpose="chat"):
            yield 1
            yield 2

    async def main() -> None:
        stream = turn()
        await asyncio.create_task(anext(stream))
        await stream.aclose()

    asyncio.run(main())


def test_unwritten_counts_stay_visible_until_they_are_written() -> None:
    other = uuid4()
    with ai_usage_scope(tenant_id=TENANT, user_id=USER, purpose="chat"):
        record_usage("openai", {"input_tokens": 5, "output_tokens": 1}, model="m")
    with ai_usage_scope(tenant_id=TENANT, user_id=other, purpose="document_processing"):
        record_usage("openai", {"input_tokens": 50}, model="m")
    first = QuotaMonth.current().first_day

    def pending() -> dict:
        return AI_USAGE.tokens(TENANT, since=first, purposes=AI_COUNTED_PURPOSES)

    assert pending() == {USER: 6}
    assert AI_USAGE.tokens(uuid4(), since=first, purposes=AI_COUNTED_PURPOSES) == {}
    AI_USAGE.take()
    with ai_usage_scope(tenant_id=TENANT, user_id=USER, purpose="chat"):
        record_usage("openai", {"input_tokens": 4}, model="m")
    assert pending() == {USER: 10}
    AI_USAGE.back()
    assert pending() == {USER: 10}
    AI_USAGE.take()
    AI_USAGE.written()
    assert pending() == {}


def test_a_picture_read_on_a_pool_thread_counts_for_its_document() -> None:
    from docling_core.types.doc import DoclingDocument, ImageRef
    from PIL import Image

    from bomesh.connector.processing.vision import picture_reader, read_pictures

    def answer(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "model": "vision-model",
                "choices": [{"finish_reason": "stop", "message": {"content": "text"}}],
                "usage": {"prompt_tokens": 300, "completion_tokens": 12, "cost": 0.0002},
            },
        )

    client = VisionClient(
        VisionModel(api_key="key", base_url="https://vision.test/api/v1", model="vision-1"),
        transport=httpx.MockTransport(answer),
    )
    document = DoclingDocument(name="slides")
    for color in ("red", "blue"):
        document.add_picture(image=ImageRef.from_pil(Image.new("RGB", (64, 64), color), dpi=72))

    with ai_usage_scope(tenant_id=TENANT, user_id=None, purpose="document_processing"):
        read_pictures(document, picture_reader(client), concurrency=2, created_by="vision-1")

    [(key, count)] = _counted().items()
    assert (key.tenant_id, key.purpose, key.provider, key.model) == (
        TENANT, "document_processing", "openrouter", "vision-model"
    )
    assert (count.requests, count.input_tokens, count.output_tokens) == (2, 600, 24)
    assert count.cost_usd == Decimal("0.0004")


@pytest.mark.asyncio
async def test_openrouter_embeddings_count_their_reported_cost() -> None:
    def answer(request: httpx.Request) -> httpx.Response:
        assert "usage" not in json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "model": "embedder",
                "data": [{"index": 0, "embedding": [0.1]}],
                "usage": {"prompt_tokens": 9, "total_tokens": 9, "cost": 1.8e-07},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        await OpenRouterTransport(api_key="k", embedding_model="e", client=http).embed_query("q")

    [(key, count)] = _counted().items()
    assert (key.provider, key.model, count.input_tokens) == ("openrouter", "embedder", 9)
    assert count.cost_usd == Decimal("1.8e-07")


def test_counts_from_many_threads_add_up() -> None:
    with ThreadPoolExecutor(8) as pool:
        for _ in range(500):
            pool.submit(record_usage, "openai", {"input_tokens": 2}, model="m")
    [count] = _counted().values()
    assert (count.requests, count.input_tokens) == (500, 1000)


def test_the_quota_month_is_the_calendar_month_in_utc() -> None:
    december = QuotaMonth.current(datetime(2026, 12, 31, 23, 59, tzinfo=UTC))
    assert december.first_day == date(2026, 12, 1)
    assert december.reset_time == "2027-01-01T00:00:00Z"
    # Already January in Viet Nam, still December where the quota counts.
    local = datetime.fromisoformat("2027-01-01T03:00:00+07:00")
    assert QuotaMonth.current(local) == december
    assert QuotaMonth.current(datetime(2027, 1, 1, tzinfo=UTC)).first_day == date(2027, 1, 1)


@pytest.mark.parametrize(
    ("used", "limit", "state"),
    [(5, None, "OK"), (0, 0, "LIMIT_REACHED"), (79, 100, "OK"), (80, 100, "NEAR_LIMIT"),
     (99, 100, "NEAR_LIMIT"), (100, 100, "LIMIT_REACHED"), (101, 100, "LIMIT_REACHED")],
)
def test_the_state_of_a_limit(used: int, limit: int | None, state: str) -> None:
    assert quota_state(used, limit) == state


@pytest.mark.parametrize(
    ("standing", "scope", "state", "percent"),
    [
        (MemberStanding(None, 10, None, 0), None, "OK", None),
        (MemberStanding(100, 29, None, 0), "MEMBER", "OK", 29),
        (MemberStanding(None, 10, 100, 85), "WORKSPACE", "NEAR_LIMIT", 85),
        # The nearest limit speaks; on a tie it is the member's own.
        (MemberStanding(100, 20, 100, 90), "WORKSPACE", "NEAR_LIMIT", 90),
        (MemberStanding(100, 95, 100, 90), "MEMBER", "NEAR_LIMIT", 95),
        (MemberStanding(100, 300, 100, 100), "MEMBER", "LIMIT_REACHED", 100),
        (MemberStanding(0, 0, 100, 10), "MEMBER", "LIMIT_REACHED", 100),
        (MemberStanding(100, 50, 100, 100), "WORKSPACE", "LIMIT_REACHED", 100),
    ],
)
def test_whose_limit_a_member_meets(
    standing: MemberStanding, scope: str | None, state: str, percent: int | None
) -> None:
    assert (standing.scope, standing.state, standing.percent) == (scope, state, percent)
