"""Provider availability (``bomesh.provider_gate``): bounded retries, typed
unavailability and the process-wide gates every ingestion model call waits on."""

from __future__ import annotations

import asyncio
import pickle
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from pathlib import Path

import httpx
import openai
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from bomesh.provider_gate import (
    ProviderGate,
    ProviderUnavailableError,
    RetryPolicy,
    call_with_retries,
    call_with_retries_sync,
    refusal_reason,
    retry_after_seconds,
)

_FAST = RetryPolicy(attempts=3, base_delay=0.001, max_delay=0.002)


def _status_error(status: int, text: str = "", headers: dict[str, str] | None = None) -> httpx.HTTPStatusError:
    request = httpx.Request("POST", "https://provider.test/v1/chat/completions")
    response = httpx.Response(status, headers=headers, text=text, request=request)
    return httpx.HTTPStatusError("failed", request=request, response=response)


def test_the_error_survives_a_process_boundary() -> None:
    error = ProviderUnavailableError("openrouter", "quota", retry_after=12.5, status_code=403)

    copy = pickle.loads(pickle.dumps(error))

    assert isinstance(copy, ProviderUnavailableError)
    assert (copy.provider, copy.reason, copy.retry_after, copy.status_code) == ("openrouter", "quota", 12.5, 403)
    assert str(copy) == str(error) and "administrator" in str(copy)


def test_retry_after_reads_seconds_milliseconds_and_dates() -> None:
    assert retry_after_seconds({"retry-after": "7"}) == 7.0
    assert retry_after_seconds({"retry-after-ms": "250", "retry-after": "7"}) == 0.25
    later = format_datetime(datetime.now(timezone.utc) + timedelta(seconds=30), usegmt=True)
    assert 25 <= (retry_after_seconds({"retry-after": later}) or 0) <= 30
    assert retry_after_seconds({"retry-after": "soon"}) is None
    assert retry_after_seconds({}) is None


@pytest.mark.asyncio
async def test_a_slow_request_that_keeps_timing_out_is_the_documents_failure() -> None:
    calls = 0

    async def call() -> None:
        nonlocal calls
        calls += 1
        raise httpx.ReadTimeout("read timed out")

    # Asked again, but one request timing out every time is not a provider outage.
    with pytest.raises(httpx.ReadTimeout):
        await call_with_retries("vision", call, policy=_FAST)
    assert calls == _FAST.attempts


@pytest.mark.asyncio
async def test_a_refused_connection_that_persists_is_an_outage() -> None:
    calls = 0

    async def call() -> None:
        nonlocal calls
        calls += 1
        raise httpx.ConnectError("connection refused")

    with pytest.raises(ProviderUnavailableError) as unavailable:
        await call_with_retries("openrouter", call, policy=_FAST)
    assert unavailable.value.reason == "outage" and calls == _FAST.attempts


def test_a_worker_thread_retries_a_busy_provider_then_succeeds() -> None:
    answers: list[Exception | str] = [_status_error(429, headers={"retry-after": "0"}), _status_error(502), "text"]

    def call() -> str:
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    assert call_with_retries_sync("vision", call, policy=_FAST) == "text"
    assert answers == []


def test_a_bad_request_is_not_retried() -> None:
    calls = 0

    def call() -> None:
        nonlocal calls
        calls += 1
        raise _status_error(400, "image too large")

    with pytest.raises(httpx.HTTPStatusError):
        call_with_retries_sync("vision", call, policy=_FAST)
    assert calls == 1


@pytest.mark.asyncio
async def test_a_gate_bounds_the_calls_in_flight_across_tasks() -> None:
    gate = ProviderGate("model", 3)
    in_flight = peak = 0

    async def call() -> None:
        nonlocal in_flight, peak
        async with gate.slot():
            in_flight += 1
            peak = max(peak, in_flight)
            await asyncio.sleep(0.01)
            in_flight -= 1

    await asyncio.gather(*(call() for _ in range(10)))

    assert peak == 3
    assert gate.in_flight == 0


def test_a_gate_bounds_the_calls_in_flight_across_threads() -> None:
    gate = ProviderGate("vision", 2)
    lock = threading.Lock()
    in_flight = peak = 0

    def call() -> None:
        nonlocal in_flight, peak
        with gate.slot_sync():
            with lock:
                in_flight += 1
                peak = max(peak, in_flight)
            time.sleep(0.02)
            with lock:
                in_flight -= 1

    threads = [threading.Thread(target=call) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert peak == 2 and gate.in_flight == 0


@pytest.mark.asyncio
async def test_a_cancelled_waiter_gives_its_turn_to_the_next() -> None:
    gate = ProviderGate("embedding", 1)
    release = asyncio.Event()
    order: list[str] = []

    async def holder() -> None:
        async with gate.slot():
            await release.wait()

    async def waiter(name: str) -> None:
        async with gate.slot():
            order.append(name)

    held = asyncio.create_task(holder())
    await asyncio.sleep(0)
    cancelled = asyncio.create_task(waiter("cancelled"))
    served = asyncio.create_task(waiter("served"))
    await asyncio.sleep(0)
    cancelled.cancel()
    release.set()
    await asyncio.gather(held, served)

    assert order == ["served"]
    assert gate.in_flight == 0


@pytest.mark.asyncio
async def test_an_unavailable_provider_trips_the_gate_for_its_retry_after() -> None:
    gate = ProviderGate("model", 4)
    calls = 0

    async def call() -> None:
        nonlocal calls
        async with gate.slot():
            calls += 1
            raise ProviderUnavailableError("openrouter", "quota", retry_after=0.05, status_code=403)

    with pytest.raises(ProviderUnavailableError):
        await call()
    # The documents waiting behind it are refused without calling the provider.
    results = await asyncio.gather(*(call() for _ in range(8)), return_exceptions=True)
    assert calls == 1
    assert all(isinstance(result, ProviderUnavailableError) for result in results)
    assert all(result.reason == "quota" and 0 < (result.retry_after or 0) <= 0.05 for result in results)  # type: ignore[union-attr]

    # Once the wait has passed, the provider is asked again.
    await asyncio.sleep(0.06)
    with pytest.raises(ProviderUnavailableError):
        await call()
    assert calls == 2
    assert gate.in_flight == 0


def _openai_error(status: int, body: dict[str, object]) -> openai.APIStatusError:
    request = httpx.Request("POST", "https://provider.test/v1/responses")
    response = httpx.Response(status, json={"error": body}, request=request)
    return openai.APIStatusError(str(body.get("message", "failed")), response=response, body=body)


@pytest.mark.parametrize(
    "code",
    [
        "insufficient_quota",
        "credit_balance_exhausted",
        "organization_spend_limit_exceeded",
        "project_spend_limit_exceeded",
        "api_key_spend_limit_exceeded",
        "organization_usage_limit_exceeded",
    ],
)
@pytest.mark.asyncio
async def test_a_spent_openai_allowance_is_refused_at_once(code: str) -> None:
    calls = 0

    async def call() -> None:
        nonlocal calls
        calls += 1
        raise _openai_error(429, {"code": code, "type": "insufficient_quota", "message": "Refused."})

    with pytest.raises(ProviderUnavailableError) as refused:
        await call_with_retries("openai", call, policy=_FAST)
    assert (refused.value.reason, calls) == ("quota", 1)


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (_openai_error(429, {"code": "rate_limit_exceeded", "message": "See /account/billing."}), None),
        (_openai_error(402, {"code": 402, "message": "Insufficient credits"}), "quota"),
        (_openai_error(403, {"code": 403, "message": "Org member budget limit exceeded (weekly limit)."}), "quota"),
        (_openai_error(403, {"code": 403, "message": "Input was flagged by moderation"}), None),
        (_openai_error(401, {"code": "invalid_api_key"}), "auth"),
        (_openai_error(500, {"message": "oops"}), None),
        (_status_error(429, '{"error": {"code": "organization_usage_limit_exceeded"}}'), "quota"),
        (openai.APIError("stopped", httpx.Request("POST", "https://x.test"), body={"code": 402}), "quota"),
        (openai.APIError("stopped", httpx.Request("POST", "https://x.test"), body={"code": "server_error"}), None),
        (ProviderUnavailableError("openai", "outage"), None),
        (ValueError("not the provider's"), None),
    ],
)
def test_which_failures_are_the_providers_refusal(error: Exception, reason: str | None) -> None:
    assert refusal_reason(error) == reason
    wrapped = RuntimeError("the search failed")
    wrapped.__cause__ = error
    assert refusal_reason(wrapped) == reason


def test_openrouter_credit_held_by_requests_in_flight_is_waited_for() -> None:
    held = _status_error(402, '{"error": {"metadata": {"reason": "in_flight_budget_exhausted"}}}', {"retry-after": "0"})
    answers: list[Exception | str] = [held, "text"]

    def call() -> str:
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    assert call_with_retries_sync("openrouter", call, policy=_FAST) == "text"
