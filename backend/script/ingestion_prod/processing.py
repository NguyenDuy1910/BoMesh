"""``process``: cohort runs of trigger BULK, executed by this process's bulk lane.

Imported documents are analyzed in explicit-item runs (``IngestionRuns.create_bulk``,
at most 1000 items) while the queued and running documents of the open
cohorts stay under ``max_in_flight``. The documents are unpublished, so a run
only ANALYZES them (parse, chunks, metadata, facets and the value assessment —
one classification call each; no contextualization, no embedding, no Qdrant
write): indexing starts when ``publish`` publishes them. The runs are executed
in this process by ``run_lane(lane="bulk")`` with the profile's models: the
default lane (the docker worker) never claims them. Each document's task
outcome, error class and assessment (verdict, flags, reasons) land in the
ledger. Ctrl-C stops the lane — running documents are queued again — and the
next start picks the open runs up again.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from uuid import UUID, uuid5

from sqlalchemy import select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import IngestionRun, IngestionRunItem, Item
from bomesh.errors import FailedPrecondition
from bomesh.runtime import AppRuntime
from bomesh.services.ingestion.run_engine import ACTIVE_RUN_STATUSES, BULK_TRIGGER
from bomesh.services.ingestion.runs import IngestionRuns
from bomesh.services.ingestion.worker import run_lane
from script.ingestion_prod.console import Console, duration
from script.ingestion_prod.ledger import (
    ANALYZED,
    FAILED,
    IMPORT_FAILED,
    IMPORTED,
    NOT_SELECTED,
    PLANNED,
    QUEUED,
    Ledger,
    Outcome,
)
from script.ingestion_prod.profile import Profile
from script.ingestion_prod.review import sync_assessments
from script.ingestion_prod.workspace import Target

log = logging.getLogger(__name__)

#: A bulk run publishing appended documents to for indexing (``KnowledgeItemService.publish``
#: with ``index_lane="bulk"``), as opposed to a cohort run this script created.
PUBLISH_RUN = IngestionRun.configuration.contains({"publish": True})

#: The executor's log line when a provider pauses a run (``executor.py``).
PAUSE_MARK = "run paused"
#: Consecutive cohort creations that may fail before the command gives up.
MAX_CREATE_FAILURES = 3
_CHUNK = 1000


def next_cohort_size(
    *,
    in_flight: int,
    pending: int,
    cohort_size: int,
    max_in_flight: int,
    more_coming: bool,
) -> int:
    """How many pending documents the next cohort takes now (0: wait).

    Never more than ``cohort_size``, nor than keeps the queued and running
    documents within ``max_in_flight``. While the import still adds documents,
    a cohort waits until it is at least a quarter of the room — unless nothing
    runs, so processing starts as soon as anything is imported.
    """
    room = min(cohort_size, max_in_flight - in_flight, pending)
    if room <= 0:
        return 0
    if more_coming and in_flight > 0 and room < max(1, min(cohort_size, max_in_flight) // 4):
        return 0
    return room


def cohort_request_id(workspace_id: UUID, cohort: int, item_ids: Sequence[UUID]) -> UUID:
    """The ``requestId`` of a cohort run: creating the same cohort again (a retry after
    the run was committed but its answer or the ledger write was lost) replays the run
    instead of starting a second one over the same documents."""
    members = ",".join(sorted(str(item) for item in item_ids))
    return uuid5(workspace_id, f"bulk-cohort:{cohort}:{members}")


class PauseWatch(logging.Handler):
    """Counts the provider pauses the executor logs (this process's lane only)."""

    def __init__(self) -> None:
        super().__init__(level=logging.WARNING)
        self.count = 0
        self.last: float | None = None

    def emit(self, record: logging.LogRecord) -> None:
        if PAUSE_MARK in record.getMessage():
            self.count += 1
            self.last = time.monotonic()

    def describe(self) -> str:
        if not self.count:
            return "pauses 0"
        assert self.last is not None
        return f"pauses {self.count} (last {duration(time.monotonic() - self.last)} ago)"


@dataclass
class RunState:
    status: str
    finished: bool
    #: Item id → its task.
    tasks: dict[str, Outcome] = field(default_factory=dict)

    @property
    def in_flight(self) -> int:
        return sum(1 for task in self.tasks.values() if task.status in ("queued", "running"))


async def run_states(runtime: AppRuntime, run_ids: Sequence[str]) -> dict[str, RunState]:
    """Status and tasks of ``run_ids`` (all their tasks, archive members included)."""
    if not run_ids:
        return {}
    ids = [UUID(run_id) for run_id in run_ids]
    async with transaction_scope(runtime.sessions()) as session:
        runs = (
            await session.execute(
                select(IngestionRun.id, IngestionRun.status, IngestionRun.finished_at).where(
                    IngestionRun.id.in_(ids)
                )
            )
        ).all()
        tasks = (
            await session.execute(
                select(
                    IngestionRunItem.run_id,
                    IngestionRunItem.item_id,
                    IngestionRunItem.status,
                    IngestionRunItem.error_class,
                    IngestionRunItem.error,
                ).where(IngestionRunItem.run_id.in_(ids))
            )
        ).all()
    states = {
        str(run_id): RunState(status, finished_at is not None) for run_id, status, finished_at in runs
    }
    for run_id, item_id, status, error_class, error in tasks:
        state = states.get(str(run_id))
        if state is not None:
            message = error.get("message") if isinstance(error, dict) else None
            state.tasks[str(item_id)] = Outcome(status, error_class, message)
    return states


async def reconcile(runtime: AppRuntime, ledger: Ledger) -> dict[str, int]:
    """Bring the ledger in line with the database before processing.

    A document whose Item is gone is planned again (the next import recreates
    it); one the database shows in an open cohort run the ledger did not record
    (a crash between creating the run and writing the ledger) is adopted.
    """
    documents = [doc for doc in ledger.documents((IMPORTED, QUEUED)) if doc.item_id]
    changed = {"replanned": 0, "adopted": 0}
    for start in range(0, len(documents), _CHUNK):
        chunk = documents[start : start + _CHUNK]
        ids = [UUID(doc.item_id) for doc in chunk if doc.item_id]
        async with transaction_scope(runtime.sessions()) as session:
            live = set(
                await session.scalars(
                    select(Item.id).where(Item.id.in_(ids), Item.deleted_at.is_(None))
                )
            )
            runs = (
                await session.execute(
                    select(IngestionRunItem.item_id, IngestionRun.id)
                    .join(IngestionRun, IngestionRun.id == IngestionRunItem.run_id)
                    .where(
                        IngestionRunItem.item_id.in_(ids),
                        IngestionRun.trigger_type == BULK_TRIGGER,
                        IngestionRun.status.in_(ACTIVE_RUN_STATUSES),
                        ~PUBLISH_RUN,
                    )
                    .order_by(IngestionRun.created_at)
                )
            ).all()
        open_run = {str(item_id): str(run_id) for item_id, run_id in runs}
        for doc in chunk:
            assert doc.item_id is not None
            if UUID(doc.item_id) not in live:
                ledger.replan(doc.sha256)
                changed["replanned"] += 1
            elif doc.state == IMPORTED and doc.item_id in open_run:
                ledger.adopt(doc.item_id, open_run[doc.item_id])
                changed["adopted"] += 1
    return changed


@dataclass
class ProcessSummary:
    cohorts: int = 0
    analyzed: int = 0
    failed: int = 0
    not_selected: int = 0
    #: Analyzed documents by assessment verdict (ledger copy; ``None`` = no assessment).
    verdicts: dict[str | None, int] = field(default_factory=dict)
    interrupted: bool = False


class Processor:
    def __init__(
        self,
        runtime: AppRuntime,
        target: Target,
        ledger: Ledger,
        profile: Profile,
        console: Console,
    ) -> None:
        self._runtime = runtime
        self._target = target
        self._ledger = ledger
        self._profile = profile
        self._console = console
        self._runs = IngestionRuns.from_runtime(runtime)
        self.pauses = PauseWatch()

    async def run(
        self,
        stop: asyncio.Event,
        *,
        importing: asyncio.Event | None = None,
        lane: bool = True,
    ) -> ProcessSummary:
        """Analyze until nothing is left (or ``stop``); ``importing`` is set while the
        import still adds documents. ``lane=False`` leaves execution to another bulk-lane
        process (tests drive the lane themselves)."""
        settings = self._profile.processing
        summary = ProcessSummary()
        changes = await reconcile(self._runtime, self._ledger)
        if any(changes.values()):
            self._console.say(
                f"ledger reconciled: {changes['adopted']} adopted from open runs, "
                f"{changes['replanned']} gone from the workspace (planned again)"
            )
        logging.getLogger("bomesh.services.ingestion").addHandler(self.pauses)
        lane_stop = asyncio.Event()
        lane_task = asyncio.create_task(run_lane(self._runtime, lane="bulk", stop=lane_stop)) if lane else None
        started = time.monotonic()
        done_at_start = self._ledger.count(ANALYZED, FAILED, NOT_SELECTED)
        failures = 0
        try:
            while not stop.is_set():
                if lane_task is not None and lane_task.done():
                    lane_task.result()  # surfaces the lane's crash
                    raise RuntimeError("the bulk lane stopped unexpectedly")
                in_flight, open_runs = await self.poll()
                more = importing is not None and importing.is_set()
                pending = self._ledger.count(IMPORTED)
                size = next_cohort_size(
                    in_flight=in_flight,
                    pending=pending,
                    cohort_size=settings.cohort_size,
                    max_in_flight=settings.max_in_flight,
                    more_coming=more,
                )
                if size:
                    try:
                        await self._cohort(size)
                    except FailedPrecondition:
                        raise
                    except Exception:
                        failures += 1
                        log.exception("cohort run could not be created")
                        if failures >= MAX_CREATE_FAILURES:
                            raise
                    else:
                        failures = 0
                        summary.cohorts += 1
                        continue
                if not more and not open_runs and not self._ledger.count(IMPORTED):
                    break
                self._console.progress(self._line(started, done_at_start, in_flight, len(open_runs), more))
                try:
                    await asyncio.wait_for(stop.wait(), timeout=settings.poll_seconds)
                except TimeoutError:
                    pass
        finally:
            summary.interrupted = stop.is_set()
            lane_stop.set()
            if lane_task is not None:
                await asyncio.gather(lane_task, return_exceptions=True)
            logging.getLogger("bomesh.services.ingestion").removeHandler(self.pauses)
            await self.poll()
        summary.analyzed = self._ledger.count(ANALYZED)
        summary.failed = self._ledger.count(FAILED)
        summary.not_selected = self._ledger.count(NOT_SELECTED)
        summary.verdicts = dict(self._ledger.group_counts("verdict", where=f"state = '{ANALYZED}'"))
        return summary

    async def poll(self) -> tuple[int, list[str]]:
        """Record the open runs' outcomes and the analyzed documents' assessments; the
        documents queued or running and the runs still open."""
        open_runs = self._ledger.open_runs()
        states = await run_states(self._runtime, open_runs)
        in_flight = 0
        still_open = []
        for run_id in open_runs:
            state = states.get(run_id)
            if state is None:
                # The run is not in this database (it was reset): its documents wait again.
                queued = [doc.item_id for doc in self._ledger.documents((QUEUED,)) if doc.run_id == run_id]
                self._ledger.record_outcomes(
                    run_id,
                    {item: Outcome("cancelled") for item in queued if item},
                    run_status="missing",
                    finished=True,
                )
                continue
            outcomes = dict(state.tasks)
            changed = self._ledger.record_outcomes(
                run_id, outcomes, run_status=state.status, finished=state.finished
            )
            if changed:
                log.info("run %s outcomes %s", run_id, dict(changed))
            if not state.finished:
                in_flight += state.in_flight
                still_open.append(run_id)
        await sync_assessments(self._runtime, self._ledger)
        return in_flight, still_open

    async def _cohort(self, size: int) -> None:
        documents = self._ledger.documents((IMPORTED,), limit=size)
        item_ids = [UUID(doc.item_id) for doc in documents if doc.item_id]
        ctx = self._target.context(self._runtime)
        record = await self._runs.create_bulk(
            ctx,
            self._target.workspace_id,
            item_ids,
            read_images=self._profile.processing.read_images,
            request_id=cohort_request_id(self._target.workspace_id, self._ledger.next_cohort(), item_ids),
        )
        run_id = str(record.run_id)
        cohort = self._ledger.record_run(run_id, [str(item) for item in item_ids])
        self._console.say(
            f"cohort {cohort}: run {run_id} with {len(item_ids)} documents "
            f"({record.counts.total} tasks)"
        )

    def _line(self, started: float, done_at_start: int, in_flight: int, runs: int, importing: bool) -> str:
        done = self._ledger.count(ANALYZED, FAILED, NOT_SELECTED)
        failed = self._ledger.count(FAILED)
        remaining = self._ledger.count(IMPORTED, QUEUED) + (
            self._ledger.count(PLANNED, IMPORT_FAILED) if importing else 0
        )
        elapsed = time.monotonic() - started
        finished_now = done - done_at_start
        rate = finished_now / elapsed * 60 if elapsed > 0 else 0.0
        eta = remaining / (finished_now / elapsed) if finished_now else None
        verdicts = dict(self._ledger.group_counts("verdict", where=f"state = '{ANALYZED}'"))
        return (
            f"analyze {done}/{done + remaining} · failed {failed}"
            f" · flagged {verdicts.get('review', 0) + verdicts.get('reject', 0)}"
            f" · in flight {in_flight} ({runs} runs)"
            f" · {rate:.1f}/min · ETA {duration(eta)} · {self.pauses.describe()}"
            + (" · importing" if importing else "")
        )


__all__ = [
    "PUBLISH_RUN",
    "PauseWatch",
    "ProcessSummary",
    "Processor",
    "next_cohort_size",
    "reconcile",
    "run_states",
]
