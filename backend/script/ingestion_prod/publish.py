"""``publish``: publish a reviewed scope of what the script analyzed, then index it.

The scope is the documents the ledger imported and the documents their
archives expanded into, still UNPUBLISHED and analyzed (``index_status``
``analyzed``, or ``ready`` from an earlier publication), under ``--folder`` (and
its subfolders) or everywhere (``--all-processed``). A *flagged* document — its
current revision's assessment is REVIEW or REJECT and no acknowledgement covers
it — is skipped unless ``--include-flagged --note "…"``: then it is published
with that acknowledgement (``acknowledgeAssessment`` + ``assessmentNote``, stored
and audited per document as AcknowledgeAssessment), and the published documents
the index run HELD for their flags are released the same way.

Each document is published through ``KnowledgeItemService.publish`` as the acting
member (one audited PublishItem each) with ``index_lane="bulk"``: in the same
transaction it joins an open publish run of trigger BULK, so this process's bulk
lane indexes it (contextualization, embedding, Qdrant points) with the profile's
models while the publishing goes on. The command waits until the index runs
finish (``--no-index``: publish only; the next ``publish`` runs them). Ctrl-C
stops between documents and gives the running documents back to their runs.
Before publishing, published documents an earlier publish left unindexed (their
run cancelled, or dead with its lane) get a bulk run again (:func:`stranded`,
:func:`reindex`); those whose indexing failed become ``failed`` in the ledger
(``retry`` + ``process``).
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy import or_, select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import (
    DocumentProfile,
    IngestionRun,
    IngestionRunItem,
    Item,
    ItemRevision,
    ItemUpload,
)
from bomesh.errors import FailedPrecondition
from bomesh.runtime import AppRuntime
from bomesh.services.ingestion.run_engine import ACTIVE_RUN_STATUSES, BULK_TRIGGER
from bomesh.services.ingestion.runs import MAX_SELECTED_ITEMS, IngestionRuns
from bomesh.services.ingestion.worker import run_lane
from bomesh.services.knowledge_items.items import KnowledgeItemService
from bomesh.services.taxonomy.assessment import needs_acknowledgement
from config import RunLane
from script.ingestion_prod.console import Console, duration
from script.ingestion_prod.ledger import IN_WORKSPACE, Ledger, Outcome
from script.ingestion_prod.processing import PauseWatch, RunState, run_states
from script.ingestion_prod.workspace import Target

log = logging.getLogger(__name__)
_CHUNK = 1000
#: Index states of an unpublished document ``publish`` takes: analyzed, or indexed before.
PUBLISHABLE = ("analyzed", "ready")
#: The gate's reason when a document needs an acknowledgement (``api_design.md``).
REVIEW_REQUIRED = "ASSESSMENT_REVIEW_REQUIRED"


@dataclass(frozen=True, slots=True)
class Candidate:
    item_id: UUID
    name: str
    folder: str
    #: Its current revision's assessment needs an acknowledgement to publish.
    flagged: bool = False
    verdict: str | None = None
    flags: tuple[str, ...] = ()
    #: Already published but HELD by its index run (flagged): released with an acknowledgement.
    held: bool = False


@dataclass(frozen=True, slots=True)
class Scope:
    #: What ``publish`` publishes (or releases), in folder and name order.
    publish: list[Candidate]
    #: Flagged documents left out (no ``--include-flagged``).
    skipped: list[Candidate]

    @property
    def acknowledged(self) -> int:
        return sum(candidate.flagged for candidate in self.publish)


def folder_scope(target: Target, folder: str | None) -> dict[UUID, str]:
    """Folder id → its path, for ``folder`` and its subfolders (every folder when ``None``)."""
    if folder is None:
        return {item_id: path for path, item_id in target.folders.items()}
    folder = folder.strip("/")
    if folder not in target.folders:
        raise LookupError(f"folder {folder!r} does not exist in the collection")
    return {
        item_id: path
        for path, item_id in target.folders.items()
        if path == folder or path.startswith(f"{folder}/") or folder == ""
    }


async def candidates(
    runtime: AppRuntime, target: Target, ledger: Ledger, *, folder: str | None, include_flagged: bool
) -> Scope:
    """The scope's unpublished, analyzed documents (and its HELD published ones), split into
    what is published and the flagged ones left out without ``include_flagged``."""
    imported = [UUID(item) for item in ledger.by_item()]
    scope = folder_scope(target, folder)
    found: list[Candidate] = []
    for start in range(0, len(imported), _CHUNK):
        ids = imported[start : start + _CHUNK]
        async with transaction_scope(runtime.sessions()) as session:
            rows = (
                await session.execute(
                    select(
                        Item.id,
                        Item.item_name,
                        Item.parent_item_id,
                        Item.is_published,
                        ItemRevision.revision_number,
                        DocumentProfile,
                    )
                    .outerjoin(ItemUpload, ItemUpload.item_id == Item.id)
                    .outerjoin(ItemRevision, ItemRevision.id == Item.current_revision_id)
                    .outerjoin(DocumentProfile, DocumentProfile.item_id == Item.id)
                    .where(
                        Item.tenant_id == target.workspace_id,
                        or_(Item.id.in_(ids), ItemUpload.archive_item_id.in_(ids)),
                        Item.item_kind == "document",
                        Item.deleted_at.is_(None),
                        or_(
                            Item.is_published.is_(False) & Item.index_status.in_(PUBLISHABLE),
                            Item.is_published.is_(True) & (Item.index_status == "held"),
                        ),
                        Item.parent_item_id.in_(list(scope)),
                    )
                )
            ).all()
        for item_id, name, parent, published, revision, profile in rows:
            current = profile is not None and profile.assessment_revision == revision
            found.append(
                Candidate(
                    item_id,
                    name,
                    scope[parent],
                    flagged=bool(published) or needs_acknowledgement(profile, revision),
                    verdict=profile.assessment_verdict if current else None,
                    flags=tuple(profile.assessment_flags or ()) if current else (),
                    held=bool(published),
                )
            )
    found.sort(key=lambda candidate: (candidate.folder, candidate.name))
    if include_flagged:
        return Scope(found, [])
    return Scope(
        [candidate for candidate in found if not candidate.flagged],
        [candidate for candidate in found if candidate.flagged],
    )


@dataclass
class PublishProgress:
    total: int
    published: int = 0
    acknowledged: int = 0
    #: Flagged since the listing (the gate refused it without an acknowledgement).
    skipped: list[Candidate] = field(default_factory=list)
    failures: list[tuple[Candidate, str]] = field(default_factory=list)

    def line(self) -> str:
        done = self.published + len(self.skipped) + len(self.failures)
        return f"publish {done}/{self.total} (acknowledged {self.acknowledged}, failed {len(self.failures)})"


async def publish(
    runtime: AppRuntime,
    target: Target,
    ledger: Ledger,
    scope: list[Candidate],
    *,
    note: str | None = None,
    index_lane: RunLane = "bulk",
    stop: asyncio.Event | None = None,
    progress: PublishProgress | None = None,
) -> PublishProgress:
    """Publish ``scope`` one document at a time — a flagged one with ``note`` as its
    acknowledgement — each recorded in the ledger as soon as it is published (a kill
    between the two is caught by :func:`settle_published`). Stops between documents on ``stop``."""
    if any(candidate.flagged for candidate in scope) and not (note and note.strip()):
        raise ValueError("publishing flagged documents needs an acknowledgement note")
    items = KnowledgeItemService.from_runtime(runtime)
    progress = progress or PublishProgress(len(scope))
    for candidate in scope:
        if stop is not None and stop.is_set():
            break
        ctx = target.context(runtime)
        acknowledged = note if candidate.flagged else None
        try:
            await items.publish(
                ctx,
                target.workspace_id,
                candidate.item_id,
                etag=None,
                acknowledge_assessment=acknowledged is not None,
                assessment_note=acknowledged,
                index_lane=index_lane,
            )
        except FailedPrecondition as error:
            if error.reason == REVIEW_REQUIRED and acknowledged is None:
                log.info("publish skipped item=%s: assessment needs review", candidate.item_id)
                progress.skipped.append(candidate)
            else:
                log.warning("publish failed item=%s error=%s", candidate.item_id, error)
                progress.failures.append((candidate, f"{type(error).__name__}: {error}"))
        except Exception as error:  # noqa: BLE001 - reported per document
            log.warning("publish failed item=%s error=%s", candidate.item_id, error)
            progress.failures.append((candidate, f"{type(error).__name__}: {error}"))
        else:
            ledger.mark_published(str(candidate.item_id), note=acknowledged)
            progress.published += 1
            progress.acknowledged += acknowledged is not None
            log.info(
                "published item=%s folder=%s acknowledged=%s", candidate.item_id, candidate.folder, bool(acknowledged)
            )
    return progress


async def settle_published(runtime: AppRuntime, target: Target, ledger: Ledger) -> int:
    """Record in the ledger the imported documents the database shows published but the
    ledger does not (a publish killed between PublishItem and its mark); how many."""
    unmarked = [
        UUID(doc.item_id)
        for doc in ledger.documents(IN_WORKSPACE)
        if doc.item_id is not None and doc.published_at is None
    ]
    settled = 0
    for start in range(0, len(unmarked), _CHUNK):
        async with transaction_scope(runtime.sessions()) as session:
            published = await session.scalars(
                select(Item.id).where(
                    Item.tenant_id == target.workspace_id,
                    Item.id.in_(unmarked[start : start + _CHUNK]),
                    Item.is_published.is_(True),
                )
            )
            for item_id in published:
                ledger.mark_published(str(item_id))
                settled += 1
    return settled


async def open_index_runs(runtime: AppRuntime, workspace_id: UUID, ledger: Ledger) -> list[str]:
    """The workspace's bulk runs still queued or running that are not this script's analysis
    cohorts: the publish runs and the runs :func:`reindex` created, oldest first."""
    cohorts = [UUID(row["run_id"]) for row in ledger.runs()]
    async with transaction_scope(runtime.sessions()) as session:
        return [
            str(run_id)
            for run_id in await session.scalars(
                select(IngestionRun.id)
                .where(
                    IngestionRun.tenant_id == workspace_id,
                    IngestionRun.trigger_type == BULK_TRIGGER,
                    IngestionRun.status.in_(ACTIVE_RUN_STATUSES),
                    IngestionRun.id.not_in(cohorts),
                )
                .order_by(IngestionRun.created_at)
            )
        ]


async def stranded(runtime: AppRuntime, target: Target, ledger: Ledger) -> tuple[list[UUID], dict[str, Outcome]]:
    """Published documents of the ledger (archive members included) no open run indexes:
    never indexed (their publish run died with its lane or was cancelled: ``pending`` or
    ``analyzed``) → to index again; ``failed`` → their last task's outcome for the ledger."""
    published = [UUID(doc.item_id) for doc in ledger.documents(IN_WORKSPACE) if doc.item_id and doc.published_at]
    rerun: list[UUID] = []
    failed: dict[str, Outcome] = {}
    for start in range(0, len(published), _CHUNK):
        ids = published[start : start + _CHUNK]
        running = (
            select(IngestionRunItem.item_id)
            .join(IngestionRun, IngestionRun.id == IngestionRunItem.run_id)
            .where(IngestionRun.status.in_(ACTIVE_RUN_STATUSES), IngestionRunItem.item_id == Item.id)
        )
        async with transaction_scope(runtime.sessions()) as session:
            rows = (
                await session.execute(
                    select(Item.id, Item.index_status)
                    .outerjoin(ItemUpload, ItemUpload.item_id == Item.id)
                    .where(
                        Item.tenant_id == target.workspace_id,
                        or_(Item.id.in_(ids), ItemUpload.archive_item_id.in_(ids)),
                        Item.item_kind == "document",
                        Item.deleted_at.is_(None),
                        Item.is_published.is_(True),
                        Item.index_status.in_(("pending", "analyzed", "failed")),
                        ~running.exists(),
                    )
                )
            ).all()
            failures = [item_id for item_id, status in rows if status == "failed"]
            last = (
                await session.execute(
                    select(IngestionRunItem.item_id, IngestionRunItem.error_class, IngestionRunItem.error)
                    .where(IngestionRunItem.item_id.in_(failures), IngestionRunItem.status == "failed")
                    .order_by(IngestionRunItem.item_id, IngestionRunItem.finished_at.desc().nulls_last())
                    .distinct(IngestionRunItem.item_id)
                )
            ).all()
        rerun += [item_id for item_id, status in rows if status != "failed"]
        known = {
            str(item_id): Outcome(
                "failed", error_class, error.get("message") if isinstance(error, dict) else None
            )
            for item_id, error_class, error in last
        }
        failed.update({str(item_id): known.get(str(item_id), Outcome("failed")) for item_id in failures})
    return rerun, failed


async def reindex(runtime: AppRuntime, target: Target, item_ids: list[UUID], *, read_images: bool) -> list[str]:
    """Bulk runs (≤ 1000 items each) over published documents: each analyzes (reused) and indexes."""
    runs = IngestionRuns.from_runtime(runtime)
    created = []
    for start in range(0, len(item_ids), MAX_SELECTED_ITEMS):
        record = await runs.create_bulk(
            target.context(runtime),
            target.workspace_id,
            item_ids[start : start + MAX_SELECTED_ITEMS],
            read_images=read_images,
        )
        created.append(str(record.run_id))
    return created


@dataclass
class IndexSummary:
    runs: int = 0
    #: Task status → tasks of the publish runs this command saw (archive members included).
    tasks: Counter[str] = field(default_factory=Counter)
    task_errors: Counter[str] = field(default_factory=Counter)
    #: ``index_status`` of their documents at the end: ready, held, failed, …
    states: Counter[str] = field(default_factory=Counter)
    interrupted: bool = False


class Indexer:
    """Runs this process's bulk lane until the workspace's index runs (publish runs and
    :func:`reindex` runs) finish."""

    def __init__(
        self, runtime: AppRuntime, target: Target, ledger: Ledger, console: Console, *, poll_seconds: float
    ) -> None:
        self._runtime = runtime
        self._target = target
        self._ledger = ledger
        self._console = console
        self._poll = poll_seconds
        self._seen: dict[str, RunState] = {}
        self.pauses = PauseWatch()

    async def run(
        self,
        stop: asyncio.Event,
        *,
        publishing: asyncio.Event | None = None,
        status: Callable[[], str] | None = None,
        lane: bool = True,
    ) -> IndexSummary:
        """Index until no publish run is open and ``publishing`` is clear (or ``stop``);
        ``status`` prefixes the progress line. ``lane=False``: another bulk lane executes."""
        summary = IndexSummary()
        logging.getLogger("bomesh.services.ingestion").addHandler(self.pauses)
        lane_stop = asyncio.Event()
        lane_task = asyncio.create_task(run_lane(self._runtime, lane="bulk", stop=lane_stop)) if lane else None
        started = time.monotonic()
        try:
            while not stop.is_set():
                if lane_task is not None and lane_task.done():
                    lane_task.result()  # surfaces the lane's crash
                    raise RuntimeError("the bulk lane stopped unexpectedly")
                open_runs = await self.poll()
                if not open_runs and not (publishing is not None and publishing.is_set()):
                    break
                self._console.progress(self._line(started, len(open_runs), status))
                try:
                    await asyncio.wait_for(stop.wait(), timeout=self._poll)
                except TimeoutError:
                    pass
        finally:
            summary.interrupted = stop.is_set()
            lane_stop.set()
            if lane_task is not None:
                await asyncio.gather(lane_task, return_exceptions=True)
            logging.getLogger("bomesh.services.ingestion").removeHandler(self.pauses)
            await self.poll()
        summary.runs = len(self._seen)
        items: list[UUID] = []
        for state in self._seen.values():
            for item_id, task in state.tasks.items():
                summary.tasks[task.status] += 1
                if task.status == "failed":
                    summary.task_errors[task.error_class or "unknown"] += 1
                items.append(UUID(item_id))
        for start in range(0, len(items), _CHUNK):
            async with transaction_scope(self._runtime.sessions()) as session:
                rows = await session.execute(
                    select(Item.index_status).where(Item.id.in_(items[start : start + _CHUNK]))
                )
                summary.states.update(index_status or "unknown" for (index_status,) in rows)
        return summary

    async def poll(self) -> list[str]:
        """Follow the open index runs (and those seen open before); record the ledger
        documents' index outcomes of finished runs; the runs still open."""
        open_runs = await open_index_runs(self._runtime, self._target.workspace_id, self._ledger)
        following = [run for run, state in self._seen.items() if not state.finished]
        states = await run_states(self._runtime, list(dict.fromkeys([*following, *open_runs])))
        for run_id, state in states.items():
            self._seen[run_id] = state
            if state.finished and (failed := self._ledger.record_index_outcomes(state.tasks)):
                log.info("index run %s: %d documents failed", run_id, failed)
        return [run for run, state in self._seen.items() if not state.finished]

    def _line(self, started: float, runs: int, status: Callable[[], str] | None) -> str:
        tasks = Counter(task.status for state in self._seen.values() for task in state.tasks.values())
        done = tasks["succeeded"] + tasks["failed"] + tasks["cancelled"]
        total = sum(tasks.values())
        elapsed = time.monotonic() - started
        rate = done / elapsed * 60 if elapsed > 0 else 0.0
        eta = (total - done) / (done / elapsed) if done else None
        return (
            (f"{status()} · " if status else "")
            + f"index {done}/{total} · failed {tasks['failed']} · in flight {tasks['queued'] + tasks['running']}"
            f" ({runs} runs) · {rate:.1f}/min · ETA {duration(eta)} · {self.pauses.describe()}"
        )


__all__ = [
    "PUBLISHABLE",
    "Candidate",
    "IndexSummary",
    "Indexer",
    "PublishProgress",
    "Scope",
    "candidates",
    "folder_scope",
    "open_index_runs",
    "publish",
    "reindex",
    "settle_published",
    "stranded",
]
