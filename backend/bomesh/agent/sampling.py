"""Run one sampling request, retrying only transient transport failures.

A retry repeats the identical request because the transport failed in a way that
carried no model output — a dropped connection, a rate limit, a 5xx — never
because the provider refuses every call (a spent quota, a rejected key). It is not
a turn continuation: continuing because tool results now exist is the
:func:`bomesh.agent.turn.run_turn`'s job.

Once any canonical event has reached the caller the request is no longer
retryable, because the client has already observed part of that response.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

import httpx
from openai import (
    APIConnectionError,
    APITimeoutError,
    InternalServerError,
    OpenAIError,
    RateLimitError,
)

from bomesh.agent import AgentExecutionError
from bomesh.agent.protocol import Prompt, ResponseStreamEvent
from bomesh.agent.transports import ResponseStream
from bomesh.provider_gate import ProviderUnavailableError, refusal_reason

_RETRYABLE_OPENAI_ERRORS: tuple[type[Exception], ...] = (
    APIConnectionError,
    APITimeoutError,
    InternalServerError,
    RateLimitError,
)
_RETRYABLE_HTTP_STATUS_CODES = frozenset({429, 500, 502, 503, 504})


async def sample(
    transport: ResponseStream,
    prompt: Prompt,
    *,
    max_retries: int,
    retry_base_delay_seconds: float,
) -> AsyncIterator[ResponseStreamEvent]:
    """Stream one sampling request's canonical events, retrying transient loss."""

    attempt = 0
    while True:
        emitted = False
        try:
            async for event in transport.stream(prompt):
                emitted = True
                yield event
            return
        except (ProviderUnavailableError, OpenAIError, httpx.HTTPError, ValueError) as exc:
            if emitted or not _is_retryable(exc) or attempt >= max_retries:
                raise AgentExecutionError("model transport failed") from exc
            attempt += 1
            await asyncio.sleep(retry_base_delay_seconds * (2 ** (attempt - 1)))


def _is_retryable(exc: Exception) -> bool:
    if refusal_reason(exc) is not None:
        return False
    if isinstance(exc, ProviderUnavailableError):
        return True
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code in _RETRYABLE_HTTP_STATUS_CODES
    if isinstance(exc, httpx.HTTPError):
        return True
    return isinstance(exc, _RETRYABLE_OPENAI_ERRORS)


__all__ = ["sample"]
