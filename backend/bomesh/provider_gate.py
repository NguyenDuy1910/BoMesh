"""Model provider availability: bounded retries, typed unavailability, process-wide gates.

Every model call ingestion makes — classification, chunk contextualization,
page and picture transcription, embeddings — relies on two things defined here:

* :func:`call_with_retries` (and :func:`call_with_retries_sync` for worker
  threads) repeats a call the provider failed only for the moment — 408, 409,
  425, 429, 5xx, a dropped or refused connection, a timeout — with bounded
  exponential backoff and jitter, honouring ``Retry-After``. A refusal that no
  retry changes for any document — a rejected key, an exhausted quota or
  credit, a provider that stays down — becomes :class:`ProviderUnavailableError`,
  which is the infrastructure's failure, never the document's.
* :func:`provider_gate` bounds how many calls of one kind (:data:`MODEL_GATE`,
  :data:`VISION_GATE`, :data:`EMBEDDING_GATE`) the process has in flight. After
  a :class:`ProviderUnavailableError` the gate refuses every further call for
  the error's ``retry_after`` (else :data:`DEFAULT_COOLDOWN_SECONDS`), so the
  documents waiting behind it do not each hit the provider again.

:func:`refusal_reason` says whether a failure is such a refusal by the
provider's own limit or key: chat and artifact generation then tell the person
that the AI service, not their quota, is the reason.

Other failures — a bad request, a moderation refusal, one large request timing
out every time — belong to the document and propagate unchanged.
"""

from __future__ import annotations

import asyncio
import email.utils
import logging
import random
import re
import threading
import time
from collections import deque
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator, Mapping
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass
from typing import Any, Literal, TypeVar

import httpx
import openai

log = logging.getLogger(__name__)

T = TypeVar("T")

#: ``quota``: usage, credit or spend limit reached; ``auth``: key rejected or
#: not allowed; ``outage``: the provider kept failing or asks to wait long.
ProviderUnavailableReason = Literal["quota", "auth", "outage"]
#: The reasons no retry changes: someone must raise the limit or fix the key.
ProviderRefusal = Literal["quota", "auth"]

#: Gate of the chat model calls (classification and chunk contextualization).
MODEL_GATE = "model"
#: Gate of the vision model calls (scanned pages and pictures).
VISION_GATE = "vision"
#: Gate of ingestion embedding requests.
EMBEDDING_GATE = "embedding"
#: Calls of each kind in flight per process unless configured.
DEFAULT_GATE_LIMITS: Mapping[str, int] = {MODEL_GATE: 16, VISION_GATE: 4, EMBEDDING_GATE: 4}
#: How long a gate refuses calls after an unavailability that named no wait.
DEFAULT_COOLDOWN_SECONDS = 30.0

_MESSAGES: Mapping[ProviderUnavailableReason, str] = {
    "quota": (
        "The model provider refused the request because the API key reached its usage, "
        "credit or spend limit. Processing resumes once an administrator raises the limit."
    ),
    "auth": (
        "The model provider rejected the API key. Processing resumes once an "
        "administrator fixes the model provider key."
    ),
    "outage": "The model provider is unavailable. Processing resumes when it answers again.",
}
#: Statuses worth another attempt: timeout, conflict, too early, rate limit (and every 5xx).
_RETRY_STATUSES = frozenset({408, 409, 425, 429})
#: OpenAI's ``error.code`` (or ``type``) of a spent allowance, whatever the status:
#: https://developers.openai.com/api/docs/guides/error-codes
_QUOTA_CODES = frozenset(
    {
        "insufficient_quota",
        "billing_not_active",
        "billing_hard_limit_reached",
        "credit_balance_exhausted",
        "organization_spend_limit_exceeded",
        "project_spend_limit_exceeded",
        "api_key_spend_limit_exceeded",
        "organization_usage_limit_exceeded",
    }
)
_AUTH_CODES = frozenset({"invalid_api_key", "account_deactivated"})
#: Codes of a 429 that only asks to slow down, though its message may name billing pages.
_RATE_CODES = frozenset({"rate_limit_exceeded", "slow_down"})
#: A 403 or 429 body naming a spent allowance (OpenRouter "Key limit exceeded", "Org member
#: budget limit exceeded"), for errors without one of the codes above.
_QUOTA_TEXT = re.compile(
    r"quota|credit|balance|billing|insufficient|spend|budget|key limit", re.IGNORECASE
)
#: OpenRouter's 402 while the costs of requests in flight settle: it passes on its own.
_SETTLING_TEXT = re.compile(r"in_flight_budget")
#: A 403 refusing this input (OpenRouter moderation): the document's failure.
_MODERATION_TEXT = re.compile(r"moderat|flagged", re.IGNORECASE)


class ProviderUnavailableError(RuntimeError):
    """The model provider cannot serve any document now: requeue, do not fail.

    ``reason`` says why (:data:`ProviderUnavailableReason`), ``retry_after``
    how many seconds the provider (or the tripped gate) asks to wait, ``None``
    when it named no wait. ``str()`` is safe to show: it never carries the
    provider's own text, which can name the account.
    """

    def __init__(
        self,
        provider: str,
        reason: ProviderUnavailableReason,
        retry_after: float | None = None,
        status_code: int | None = None,
    ) -> None:
        super().__init__(_MESSAGES[reason])
        self.provider = provider
        self.reason = reason
        self.retry_after = retry_after
        self.status_code = status_code

    def __reduce__(self) -> tuple[Any, ...]:
        # Crosses process boundaries (parsing children report it to the worker).
        return (type(self), (self.provider, self.reason, self.retry_after, self.status_code))


@dataclass(frozen=True, slots=True)
class RetryPolicy:
    """How often and how long a transiently failed call is asked again."""

    #: Attempts in total, the first included.
    attempts: int = 5
    #: The first wait; it doubles per attempt up to ``max_delay`` (with jitter).
    base_delay: float = 1.0
    max_delay: float = 30.0
    #: A provider asking to wait longer than this is unavailable for now: the
    #: caller pauses (:class:`ProviderUnavailableError`) instead of sleeping.
    max_retry_after: float = 120.0

    def __post_init__(self) -> None:
        if self.attempts < 1 or self.base_delay <= 0 or self.max_delay < self.base_delay:
            raise ValueError("retry policy needs attempts >= 1 and 0 < base_delay <= max_delay")

    def backoff(self, attempt: int) -> float:
        """The wait after failed attempt ``attempt``: half fixed, half random."""

        ceiling = min(self.max_delay, self.base_delay * 2 ** (attempt - 1))
        return ceiling / 2 + random.uniform(0, ceiling / 2)


DEFAULT_RETRY_POLICY = RetryPolicy()
#: Opening a stream someone is waiting on: the OpenAI SDK's own retry budget,
#: without its retries of a spent quota.
STREAM_RETRY_POLICY = RetryPolicy(attempts=3, base_delay=0.5, max_delay=8.0)


@dataclass(frozen=True, slots=True)
class _Verdict:
    #: Another attempt may succeed.
    retry: bool
    #: What the failure means once no attempt is left; ``None``: the document's own.
    reason: ProviderUnavailableReason | None
    retry_after: float | None = None
    status_code: int | None = None


def retry_after_seconds(headers: Mapping[str, str] | None) -> float | None:
    """``retry-after-ms`` or ``Retry-After`` (seconds or an HTTP date), in seconds."""

    if not headers:
        return None
    milliseconds = headers.get("retry-after-ms")
    if milliseconds:
        try:
            return max(0.0, float(milliseconds) / 1000)
        except ValueError:
            pass
    raw = headers.get("retry-after")
    if not raw:
        return None
    try:
        return max(0.0, float(raw))
    except ValueError:
        pass
    try:
        when = email.utils.parsedate_to_datetime(raw)
    except (TypeError, ValueError):
        return None
    return max(0.0, when.timestamp() - time.time())


def _response_text(response: httpx.Response) -> str:
    try:
        return response.text
    except (httpx.ResponseNotRead, UnicodeDecodeError):
        return ""


def _response_codes(response: httpx.Response) -> frozenset[str]:
    """``error.code`` and ``error.type`` of a JSON error body."""

    try:
        return _error_codes(response.json())
    except (httpx.ResponseNotRead, ValueError):
        return frozenset()


def _error_codes(body: object) -> frozenset[str]:
    error = body.get("error", body) if isinstance(body, Mapping) else None
    if not isinstance(error, Mapping):
        return frozenset()
    return frozenset(str(error[key]) for key in ("code", "type") if error.get(key) is not None)


def _event_refusal(codes: frozenset[str], text: str) -> ProviderRefusal | None:
    """The refusal an error inside a stream reports; OpenRouter's code is the HTTP status."""

    if codes & _QUOTA_CODES or "402" in codes:
        return "quota"
    if codes & _AUTH_CODES or "401" in codes:
        return "auth"
    if "403" in codes and not _MODERATION_TEXT.search(text):
        return "quota" if _QUOTA_TEXT.search(text) else "auth"
    return None


def _verdict(exc: BaseException) -> _Verdict | None:
    """What a failed call means; ``None`` for a failure that is not the provider's."""

    if isinstance(exc, openai.APIStatusError):
        status, response, text = exc.status_code, exc.response, f"{exc.message} {exc.body}"
        codes = _error_codes(exc.body)
    elif isinstance(exc, httpx.HTTPStatusError):
        status, response = exc.response.status_code, exc.response
        text, codes = _response_text(response), _response_codes(response)
    elif isinstance(exc, openai.APITimeoutError) or (
        isinstance(exc, httpx.TimeoutException) and not isinstance(exc, httpx.ConnectTimeout)
    ):
        # One slow request can be this document's alone (a long answer).
        return _Verdict(retry=True, reason=None)
    elif isinstance(exc, (openai.APIConnectionError, httpx.TransportError)):
        return _Verdict(retry=True, reason="outage")
    elif isinstance(exc, openai.APIError):
        # An error event inside a stream that had started: only a body, no status.
        refusal = _event_refusal(_error_codes(exc.body), f"{exc.message} {exc.body}")
        return None if refusal is None else _Verdict(retry=False, reason=refusal)
    else:
        return None
    retry_after = retry_after_seconds(response.headers)
    if status == 401:
        return _Verdict(False, "auth", retry_after, status)
    if status == 402:
        return _Verdict(_SETTLING_TEXT.search(text) is not None, "quota", retry_after, status)
    if status == 403:
        if _MODERATION_TEXT.search(text):
            return None
        reason: ProviderUnavailableReason = "quota" if _QUOTA_TEXT.search(text) else "auth"
        return _Verdict(False, reason, retry_after, status)
    if codes & _QUOTA_CODES or (
        status == 429 and not codes & _RATE_CODES and _QUOTA_TEXT.search(text)
    ):
        return _Verdict(False, "quota", retry_after, status)
    if status in _RETRY_STATUSES or status >= 500:
        return _Verdict(True, "outage", retry_after, status)
    return None


def refusal_reason(exc: BaseException | None) -> ProviderRefusal | None:
    """Why the provider refuses every call — ``quota`` or ``auth`` — when ``exc`` or a
    failure behind it (``__cause__``) says so; ``None`` for any other failure."""

    while exc is not None:
        reason: ProviderUnavailableReason | None
        if isinstance(exc, ProviderUnavailableError):
            reason = exc.reason
        else:
            verdict = _verdict(exc)
            reason = verdict.reason if verdict is not None else None
        if reason == "quota" or reason == "auth":
            return reason
        exc = exc.__cause__
    return None


def raise_event_refusal(provider: str, code: str | None, message: str | None) -> None:
    """Raise :class:`ProviderUnavailableError` when an error event of a started stream
    reports a refusal by the provider's own limit or key."""

    reason = _event_refusal(frozenset((str(code),)) if code is not None else frozenset(), message or "")
    if reason is not None:
        raise ProviderUnavailableError(provider, reason)


def _next_delay(provider: str, exc: Exception, attempt: int, policy: RetryPolicy) -> float | None:
    """Seconds before attempt ``attempt + 1``; ``None`` to re-raise ``exc`` as it is.

    Raises :class:`ProviderUnavailableError` (from ``exc``) for an unavailable provider.
    """

    verdict = _verdict(exc)
    if verdict is None:
        return None
    wait = verdict.retry_after
    exhausted = attempt >= policy.attempts or (wait is not None and wait > policy.max_retry_after)
    if not verdict.retry or exhausted:
        if verdict.reason is None:
            return None
        log.warning(
            "model provider %s unavailable (%s, HTTP %s) after %d attempt(s)",
            provider,
            verdict.reason,
            verdict.status_code,
            attempt,
        )
        raise ProviderUnavailableError(
            provider, verdict.reason, wait, verdict.status_code
        ) from exc
    delay = wait if wait is not None else policy.backoff(attempt)
    log.info(
        "model provider %s failed transiently (%s); attempt %d of %d in %.1fs",
        provider,
        verdict.status_code or type(exc).__name__,
        attempt + 1,
        policy.attempts,
        delay,
    )
    return delay


async def call_with_retries(
    provider: str,
    call: Callable[[], Awaitable[T]],
    *,
    policy: RetryPolicy = DEFAULT_RETRY_POLICY,
) -> T:
    """``await call()``, asked again while it fails transiently (module docstring)."""

    attempt = 1
    while True:
        try:
            return await call()
        except Exception as exc:
            delay = _next_delay(provider, exc, attempt, policy)
            if delay is None:
                raise
        await asyncio.sleep(delay)
        attempt += 1


def call_with_retries_sync(
    provider: str,
    call: Callable[[], T],
    *,
    policy: RetryPolicy = DEFAULT_RETRY_POLICY,
) -> T:
    """:func:`call_with_retries` for a blocking call on a worker thread."""

    attempt = 1
    while True:
        try:
            return call()
        except Exception as exc:
            delay = _next_delay(provider, exc, attempt, policy)
            if delay is None:
                raise
        time.sleep(delay)
        attempt += 1


class _Waiter:
    """A caller queued for a slot: a coroutine (``loop`` + ``future``) or a thread (``event``)."""

    __slots__ = ("event", "future", "loop")

    def __init__(
        self,
        *,
        loop: asyncio.AbstractEventLoop | None = None,
        future: asyncio.Future[None] | None = None,
        event: threading.Event | None = None,
    ) -> None:
        self.loop = loop
        self.future = future
        self.event = event


class ProviderGate:
    """At most ``limit`` calls of one kind in flight, across event loops and threads.

    Slots are handed over first come, first served. An
    :class:`ProviderUnavailableError` raised inside a slot trips the gate:
    until its ``retry_after`` (else :data:`DEFAULT_COOLDOWN_SECONDS`) passes,
    entering raises the same unavailability without calling the provider.
    """

    def __init__(self, name: str, limit: int) -> None:
        if limit < 1:
            raise ValueError("a provider gate needs a limit of at least one")
        self.name = name
        self.limit = limit
        self._lock = threading.Lock()
        self._free = limit
        self._waiters: deque[_Waiter] = deque()
        self._refusal: ProviderUnavailableError | None = None
        self._refused_until = 0.0

    @property
    def in_flight(self) -> int:
        with self._lock:
            return self.limit - self._free

    @asynccontextmanager
    async def slot(self) -> AsyncIterator[None]:
        """Hold one slot for one call (raises while the gate is tripped)."""

        self._raise_if_refusing()
        await self._acquire()
        try:
            self._raise_if_refusing()
            try:
                yield
            except ProviderUnavailableError as exc:
                self._trip(exc)
                raise
        finally:
            self._release()

    @contextmanager
    def slot_sync(self) -> Iterator[None]:
        """:meth:`slot` for a blocking call on a worker thread."""

        self._raise_if_refusing()
        self._acquire_sync()
        try:
            self._raise_if_refusing()
            try:
                yield
            except ProviderUnavailableError as exc:
                self._trip(exc)
                raise
        finally:
            self._release()

    def _trip(self, exc: ProviderUnavailableError) -> None:
        cooldown = exc.retry_after if exc.retry_after is not None else DEFAULT_COOLDOWN_SECONDS
        until = time.monotonic() + cooldown
        with self._lock:
            if until > self._refused_until:
                self._refusal, self._refused_until = exc, until

    def _raise_if_refusing(self) -> None:
        with self._lock:
            refusal, until = self._refusal, self._refused_until
        remaining = until - time.monotonic()
        if refusal is not None and remaining > 0:
            raise ProviderUnavailableError(
                refusal.provider, refusal.reason, remaining, refusal.status_code
            )

    async def _acquire(self) -> None:
        loop = asyncio.get_running_loop()
        with self._lock:
            if self._free and not self._waiters:
                self._free -= 1
                return
            waiter = _Waiter(loop=loop, future=loop.create_future())
            self._waiters.append(waiter)
        assert waiter.future is not None
        try:
            await waiter.future
        except BaseException:
            with self._lock:
                queued = waiter in self._waiters
                if queued:
                    self._waiters.remove(waiter)
            # Handed a slot just as the wait was cancelled: pass it on. (A
            # cancelled future gets its slot passed on by ``_wake``.)
            if not queued and not waiter.future.cancelled():
                self._release()
            raise

    def _acquire_sync(self) -> None:
        with self._lock:
            if self._free and not self._waiters:
                self._free -= 1
                return
            waiter = _Waiter(event=threading.Event())
            self._waiters.append(waiter)
        assert waiter.event is not None
        waiter.event.wait()

    def _release(self) -> None:
        """Hand the slot to the longest waiter, else free it."""

        while True:
            with self._lock:
                if not self._waiters:
                    self._free += 1
                    return
                waiter = self._waiters.popleft()
            if waiter.event is not None:
                waiter.event.set()
                return
            assert waiter.loop is not None
            try:
                waiter.loop.call_soon_threadsafe(self._wake, waiter.future)
                return
            except RuntimeError:  # its event loop is closed: next waiter
                continue

    def _wake(self, future: asyncio.Future[None]) -> None:
        if future.done():  # cancelled while the slot was on its way
            self._release()
        else:
            future.set_result(None)


_registry_lock = threading.Lock()
_limits: dict[str, int] = dict(DEFAULT_GATE_LIMITS)
_gates: dict[str, ProviderGate] = {}


def configure_provider_gates(limits: Mapping[str, int]) -> None:
    """Set the process's gate limits (``config.ModelConfig``); a gate whose
    limit changes is replaced, calls holding the old one finish on it."""

    with _registry_lock:
        for name, limit in limits.items():
            if limit < 1:
                raise ValueError(f"provider gate {name!r} needs a limit of at least one")
            _limits[name] = limit
            gate = _gates.get(name)
            if gate is not None and gate.limit != limit:
                del _gates[name]


def provider_gate(name: str) -> ProviderGate:
    """The process-wide gate of one kind of model call."""

    with _registry_lock:
        gate = _gates.get(name)
        if gate is None:
            gate = _gates[name] = ProviderGate(name, _limits[name])
        return gate


__all__ = [
    "DEFAULT_COOLDOWN_SECONDS",
    "DEFAULT_GATE_LIMITS",
    "DEFAULT_RETRY_POLICY",
    "EMBEDDING_GATE",
    "MODEL_GATE",
    "VISION_GATE",
    "ProviderGate",
    "ProviderUnavailableError",
    "ProviderUnavailableReason",
    "ProviderRefusal",
    "RetryPolicy",
    "STREAM_RETRY_POLICY",
    "call_with_retries",
    "call_with_retries_sync",
    "configure_provider_gates",
    "provider_gate",
    "raise_event_refusal",
    "refusal_reason",
    "retry_after_seconds",
]
