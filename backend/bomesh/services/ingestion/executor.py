"""Execute one Ingestion Run inside the ingestion worker.

The worker runs a :class:`RunExecutor` while it holds the run's advisory lock.
It plans size-packed batches, runs a bounded number of them at once and
processes each batch's Documents side by side, within the worker-wide document
slots. PostgreSQL holds every run and task state (:class:`IngestionRunService`);
``ItemIngestionService`` processes one Document and ``ArchiveExpansionService``
turns an archive into Documents.

A Document's own failure fails only that Document, and so does missing its
deadline (``timeout``): the deadline stops its work, kills its parsing process
and frees its slot. An infrastructure failure retries its batch here, then
fails what the batch did not finish. A model provider refusal of the request
itself stops the run. A model provider that cannot serve anyone now
(``ProviderUnavailableError``: a spent quota, a rejected key, an outage) is
nobody's failure: the Document is queued again and the run pauses
(:class:`ProviderBreaker`) until the provider serves one probing Document.
"""

from __future__ import annotations

import asyncio
import logging
import random
from collections.abc import Awaitable, Callable, Mapping, Sequence
from contextlib import suppress
from dataclasses import dataclass
from enum import Enum, StrEnum
from typing import TYPE_CHECKING, Any
from uuid import UUID

from bomesh.document_index import EmbeddingRejectedError
from bomesh.errors import StatusCode
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.services import (
    DocumentNotFoundError,
    DocumentProcessingError,
    DocumentUnavailableError,
    InvalidDocumentStateError,
)
from bomesh.services.ai_usage.metering import ai_usage_scope
from bomesh.services.ingestion.run_engine import (
    ACTIVE_RUN_STATUSES,
    CONTENT_UNAVAILABLE,
    INTERNAL,
    PARSER_CRASH,
    PROVIDER_REFUSED,
    PROVIDER_UNAVAILABLE,
    RESOURCE_LIMIT,
    TIMEOUT,
    UNSUPPORTED_FORMAT,
    ClaimedTask,
    IngestionRunService,
    LockClaim,
    OwnershipLost,
    RunClassification,
    classifies_only,
    publishes,
    reads_images,
)
from bomesh.services.knowledge_items.archive_expansion import ArchiveExpansionService
from bomesh.services.knowledge_items.indexing import (
    ItemIngestionService,
    PhaseRecorder,
    failure_message,
)
from bomesh.services.knowledge_items.original_parser import ParseLimitExceeded, ParserCrashed
from bomesh.services.knowledge_items.parse_pool import excluding_parse_waits

if TYPE_CHECKING:
    from bomesh.services.taxonomy.classification import ClassificationPlan

log = logging.getLogger(__name__)

#: Batches planned per call, relative to how many may run at once.
PLAN_AHEAD = 2
#: How often the phases of a run's Documents in flight are looked at; a phase
#: change is written at the next look, in one statement for all of them.
PROGRESS_TICK_SECONDS = 2.0
#: Progress within one phase (counts) is written at most this often.
PROGRESS_DEBOUNCE_SECONDS = 30.0
#: How often the executor reads the run's status to see a cancel.
STATUS_POLL_SECONDS = 3.0
#: Times one Document may meet an unavailable provider (while the provider
#: served other Documents) before it fails as ``provider_unavailable``.
PROVIDER_UNAVAILABLE_ATTEMPTS = 3
#: Deadline used when none is given (tests): the worker passes its own.
DEFAULT_DOCUMENT_TIMEOUT_SECONDS = 900.0
#: Errors a Document's content causes; retrying cannot change them.
_DOCUMENT_ERRORS = (
    DocumentProcessingError,
    DocumentNotFoundError,
    InvalidDocumentStateError,
    ValueError,
)


@dataclass(frozen=True, slots=True)
class BatchRetry:
    """How a batch an infrastructure failure stopped is tried again."""

    initial_seconds: float = 5.0
    backoff: float = 2.0
    maximum_seconds: float = 120.0
    attempts: int = 5

    def delay(self, failures: int) -> float:
        """The wait after the ``failures``-th failed attempt."""
        return min(self.initial_seconds * self.backoff ** (failures - 1), self.maximum_seconds)


class Interruption(StrEnum):
    """Why an executor stops before its run ends."""

    #: The run was cancelled: interrupted Documents are cancelled, the run finishes.
    CANCELLED = "cancelled"
    #: The worker shuts down: interrupted Documents are queued again for another worker.
    SHUTDOWN = "shutdown"
    #: The worker lost its lock: another worker may own the run; nothing is written.
    ABANDONED = "abandoned"


class ProviderRefused(Exception):
    """The model provider refused a Document; every other one would be refused too."""


class _Breaker(Enum):
    CLOSED = "closed"
    OPEN = "open"
    HALF_OPEN = "half_open"


class _Outcome(Enum):
    """What one Document's processing says about the model provider."""

    #: The provider served it (it succeeded).
    SERVED = "served"
    #: Nothing: it failed for its own content, timed out, or was an archive.
    SILENT = "silent"
    #: It met the unavailable provider.
    UNAVAILABLE = "unavailable"


class ProviderBreaker:
    """Pause a run while its model provider is unavailable (a circuit breaker).

    CLOSED: Documents start freely. A ``ProviderUnavailableError`` opens it
    for the error's ``retry_after`` (capped at ``maximum_seconds``), else for
    ``initial_seconds`` doubling per consecutive opening up to
    ``maximum_seconds``, ±20% jitter: no Document starts. Then HALF_OPEN: one
    Document (the probe) starts; when the provider serves it the breaker
    closes, another unavailability opens it again for longer, and a probe
    that tells nothing (it failed for its own content) hands probing to the
    next Document. ``served`` says whether a Document was served since the
    breaker last opened.
    """

    def __init__(self, *, initial_seconds: float = 30.0, maximum_seconds: float = 900.0) -> None:
        self._initial = initial_seconds
        self._maximum = maximum_seconds
        self._state = _Breaker.CLOSED
        self._until = 0.0
        self._openings = 0
        self._served = False
        self._changed = asyncio.Event()

    @property
    def paused(self) -> bool:
        """Whether a Document that is not the probe must wait."""
        return self._state is not _Breaker.CLOSED

    @property
    def served(self) -> bool:
        """Whether the provider served a Document since the breaker last opened."""
        return self._served

    async def admit(self) -> bool:
        """Wait until a Document may start; ``True`` when it is the probe."""

        loop = asyncio.get_running_loop()
        while True:
            if self._state is _Breaker.CLOSED:
                return False
            changed = self._changed
            if self._state is _Breaker.OPEN:
                remaining = self._until - loop.time()
                if remaining <= 0:
                    self._state = _Breaker.HALF_OPEN
                    return True
                with suppress(TimeoutError):
                    async with asyncio.timeout(remaining):
                        await changed.wait()
            else:
                await changed.wait()

    def succeeded(self, probe: bool) -> None:
        """The provider served a Document."""
        self._served = True
        if probe and self._state is _Breaker.HALF_OPEN:
            self._state = _Breaker.CLOSED
            self._openings = 0
            self._notify()

    def tripped(self, error: ProviderUnavailableError, probe: bool) -> float:
        """A Document met the unavailable provider; returns the pause in seconds."""

        loop = asyncio.get_running_loop()
        if self._state is not _Breaker.OPEN or probe:
            self._openings += 1
        backoff = min(self._initial * 2 ** (self._openings - 1), self._maximum)
        wanted = min(error.retry_after, self._maximum) if error.retry_after else backoff
        pause = wanted * random.uniform(0.8, 1.2)
        until = loop.time() + pause
        self._until = max(self._until, until) if self._state is _Breaker.OPEN else until
        self._state = _Breaker.OPEN
        self._served = False
        self._notify()
        return self._until - loop.time()

    def released(self, probe: bool) -> None:
        """A Document ended without telling anything about the provider."""
        if probe and self._state is _Breaker.HALF_OPEN:
            # The next Document to come is the probe.
            self._state = _Breaker.OPEN
            self._until = 0.0
            self._notify()

    def _notify(self) -> None:
        self._changed.set()
        self._changed = asyncio.Event()


class _ProgressWriter:
    """Persists the phases of a run's Documents in flight, batched and debounced.

    Every ``tick`` it writes, in one transaction, each Document whose phase
    changed since its last write, and each whose progress within the phase
    changed and was last written ``debounce`` ago. The outcome of a Document
    writes its final phases itself.
    """

    def __init__(
        self,
        write: Callable[[Mapping[UUID, Sequence[Mapping[str, Any]]]], Awaitable[None]],
        *,
        tick: float = PROGRESS_TICK_SECONDS,
        debounce: float = PROGRESS_DEBOUNCE_SECONDS,
    ) -> None:
        self._write = write
        self._tick = tick
        self._debounce = debounce
        #: item → (recorder, version written, phases written, when written).
        self._active: dict[UUID, tuple[PhaseRecorder, int, int, float]] = {}

    def track(self, item_id: UUID, recorder: PhaseRecorder) -> None:
        self._active[item_id] = (recorder, recorder.version, 0, asyncio.get_running_loop().time())

    def untrack(self, item_id: UUID) -> None:
        self._active.pop(item_id, None)

    def due(self) -> dict[UUID, list[dict[str, Any]]]:
        """What the next write carries (and records it as written)."""

        now = asyncio.get_running_loop().time()
        due: dict[UUID, list[dict[str, Any]]] = {}
        for item_id, (recorder, version, phases, written) in list(self._active.items()):
            if recorder.version == version:
                continue
            if len(recorder.phases) == phases and now - written < self._debounce:
                continue
            due[item_id] = [dict(phase) for phase in recorder.phases]
            self._active[item_id] = (recorder, recorder.version, len(recorder.phases), now)
        return due

    async def run(self) -> None:
        while True:
            await asyncio.sleep(self._tick)
            due = self.due()
            if not due:
                continue
            try:
                await self._write(due)
            except OwnershipLost:
                return
            except Exception:  # noqa: BLE001 - progress is best effort; the outcome writes it
                log.warning("ingestion progress write failed", exc_info=True)


class RunExecutor:
    """Execute one run the worker holds the lock of, until it ends or is interrupted.

    Every write carries ``owner`` (the worker's claim of the run); a write is
    refused once the executor was abandoned (lock connection lost) and, in
    PostgreSQL, once the claim's connection no longer holds the run's lock.
    """

    def __init__(
        self,
        run_id: UUID,
        *,
        runs: IngestionRunService,
        ingestion: ItemIngestionService,
        archives: ArchiveExpansionService,
        documents: asyncio.Semaphore,
        owner: LockClaim | None = None,
        retry: BatchRetry = BatchRetry(),
        status_poll_seconds: float = STATUS_POLL_SECONDS,
        document_timeout: Callable[[int], float] = lambda _size: DEFAULT_DOCUMENT_TIMEOUT_SECONDS,
        breaker: ProviderBreaker | None = None,
        progress_tick_seconds: float = PROGRESS_TICK_SECONDS,
    ) -> None:
        self.run_id = run_id
        self._runs = runs
        self._ingestion = ingestion
        self._archives = archives
        #: Worker-wide: how many Documents are processed at once.
        self._documents = documents
        self._owner = owner
        self._retry = retry
        self._status_poll_seconds = status_poll_seconds
        #: The deadline (seconds) of a Document by the size of its original.
        self._document_timeout = document_timeout
        self._breaker = breaker or ProviderBreaker()
        self._progress = _ProgressWriter(self._write_progress, tick=progress_tick_seconds)
        #: Times each Document met an unavailable provider that had served
        #: another Document since it last paused (never counted while probing).
        self._unavailable: dict[UUID, int] = {}
        self._interruption: Interruption | None = None
        self._task: asyncio.Task[None] | None = None
        #: The provider's refusal (user-safe), once one Document was refused:
        #: no batch starts another Document of the run.
        self._refusal: str | None = None
        #: The run's ``readImages`` (fixed at creation), read when the run is recovered.
        self._read_images = False
        #: The run's ``classifyOnly``: CLASSIFYING alone, on the Documents' current index.
        self._classify_only = False
        #: A publish run (``publishes``): current analyses are reused, current
        #: indexes left as they are.
        self._publish = False

    def interrupt(self, reason: Interruption) -> None:
        """Stop executing for ``reason``; the first reason given wins.

        ``ABANDONED`` always wins: once the lock is gone, nothing is written.
        """

        if self._interruption is Interruption.ABANDONED or (
            self._interruption is not None and reason is not Interruption.ABANDONED
        ):
            return
        self._interruption = reason
        if self._task is not None and not self._task.done():
            self._task.cancel()

    def _claim(self) -> LockClaim | None:
        """The claim a write carries; refused at once when the executor was abandoned."""

        if self._interruption is Interruption.ABANDONED:
            raise OwnershipLost(f"run {self.run_id} was abandoned")
        return self._owner

    async def run(self) -> None:
        """Recover the run, process what is left, and finish it.

        An unexpected (bookkeeping) failure gives the run back like a
        shutdown and is raised: the run is claimed again and resumed.
        """

        self._task = asyncio.current_task()
        if self._interruption is not None:
            return
        in_flight: dict[asyncio.Task[None], int] = {}
        helpers: list[asyncio.Task[None]] = []
        try:
            recovered = await self._runs.recover(self.run_id, owner=self._claim())
            if recovered is None:
                return
            run, next_batch = recovered
            active, parallelism = await self._runs.start(self.run_id, owner=self._claim())
            if not active:
                await self._runs.finish(self.run_id, outcome="cancelled", owner=self._claim())
                return
            helpers = [
                asyncio.create_task(self._watch()),
                asyncio.create_task(self._progress.run()),
            ]
            self._read_images = reads_images(run.configuration)
            self._classify_only = classifies_only(run.configuration)
            self._publish = publishes(run.configuration)
            plan = await self._ingestion.classification_plan(
                run.tenant_id, RunClassification.from_configuration(run.configuration)
            )
            refusal = await self._execute(run.tenant_id, next_batch, parallelism, plan, in_flight)
            for helper in helpers:
                await _stop(helper)
            if refusal is None:
                await self._runs.finish(self.run_id, outcome="succeeded", owner=self._claim())
            else:
                await self._runs.finish(
                    self.run_id,
                    outcome="failed",
                    error={"code": int(StatusCode.FAILED_PRECONDITION), "message": refusal},
                    owner=self._claim(),
                )
        except asyncio.CancelledError:
            # A cancel that did not come through ``interrupt`` is the worker stopping.
            self._interruption = self._interruption or Interruption.SHUTDOWN
            await self._unwind(in_flight)
        except OwnershipLost:
            log.warning("ingestion run lock lost; abandoning run_id=%s", self.run_id)
            self._interruption = Interruption.ABANDONED
            await self._unwind(in_flight)
        except Exception:
            self._interruption = self._interruption or Interruption.SHUTDOWN
            await self._unwind(in_flight)
            raise
        finally:
            for helper in helpers:
                await _stop(helper)

    async def process_batch(
        self,
        tenant_id: UUID,
        item_ids: list[UUID],
        plan: ClassificationPlan | None = None,
        *,
        batch_number: int | None = None,
    ) -> None:
        """Process a batch's Documents side by side (each in a worker document slot).

        A Document's own failure is recorded on it and the others go on. Once
        every Document settled, an infrastructure failure is raised (the batch
        is retried; Documents it already finished are not processed again). A
        provider refusal fails that Document and raises :class:`ProviderRefused`
        with the user-safe reason; after a refusal anywhere in the run, no
        Document starts (those left are cancelled when the run finishes).
        ``batch_number``: only tasks still planned in that batch are started.
        """

        results = await asyncio.gather(
            *(self._document(tenant_id, item_id, plan, batch_number) for item_id in item_ids),
            return_exceptions=True,
        )
        failures = [result for result in results if isinstance(result, BaseException)]
        for kind in (asyncio.CancelledError, OwnershipLost, ProviderRefused):
            for failure in failures:
                if isinstance(failure, kind):
                    raise failure
        if failures:
            raise failures[0]

    # -- Orchestration -----------------------------------------------------------

    async def _execute(
        self,
        tenant_id: UUID,
        next_batch: int,
        parallelism: int,
        plan: ClassificationPlan | None,
        in_flight: dict[asyncio.Task[None], int],
    ) -> str | None:
        """Plan and run every batch; the provider's refusal when it stopped the run."""

        while self._refusal is None:
            batches = await self._runs.plan_batches(
                self.run_id,
                first_batch_number=next_batch,
                max_batches=parallelism * PLAN_AHEAD,
                owner=self._claim(),
            )
            if not batches:
                if not in_flight:
                    break
                # A batch still running may append archive members or queue
                # a Document again (an unavailable provider).
                await _wait_one(in_flight)
                continue
            for number, item_ids in batches:
                while len(in_flight) >= parallelism:
                    await _wait_one(in_flight)
                if self._refusal is not None:
                    break
                task = asyncio.create_task(self._batch(tenant_id, number, item_ids, plan))
                in_flight[task] = number
                next_batch = number + 1
        while in_flight:
            await _wait_one(in_flight)
        return self._refusal

    async def _batch(
        self,
        tenant_id: UUID,
        number: int,
        item_ids: list[UUID],
        plan: ClassificationPlan | None,
    ) -> None:
        for attempt in range(1, self._retry.attempts + 1):
            try:
                await self.process_batch(tenant_id, item_ids, plan, batch_number=number)
                return
            except ProviderRefused:
                return
            except OwnershipLost:
                raise
            except Exception:
                if attempt == self._retry.attempts:
                    break
                log.warning(
                    "ingestion batch failed, retrying run_id=%s batch=%s attempt=%s",
                    self.run_id,
                    number,
                    attempt,
                    exc_info=True,
                )
                await asyncio.sleep(self._retry.delay(attempt))
        log.error("ingestion batch failed after retries run_id=%s batch=%s", self.run_id, number)
        await self._runs.fail_batch(self.run_id, number, owner=self._claim())

    async def _watch(self) -> None:
        """Interrupt the run once it is no longer active (a cancel)."""

        while True:
            await asyncio.sleep(self._status_poll_seconds)
            try:
                status = await self._runs.status(self.run_id)
            except Exception:  # noqa: BLE001 - the next read tells
                log.warning("ingestion run status read failed run_id=%s", self.run_id, exc_info=True)
                continue
            if status not in ACTIVE_RUN_STATUSES:
                self.interrupt(Interruption.CANCELLED)
                return

    async def _write_progress(self, phases: Mapping[UUID, Sequence[Mapping[str, Any]]]) -> None:
        await self._runs.record_phases(self.run_id, phases, owner=self._claim())

    async def _unwind(self, in_flight: dict[asyncio.Task[None], int]) -> None:
        """Stop the batches in flight, then settle the run for the interruption."""

        for task in in_flight:
            task.cancel()
        # Each batch records what it interrupted before its cancel completes.
        await asyncio.gather(*in_flight, return_exceptions=True)
        in_flight.clear()
        try:
            if self._interruption is Interruption.CANCELLED:
                await self._runs.finish(self.run_id, outcome="cancelled", owner=self._claim())
            elif self._interruption is Interruption.SHUTDOWN:
                await self._runs.requeue(self.run_id, owner=self._claim())
        except OwnershipLost:
            log.warning("ingestion run lock lost while stopping run_id=%s", self.run_id)
        # ABANDONED: another worker may own the run now; it recovers it.

    # -- One Document ------------------------------------------------------------

    async def _document(
        self,
        tenant_id: UUID,
        item_id: UUID,
        plan: ClassificationPlan | None,
        batch_number: int | None,
    ) -> None:
        """Start one Document when a slot is free and the provider is not paused."""

        while self._refusal is None:
            probe = await self._breaker.admit()
            async with self._documents:
                # Checked again: a refusal or a pause may come while waiting for a slot.
                if self._refusal is not None or (self._breaker.paused and not probe):
                    self._breaker.released(probe)
                    continue
                try:
                    claimed = await self._runs.claim_item(
                        self.run_id, item_id, batch_number=batch_number, owner=self._claim()
                    )
                    if claimed is None:
                        self._breaker.released(probe)
                        return
                    outcome = await self._process_item(
                        tenant_id, item_id, claimed, plan, probe=probe
                    )
                except BaseException:
                    self._breaker.released(probe)
                    raise
                if outcome is _Outcome.SERVED:
                    self._breaker.succeeded(probe)
                elif outcome is _Outcome.SILENT:
                    self._breaker.released(probe)
                return

    async def _process_item(
        self,
        tenant_id: UUID,
        item_id: UUID,
        claimed: ClaimedTask,
        plan: ClassificationPlan | None,
        *,
        probe: bool,
    ) -> _Outcome:
        """Process one claimed Document, record its outcome and say what it
        told about the model provider."""

        recorder = PhaseRecorder()
        budget = self._document_timeout(claimed.size_bytes)
        deadline = asyncio.timeout(budget)
        self._progress.track(item_id, recorder)
        try:
            async with deadline:
                with (
                    excluding_parse_waits(deadline),
                    ai_usage_scope(
                        tenant_id=tenant_id, user_id=None, purpose="document_processing"
                    ),
                ):
                    chunk_count, outcome = await self._process(tenant_id, item_id, recorder, plan)
        except asyncio.CancelledError:
            self._progress.untrack(item_id)
            if self._interruption in (None, Interruption.CANCELLED):
                await self._runs.record_item_outcome(
                    self.run_id,
                    item_id,
                    status="cancelled",
                    phases=recorder.close(),
                    owner=self._claim(),
                )
            raise
        except TimeoutError:
            self._progress.untrack(item_id)
            if not deadline.expired():
                await self._infrastructure_failure(item_id, recorder)
                raise
            log.warning(
                "document processing timed out run_id=%s document_id=%s after %.0fs",
                self.run_id,
                item_id,
                budget,
            )
            await self._fail(item_id, recorder, _timeout_message(budget), TIMEOUT)
            return _Outcome.SILENT
        except ProviderUnavailableError as exc:
            self._progress.untrack(item_id)
            await self._provider_unavailable(item_id, recorder, exc, probe=probe)
            return _Outcome.UNAVAILABLE
        except EmbeddingRejectedError as exc:
            self._progress.untrack(item_id)
            message = failure_message(exc)
            # Every other Document would be refused too: no batch starts another.
            self._refusal = self._refusal or message
            log.warning(
                "model provider refused processing run_id=%s document_id=%s: %s",
                self.run_id,
                item_id,
                exc,
            )
            await self._fail(item_id, recorder, message, PROVIDER_REFUSED)
            raise ProviderRefused(message) from None
        except _DOCUMENT_ERRORS as exc:
            self._progress.untrack(item_id)
            cause = exc.__cause__
            log.info(
                "document processing failed run_id=%s document_id=%s: %s%s",
                self.run_id,
                item_id,
                exc,
                f" (cause: {type(cause).__name__}: {cause})" if cause is not None else "",
            )
            await self._fail(item_id, recorder, failure_message(exc), _error_class(exc))
            return _Outcome.SILENT
        except OwnershipLost:
            self._progress.untrack(item_id)
            raise
        except Exception:
            self._progress.untrack(item_id)
            await self._infrastructure_failure(item_id, recorder)
            raise
        self._progress.untrack(item_id)
        await self._runs.record_item_outcome(
            self.run_id,
            item_id,
            status="succeeded",
            chunk_count=chunk_count,
            phases=recorder.close(completed=True),
            owner=self._claim(),
        )
        return outcome

    async def _process(
        self,
        tenant_id: UUID,
        item_id: UUID,
        recorder: PhaseRecorder,
        plan: ClassificationPlan | None,
    ) -> tuple[int | None, _Outcome]:
        """The Document's chunk count (none when not processed here) and whether
        the model provider served it (an expanded archive calls no model)."""
        if self._classify_only:
            # CLASSIFYING alone on the current index: no expansion, chunking or embedding.
            await self._ingestion.classify_document(
                item_id, tenant_id=tenant_id, progress=recorder, plan=plan
            )
            return None, _Outcome.SERVED
        expanded = await self._archives.expand_if_archive(
            item_id,
            tenant_id=tenant_id,
            processed_version=self._ingestion.processing_version(),
            progress=recorder,
        )
        if expanded is not None:
            # The members are this run's Documents now; the archive is done.
            await self._runs.append_items(
                self.run_id, expanded.document_ids, owner=self._claim()
            )
            return None, _Outcome.SILENT
        chunk_count = await self._ingestion.process_document(
            item_id,
            tenant_id=tenant_id,
            progress=recorder,
            plan=plan,
            read_images=self._read_images,
            reuse_analysis=self._publish,
        )
        # A publish of a Document whose index is current calls no model.
        return chunk_count, _Outcome.SILENT if chunk_count is None else _Outcome.SERVED

    async def _fail(
        self, item_id: UUID, recorder: PhaseRecorder, message: str, error_class: str
    ) -> None:
        await self._runs.record_item_outcome(
            self.run_id,
            item_id,
            status="failed",
            error=message,
            error_class=error_class,
            phases=recorder.close(),
            owner=self._claim(),
        )

    async def _provider_unavailable(
        self,
        item_id: UUID,
        recorder: PhaseRecorder,
        error: ProviderUnavailableError,
        *,
        probe: bool,
    ) -> None:
        """Queue the Document again and pause the run; fail it once it alone keeps
        meeting the unavailable provider while the provider served the others.

        A provider that served nobody since it last paused is down for every
        Document: meeting it is no Document's strike, however often it happens.
        """

        strike = not probe and self._breaker.served
        pause = self._breaker.tripped(error, probe)
        log.warning(
            "model provider unavailable (%s, %s); run paused %.0fs run_id=%s document_id=%s",
            error.provider,
            error.reason,
            pause,
            self.run_id,
            item_id,
        )
        if strike:
            self._unavailable[item_id] = self._unavailable.get(item_id, 0) + 1
        if self._unavailable.get(item_id, 0) >= PROVIDER_UNAVAILABLE_ATTEMPTS:
            await self._fail(item_id, recorder, str(error), PROVIDER_UNAVAILABLE)
            return
        await self._runs.requeue_item(self.run_id, item_id, owner=self._claim())

    async def _infrastructure_failure(self, item_id: UUID, recorder: PhaseRecorder) -> None:
        """The task stays running so the batch's retry takes it again."""

        with suppress(Exception):
            await self._runs.record_item_phases(
                self.run_id, item_id, recorder.close(), owner=self._claim()
            )
        log.exception(
            "document processing interrupted run_id=%s document_id=%s", self.run_id, item_id
        )


def _error_class(exc: BaseException) -> str:
    """The provider-neutral ``errorClass`` of a Document's own failure."""

    if isinstance(exc, (DocumentUnavailableError, DocumentNotFoundError, InvalidDocumentStateError)):
        return CONTENT_UNAVAILABLE
    if isinstance(exc, ParseLimitExceeded):
        return RESOURCE_LIMIT
    if isinstance(exc, ParserCrashed):
        return PARSER_CRASH
    if isinstance(exc, DocumentProcessingError):
        return UNSUPPORTED_FORMAT
    return INTERNAL


def _timeout_message(seconds: float) -> str:
    minutes = max(1, round(seconds / 60))
    return (
        f"Processing did not finish within its {minutes}-minute limit; the document"
        " may be too long or too slow to read."
    )


async def _wait_one(in_flight: dict[asyncio.Task[None], int]) -> None:
    done, _ = await asyncio.wait(list(in_flight), return_when=asyncio.FIRST_COMPLETED)
    for task in done:
        in_flight.pop(task, None)
        task.result()


async def _stop(task: asyncio.Task[None]) -> None:
    """Cancel a helper task and wait for it; a cancel of the caller still propagates."""
    task.cancel()
    await asyncio.wait([task])


__all__ = ["BatchRetry", "Interruption", "ProviderBreaker", "ProviderRefused", "RunExecutor"]
