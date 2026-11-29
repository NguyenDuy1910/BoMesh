"""The bulk ingestion script end to end on PostgreSQL, with the harness's fake models,
embedder, index and storage: plan → import (idempotent) → process through the bulk
lane (never the default one) → ledger outcomes → publish a reviewed scope."""

from __future__ import annotations

import asyncio
from dataclasses import replace
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from harness import (
    TEST_DATABASE_URL,
    Fakes,
    Sessions,
    World,
    build_runtime,
    harness_config,
)
from sqlalchemy import func, select, update

from bomesh.db.models import IngestionRun, Item
from bomesh.services.ingestion.runs import IngestionRuns
from bomesh.services.ingestion.worker import run_lane
from bomesh.services.knowledge_items.item_store import PURPOSE_KNOWLEDGE
from bomesh.services.knowledge_items.items import KnowledgeItemService
from bomesh.services.knowledge_items.records import NewDocument, NewItem
from config import IngestionWorkerConfig
from script.ingestion_prod.console import Console
from script.ingestion_prod.corpus import (
    backend_rules,
    fill_hashes,
    plan_files,
    scan_tree,
)
from script.ingestion_prod.importer import Importer
from script.ingestion_prod.ledger import IMPORTED, PLANNED, PROCESSED, QUEUED, Ledger
from script.ingestion_prod.lock import BulkLaneLock
from script.ingestion_prod.preflight import OK, Preflight
from script.ingestion_prod.processing import Processor, cohort_request_id
from script.ingestion_prod.profile import parse_profile
from script.ingestion_prod.publish import candidates, publish, settle_published
from script.ingestion_prod.workspace import resolve_target

pytestmark = pytest.mark.asyncio

REFUNDS = b"# Refunds\n\nRefunds are paid within thirty days of approval.\n"
LEAVE = b"# Leave\n\nEvery employee has twelve days of paid leave a year.\n"


async def _documents(sessions: Sessions, workspace_id: object) -> dict[str, tuple[object, bool, str | None, str | None]]:
    async with sessions.begin() as session:
        rows = (
            await session.execute(
                select(
                    Item.item_name, Item.parent_item_id, Item.is_published, Item.content_state, Item.index_status
                ).where(
                    Item.tenant_id == workspace_id,
                    Item.item_kind == "document",
                    Item.deleted_at.is_(None),
                )
            )
        ).all()
    assert len(rows) == len({row[0] for row in rows}), "a document was created twice"
    return {name: (parent, bool(published), content, index) for name, parent, published, content, index in rows}


async def _until(condition: object, timeout: float = 15.0) -> None:
    deadline = asyncio.get_running_loop().time() + timeout
    while not condition():  # type: ignore[operator]
        assert asyncio.get_running_loop().time() < deadline, "timed out"
        await asyncio.sleep(0.05)


async def test_import_process_and_publish_a_corpus_end_to_end(
    sessions: Sessions, world: World, fakes: Fakes, tmp_path: Path
) -> None:
    config = replace(
        harness_config(),
        ingestion_worker=IngestionWorkerConfig(
            poll_seconds=0.05,
            graceful_shutdown_seconds=5,
            lock_database_url=TEST_DATABASE_URL,
            parse_processes=0,
        ),
    )
    runtime = build_runtime(sessions, fakes, config)
    try:
        curator = await world.make_user()
        workspace = await world.make_workspace(curator)
        library = await world.make_collection(workspace, item_name="Library", creator=curator)
        handbook = await world.make_collection(workspace, library, item_name="Handbook")
        policies = await world.make_collection(workspace, handbook, item_name="Policies")

        corpus = tmp_path / "corpus"
        (corpus / "Handbook" / "Policies").mkdir(parents=True)
        (corpus / "Handbook" / "refunds.md").write_bytes(REFUNDS)
        (corpus / "Handbook" / "zz copy of refunds.md").write_bytes(REFUNDS)  # same content, later path
        (corpus / "Handbook" / "Policies" / "leave.md").write_bytes(LEAVE)
        (corpus / "Handbook" / "photo.png").write_bytes(b"\x89PNG")  # images are not knowledge
        (corpus / "empty.md").write_bytes(b"")
        profile = parse_profile(
            "e2e",
            tmp_path / "profile",
            {
                "workspace": {"code": workspace.code, "member": curator.email, "collection": "Library"},
                "corpus": {"root": str(corpus)},
                "mapping": {"rules": [{"folder": "{dir}"}]},
                "processing": {"import_concurrency": 2, "max_in_flight": 10, "poll_seconds": 0.05},
            },
        )

        # plan
        files = fill_hashes(corpus, scan_tree(corpus), {})
        planned = plan_files(files, backend_rules(profile), profile)
        verdicts = {entry.file.path: (entry.verdict, entry.reason) for entry in planned}
        assert verdicts["Handbook/zz copy of refunds.md"] == ("duplicate", "Handbook/refunds.md")
        assert verdicts["Handbook/photo.png"] == ("excluded", "unsupported format (.png)")
        assert verdicts["empty.md"] == ("excluded", "empty file")
        ledger = Ledger.open(profile.ledger_path, workspace=workspace.code)
        ledger.apply_plan(planned)
        assert ledger.count(PLANNED) == 2

        # import: unpublished documents in the mapped folders
        target = await resolve_target(runtime, profile)
        importer = Importer(runtime, target, ledger, corpus, concurrency=2)
        # Another upload of the same name and size waits for its bytes in the folder, and
        # an import was killed after CreateItem: only the interrupted import's Item is taken over.
        items = KnowledgeItemService.from_runtime(runtime)
        decoy = (
            await items.create(
                target.context(runtime),
                workspace.id,
                NewItem(
                    item_kind="document",
                    display_name="decoy",
                    parent_id=handbook.id,
                    document=NewDocument(
                        mime_type="text/markdown",
                        file_name="refunds.md",
                        size_bytes=len(REFUNDS),
                        purpose=PURPOSE_KNOWLEDGE,
                    ),
                ),
                request_id=uuid4(),
                published=False,
            )
        ).item_id
        (refunds_doc,) = [doc for doc in ledger.documents((PLANNED,)) if doc.path == "Handbook/refunds.md"]
        interrupted = await importer._create(refunds_doc, handbook.id, corpus / refunds_doc.path)
        progress = await importer.run(asyncio.Event())
        assert (progress.imported, progress.reused, progress.failed) == (1, 1, 0)
        assert ledger.by_item()[str(interrupted)].path == "Handbook/refunds.md"
        documents = await _documents(sessions, workspace.id)
        assert documents == {
            "refunds": (handbook.id, False, "available", "pending"),
            "leave": (policies.id, False, "available", "pending"),
            "decoy": (handbook.id, False, "pending", "pending"),
        }
        async with sessions.begin() as session:
            await session.execute(update(Item).where(Item.id == decoy).values(deleted_at=func.now()))

        # re-runs never duplicate: nothing left to import; a lost ledger finds the content
        again = await Importer(runtime, target, ledger, corpus, concurrency=2).run(asyncio.Event())
        assert again.total == 0
        fresh = Ledger.open(tmp_path / "lost" / "state.sqlite", workspace=workspace.code)
        fresh.apply_plan(planned)
        recovered = await Importer(runtime, target, fresh, corpus, concurrency=2).run(asyncio.Event())
        assert (recovered.imported, recovered.reused) == (0, 2)
        assert set(await _documents(sessions, workspace.id)) == {"refunds", "leave"}

        # one bulk-lane process at a time
        async with BulkLaneLock(config):
            assert not await BulkLaneLock(config).acquire()

        # cohorts are bulk runs: the default lane never claims them. A cohort whose run was
        # created but not recorded (killed in between) replays on a retry and is adopted on start.
        cohort_items = [UUID(doc.item_id) for doc in ledger.documents((IMPORTED,)) if doc.item_id]
        request = cohort_request_id(workspace.id, ledger.next_cohort(), cohort_items)
        runs = IngestionRuns.from_runtime(runtime)
        orphan = await runs.create_bulk(target.context(runtime), workspace.id, cohort_items, request_id=request)
        again = await runs.create_bulk(target.context(runtime), workspace.id, cohort_items, request_id=request)
        assert again.run_id == orphan.run_id
        stop = asyncio.Event()
        creating = asyncio.create_task(
            Processor(runtime, target, ledger, profile, Console()).run(stop, lane=False)
        )
        await _until(lambda: bool(ledger.open_runs()))
        (run_id,) = ledger.open_runs()
        assert run_id == str(orphan.run_id) and ledger.count(QUEUED) == 2
        default_stop = asyncio.Event()
        default_lane = asyncio.create_task(run_lane(runtime, lane="default", stop=default_stop))
        await asyncio.sleep(1.0)
        default_stop.set()
        await asyncio.wait_for(default_lane, timeout=15)
        async with sessions.begin() as session:
            run = await session.get(IngestionRun, run_id)
            assert run is not None and (run.trigger_type, run.status) == ("bulk", "queued")
        stop.set()
        interrupted_run = await asyncio.wait_for(creating, timeout=15)
        assert interrupted_run.interrupted and interrupted_run.cohorts == 0

        # the next start resumes the open run with its own bulk lane
        summary = await asyncio.wait_for(
            Processor(runtime, target, ledger, profile, Console()).run(asyncio.Event()), timeout=60
        )
        assert (summary.processed, summary.failed, summary.cohorts) == (2, 0, 0)
        assert ledger.count(PROCESSED) == 2 and ledger.open_runs() == []
        async with sessions.begin() as session:
            run = await session.get(IngestionRun, run_id)
            assert run is not None and run.status == "succeeded"
        documents = await _documents(sessions, workspace.id)
        assert {name: (published, index) for name, (_, published, _, index) in documents.items()} == {
            "refunds": (False, "ready"),
            "leave": (False, "ready"),
        }

        # publish a reviewed scope, per item
        scope = await candidates(runtime, target, ledger, folder="Handbook/Policies")
        assert [candidate.name for candidate in scope] == ["leave"]
        published, failures = await publish(runtime, target, ledger, scope)
        assert (published, failures) == (1, [])
        documents = await _documents(sessions, workspace.id)
        assert (documents["leave"][1], documents["refunds"][1]) == (True, False)
        assert [doc.path for doc in ledger.documents() if doc.published_at] == ["Handbook/Policies/leave.md"]

        # a publish killed between PublishItem and its ledger mark: the next publish records it
        await items.publish(target.context(runtime), workspace.id, interrupted, etag=None)
        assert await settle_published(runtime, target, ledger) == 1
        assert sorted(doc.path for doc in ledger.documents() if doc.published_at) == [
            "Handbook/Policies/leave.md",
            "Handbook/refunds.md",
        ]
        assert await settle_published(runtime, target, ledger) == 0
    finally:
        await runtime.aclose()


async def test_preflight_schema_check_accepts_the_current_schema(sessions: Sessions, fakes: Fakes) -> None:
    runtime = build_runtime(sessions, fakes, harness_config())
    try:
        status, detail = await Preflight(runtime, None, None, None)._schema()  # type: ignore[arg-type]
    finally:
        await runtime.aclose()
    assert (status, detail.endswith("tables match the models")) == (OK, True), detail
