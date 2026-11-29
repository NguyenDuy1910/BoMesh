"""Transport-level tests for OpenRouter's OpenResponses endpoint.

OpenRouter documents ``POST /responses`` as "using OpenResponses API format" and
is OpenAI-compatible on the wire, so the transport's whole job is the three
things that are genuinely OpenRouter-specific: the base URL, the attribution
headers, and request options outside the specification.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any

import httpx
import openai
import pytest
from openai import AsyncOpenAI

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from bomesh.agent.transports.openrouter import OpenRouterTransport
from bomesh.provider_gate import ProviderUnavailableError, RetryPolicy

_RESPONSE_BODY = {
    "id": "resp_1",
    "object": "response",
    "created_at": 1,
    "status": "completed",
    "model": "openai/gpt-test",
    "output": [],
    "parallel_tool_calls": True,
    "tool_choice": "auto",
    "tools": [],
}

_STREAM_BODY = "\n".join(
    [
        'data: {"type":"response.output_text.delta","sequence_number":1,'
        '"item_id":"msg_1","output_index":0,"content_index":0,"delta":"Hi",'
        '"logprobs":[]}',
        "",
        'data: {"type":"response.completed","sequence_number":2,"response":'
        + json.dumps(_RESPONSE_BODY)
        + "}",
        "",
        "data: [DONE]",
        "",
    ]
)


def transport_with(
    handler: Any, *, site_url: str | None = None, app_name: str | None = None
) -> OpenRouterTransport:
    return OpenRouterTransport(
        api_key="test-key",
        model="openai/gpt-test",
        site_url=site_url,
        app_name=app_name,
        responses_client=AsyncOpenAI(
            api_key="test-key",
            base_url=OpenRouterTransport.DEFAULT_BASE_URL,
            default_headers=(
                {
                    key: value
                    for key, value in (
                        ("HTTP-Referer", site_url),
                        ("X-Title", app_name),
                    )
                    if value
                }
                or None
            ),
            http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
        ),
    )


@pytest.mark.asyncio
async def test_stream_response_posts_to_the_openresponses_endpoint() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["headers"] = dict(request.headers)
        seen["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            text=_STREAM_BODY,
            headers={"content-type": "text/event-stream"},
            request=request,
        )

    transport = transport_with(
        handler, site_url="https://bomesh.test", app_name="BoMesh"
    )
    stream = await transport.stream_response(
        input=[{"type": "message", "role": "user", "content": "hi"}],
        instructions="be brief",
        extra_body={"provider": {"order": ["openai"]}, "top_k": 40},
    )
    events = [event async for event in stream]

    assert seen["url"] == "https://openrouter.ai/api/v1/responses"
    assert seen["headers"]["http-referer"] == "https://bomesh.test"
    assert seen["headers"]["x-title"] == "BoMesh"
    # Specified fields are top-level; non-specified options merge in from
    # ``extra_body`` without the agent ever naming them.
    assert seen["body"]["model"] == "openai/gpt-test"
    assert seen["body"]["stream"] is True
    assert seen["body"]["instructions"] == "be brief"
    assert seen["body"]["provider"] == {"order": ["openai"]}
    assert seen["body"]["top_k"] == 40
    # Native OpenResponses events arrive typed and in order.
    assert [event.type for event in events] == [
        "response.output_text.delta",
        "response.completed",
    ]
    assert events[0].delta == "Hi"


@pytest.mark.asyncio
async def test_stream_response_yields_each_event_as_it_arrives() -> None:
    """The transport must not accumulate the stream before yielding."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            text=_STREAM_BODY,
            headers={"content-type": "text/event-stream"},
            request=request,
        )

    transport = transport_with(handler)
    stream = await transport.stream_response(input="hi")
    first = await anext(aiter(stream))

    assert first.type == "response.output_text.delta"
    assert first.delta == "Hi"


@pytest.mark.asyncio
async def test_a_non_streaming_response_returns_the_payload_unchanged() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert json.loads(request.content).get("stream") is None
        return httpx.Response(200, json=_RESPONSE_BODY, request=request)

    response = await transport_with(handler).responses(input="hi")

    assert response.id == "resp_1"
    assert response.status == "completed"


@pytest.mark.asyncio
async def test_a_generic_openai_compatible_endpoint_gets_the_plain_openai_request() -> None:
    """A local proxy (any non-OpenRouter base URL) never sees OpenRouter's ``session_id``."""

    proxy = "http://localhost:20128/v1"
    sent: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(200, json=_RESPONSE_BODY, request=request)

    transport = OpenRouterTransport(
        api_key="test-key",
        model="cx/gpt-test",
        base_url=proxy,
        responses_client=AsyncOpenAI(
            api_key="test-key",
            base_url=proxy,
            http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
        ),
    )

    await transport.responses(
        input="hi",
        prompt_cache_key="chunk-context:abc",
        temperature=0,
        max_output_tokens=64,
        text={"format": {"type": "json_object"}},
    )

    body = json.loads(sent[0].content)
    assert str(sent[0].url) == f"{proxy}/responses"
    assert body == {
        "model": "cx/gpt-test",
        "input": "hi",
        "prompt_cache_key": "chunk-context:abc",
        "temperature": 0,
        "max_output_tokens": 64,
        "text": {"format": {"type": "json_object"}},
    }


@pytest.mark.asyncio
async def test_openrouter_itself_gets_the_sticky_session_route() -> None:
    seen: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        return httpx.Response(200, json=_RESPONSE_BODY, request=request)

    await transport_with(handler).responses(input="hi", prompt_cache_key="document-profile:abc")

    assert seen[0]["session_id"] == "document-profile:abc"


@pytest.mark.asyncio
async def test_the_streaming_and_non_streaming_paths_reject_a_manual_stream_flag() -> None:
    def handler(request: httpx.Request) -> httpx.Response:  # pragma: no cover
        raise AssertionError("no request should be sent")

    transport = transport_with(handler)

    with pytest.raises(ValueError, match="stream_response controls"):
        await transport.stream_response(input="hi", stream=True)
    with pytest.raises(ValueError, match="use stream_response"):
        await transport.responses(input="hi", stream=True)


@pytest.mark.asyncio
async def test_a_missing_model_is_rejected_before_any_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("OPENROUTER_MODEL", raising=False)

    def handler(request: httpx.Request) -> httpx.Response:  # pragma: no cover
        raise AssertionError("no request should be sent")

    transport = OpenRouterTransport(
        api_key="test-key",
        responses_client=AsyncOpenAI(
            api_key="test-key",
            http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
        ),
    )

    with pytest.raises(ValueError, match="OpenRouter model is required"):
        await transport.stream_response(input="hi")


def test_an_api_key_is_required(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    with pytest.raises(ValueError, match="OpenRouter API key is required"):
        OpenRouterTransport(api_key="")


def test_the_responses_client_is_not_built_for_an_embeddings_only_transport() -> None:
    """An embeddings-only transport must not open a second connection pool."""

    transport = OpenRouterTransport(
        api_key="test-key",
        client=httpx.AsyncClient(
            transport=httpx.MockTransport(lambda request: httpx.Response(200, json={}))
        ),
    )

    assert transport._responses_client is None


#: Waits long enough that a test would notice them if Retry-After were ignored.
_SLOW_BACKOFF = RetryPolicy(attempts=3, base_delay=30.0, max_delay=60.0)


@pytest.fixture
def slept(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """The waits between attempts, recorded instead of slept."""

    delays: list[float] = []
    real_sleep = asyncio.sleep

    async def sleep(seconds: float, *args: Any) -> None:
        if seconds > 0:
            delays.append(seconds)
        await real_sleep(0)

    monkeypatch.setattr(asyncio, "sleep", sleep)
    return delays


def _answering(*responses: httpx.Response) -> tuple[OpenRouterTransport, list[httpx.Request]]:
    """A transport whose provider answers ``responses`` in turn (the last one repeats)."""

    sent: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        response = responses[min(len(sent), len(responses)) - 1]
        return httpx.Response(
            response.status_code, headers=response.headers, content=response.content, request=request
        )

    transport = OpenRouterTransport(
        api_key="test-key",
        model="openai/gpt-test",
        retry_policy=_SLOW_BACKOFF,
        responses_client=AsyncOpenAI(
            api_key="test-key",
            base_url=OpenRouterTransport.DEFAULT_BASE_URL,
            http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
        ),
    )
    return transport, sent


@pytest.mark.asyncio
async def test_a_rate_limited_response_is_asked_again_after_retry_after(slept: list[float]) -> None:
    transport, sent = _answering(
        httpx.Response(429, headers={"retry-after": "7"}, json={"error": {"message": "Rate limit exceeded"}}),
        httpx.Response(200, json=_RESPONSE_BODY),
    )

    response = await transport.responses(input="hi", prompt_cache_key="document-profile:abc")

    assert response.id == "resp_1"
    # Exactly two requests (the SDK's own retries are off) and the provider's wait, not the backoff.
    assert len(sent) == 2 and slept == [7.0]
    # The retry is the same request: same sticky route, same cache key.
    assert json.loads(sent[0].content) == json.loads(sent[1].content)
    assert json.loads(sent[1].content)["session_id"] == "document-profile:abc"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "message", "reason"),
    [
        (403, "Key limit exceeded (total limit). Manage it using https://openrouter.ai/keys/sk-secret", "quota"),
        (402, "Insufficient credits", "quota"),
        (401, "No auth credentials found", "auth"),
    ],
)
async def test_a_refused_key_is_an_unavailable_provider_asked_once(
    slept: list[float], status: int, message: str, reason: str
) -> None:
    transport, sent = _answering(httpx.Response(status, json={"error": {"message": message, "code": status}}))

    with pytest.raises(ProviderUnavailableError) as unavailable:
        await transport.responses(input="hi")

    assert (unavailable.value.reason, unavailable.value.status_code) == (reason, status)
    # No retry storm: one request, no wait.
    assert len(sent) == 1 and slept == []
    assert "sk-secret" not in str(unavailable.value)


@pytest.mark.asyncio
async def test_a_provider_that_stays_down_is_an_outage_after_bounded_retries(slept: list[float]) -> None:
    transport, sent = _answering(httpx.Response(503, json={"error": {"message": "no provider available"}}))

    with pytest.raises(ProviderUnavailableError) as unavailable:
        await transport.responses(input="hi")

    assert unavailable.value.reason == "outage"
    assert len(sent) == _SLOW_BACKOFF.attempts
    # Exponential backoff with jitter: within [half, all] of 30 s, then of 60 s.
    assert len(slept) == 2 and 15 <= slept[0] <= 30 and 30 <= slept[1] <= 60


@pytest.mark.asyncio
async def test_a_wait_longer_than_the_policy_allows_pauses_instead_of_sleeping(slept: list[float]) -> None:
    transport, sent = _answering(
        httpx.Response(429, headers={"retry-after": "3600"}, json={"error": {"message": "Rate limit exceeded"}})
    )

    with pytest.raises(ProviderUnavailableError) as unavailable:
        await transport.responses(input="hi")

    assert (unavailable.value.reason, unavailable.value.retry_after) == ("outage", 3600.0)
    assert len(sent) == 1 and slept == []


@pytest.mark.asyncio
async def test_a_moderation_refusal_stays_the_documents_failure(slept: list[float]) -> None:
    transport, sent = _answering(
        httpx.Response(403, json={"error": {"message": "Your input was flagged by moderation"}})
    )

    with pytest.raises(openai.PermissionDeniedError):
        await transport.responses(input="hi")
    assert len(sent) == 1
