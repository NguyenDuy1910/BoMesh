"""AI use and limits of a chat turn: counted for who asks, refused before anything is stored."""

from __future__ import annotations

from typing import Any

import httpx
import openai
import pytest
from native_responses import ScriptedResponsesTransport, completed, created, message
from sqlalchemy import func, select

from bomesh.db.models import AiUsageDay, Message, Tenant, TenantMembership
from conftest import Chat
from conversations_support import conversation_url, failure, script_model, sse_events

pytestmark = pytest.mark.asyncio

USAGE = {
    "input_tokens": 100,
    "input_tokens_details": {"cached_tokens": 40, "cache_write_tokens": 0},
    "output_tokens": 20,
    "output_tokens_details": {"reasoning_tokens": 5},
    "total_tokens": 120,
    "cost": 0.0031,
}


def _answer(**overrides: Any) -> list[Any]:
    return [
        *created(),
        *message(item_id="msg_answer", output_index=0, deltas=("Four.",), phase="final_answer"),
        *completed(**overrides),
    ]


async def _ask(chat: Chat, code: str) -> httpx.Response:
    return await (await chat.api()).post(
        conversation_url(chat.workspace, code, ":converse"), json={"message": "2 + 2?"}
    )


async def _code(chat: Chat) -> str:
    return (await chat.conversation())["name"].rsplit("/", 1)[-1]


async def test_a_turn_counts_the_usage_its_provider_reports(chat: Chat) -> None:
    script_model(chat.runtime, chat.fakes, _answer(usage=USAGE, model="provider/model-name"))
    assert (await _ask(chat, await _code(chat))).status_code == 200

    quota = await (await chat.api()).get(f"/api/v1/workspaces/{chat.workspace.id}/members/me/aiQuota")

    assert quota.json()["usedTokenCount"] == "120"
    async with chat.sessions() as session:
        [row] = await session.scalars(select(AiUsageDay))
    assert (row.tenant_id, row.user_id, row.purpose) == (chat.workspace.id, chat.member.id, "chat")
    assert (row.provider, row.model) == ("openrouter", "provider/model-name")
    assert (row.request_count, row.input_tokens, row.cached_input_tokens, row.output_tokens) == (1, 100, 40, 20)
    assert float(row.cost_usd or 0) == 0.0031


async def test_an_answer_cut_before_its_usage_counts_nothing(chat: Chat) -> None:
    script_model(chat.runtime, chat.fakes, _answer()[:-1])
    await _ask(chat, await _code(chat))
    await chat.runtime.ai_usage_ledger().flush()
    async with chat.sessions() as session:
        assert await session.scalar(select(func.count()).select_from(AiUsageDay)) == 0


@pytest.mark.parametrize("scope", ["MEMBER", "WORKSPACE"])
async def test_a_turn_over_the_limit_is_refused_before_anything_is_stored(chat: Chat, scope: str) -> None:
    model = script_model(chat.runtime, chat.fakes, _answer(usage=USAGE), _answer(usage=USAGE))
    code = await _code(chat)
    assert (await _ask(chat, code)).status_code == 200
    async with chat.sessions.begin() as session:
        if scope == "MEMBER":
            row = await session.get(
                TenantMembership, {"user_id": chat.member.id, "tenant_id": chat.workspace.id}
            )
        else:
            row = await session.get(Tenant, chat.workspace.id)
        assert row is not None
        row.monthly_ai_token_limit = 120

    refused = await _ask(chat, code)

    assert refused.status_code == 429
    error = refused.json()["error"]
    assert error["status"] == "RESOURCE_EXHAUSTED"
    [info] = error["details"]
    assert info["reason"] == "AI_LIMIT_REACHED"
    assert info["metadata"]["limitScope"] == scope
    assert info["metadata"]["resetTime"].endswith("-01T00:00:00Z")
    async with chat.sessions() as session:
        assert await session.scalar(select(func.count()).select_from(Message)) == 2
    assert len(model.requests) == 1
    # Everything already made stays readable.
    listed = await (await chat.api()).get(conversation_url(chat.workspace, code, "/messages"))
    assert listed.status_code == 200 and len(listed.json()["messages"]) == 2


def _refusal(status: int, body: dict[str, Any]) -> openai.APIStatusError:
    request = httpx.Request("POST", "https://provider.test/v1/responses")
    kind = openai.RateLimitError if status == 429 else openai.PermissionDeniedError
    return kind("refused", response=httpx.Response(status, json={"error": body}, request=request), body=body)


@pytest.mark.parametrize(
    "error",
    [
        _refusal(429, {"code": "organization_spend_limit_exceeded", "type": "insufficient_quota"}),
        _refusal(403, {"code": 403, "message": "Key limit exceeded (total limit)."}),
    ],
    ids=["openai-spend-limit", "openrouter-key-limit"],
)
async def test_a_provider_that_refuses_for_its_own_limit_is_named(chat: Chat, error: Exception) -> None:
    calls = 0

    class Refusing(ScriptedResponsesTransport):
        async def stream_response(self, **_: Any) -> Any:
            nonlocal calls
            calls += 1
            raise error

    script_model(chat.runtime, chat.fakes)
    chat.runtime._agent_transport = Refusing([])  # type: ignore[assignment]
    chat.runtime._agent = None

    response = await _ask(chat, await _code(chat))

    name, data = sse_events(response.text)[-1]
    assert name == "response.failed"
    assert data["error"]["code"] == 14
    assert data["error"]["details"][0]["reason"] == "AI_PROVIDER_LIMIT_REACHED"
    assert data["response"]["error"]["code"] == "AI_PROVIDER_LIMIT_REACHED"
    assert calls == 1, "a refusal is not asked again"


async def test_a_refusal_inside_the_stream_is_named_and_other_failures_are_not(chat: Chat) -> None:
    spent = failure(text="You exceeded your current quota.")
    # Not one of the SDK's codes for this event, which providers send all the same.
    spent[-1].response.error.code = "insufficient_quota"
    script_model(chat.runtime, chat.fakes, spent, failure())
    code = await _code(chat)

    _, refused = sse_events((await _ask(chat, code)).text)[-1]
    assert refused["error"]["details"][0]["reason"] == "AI_PROVIDER_LIMIT_REACHED"
    assert "quota" not in refused["error"]["message"]
    _, broken = sse_events((await _ask(chat, code)).text)[-1]
    assert broken["error"]["details"][0]["reason"] == "SERVER_ERROR"
