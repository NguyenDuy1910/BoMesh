"""The ingestion worker on real PostgreSQL: claiming, recovering, stopping, schedules.

A fake processing core stands in for ``ItemIngestionService``; the worker's
advisory locks live on their own connections, as in production.
"""

from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from io import BytesIO
from typing import Any
from uuid import UUID, uuid4

import docx
import pytest
from sqlalchemy import func, select, text, update

from bomesh.db.models import (
    IngestionRun,
    IngestionSource,
    IngestionSync,
    IntegrationConnection,
    Item,
    ItemIndexState,
    ItemRevision,
    Tenant,
)
from bomesh.document_index import EmbeddingRejectedError
from bomesh.errors import StatusCode
from bomesh.iam.authorizer import Authorizer, Principal
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.runtime import AppRuntime
from bomesh.services import DocumentProcessingError, analysis_version
from bomesh.services.ingestion.executor import BatchRetry, _error_class
from bomesh.services.knowledge_items.original_parser import ParseLimitExceeded, ParserCrashed
from bomesh.services.ingestion.run_engine import (
    IngestionRunService,
    LockClaim,
    OwnershipLost,
    RunSelection,
    run_lock_key,
)
from bomesh.services.ingestion.runs import IngestionRuns
from bomesh.services.ingestion.worker import IngestionWorker, run_lane
from bomesh.services.kernel.context import RequestContext
from bomesh.services.knowledge_items.item_store import ItemService, item_content_key
from bomesh.services.knowledge_items.items import KnowledgeItemService
from bomesh.services.previews.manifest import representation_key
from bomesh.storage.keys import COVER, content_key, derived_key, new_content_id
from bomesh.services.previews.engine import PREVIEW_CHANNEL, PreviewEngine, preview_request
from config import IngestionWorkerConfig, RunLane
from harness import TEST_DATABASE_URL, Fakes, Sessions, World, build_runtime, harness_config
from runs_support import document, held_lock, task_items

pytestmark = pytest.mark.asyncio


class _Ingestion:
    """The processing core: marks each Document processing, then succeeds.

    Calls from ``block_from`` on wait for ``gate``; call ``refuse_call`` is
    refused by the model provider. A ``stubborn`` core ignores a cancel and
    finishes its document anyway once ``gate`` opens: a stale executor that
    would like to write. Call ``hang_call`` never finishes on its own; call
    ``unavailable_call`` (every call from ``unavailable_from`` on) meets a
    provider that cannot serve anyone (asking to wait ``retry_after``); calls
    in ``unreadable_calls`` fail for their content. Each call takes ``hold``
    seconds.
    """

    def __init__(
        self,
        sessions: Sessions,
        *,
        block_from: int | None = None,
        refuse_call: int | None = None,
        stubborn: bool = False,
        hang_call: int | None = None,
        unavailable_call: int | None = None,
        unavailable_from: int | None = None,
        unreadable_calls: frozenset[int] = frozenset(),
        retry_after: float = 0.4,
        hold: float = 0.01,
    ) -> None:
        self._sessions = sessions
        self._block_from = block_from
        self._refuse_call = refuse_call
        self._stubborn = stubborn
        self._hang_call = hang_call
        self._unavailable_call = unavailable_call
        self._unavailable_from = unavailable_from
        self._unreadable_calls = unreadable_calls
        self._retry_after = retry_after
        self._hold = hold
        self.gate = asyncio.Event()
        self.calls: list[UUID] = []
        self.started: list[float] = []
        self.unavailable_at: float | None = None
        self.blocked = asyncio.Event()
        self.cancelled = asyncio.Event()
        self.finished: list[UUID] = []
        self.classification_plans = 0
        self.classified: list[UUID] = []
        self.read_images: list[bool] = []
        self.in_flight = 0
        self.most_in_flight = 0

    def processing_version(self) -> str:
        return "test-version"

    async def classification_plan(self, tenant_id: UUID, classification: Any) -> Any:
        self.classification_plans += 1
        return None

    async def classify_document(
        self, document_id: UUID, *, tenant_id: UUID, progress: Any = None, plan: Any = None
    ) -> None:
        self.classified.append(document_id)

    async def process_document(
        self,
        document_id: UUID,
        *,
        tenant_id: UUID,
        progress: Any,
        plan: Any = None,
        read_images: bool = False,
        reuse_analysis: bool = False,
    ) -> int:
        call = len(self.calls)
        self.calls.append(document_id)
        self.started.append(asyncio.get_running_loop().time())
        self.read_images.append(read_images)
        self.in_flight += 1
        self.most_in_flight = max(self.most_in_flight, self.in_flight)
        try:
            async with self._sessions.begin() as session:
                await ItemService(session).mark_index_processing(document_id)
            progress("parsing", 0, 1)
            if call == self._refuse_call:
                raise EmbeddingRejectedError(402, "no credit left")
            if call in self._unreadable_calls:
                raise DocumentProcessingError("The file could not be read.")
            if call == self._unavailable_call or (
                self._unavailable_from is not None and call >= self._unavailable_from
            ):
                self.unavailable_at = asyncio.get_running_loop().time()
                raise ProviderUnavailableError("openrouter", "quota", retry_after=self._retry_after)
            if call == self._hang_call:
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    self.cancelled.set()
                    raise
            if self._block_from is not None and call >= self._block_from:
                self.blocked.set()
                try:
                    await self.gate.wait()
                except asyncio.CancelledError:
                    self.cancelled.set()
                    if not self._stubborn:
                        raise
                    await self.gate.wait()
            await asyncio.sleep(self._hold)
            self.finished.append(document_id)
            return 2
        finally:
            self.in_flight -= 1


class _Archives:
    async def expand_if_archive(self, document_id: UUID, **_: Any) -> None:
        return None


def _worker(
    runtime: AppRuntime,
    ingestion: _Ingestion,
    *,
    max_concurrent_runs: int = 2,
    max_concurrent_documents: int = 4,
    document_timeout_seconds: float = 900.0,
    previews: PreviewEngine | None = None,
    lane: RunLane = "default",
    stop_when_idle: bool = False,
) -> IngestionWorker:
    return IngestionWorker(
        sessions=runtime.sessions(),
        runs=runtime.ingestion_run_service(),
        ingestion=ingestion,  # type: ignore[arg-type]
        archives=_Archives(),  # type: ignore[arg-type]
        syncs=runtime.source_sync_service(),
        config=_worker_config(
            max_concurrent_runs=max_concurrent_runs,
            max_concurrent_documents=max_concurrent_documents,
            document_timeout_seconds=document_timeout_seconds,
        ),
        retry=BatchRetry(initial_seconds=0.01, maximum_seconds=0.01),
        status_poll_seconds=0.05,
        previews=previews,
        lane=lane,
        stop_when_idle=stop_when_idle,
    )


def _worker_config(**limits: Any) -> IngestionWorkerConfig:
    return IngestionWorkerConfig(
        poll_seconds=0.05,
        graceful_shutdown_seconds=5,
        lock_database_url=TEST_DATABASE_URL,
        **limits,
    )


async def _queue(
    runtime: AppRuntime,
    workspace: Tenant,
    item_ids: list[UUID],
    *,
    read_images: bool = False,
    trigger: str = "manual",
) -> UUID:
    """A QUEUED run over ``item_ids``: what CreateIngestionRun leaves for the workers."""
    engine = runtime.ingestion_run_service()
    async with runtime.sessions().begin() as session:
        run = await engine.snapshot(
            session,
            workspace_id=workspace.id,
            selection=RunSelection(items=tuple(item_ids)),
            collections=None,
            trigger=trigger,
            created_by_user_id=None,
            read_images=read_images,
        )
        run_id = run.id
    assert run.item_count == len(item_ids)
    return run_id


async def _documents(sessions: Sessions, world: World, count: int) -> tuple[Tenant, list[UUID]]:
    workspace = await world.make_workspace(await world.make_user())
    handbook = await world.make_collection(workspace, item_name="Handbook")
    return workspace, [(await document(sessions, handbook)).id for _ in range(count)]


async def _run(sessions: Sessions, run_id: UUID) -> IngestionRun:
    async with sessions.begin() as session:
        run = await session.get(IngestionRun, run_id)
        assert run is not None
        return run


async def _index_statuses(sessions: Sessions, item_ids: list[UUID]) -> set[str]:
    async with sessions.begin() as session:
        return set(await session.scalars(select(Item.index_status).where(Item.id.in_(item_ids))))


async def _until_finished(sessions: Sessions, run_id: UUID, timeout: float = 15.0) -> None:
    deadline = asyncio.get_running_loop().time() + timeout
    while (await _run(sessions, run_id)).finished_at is None:
        assert asyncio.get_running_loop().time() < deadline, "the run did not finish in time"
        await asyncio.sleep(0.05)


async def _stop(worker: IngestionWorker, task: asyncio.Task[None]) -> None:
    worker.stop()
    await asyncio.wait_for(task, timeout=15)


async def test_a_run_whose_worker_died_is_recovered_and_resumed(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 3)
    run_id = await _queue(runtime, workspace, items)
    engine = runtime.ingestion_run_service()
    ingestion = _Ingestion(sessions)
    worker = _worker(runtime, ingestion)

    # A first worker took the run and died mid-document; while its connection
    # lives, its lock keeps every other worker away.
    async with held_lock(run_lock_key(run_id)):
        await engine.start(run_id)
        await engine.plan_batches(run_id, first_batch_number=0, max_batches=8)
        interrupted = items[0]
        assert await engine.claim_item(run_id, interrupted)
        async with sessions.begin() as session:
            await ItemService(session).mark_index_processing(interrupted)
        task = asyncio.create_task(worker.run())
        await asyncio.sleep(0.5)
        assert ingestion.calls == []
        assert (await task_items(sessions, run_id))[interrupted].status == "running"
    # Its connection closed: PostgreSQL freed the lock.
    try:
        await _until_finished(sessions, run_id)
    finally:
        await _stop(worker, task)

    run = await _run(sessions, run_id)
    tasks = await task_items(sessions, run_id)
    assert run.status == "succeeded"
    assert (tasks[interrupted].status, tasks[interrupted].error_class) == ("failed", "interrupted")
    assert {tasks[item].status for item in items[1:]} == {"succeeded"}
    assert sorted(ingestion.calls) == sorted(items[1:])
    assert ingestion.classification_plans == 1
    assert await _index_statuses(sessions, [interrupted]) == {"pending"}


async def test_a_run_that_reads_images_has_every_document_read_with_them(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 3)
    reading = await _queue(runtime, workspace, items[:2], read_images=True)
    plain = await _queue(runtime, workspace, items[2:])
    ingestion = _Ingestion(sessions)
    worker = _worker(runtime, ingestion)
    task = asyncio.create_task(worker.run())
    try:
        await _until_finished(sessions, reading)
        await _until_finished(sessions, plain)
    finally:
        await _stop(worker, task)

    asked = dict(zip(ingestion.calls, ingestion.read_images, strict=True))
    assert asked == {items[0]: True, items[1]: True, items[2]: False}


async def test_stop_keeps_what_finished_and_returns_the_rest_to_pending(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 3)
    run_id = await _queue(runtime, workspace, items)
    engine = runtime.ingestion_run_service()
    ingestion = _Ingestion(sessions, block_from=1)
    # One document at a time: the first finishes before the second starts,
    # whatever batches the run was planned into.
    worker = _worker(runtime, ingestion, max_concurrent_documents=1)
    task = asyncio.create_task(worker.run())
    try:
        await asyncio.wait_for(ingestion.blocked.wait(), timeout=15)
        # CancelIngestionRun: the worker holds the run, so it settles it.
        async with sessions.begin() as session:
            run = await session.get(IngestionRun, run_id, with_for_update=True)
            assert run is not None
            await engine.mark_cancelled(session, run)
        await engine.stop(run_id)
        await _until_finished(sessions, run_id)
    finally:
        await _stop(worker, task)

    run = await _run(sessions, run_id)
    tasks = await task_items(sessions, run_id)
    finished, interrupted = ingestion.calls
    rest = [item for item in items if item != finished]
    assert run.status == "cancelled"
    assert tasks[finished].status == "succeeded"
    assert {tasks[item].status for item in rest} == {"cancelled"}
    assert interrupted in rest
    assert await _index_statuses(sessions, rest) == {"pending"}


async def test_a_graceful_shutdown_requeues_the_document_in_flight(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 3)
    run_id = await _queue(runtime, workspace, items)
    first = _Ingestion(sessions, block_from=1)
    stopping = _worker(runtime, first, max_concurrent_documents=1)
    task = asyncio.create_task(stopping.run())
    await asyncio.wait_for(first.blocked.wait(), timeout=15)

    await _stop(stopping, task)

    done, in_flight = first.calls
    tasks = await task_items(sessions, run_id)
    assert (await _run(sessions, run_id)).status == "running"
    assert tasks[done].status == "succeeded"
    # Given back, not failed or cancelled: the next worker processes them.
    rest = [item for item in items if item != done]
    assert in_flight in rest
    assert {(tasks[item].status, tasks[item].batch_number) for item in rest} == {("queued", None)}
    assert {tasks[item].error_class for item in rest} == {None}
    assert await _index_statuses(sessions, rest) == {"pending"}

    second = _Ingestion(sessions)
    resuming = _worker(runtime, second)
    task = asyncio.create_task(resuming.run())
    try:
        await _until_finished(sessions, run_id)
    finally:
        await _stop(resuming, task)

    tasks = await task_items(sessions, run_id)
    assert (await _run(sessions, run_id)).status == "succeeded"
    assert {row.status for row in tasks.values()} == {"succeeded"}
    assert sorted(second.calls) == sorted(item for item in items if item != done)


async def test_a_provider_refusal_stops_every_batch_and_fails_the_run(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    # Twenty Documents: batches of several Documents each, run side by side.
    workspace, items = await _documents(sessions, world, 20)
    run_id = await _queue(runtime, workspace, items)
    # Call 0 is refused while call 1 (another batch) is still at the provider.
    ingestion = _Ingestion(sessions, refuse_call=0, block_from=1)
    worker = _worker(runtime, ingestion, max_concurrent_documents=2)
    task = asyncio.create_task(worker.run())
    try:
        await asyncio.wait_for(ingestion.blocked.wait(), timeout=15)
        refused, in_flight = ingestion.calls
        while (await task_items(sessions, run_id))[refused].status != "failed":
            await asyncio.sleep(0.05)
        # The Document already at the provider may finish.
        ingestion.gate.set()
        await _until_finished(sessions, run_id)
    finally:
        await _stop(worker, task)

    run = await _run(sessions, run_id)
    tasks = await task_items(sessions, run_id)
    batch_sizes: dict[int, int] = {}
    for row in tasks.values():
        if row.batch_number is not None:
            batch_sizes[row.batch_number] = batch_sizes.get(row.batch_number, 0) + 1
    assert max(batch_sizes.values()) > 1
    assert run.status == "failed"
    assert run.error is not None and run.error["code"] == StatusCode.FAILED_PRECONDITION
    assert "no credit" not in run.error["message"]
    assert (tasks[refused].status, tasks[refused].error_class) == ("failed", "provider_refused")
    assert tasks[in_flight].status == "succeeded"
    # Nothing new started after the refusal, in its batch or any other.
    assert ingestion.calls == [refused, in_flight]
    rest = [item for item in items if item not in ingestion.calls]
    assert {tasks[item].status for item in rest} == {"cancelled"}
    assert await _index_statuses(sessions, rest) == {"pending"}


async def test_a_document_past_its_deadline_fails_as_timeout_and_frees_its_slot(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 3)
    run_id = await _queue(runtime, workspace, items)
    ingestion = _Ingestion(sessions, hang_call=0)
    # One slot: the others start only once the hung one gave it back.
    worker = _worker(
        runtime, ingestion, max_concurrent_documents=1, document_timeout_seconds=0.5
    )
    task = asyncio.create_task(worker.run())
    try:
        await _until_finished(sessions, run_id)
    finally:
        await _stop(worker, task)

    hung, *rest = ingestion.calls
    tasks = await task_items(sessions, run_id)
    assert ingestion.cancelled.is_set()
    assert (await _run(sessions, run_id)).status == "succeeded"
    assert (tasks[hung].status, tasks[hung].error_class) == ("failed", "timeout")
    assert tasks[hung].error is not None and "1-minute limit" in tasks[hung].error["message"]
    assert await _index_statuses(sessions, [hung]) == {"failed"}
    assert sorted(rest) == sorted(item for item in items if item != hung)
    assert {tasks[item].status for item in rest} == {"succeeded"}


async def test_an_unavailable_provider_requeues_the_document_and_pauses_the_run(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 4)
    run_id = await _queue(runtime, workspace, items)
    ingestion = _Ingestion(sessions, unavailable_call=0, retry_after=0.5)
    worker = _worker(runtime, ingestion, max_concurrent_documents=1)
    task = asyncio.create_task(worker.run())
    try:
        await _until_finished(sessions, run_id)
    finally:
        await _stop(worker, task)

    tasks = await task_items(sessions, run_id)
    unavailable = ingestion.calls[0]
    assert (await _run(sessions, run_id)).status == "succeeded"
    # Not failed: queued again and processed once the provider answered.
    assert {row.status for row in tasks.values()} == {"succeeded"}
    assert tasks[unavailable].error_class is None
    assert ingestion.calls.count(unavailable) == 2
    assert sorted(set(ingestion.calls)) == sorted(items)
    # Nothing started while the run was paused (retry_after 0.5 s, jitter ±20%).
    assert ingestion.unavailable_at is not None
    assert ingestion.started[1] - ingestion.unavailable_at >= 0.4


async def test_an_outage_fails_no_document_even_when_probes_fail_for_their_content(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 5)
    run_id = await _queue(runtime, workspace, items)
    # The provider serves nobody; two probes fail for their own content. Such a
    # probe says nothing about the provider: the run must stay paused, and no
    # Document gets a strike from an outage that serves nobody.
    ingestion = _Ingestion(
        sessions, unavailable_from=0, unreadable_calls=frozenset({3, 7}), retry_after=0.05
    )
    worker = _worker(runtime, ingestion, max_concurrent_documents=3)
    task = asyncio.create_task(worker.run())
    try:
        deadline = asyncio.get_running_loop().time() + 15
        while len(ingestion.calls) < 16:
            assert asyncio.get_running_loop().time() < deadline, "the probes stopped"
            await asyncio.sleep(0.02)
        # Past the burst that found the outage, Documents start one at a time.
        ingestion.most_in_flight = ingestion.in_flight
        while len(ingestion.calls) < 24:
            assert asyncio.get_running_loop().time() < deadline, "the probes stopped"
            await asyncio.sleep(0.02)
        assert ingestion.most_in_flight <= 1
    finally:
        await _stop(worker, task)

    tasks = await task_items(sessions, run_id)
    unreadable = {ingestion.calls[3], ingestion.calls[7]}
    assert (await _run(sessions, run_id)).finished_at is None
    assert {tasks[item].status for item in unreadable} == {"failed"}
    assert {tasks[item].error_class for item in items} - {None} == {
        tasks[ingestion.calls[3]].error_class
    }
    # The others wait for the provider (one may still be in flight at the stop).
    assert {tasks[item].status for item in items if item not in unreadable} <= {
        "queued",
        "running",
    }


async def test_a_parser_crash_is_its_own_error_class() -> None:
    assert _error_class(ParserCrashed("crashed twice")) == "parser_crash"
    assert _error_class(ParseLimitExceeded("too much memory")) == "resource_limit"
    assert _error_class(DocumentProcessingError("unreadable")) == "unsupported_format"


async def test_a_batch_processes_its_documents_side_by_side_within_the_slots(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 6)
    run_id = await _queue(runtime, workspace, items)
    # One batch at a time: any overlap is within a batch.
    async with sessions.begin() as session:
        run = await session.get(IngestionRun, run_id)
        assert run is not None
        run.configuration = {**run.configuration, "parallelism": 1}
    ingestion = _Ingestion(sessions, hold=0.3)
    worker = _worker(runtime, ingestion, max_concurrent_documents=3)
    task = asyncio.create_task(worker.run())
    try:
        await _until_finished(sessions, run_id)
    finally:
        await _stop(worker, task)

    tasks = await task_items(sessions, run_id)
    assert {row.status for row in tasks.values()} == {"succeeded"}
    sizes: dict[int, int] = {}
    for row in tasks.values():
        assert row.batch_number is not None
        sizes[row.batch_number] = sizes.get(row.batch_number, 0) + 1
    assert sizes == {0: 3, 1: 3}
    assert ingestion.most_in_flight == 3



async def test_two_workers_never_execute_the_same_run(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 6)
    run_id = await _queue(runtime, workspace, items)
    ingestions = [_Ingestion(sessions), _Ingestion(sessions)]
    workers = [_worker(runtime, ingestion) for ingestion in ingestions]
    tasks = [asyncio.create_task(worker.run()) for worker in workers]
    try:
        await _until_finished(sessions, run_id)
    finally:
        for worker, task in zip(workers, tasks, strict=True):
            await _stop(worker, task)

    assert (await _run(sessions, run_id)).status == "succeeded"
    calls = sorted((len(ingestion.calls) for ingestion in ingestions))
    assert calls == [0, 6]
    assert sum(ingestion.classification_plans for ingestion in ingestions) == 1


async def test_a_default_worker_never_claims_bulk_runs_and_a_bulk_worker_only_those(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 3)
    manual = await _queue(runtime, workspace, items[:1])
    bulk = await _queue(runtime, workspace, items[1:2], trigger="bulk")
    ingestion = _Ingestion(sessions)
    default = _worker(runtime, ingestion)
    task = asyncio.create_task(default.run())
    try:
        await _until_finished(sessions, manual)
        await asyncio.sleep(0.3)
    finally:
        await _stop(default, task)
    assert ingestion.calls == items[:1]
    assert (await _run(sessions, bulk)).status == "queued"

    waiting = await _queue(runtime, workspace, items[2:])
    bulk_ingestion = _Ingestion(sessions)
    # Returns by itself once its lane has nothing left to claim.
    await asyncio.wait_for(
        _worker(runtime, bulk_ingestion, lane="bulk", stop_when_idle=True).run(), timeout=15
    )
    assert bulk_ingestion.calls == items[1:2]
    assert (await _run(sessions, bulk)).status == "succeeded"
    assert (await _run(sessions, waiting)).status == "queued"


async def test_a_bulk_worker_runs_no_maintenance() -> None:
    with pytest.raises(ValueError):
        IngestionWorker(
            sessions=None,  # type: ignore[arg-type]
            runs=None,  # type: ignore[arg-type]
            ingestion=None,  # type: ignore[arg-type]
            archives=None,  # type: ignore[arg-type]
            syncs=None,  # type: ignore[arg-type]
            config=_worker_config(),
            maintenance=(("upkeep", 60.0, lambda: asyncio.sleep(0, 0)),),
            lane="bulk",
        )


async def test_the_bulk_lane_runner_processes_a_bulk_run_end_to_end_and_returns_when_idle(
    sessions: Sessions, world: World, fakes: Fakes
) -> None:
    config = replace(harness_config(), ingestion_worker=_worker_config(parse_processes=0))
    runtime = build_runtime(sessions, fakes, config)
    try:
        admin = await world.make_user()
        workspace = await world.make_workspace(admin)
        library = await world.make_collection(workspace, item_name="Library")
        notes = await world.make_document(
            library, item_name="refunds.md", mime_type="text/markdown", published=False
        )
        data = b"# Refunds\n\nRefunds are paid within thirty days of approval.\n"
        revision = notes.current_revision
        assert revision is not None
        async with sessions.begin() as session:
            await session.execute(
                update(ItemRevision)
                .where(ItemRevision.id == revision.id)
                .values(size_bytes=len(data))
            )
        fakes.storage.put_bytes(data, content_key(notes.workspace_code, revision.content_id))
        # A web-flow run waits for a default worker; the bulk lane never takes it.
        waiting = await _queue(runtime, workspace, [(await document(sessions, library)).id])
        record = await IngestionRuns.from_runtime(runtime).create_bulk(
            RequestContext(Principal(admin.id), Authorizer(sessions)), workspace.id, [notes.id]
        )

        await asyncio.wait_for(run_lane(runtime, stop_when_idle=True), timeout=60)

        run = await _run(sessions, record.run_id)
        assert (run.trigger_type, run.status) == ("bulk", "succeeded")
        assert (await task_items(sessions, record.run_id))[notes.id].status == "succeeded"
        async with sessions.begin() as session:
            state = await session.get(ItemIndexState, notes.id)
            assert state is not None
            # Unpublished: analyzed only, nothing embedded or stored.
            assert (state.index_status, state.processed_version) == ("analyzed", analysis_version())
        assert not any(
            point.payload["item_id"] == str(notes.id) for point in fakes.index_backend.points.values()
        )

        # The script's publish enqueues INDEX into a bulk-lane run; the bulk lane indexes it.
        ctx = RequestContext(Principal(admin.id), Authorizer(sessions))
        await KnowledgeItemService.from_runtime(runtime).publish(
            ctx, workspace.id, notes.id, etag=None, index_lane="bulk"
        )
        async with sessions.begin() as session:
            publish_run = await session.scalar(
                select(IngestionRun).where(
                    IngestionRun.tenant_id == workspace.id, IngestionRun.status == "queued",
                    IngestionRun.trigger_type == "bulk",
                )
            )
            assert publish_run is not None and publish_run.configuration["publish"] is True
        await asyncio.wait_for(run_lane(runtime, stop_when_idle=True), timeout=60)
        assert (await _run(sessions, publish_run.id)).status == "succeeded"
        async with sessions.begin() as session:
            state = await session.get(ItemIndexState, notes.id)
            assert state is not None
            assert (state.index_status, state.processed_version) == (
                "ready",
                runtime.processing_version(),
            )
        assert any(
            point.payload["item_id"] == str(notes.id) for point in fakes.index_backend.points.values()
        )
        assert (await _run(sessions, waiting)).status == "queued"

        # Without stop_when_idle it waits for work until told to stop.
        stop = asyncio.Event()
        lane = asyncio.create_task(run_lane(runtime, stop=stop))
        await asyncio.sleep(0.3)
        assert not lane.done()
        stop.set()
        await asyncio.wait_for(lane, timeout=15)
    finally:
        await runtime.aclose()


async def test_a_due_schedule_fires_once_and_moves_to_its_next_firing(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace = await world.make_workspace(await world.make_user())
    handbook = await world.make_collection(workspace, item_name="Handbook")
    missed = datetime.now(UTC) - timedelta(days=3)
    async with sessions.begin() as session:
        connection = IntegrationConnection(
            tenant_id=workspace.id,
            code=f"c{uuid4().hex[:12]}",
            connector_key="confluence",
            integration_connection_name="Wiki",
            status="active",
        )
        session.add(connection)
        await session.flush()
        source = IngestionSource(
            tenant_id=workspace.id,
            code="wiki",
            integration_connection_id=connection.id,
            target_item_id=handbook.id,
            schedule_cron="0 6 * * *",
            schedule_time_zone="UTC",
            next_sync_at=missed,
        )
        session.add(source)
        await session.flush()
        source_id = source.id
    worker = _worker(runtime, _Ingestion(sessions))

    # Three missed firings fire once; the next pass finds nothing due.
    assert await worker.fire_schedules() == 1
    assert await worker.fire_schedules() == 0

    async with sessions.begin() as session:
        syncs = list(
            await session.scalars(
                select(IngestionSync).where(IngestionSync.ingestion_source_id == source_id)
            )
        )
        stored = await session.get(IngestionSource, source_id)
    assert [(sync.trigger_type, sync.status) for sync in syncs] == [("scheduled", "running")]
    assert stored is not None and stored.next_sync_at is not None
    assert stored.next_sync_at > datetime.now(UTC)
    assert (stored.next_sync_at.hour, stored.next_sync_at.minute) == (6, 0)


async def test_cancelling_a_run_no_worker_holds_settles_it_at_once(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 2)
    run_id = await _queue(runtime, workspace, items)
    engine: IngestionRunService = runtime.ingestion_run_service()

    async with sessions.begin() as session:
        run = await session.get(IngestionRun, run_id, with_for_update=True)
        assert run is not None
        await engine.mark_cancelled(session, run)
    await engine.stop(run_id)

    run = await _run(sessions, run_id)
    assert (run.status, run.finished_at is not None) == ("cancelled", True)
    assert {row.status for row in (await task_items(sessions, run_id)).values()} == {"cancelled"}


async def _terminate(pid: int) -> None:
    """Kill one PostgreSQL backend, as a network loss or a DBA would."""
    async with held_lock() as connection:
        assert await connection.scalar(select(func.pg_terminate_backend(pid)))


async def test_a_worker_that_loses_its_lock_stops_at_once_and_writes_nothing(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 3)
    run_id = await _queue(runtime, workspace, items)
    stale = _Ingestion(sessions, block_from=0, stubborn=True)
    losing = _worker(runtime, stale, max_concurrent_documents=1)
    losing_task = asyncio.create_task(losing.run())
    await asyncio.wait_for(stale.blocked.wait(), timeout=15)
    [in_flight] = stale.calls

    await _terminate(losing._locks.pid)
    # The lock holder signals the loss: the document in flight is interrupted now.
    await asyncio.wait_for(stale.cancelled.wait(), timeout=5)

    fresh = _Ingestion(sessions)
    recovering = _worker(runtime, fresh)
    recovering_task = asyncio.create_task(recovering.run())
    try:
        await _until_finished(sessions, run_id)
    finally:
        await _stop(recovering, recovering_task)
    tasks = await task_items(sessions, run_id)
    assert (await _run(sessions, run_id)).status == "succeeded"
    assert (tasks[in_flight].status, tasks[in_flight].error_class) == ("failed", "interrupted")
    assert sorted(fresh.calls) == sorted(item for item in items if item != in_flight)

    # The stale executor finishes its document after all: it must not write.
    stale.gate.set()
    await _stop(losing, losing_task)
    assert stale.finished == [in_flight]
    after = await task_items(sessions, run_id)
    assert (after[in_flight].status, after[in_flight].error_class) == ("failed", "interrupted")
    assert after[in_flight].chunk_count is None
    assert (await _run(sessions, run_id)).status == "succeeded"


async def test_a_write_under_a_lost_claim_is_refused(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 2)
    run_id = await _queue(runtime, workspace, items)
    engine = runtime.ingestion_run_service()
    key = run_lock_key(run_id)
    async with held_lock(key) as connection:
        claim = LockClaim(key=key, pid=await connection.scalar(select(func.pg_backend_pid())))
        await engine.start(run_id, owner=claim)
        assert await engine.claim_item(run_id, items[0], owner=claim)
    # The claim's connection is gone (and its lock with it).

    with pytest.raises(OwnershipLost):
        await engine.record_item_outcome(
            run_id, items[0], status="succeeded", phases=[], chunk_count=4, owner=claim
        )
    with pytest.raises(OwnershipLost):
        await engine.claim_item(run_id, items[1], owner=claim)
    with pytest.raises(OwnershipLost):
        await engine.finish(run_id, outcome="succeeded", owner=claim)

    tasks = await task_items(sessions, run_id)
    assert (tasks[items[0]].status, tasks[items[0]].chunk_count) == ("running", None)
    assert tasks[items[1]].status == "queued"
    assert (await _run(sessions, run_id)).status == "running"


async def test_claiming_pages_past_runs_other_workers_hold(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace, items = await _documents(sessions, world, 23)
    run_ids = [await _queue(runtime, workspace, [item]) for item in items]
    held, free = run_ids[:-1], run_ids[-1]
    ingestion = _Ingestion(sessions)
    worker = _worker(runtime, ingestion, max_concurrent_runs=1)

    # 22 older runs (more than one page) belong to other workers.
    async with held_lock(*(run_lock_key(run_id) for run_id in held)):
        task = asyncio.create_task(worker.run())
        try:
            await _until_finished(sessions, free)
        finally:
            await _stop(worker, task)

    assert (await _run(sessions, free)).status == "succeeded"
    assert ingestion.calls == [items[-1]]
    async with sessions.begin() as session:
        statuses = set(
            await session.scalars(select(IngestionRun.status).where(IngestionRun.id.in_(held)))
        )
    assert statuses == {"queued"}


async def _until_cover(sessions: Sessions, item_id: UUID, timeout: float = 10.0) -> dict[str, Any]:
    deadline = asyncio.get_running_loop().time() + timeout
    while True:
        async with sessions.begin() as session:
            item = await session.get(Item, item_id)
            assert item is not None
            cover = item.cover
            if cover is not None:
                return cover
        assert asyncio.get_running_loop().time() < deadline, "no cover was produced in time"
        await asyncio.sleep(0.05)


async def test_covers_come_from_notifications_and_the_startup_sweep(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace = await world.make_workspace(await world.make_user())
    handbook = await world.make_collection(workspace, item_name="Handbook")
    storage = runtime.object_storage()
    # Stored while no worker listened: only the sweep can find it.
    older = await document(sessions, handbook, item_name="older.txt", size_bytes=6)
    storage.put_bytes(b"older\n", item_content_key(older), content_type="text/plain")
    worker = _worker(runtime, _Ingestion(sessions), previews=runtime.preview_engine())

    task = asyncio.create_task(worker.run())
    try:
        assert (await _until_cover(sessions, older.id))["lines"] == ["older"]
        # Content arriving while the worker runs is notified.
        newer = await document(sessions, handbook, item_name="newer.txt", stored=False)
        content_id = new_content_id()
        storage.put_bytes(b"newer\n", content_key(workspace.code, content_id), content_type="text/plain")
        async with sessions.begin() as session:
            row = await session.get(Item, newer.id)
            assert row is not None
            await ItemService(session).append_revision(
                row, content_id=content_id, mime_type="text/plain", size_bytes=6
            )
        assert (await _until_cover(sessions, newer.id, timeout=5.0))["lines"] == ["newer"]
    finally:
        await _stop(worker, task)


async def test_content_arrival_produces_the_representation_then_the_cover(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace = await world.make_workspace(await world.make_user())
    handbook = await world.make_collection(workspace, item_name="Handbook")
    storage = runtime.object_storage()
    word = docx.Document()
    word.add_heading("Leave policy", level=1)
    data = BytesIO()
    word.save(data)
    worker = _worker(runtime, _Ingestion(sessions), previews=runtime.preview_engine())

    task = asyncio.create_task(worker.run())
    try:
        await asyncio.sleep(0.3)  # listening
        unprocessed = await document(sessions, handbook, item_name="leave.docx", stored=False)
        content_id = new_content_id()
        storage.put_bytes(
            data.getvalue(),
            content_key(workspace.code, content_id),
            content_type="application/octet-stream",
        )
        mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        async with sessions.begin() as session:
            row = await session.get(Item, unprocessed.id)
            assert row is not None
            number = (
                await ItemService(session).append_revision(
                    row, content_id=content_id, mime_type=mime, size_bytes=len(data.getvalue())
                )
            ).revision_number
        cover = await _until_cover(sessions, unprocessed.id)
    finally:
        await _stop(worker, task)

    async with sessions.begin() as session:
        revision = await ItemService(session).revision(unprocessed.id, number)
        assert revision is not None
        representation = revision.exports["representation"]
    assert representation["kind"] == "PDF" and representation["stored"] is True
    assert representation_key(workspace.code, content_id) in storage.objects  # type: ignore[attr-defined]
    # The cover is page one of the converted PDF; viewing is no processing.
    assert cover["kind"] == "page" and cover["stored"] is True
    cover_key = derived_key(workspace.code, content_id, COVER, cover["version"])
    assert cover_key in storage.objects  # type: ignore[attr-defined]
    assert await _index_statuses(sessions, [unprocessed.id]) == {"pending"}


async def test_a_requested_representation_is_made_by_the_worker(
    sessions: Sessions, world: World, runtime: AppRuntime
) -> None:
    workspace = await world.make_workspace(await world.make_user())
    handbook = await world.make_collection(workspace, item_name="Handbook")
    storage = runtime.object_storage()
    older = await document(sessions, handbook, item_name="notes.csv", stored=False)
    content_id = new_content_id()
    storage.put_bytes(b"a,b\n1,2\n", content_key(workspace.code, content_id), content_type="text/csv")
    async with sessions.begin() as session:
        row = await session.get(Item, older.id)
        assert row is not None
        number = (
            await ItemService(session).append_revision(
                row, content_id=content_id, mime_type="text/csv", size_bytes=8
            )
        ).revision_number
    worker = _worker(runtime, _Ingestion(sessions), previews=runtime.preview_engine())

    task = asyncio.create_task(worker.run())
    try:
        deadline = asyncio.get_running_loop().time() + 30.0
        representation = None
        while representation is None:
            # What GetItemPreview sends while the viewer polls.
            async with sessions.begin() as session:
                await session.execute(
                    text("SELECT pg_notify(:channel, :payload)"),
                    {"channel": PREVIEW_CHANNEL, "payload": preview_request(older.id, number)},
                )
            await asyncio.sleep(0.2)
            async with sessions.begin() as session:
                revision = await ItemService(session).revision(older.id, number)
                assert revision is not None
                representation = revision.exports.get("representation")
            assert asyncio.get_running_loop().time() < deadline, "no representation in time"
    finally:
        await _stop(worker, task)

    assert representation["kind"] == "TABLE" and representation["stored"] is True
    assert representation_key(workspace.code, content_id) in storage.objects  # type: ignore[attr-defined]
    assert await _index_statuses(sessions, [older.id]) == {"pending"}
