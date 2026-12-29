"""Count what every model call used, for whom and for what (``database_architecture.md``
"AI usage and quotas").

An entry point (a chat turn, a generation, a search, a document's processing) opens
:func:`ai_usage_scope`; every model client reports the ``usage`` object of each response
with :func:`record_usage`, which adds it to the process-wide :data:`AI_USAGE` buffer under
the scope it runs in. Nothing here touches the database: :mod:`.ledger` writes the buffer.

The scope is a ``ContextVar``: tasks and ``asyncio.to_thread`` inherit it, a thread pool
must be given a copied context. A parsing process has no scope of its own: it sends its
reports to its parent (:func:`forward_usage`), which counts them under the document's.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable, Collection, Iterator, Mapping
from contextlib import contextmanager, suppress
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, Literal, NamedTuple
from uuid import UUID

log = logging.getLogger(__name__)

#: ``ai_usage_days.purpose`` (``bomesh.db.models.operations.AI_USAGE_PURPOSES``).
AiPurpose = Literal["chat", "quiz", "report", "search", "document_processing", "other"]

_MAX_MODEL_LENGTH = 255


@dataclass(frozen=True, slots=True)
class UsageScope:
    """Whom the model calls made now are for."""

    tenant_id: UUID | None
    user_id: UUID | None
    purpose: AiPurpose


_scope: ContextVar[UsageScope] = ContextVar(
    "ai_usage_scope", default=UsageScope(None, None, "other")
)


@contextmanager
def ai_usage_scope(
    *, tenant_id: UUID | str | None, user_id: UUID | str | None, purpose: AiPurpose
) -> Iterator[None]:
    """Count the model calls made inside for this workspace, person and purpose
    (IDs may come as text; one that is not a UUID counts for nobody)."""

    token = _scope.set(UsageScope(_uuid(tenant_id), _uuid(user_id), purpose))
    try:
        yield
    finally:
        # A stream closed by another task than the one that ran it has another
        # context: nothing to restore there.
        with suppress(ValueError):
            _scope.reset(token)


def _uuid(value: UUID | str | None) -> UUID | None:
    if value is None or isinstance(value, UUID):
        return value
    try:
        return UUID(value)
    except ValueError:
        return None


class UsageReport(NamedTuple):
    """What one response used, as its provider reports it."""

    provider: str
    model: str
    input_tokens: int
    cached_input_tokens: int
    output_tokens: int
    cost_usd: Decimal | None


class UsageKey(NamedTuple):
    """One counter: a row of ``ai_usage_days``."""

    usage_date: date
    tenant_id: UUID | None
    user_id: UUID | None
    provider: str
    model: str
    purpose: AiPurpose


@dataclass(slots=True)
class UsageCount:
    requests: int = 0
    input_tokens: int = 0
    cached_input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: Decimal | None = None

    def add(self, other: UsageCount) -> None:
        self.requests += other.requests
        self.input_tokens += other.input_tokens
        self.cached_input_tokens += other.cached_input_tokens
        self.output_tokens += other.output_tokens
        if other.cost_usd is not None:
            self.cost_usd = (self.cost_usd or Decimal(0)) + other.cost_usd


class UsageBuffer:
    """Counts not written yet; safe to add to from any thread.

    :meth:`take` hands the counts to a writer; they stay visible to
    :meth:`tokens` until the writer reports :meth:`written` or gives them
    :meth:`back`.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._waiting: dict[UsageKey, UsageCount] = {}
        self._writing: dict[UsageKey, UsageCount] = {}
        self._on_soon: Callable[[], None] | None = None

    def add(self, key: UsageKey, count: UsageCount) -> None:
        with self._lock:
            self._waiting.setdefault(key, UsageCount()).add(count)

    def take(self) -> Mapping[UsageKey, UsageCount]:
        """The counts to write now; one writer at a time."""

        with self._lock:
            if not self._writing:
                self._writing, self._waiting = self._waiting, {}
            return self._writing

    def written(self) -> None:
        with self._lock:
            self._writing = {}

    def back(self) -> None:
        """The write failed: keep what was taken for the next one."""

        with self._lock:
            for key, count in self._writing.items():
                self._waiting.setdefault(key, UsageCount()).add(count)
            self._writing = {}

    def tokens(
        self, tenant_id: UUID, *, since: date, purposes: Collection[str]
    ) -> dict[UUID | None, int]:
        """Unwritten input and output tokens of a workspace since ``since``, per person."""

        found: dict[UUID | None, int] = {}
        with self._lock:
            for counts in (self._waiting, self._writing):
                for key, count in counts.items():
                    if (
                        key.tenant_id == tenant_id
                        and key.usage_date >= since
                        and key.purpose in purposes
                    ):
                        found[key.user_id] = (
                            found.get(key.user_id, 0) + count.input_tokens + count.output_tokens
                        )
        return found

    def on_flush_soon(self, wake: Callable[[], None] | None) -> None:
        """What :meth:`flush_soon` calls: the running writer's wake-up."""

        self._on_soon = wake

    def flush_soon(self) -> None:
        """A turn or operation ended: write now instead of at the next interval."""

        wake = self._on_soon
        if wake is not None:
            wake()


#: The process's unwritten AI use.
AI_USAGE = UsageBuffer()


def _count(report: UsageReport) -> None:
    scope = _scope.get()
    AI_USAGE.add(
        UsageKey(
            usage_date=datetime.now(UTC).date(),
            tenant_id=scope.tenant_id,
            user_id=scope.user_id,
            provider=report.provider,
            model=report.model,
            purpose=scope.purpose,
        ),
        UsageCount(
            requests=1,
            input_tokens=report.input_tokens,
            cached_input_tokens=report.cached_input_tokens,
            output_tokens=report.output_tokens,
            cost_usd=report.cost_usd,
        ),
    )


_deliver: Callable[[UsageReport], None] = _count


def forward_usage(send: Callable[[UsageReport], None]) -> None:
    """In a parsing process: ``send`` every report to the parent instead of counting it here."""

    global _deliver
    _deliver = send


def count_report(report: UsageReport) -> None:
    """Count a report another process forwarded, under this context's scope."""

    _count(report)


def record_usage(provider: str, usage: Any, *, model: str | None) -> None:
    """Count one response: its ``usage`` object (SDK model or JSON) and the model it names.

    Reads the Responses (``input_tokens``), Chat Completions and Embeddings
    (``prompt_tokens``) shapes. A response without usage counts nothing. Never
    raises: measuring must not fail the call it measures.
    """

    try:
        report = _report(provider, usage, model)
        if report is not None:
            _deliver(report)
    except Exception:  # noqa: BLE001 - see above
        log.warning("AI usage of a %s response was not counted", provider, exc_info=True)


def _report(provider: str, usage: Any, model: str | None) -> UsageReport | None:
    if usage is None:
        return None
    read = _field(usage, "input_tokens", "prompt_tokens")
    written = _field(usage, "output_tokens", "completion_tokens")
    if read is None and written is None:
        return None
    details = _field(usage, "input_tokens_details", "prompt_tokens_details")
    cost = _field(usage, "cost")
    return UsageReport(
        provider=provider,
        model=(model or "unknown")[:_MAX_MODEL_LENGTH],
        input_tokens=_tokens(read),
        cached_input_tokens=_tokens(_field(details, "cached_tokens")),
        output_tokens=_tokens(written),
        cost_usd=(
            Decimal(str(cost))
            if isinstance(cost, int | float) and not isinstance(cost, bool)
            else None
        ),
    )


def _field(value: Any, *names: str) -> Any:
    for name in names:
        found = value.get(name) if isinstance(value, Mapping) else getattr(value, name, None)
        if found is not None:
            return found
    return None


def _tokens(value: Any) -> int:
    return max(0, int(value)) if isinstance(value, int | float) else 0


__all__ = [
    "AI_USAGE",
    "AiPurpose",
    "UsageBuffer",
    "UsageCount",
    "UsageKey",
    "UsageReport",
    "UsageScope",
    "ai_usage_scope",
    "count_report",
    "forward_usage",
    "record_usage",
]
