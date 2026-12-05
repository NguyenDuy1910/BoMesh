"""ANALYZE for every Document, INDEX only for published ones (``document_contract.md``).

An unpublished Document stops ``analyzed`` with no embedding and no point;
publishing enqueues it into the workspace's coalesced ``publish`` run, whose
processing reuses the analysis (no parse, no classification, no assessment) and
indexes it. A published Document whose assessment needs review stops ``held``
until a publisher acknowledges it. The bulk script's publications go to a
``bulk`` run (bulk lane). Documents' originals are never stored here: a parse
would fail, so every Structured Document read is the stored one.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import IngestionRun, IngestionRunItem, Item
from bomesh.runtime import AppRuntime
from bomesh.services import analysis_version
from bomesh.services.knowledge_items import indexing
from bomesh.services.knowledge_items.indexing import ItemIngestionService
from harness import Fakes, Sessions, World
from knowledge_items.knowledge_support import Knowledge, paragraphs, ws_url

pytestmark = pytest.mark.asyncio


@pytest.fixture
def knowledge(runtime: AppRuntime, sessions: Sessions, fakes: Fakes) -> Knowledge:
    return Knowledge(runtime, sessions, fakes)


_POLICY = (
    "Quy định về học bổng khuyến khích học tập dành cho sinh viên chính quy của trường.",
    "Sinh viên đạt điểm trung bình từ 3,2 trở lên được xét cấp học bổng mỗi học kỳ.",
)
_CALENDAR = (
    "Kế hoạch đào tạo năm học mới gồm hai học kỳ chính và một học kỳ hè.",
    "Lịch thi cuối kỳ được công bố trên cổng thông tin đào tạo trước bốn tuần.",
)
_TEST_PAGE = (
    "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.",
    "Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip.",
)


async def _scene(world: World, knowledge: Knowledge) -> tuple[Any, Any, Item]:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    library = await world.make_collection(workspace, item_name="Văn bản")
    return admin, workspace, library


async def _document(
    world: World, knowledge: Knowledge, library: Item, texts: tuple[str, ...], *, published: bool
) -> Item:
    document = await world.make_document(library, item_name=texts[0][:40], published=published)
    await knowledge.store_structure(document, paragraphs(texts))
    return document


def _ingestion(runtime: AppRuntime, sessions: Sessions) -> ItemIngestionService:
    return ItemIngestionService(
        sessions, index=runtime.item_index(), structures=runtime.structure_store()
    )


async def _publish_runs(sessions: Sessions, workspace_id: UUID) -> list[tuple[IngestionRun, set[UUID]]]:
    async with transaction_scope(sessions) as session:
        runs = list(
            await session.scalars(
                select(IngestionRun)
                .where(IngestionRun.tenant_id == workspace_id)
                .order_by(IngestionRun.created_at)
            )
        )
        return [
            (
                run,
                set(
                    await session.scalars(
                        select(IngestionRunItem.item_id).where(IngestionRunItem.run_id == run.id)
                    )
                ),
            )
            for run in runs
        ]


def _count_analyses(monkeypatch: pytest.MonkeyPatch) -> list[UUID]:
    """Every ANALYZE writes the assessment: record which Documents were analyzed."""
    analyzed: list[UUID] = []
    original = indexing.record_assessment

    async def counting(session: Any, item: Item, **kwargs: Any) -> Any:
        analyzed.append(item.id)
        return await original(session, item, **kwargs)

    monkeypatch.setattr(indexing, "record_assessment", counting)
    return analyzed


async def test_an_unpublished_document_stops_after_analysis_then_publishing_indexes_it(
    client, runtime: AppRuntime, fakes: Fakes, world: World, sessions: Sessions,
    knowledge: Knowledge, monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin, workspace, library = await _scene(world, knowledge)
    policy = await _document(world, knowledge, library, _POLICY, published=False)
    calendar = await _document(world, knowledge, library, _CALENDAR, published=False)
    ingestion = _ingestion(runtime, sessions)

    for document in (policy, calendar):
        await ingestion.process_document(document.id, tenant_id=workspace.id)

    for document in (policy, calendar):
        state = await knowledge.index_state(document)
        assert (state.index_status, state.processed_version, state.indexed_revision_number) == (
            "analyzed", analysis_version(), 1
        )
        assert fakes.index_backend.live_points(document.id) == []
    assert fakes.embedder.document_batches == []

    # Publishing enqueues INDEX in the same transaction: one coalesced PUBLISH run.
    api = await client.as_(admin)
    for document in (policy, calendar):
        response = await api.post(f"{ws_url(workspace)}/items/{document.id}:publish", json={})
        assert response.status_code == 200, response.text
        assert response.json()["document"]["indexingState"] == "ANALYZED"
    [(run, members)] = await _publish_runs(sessions, workspace.id)
    assert (run.trigger_type, run.status, run.item_count, run.created_by_user_id) == (
        "publish", "queued", 2, admin.id
    )
    assert run.configuration["publish"] is True
    assert members == {policy.id, calendar.id}

    # The publish run reuses the analysis: no parse (no original stored), no assessment.
    analyzed = _count_analyses(monkeypatch)
    count = await ingestion.process_document(policy.id, tenant_id=workspace.id, reuse_analysis=True)

    assert analyzed == []
    assert count == len(fakes.index_backend.live_points(policy.id)) > 0
    state = await knowledge.index_state(policy)
    assert (state.index_status, state.processed_version) == ("ready", runtime.processing_version())
    assert all(point.payload["published"] for point in fakes.index_backend.live_points(policy.id))
    # Published again later with a current index: nothing to do.
    assert await ingestion.process_document(policy.id, tenant_id=workspace.id, reuse_analysis=True) is None


async def test_a_flagged_published_document_is_held_until_acknowledged(
    client, runtime: AppRuntime, fakes: Fakes, world: World, sessions: Sessions,
    knowledge: Knowledge, monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin, workspace, library = await _scene(world, knowledge)
    page = await _document(world, knowledge, library, _TEST_PAGE, published=True)
    ingestion = _ingestion(runtime, sessions)

    await ingestion.process_document(page.id, tenant_id=workspace.id)

    state = await knowledge.index_state(page)
    assert (state.index_status, state.processed_version) == ("held", analysis_version())
    assert fakes.index_backend.live_points(page.id) == [] and fakes.embedder.document_batches == []
    api = await client.as_(admin)
    url = f"{ws_url(workspace)}/items/{page.id}:publish"
    held = await api.get(f"{ws_url(workspace)}/items/{page.id}")
    assert held.json()["document"]["indexingState"] == "HELD"
    # Already published and not acknowledged: nothing is released.
    assert (await api.post(url, json={})).status_code == 400
    assert await _publish_runs(sessions, workspace.id) == []

    released = await api.post(
        url, json={"acknowledgeAssessment": True, "assessmentNote": "Trang mẫu được giữ lại."}
    )

    assert released.status_code == 200, released.text
    [(run, members)] = await _publish_runs(sessions, workspace.id)
    assert (run.trigger_type, members) == ("publish", {page.id})
    analyzed = _count_analyses(monkeypatch)
    await ingestion.process_document(page.id, tenant_id=workspace.id, reuse_analysis=True)
    assert analyzed == []
    assert (await knowledge.index_state(page)).index_status == "ready"
    assert fakes.index_backend.live_points(page.id)


async def test_publications_coalesce_per_lane_and_skip_current_indexes(
    runtime: AppRuntime, world: World, sessions: Sessions, knowledge: Knowledge
) -> None:
    _, workspace, library = await _scene(world, knowledge)
    first = await _document(world, knowledge, library, _POLICY, published=True)
    second = await _document(world, knowledge, library, _CALENDAR, published=True)
    indexed = await world.make_document(library, item_name="Indexed", published=True)
    await knowledge.index(indexed, ["Thông báo lịch nghỉ lễ của toàn trường trong năm học."])
    runs = runtime.ingestion_run_service()

    async with transaction_scope(sessions) as session:
        default = await runs.enqueue_publication(
            session, workspace_id=workspace.id, item_ids=[first.id], created_by_user_id=None
        )
        bulk = await runs.enqueue_publication(
            session, workspace_id=workspace.id, item_ids=[second.id], bulk=True, created_by_user_id=None
        )
        again = await runs.enqueue_publication(
            session, workspace_id=workspace.id, item_ids=[second.id], bulk=True, created_by_user_id=None
        )
        current = await runs.enqueue_publication(
            session, workspace_id=workspace.id, item_ids=[indexed.id], created_by_user_id=None
        )

    # Already waiting QUEUED in the bulk run; an index already current: neither joins.
    assert again == () and current == ()
    found = {run.id: (run.trigger_type, members) for run, members in await _publish_runs(sessions, workspace.id)}
    assert found == {default[0]: ("publish", {first.id}), bulk[0]: ("bulk", {second.id})}
