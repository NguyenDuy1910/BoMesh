"""CreateIngestionRun, Get/List, Cancel, Retry and Summarize ingestion runs (``api_design.md`` §6)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import func, select, update

from bomesh.connector.processing import VisionModel
from bomesh.db.models import AuditLog, Concept, IngestionRun, Item, ItemIndexState
from bomesh.document_index import ItemIndex
from bomesh.errors import PermissionDenied
from bomesh.iam.authorizer import Authorizer, Principal
from bomesh.runtime import AppRuntime
from bomesh.services.ingestion.runs import IngestionRuns
from bomesh.services.kernel.context import RequestContext
from fakes import FakeEmbedder
from harness import ApiClient, Fakes, Sessions, World
from runs_support import (
    Scene,
    attach_to_conversation,
    build_scene,
    document,
    item_ref,
    pause_ingestion,
    reason,
    run_id_of,
    runs_url,
    set_run,
    set_task,
    task_items,
)
from taxonomy_support import C, label, publish_scheme

pytestmark = pytest.mark.asyncio


@pytest_asyncio.fixture
async def scene(client: ApiClient, world: World, sessions: Sessions) -> Scene:
    return await build_scene(client, world, sessions)


async def _create(api: ApiClient, scene: Scene, body: dict[str, Any], **params: Any) -> Any:
    return await api.post(runs_url(scene.workspace), json=body, params=params)


def _subtree(collection: Item) -> str:
    """The ``ancestors:`` filter of a collection's whole subtree."""
    return f'ancestors:"{item_ref(collection)}"'


def _concept(scene: Scene, notation: str, scheme: str = "domain") -> str:
    return f"workspaces/{scene.workspace.id}/conceptSchemes/{scheme}/concepts/{notation}"


def _violations(response: Any) -> set[str]:
    return {
        violation["field"]
        for detail in response.json()["error"]["details"]
        for violation in detail.get("fieldViolations", ())
    }


# -- Create: selection ---------------------------------------------------------


async def test_a_filter_run_snapshots_its_waiting_subtree_and_queues_it(
    scene: Scene, sessions: Sessions, runtime: AppRuntime
) -> None:
    current = runtime.processing_version()
    pending = await document(sessions, scene.handbook)
    nested = await document(sessions, scene.policies)
    outdated = await document(
        sessions, scene.handbook, index_status="ready", processed_version="parser=old"
    )
    await document(sessions, scene.handbook, index_status="ready", processed_version=current)
    await document(sessions, scene.handbook, index_status="failed")
    await document(sessions, scene.board)
    selector = {
        "filter": f"{_subtree(scene.handbook)} AND "
        "(document.indexingState = PENDING OR document.indexingState = OUTDATED)"
    }

    response = await _create(scene.as_editor, scene, {"selector": selector, "trigger": "API"})

    assert response.status_code == 200, response.text
    body = response.json()
    run_id = run_id_of(body)
    assert body["name"] == f"workspaces/{scene.workspace.id}/ingestionRuns/{run_id}"
    assert body["state"] == "QUEUED" and body["trigger"] == "API"
    assert body["selector"] == selector
    assert "classification" not in body
    assert body["counts"]["totalCount"] == 3 and body["counts"]["queuedCount"] == 3
    assert body["createTime"].endswith("Z") and "error" not in body
    assert set(await task_items(sessions, run_id)) == {pending.id, nested.id, outdated.id}
    # The QUEUED row is the queue: an ingestion worker claims it.
    async with sessions.begin() as session:
        action = await session.scalar(
            select(AuditLog.action).where(AuditLog.target_name == body["name"])
        )
    assert action == "CreateIngestionRun"


async def test_explicit_items_are_checked_one_by_one(scene: Scene, sessions: Sessions) -> None:
    mine = await document(sessions, scene.handbook)
    readable_only = await document(sessions, scene.board)
    hidden = await document(sessions, scene.board, published=False)

    # Readable but not processable, invisible, or absent: PERMISSION_DENIED.
    for item in (item_ref(readable_only), item_ref(hidden), f"workspaces/{scene.workspace.id}/items/{uuid4()}"):
        response = await _create(scene.as_editor, scene, {"selector": {"items": [item_ref(mine), item]}})
        assert response.status_code == 403, item
    collection = await _create(
        scene.as_editor, scene, {"selector": {"items": [item_ref(scene.handbook)]}}
    )
    assert collection.status_code == 400
    elsewhere = await _create(
        scene.as_editor, scene, {"selector": {"items": [f"workspaces/{uuid4()}/items/{mine.id}"]}}
    )
    assert elsewhere.status_code == 400

    response = await _create(scene.as_editor, scene, {"selector": {"items": [item_ref(mine)]}})
    assert response.status_code == 200
    assert set(await task_items(sessions, run_id_of(response.json()))) == {mine.id}
    assert response.json()["selector"]["items"] == [item_ref(mine)]


async def test_the_filter_silently_narrows_to_processable_collections(
    scene: Scene, sessions: Sessions, world: World
) -> None:
    handbook_document = await document(sessions, scene.handbook)
    await document(sessions, scene.board)
    await document(sessions, scene.board)

    by_state = await _create(
        scene.as_editor, scene, {"selector": {"filter": "document.indexingState = PENDING"}}
    )
    assert set(await task_items(sessions, run_id_of(by_state.json()))) == {handbook_document.id}

    # A readable subtree the editor may not process: an empty run that is already done.
    board = await _create(scene.as_editor, scene, {"selector": {"filter": _subtree(scene.board)}})
    assert board.status_code == 200
    assert board.json()["state"] == "SUCCEEDED"
    assert board.json()["counts"]["totalCount"] == 0
    assert "endTime" in board.json()

    # Nobody processes what nobody may read: an item the filter names must be readable.
    unreadable = await world.make_collection(scene.workspace, item_name="Secret")
    hidden = await _create(scene.as_editor, scene, {"selector": {"filter": _subtree(unreadable)}})
    assert hidden.status_code == 403
    # The ListItems grammar: malformed filters, unknown fields and values are the field's error.
    for text in (
        "document.indexingState =",
        "colour = RED",
        "document.indexingState = DONE",
        'ancestors:"workspaces/x/items/y"',
    ):
        response = await _create(scene.as_editor, scene, {"selector": {"filter": text}})
        assert response.status_code == 400, text
        assert _violations(response) == {"selector.filter"}, text


async def test_the_filter_selects_by_type_concept_and_source(
    scene: Scene, sessions: Sessions
) -> None:
    policy = await document(
        sessions, scene.handbook, item_name="policy.pdf", mime_type="application/pdf"
    )
    tagged = await document(sessions, scene.handbook)
    synced = await document(sessions, scene.handbook, source_code="wiki")
    plain = await document(sessions, scene.handbook)
    broken = await document(sessions, scene.handbook, index_status="failed")
    domain = await publish_scheme(
        sessions, scene.workspace.id, scene.admin.id, "domain", [C("hr", "Nhân sự")]
    )
    await label(sessions, tagged.id, domain, "hr")
    source = f"workspaces/{scene.workspace.id}/sources/wiki"

    by_type = await _create(scene.as_editor, scene, {"selector": {"filter": "itemType = PDF"}})
    by_concept = await _create(
        scene.as_editor,
        scene,
        {"selector": {"filter": f'document.concepts:"{_concept(scene, "hr")}"'}},
    )
    by_source = await _create(
        scene.as_editor, scene, {"selector": {"filter": f'document.origin.source = "{source}"'}}
    )
    # Explicit items and the filter narrow each other.
    both = await _create(
        scene.as_editor,
        scene,
        {
            "selector": {
                "items": [item_ref(plain), item_ref(broken)],
                "filter": "document.indexingState = FAILED",
            }
        },
    )

    assert set(await task_items(sessions, run_id_of(by_type.json()))) == {policy.id}
    assert set(await task_items(sessions, run_id_of(by_concept.json()))) == {tagged.id}
    assert set(await task_items(sessions, run_id_of(by_source.json()))) == {synced.id}
    assert by_source.json()["selector"] == {"filter": f'document.origin.source = "{source}"'}
    assert set(await task_items(sessions, run_id_of(both.json()))) == {broken.id}


async def test_attachments_artifacts_unsupported_unavailable_and_personal_are_never_selected(
    scene: Scene, sessions: Sessions
) -> None:
    shared = await document(sessions, scene.handbook)
    attached = await document(sessions, scene.handbook)
    await attach_to_conversation(
        sessions, attached, owner=scene.editor, session_id=scene.as_editor.session_id
    )
    await document(sessions, scene.artifacts)
    await document(sessions, scene.handbook, index_status="unsupported")
    await document(sessions, scene.handbook, stored=False)
    personal = await document(sessions, scene.personal)

    workspace_wide = await _create(
        scene.as_admin, scene, {"selector": {"filter": "document.indexingState = PENDING"}}
    )
    assert set(await task_items(sessions, run_id_of(workspace_wide.json()))) == {shared.id}

    # Named by item or by the filter, a personal document is its owner's to process.
    await set_run(sessions, run_id_of(workspace_wide.json()), status="succeeded")
    by_item = await _create(scene.as_editor, scene, {"selector": {"items": [item_ref(personal)]}})
    assert set(await task_items(sessions, run_id_of(by_item.json()))) == {personal.id}
    await set_run(sessions, run_id_of(by_item.json()), status="succeeded")
    by_filter = await _create(
        scene.as_editor, scene, {"selector": {"filter": _subtree(scene.personal)}}
    )
    assert set(await task_items(sessions, run_id_of(by_filter.json()))) == {personal.id}
    # An explicit attachment is silently left out.
    attachment = await _create(scene.as_editor, scene, {"selector": {"items": [item_ref(attached)]}})
    assert attachment.status_code == 200
    assert attachment.json()["counts"]["totalCount"] == 0


async def test_the_snapshot_is_fixed_and_documents_held_by_an_active_run_are_left_out(
    scene: Scene, sessions: Sessions
) -> None:
    before = await document(sessions, scene.handbook)
    first = await _create(scene.as_editor, scene, {"selector": {"filter": _subtree(scene.handbook)}})
    later = await document(sessions, scene.handbook)

    assert set(await task_items(sessions, run_id_of(first.json()))) == {before.id}
    second = await _create(scene.as_editor, scene, {"selector": {"filter": _subtree(scene.handbook)}})
    assert set(await task_items(sessions, run_id_of(second.json()))) == {later.id}


async def test_a_selector_is_required_and_validated(scene: Scene) -> None:
    pending = {"filter": "document.indexingState = PENDING"}
    cases = [
        {},
        {"selector": {}},
        {"selector": {"filter": "   "}},
        {"selector": {"ancestor": item_ref(scene.handbook)}},
        {"selector": {"items": [f"workspaces/{scene.workspace.id}/items/{uuid4()}" for _ in range(1001)]}},
        {"selector": pending, "trigger": "SCHEDULE"},
        {"selector": pending, "trigger": "PLATFORM_RETRY"},
    ]
    for body in cases:
        response = await _create(scene.as_editor, scene, body)
        assert response.status_code == 400, (body, response.text)
    # Someone who may process nothing is told so first, whatever the selector.
    assert (await _create(scene.as_outsider, scene, {})).status_code == 403
    assert (await _create(scene.as_viewer, scene, {"selector": pending})).status_code == 403


async def test_paused_ingestion_is_a_failed_precondition(scene: Scene, sessions: Sessions) -> None:
    await document(sessions, scene.handbook)
    await pause_ingestion(sessions, scene.workspace)

    response = await _create(
        scene.as_editor, scene, {"selector": {"filter": "document.indexingState = PENDING"}}
    )

    assert response.status_code == 400
    assert response.json()["error"]["status"] == "FAILED_PRECONDITION"
    assert response.json()["error"]["message"] == "Ingestion is paused for this workspace."


async def test_request_id_replays_and_validate_only_writes_nothing(
    scene: Scene, sessions: Sessions
) -> None:
    await document(sessions, scene.handbook)
    request_id = str(uuid4())
    body = {"selector": {"filter": "document.indexingState = PENDING"}}

    preview = await _create(scene.as_editor, scene, body, validateOnly="true")
    assert preview.status_code == 200 and preview.json()["counts"]["totalCount"] == 1
    first = await _create(scene.as_editor, scene, body, requestId=request_id)
    again = await _create(scene.as_editor, scene, body, requestId=request_id)
    other = await _create(
        scene.as_editor,
        scene,
        {"selector": {"filter": "document.indexingState = FAILED"}},
        requestId=request_id,
    )

    assert first.json()["name"] == again.json()["name"]
    assert again.json()["counts"]["totalCount"] == 1
    assert other.status_code == 400 and reason(other) == "REQUEST_ID_REUSED"
    async with sessions.begin() as session:
        assert await session.scalar(select(func.count()).select_from(IngestionRun)) == 1


async def test_the_platform_console_retries_failed_work_as_metadata(
    scene: Scene, sessions: Sessions
) -> None:
    failed = await document(sessions, scene.handbook, index_status="failed")
    failed_elsewhere = await document(sessions, scene.board, index_status="failed")
    await document(sessions, scene.personal, index_status="failed")
    await document(sessions, scene.handbook)

    response = await _create(
        scene.as_operator,
        scene,
        {"selector": {"filter": "document.indexingState = FAILED"}, "trigger": "PLATFORM_RETRY"},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["trigger"] == "PLATFORM_RETRY"
    assert "selector" not in body and "error" not in body
    assert body["counts"]["totalCount"] == 2
    assert set(await task_items(sessions, run_id_of(body))) == {failed.id, failed_elsewhere.id}
    # Platform callers can name no item, by itself or in the filter.
    for selector in ({"items": [item_ref(failed)]}, {"filter": _subtree(scene.handbook)}):
        assert (await _create(scene.as_operator, scene, {"selector": selector})).status_code == 403


# -- Create: classification ------------------------------------------------------


async def test_classification_names_published_concepts_and_is_kept_by_retry(
    scene: Scene, sessions: Sessions
) -> None:
    doc = await document(sessions, scene.handbook)
    other = await document(sessions, scene.handbook)
    domain = await publish_scheme(
        sessions,
        scene.workspace.id,
        scene.admin.id,
        "domain",
        [C("hr", "Nhân sự"), C("draft", "Nháp")],
    )
    await publish_scheme(
        sessions,
        scene.workspace.id,
        scene.admin.id,
        "org-unit",
        [C("pdt", "Phòng Đào tạo")],
        purpose="authority",
    )
    async with sessions.begin() as session:
        await session.execute(
            update(Concept).where(Concept.id == domain["draft"]).values(state="draft")
        )
    hr = _concept(scene, "hr")

    created = await _create(
        scene.as_admin,
        scene,
        {
            "selector": {"items": [item_ref(doc)]},
            "classification": {"concepts": [hr, hr], "note": "  Digitised records 2015–2024  "},
        },
    )

    assert created.status_code == 200, created.text
    expected = {"concepts": [hr], "note": "Digitised records 2015–2024"}
    assert created.json()["classification"] == expected
    run_id = run_id_of(created.json())
    async with sessions.begin() as session:
        stored = await session.get(IngestionRun, run_id)
        assert stored is not None
        assert stored.configuration["classification"]["concepts"] == [str(domain["hr"])]
    url = runs_url(scene.workspace, str(run_id))
    assert "classification" not in (await scene.as_operator.get(url)).json()
    # A retry processes again with the same context.
    await set_run(sessions, run_id, status="failed")
    await set_task(sessions, run_id, doc.id, status="failed")
    retried = await scene.as_admin.post(f"{url}:retry", json={})
    assert retried.status_code == 200, retried.text
    assert retried.json()["classification"] == expected

    selector = {"items": [item_ref(other)]}
    invalid = [
        ({"concepts": [_concept(scene, "missing")]}, "classification.concepts"),
        ({"concepts": [_concept(scene, "draft")]}, "classification.concepts"),
        ({"concepts": [_concept(scene, "pdt", "org-unit")]}, "classification.concepts"),
        ({"concepts": [f"workspaces/{scene.workspace.id}/conceptSchemes/domain"]}, "classification.concepts"),
        (
            {"concepts": [f"workspaces/{uuid4()}/conceptSchemes/domain/concepts/hr"]},
            "classification.concepts",
        ),
        (
            {"concepts": [_concept(scene, f"c{index}") for index in range(51)]},
            "classification.concepts",
        ),
        ({"note": "x" * 1001}, "classification.note"),
    ]
    for classification, field in invalid:
        response = await _create(
            scene.as_admin, scene, {"selector": selector, "classification": classification}
        )
        assert response.status_code == 400, classification
        assert _violations(response) == {field}, classification
    # A classification that says nothing is not kept.
    blank = await _create(
        scene.as_admin,
        scene,
        {"selector": selector, "classification": {"concepts": [], "note": " "}},
    )
    assert blank.status_code == 200 and "classification" not in blank.json()


async def test_classify_only_is_kept_by_retry_and_taxonomy_trigger_is_reserved(
    scene: Scene, sessions: Sessions
) -> None:
    doc = await document(sessions, scene.handbook)

    created = await _create(
        scene.as_admin,
        scene,
        {"selector": {"items": [item_ref(doc)]}, "classifyOnly": True},
    )

    assert created.status_code == 200, created.text
    assert created.json()["classifyOnly"] is True
    run_id = run_id_of(created.json())
    async with sessions.begin() as session:
        stored = await session.get(IngestionRun, run_id)
        assert stored is not None and stored.configuration["classify_only"] is True
    url = runs_url(scene.workspace, str(run_id))
    await set_run(sessions, run_id, status="failed")
    await set_task(sessions, run_id, doc.id, status="failed")
    retried = await scene.as_admin.post(f"{url}:retry", json={})
    assert retried.status_code == 200, retried.text
    assert retried.json()["classifyOnly"] is True

    taxonomy = await _create(
        scene.as_admin, scene, {"selector": {"items": [item_ref(doc)]}, "trigger": "TAXONOMY"}
    )
    assert taxonomy.status_code == 400
    assert _violations(taxonomy) == {"trigger"}


async def test_bulk_runs_come_only_from_the_script_and_read_as_trigger_bulk(
    scene: Scene, sessions: Sessions, runtime: AppRuntime
) -> None:
    doc = await document(sessions, scene.handbook)
    refused = await _create(
        scene.as_admin, scene, {"selector": {"items": [item_ref(doc)]}, "trigger": "BULK"}
    )
    assert refused.status_code == 400
    assert _violations(refused) == {"trigger"}

    runs = IngestionRuns.from_runtime(runtime)
    # CreateIngestionRun's checks for the acting member: a viewer may not process.
    with pytest.raises(PermissionDenied):
        await runs.create_bulk(
            RequestContext(Principal(scene.viewer.id), Authorizer(sessions)),
            scene.workspace.id,
            [doc.id],
        )
    record = await runs.create_bulk(
        RequestContext(Principal(scene.editor.id), Authorizer(sessions)),
        scene.workspace.id,
        [doc.id],
    )
    assert (record.trigger, record.state, record.counts.queued) == ("bulk", "queued", 1)
    async with sessions.begin() as session:
        audited = await session.scalar(
            select(func.count()).where(
                AuditLog.action == "CreateIngestionRun", AuditLog.actor_user_id == scene.editor.id
            )
        )
    assert audited == 1

    url = runs_url(scene.workspace, str(record.run_id))
    read = await scene.as_admin.get(url)
    assert read.json()["trigger"] == "BULK"
    listed = await scene.as_admin.get(
        runs_url(scene.workspace), params={"filter": "trigger = BULK"}
    )
    assert [run["name"] for run in listed.json()["ingestionRuns"]] == [read.json()["name"]]

    # A retry through the API is the caller's own run, processed by the default lane.
    await set_run(sessions, record.run_id, status="failed")
    await set_task(sessions, record.run_id, doc.id, status="failed")
    retried = await scene.as_admin.post(f"{url}:retry", json={})
    assert retried.status_code == 200, retried.text
    assert retried.json()["trigger"] == "MANUAL"


class _NamedContextualizer:
    """A contextualizer that is never called: only its model name matters here."""

    def __init__(self, model_name: str) -> None:
        self.model_name = model_name


async def test_a_new_contextualization_model_outdates_nothing_but_a_new_embedding_model_does(
    scene: Scene, sessions: Sessions, runtime: AppRuntime, fakes: Fakes
) -> None:
    indexed = await document(
        sessions, scene.handbook, index_status="ready", processed_version=runtime.processing_version()
    )
    outdated_filter = {
        "selector": {"filter": f"{_subtree(scene.handbook)} AND document.indexingState = OUTDATED"}
    }

    async def indexing_state() -> str:
        response = await scene.as_admin.get(
            f"/api/v1/workspaces/{scene.workspace.id}/items/{indexed.id}"
        )
        assert response.status_code == 200, response.text
        return response.json()["document"]["indexingState"]

    assert await indexing_state() == "SUCCEEDED"
    # Contextualization switched on, then to another model: still current.
    for model in ("first/chat-model", "second/chat-model"):
        runtime._index = ItemIndex(  # type: ignore[assignment]
            backend=fakes.index_backend,
            embedder=fakes.embedder,
            semantic_contextualizer=_NamedContextualizer(model),  # type: ignore[arg-type]
        )
        assert await indexing_state() == "SUCCEEDED"
        empty = await _create(scene.as_admin, scene, outdated_filter)
        assert empty.json()["counts"]["totalCount"] == 0

    runtime._index = ItemIndex(  # type: ignore[assignment]
        backend=fakes.index_backend, embedder=FakeEmbedder("another/embedding-model")
    )
    assert await indexing_state() == "OUTDATED"
    reprocess = await _create(scene.as_admin, scene, outdated_filter)
    assert reprocess.json()["counts"]["totalCount"] == 1


# -- Get and List ----------------------------------------------------------------


async def test_reading_runs_needs_ingestion_runs_get_and_counts_only_visible_items(
    scene: Scene, sessions: Sessions, world: World, client: ApiClient
) -> None:
    published = await document(sessions, scene.handbook)
    unpublished = await document(sessions, scene.handbook, published=False)
    board = await document(sessions, scene.board)
    created = await _create(
        scene.as_admin,
        scene,
        {"selector": {"items": [item_ref(published), item_ref(unpublished), item_ref(board)]}},
    )
    url = runs_url(scene.workspace, str(run_id_of(created.json())))
    role = await world.make_role(scene.workspace, "runreader", ["ingestionRuns.get", "ingestionRuns.list"])
    reader = await world.add_member(scene.workspace, role=role)
    await world.grant(reader, "roles/collectionViewer", on=scene.handbook)
    as_reader = await client.as_(reader)

    admin_view = (await scene.as_admin.get(url)).json()
    reader_view = (await as_reader.get(url)).json()
    operator_view = (await scene.as_operator.get(url)).json()

    assert admin_view["counts"]["totalCount"] == 3
    assert len(admin_view["selector"]["items"]) == 3
    assert reader_view["counts"]["totalCount"] == 1
    assert reader_view["selector"]["items"] == [item_ref(published)]
    assert operator_view["counts"]["totalCount"] == 3
    assert "selector" not in operator_view and "error" not in operator_view
    assert (await scene.as_editor.get(url)).status_code == 403
    assert (await scene.as_editor.get(runs_url(scene.workspace))).status_code == 403
    assert (await scene.as_admin.get(runs_url(scene.workspace, str(uuid4())))).status_code == 404
    assert (await scene.as_admin.get(runs_url(scene.workspace, "not-a-run"))).status_code == 400


async def test_the_selector_filter_is_echoed_only_to_readers_of_what_it_names(
    scene: Scene, sessions: Sessions, world: World, client: ApiClient
) -> None:
    await document(sessions, scene.board)
    created = await _create(scene.as_admin, scene, {"selector": {"filter": _subtree(scene.board)}})
    assert created.status_code == 200, created.text
    url = runs_url(scene.workspace, str(run_id_of(created.json())))
    role = await world.make_role(
        scene.workspace, "runreader", ["ingestionRuns.get", "ingestionRuns.list"]
    )
    reader = await world.add_member(scene.workspace, role=role)
    board_reader = await world.add_member(scene.workspace, role=role)
    await world.grant(board_reader, "roles/collectionViewer", on=scene.board)

    hidden = (await (await client.as_(reader)).get(url)).json()
    shown = (await (await client.as_(board_reader)).get(url)).json()
    listed = (await (await client.as_(reader)).get(runs_url(scene.workspace))).json()

    assert "filter" not in hidden.get("selector", {})
    assert "filter" not in listed["ingestionRuns"][0].get("selector", {})
    assert shown["selector"]["filter"] == _subtree(scene.board)


async def test_list_pages_filters_and_orders_runs(
    scene: Scene, sessions: Sessions, world: World, client: ApiClient
) -> None:
    names = []
    for _ in range(3):
        doc = await document(sessions, scene.handbook)
        created = await _create(scene.as_admin, scene, {"selector": {"items": [item_ref(doc)]}})
        names.append(created.json()["name"])
    await set_run(sessions, run_id_of({"name": names[0]}), status="cancelled")
    url = runs_url(scene.workspace)

    first = (await scene.as_admin.get(url, params={"pageSize": 2})).json()
    second = (
        await scene.as_admin.get(
            url, params={"pageSize": 2, "pageToken": first["nextPageToken"]}
        )
    ).json()
    oldest_first = (await scene.as_admin.get(url, params={"orderBy": "createTime"})).json()
    cancelled = (await scene.as_admin.get(url, params={"filter": "state = CANCELLED"})).json()
    manual = (await scene.as_admin.get(url, params={"filter": "trigger = MANUAL"})).json()

    assert [run["name"] for run in first["ingestionRuns"] + second["ingestionRuns"]] == names[::-1]
    assert "nextPageToken" not in second
    assert [run["name"] for run in oldest_first["ingestionRuns"]] == names
    assert [run["name"] for run in cancelled["ingestionRuns"]] == [names[0]]
    assert len(manual["ingestionRuns"]) == 3
    assert (await scene.as_admin.get(url, params={"filter": "owner = x"})).status_code == 400
    assert (await scene.as_admin.get(url, params={"orderBy": "state"})).status_code == 400


async def test_platform_callers_list_runs_across_workspaces_and_members_cannot(
    scene: Scene, sessions: Sessions, world: World, client: ApiClient
) -> None:
    doc = await document(sessions, scene.handbook)
    await _create(scene.as_admin, scene, {"selector": {"items": [item_ref(doc)]}})
    other_admin = await world.make_user()
    other = await world.make_workspace(other_admin)
    other_root = await world.make_collection(other)
    other_doc = await document(sessions, other_root)
    await (await client.as_(other_admin)).post(
        runs_url(other), json={"selector": {"items": [item_ref(other_doc)]}}
    )

    across = await scene.as_operator.get(runs_url("-"))

    assert across.status_code == 200
    runs = across.json()["ingestionRuns"]
    assert {run["name"].split("/")[1] for run in runs} == {str(scene.workspace.id), str(other.id)}
    assert all("selector" not in run and "error" not in run for run in runs)
    assert (await scene.as_admin.get(runs_url("-"))).status_code == 403


# -- Cancel and retry --------------------------------------------------------------


async def test_cancel_settles_an_unclaimed_run_at_once_and_only_once(
    scene: Scene, sessions: Sessions
) -> None:
    doc = await document(sessions, scene.handbook)
    created = await _create(scene.as_editor, scene, {"selector": {"items": [item_ref(doc)]}})
    run_id = run_id_of(created.json())
    url = runs_url(scene.workspace, f"{run_id}:cancel")

    assert (await scene.as_editor.post(url, json={})).status_code == 403
    response = await scene.as_admin.post(url, json={})

    assert response.status_code == 200
    assert response.json()["state"] == "CANCELLED"
    assert response.json()["counts"]["cancelledCount"] == 1
    # No worker holds the run: the cancel finishes it now.
    assert "endTime" in response.json()
    async with sessions.begin() as session:
        run = await session.get(IngestionRun, run_id)
        assert run is not None and run.finished_at is not None
    again = await scene.as_admin.post(url, json={})
    assert again.status_code == 400 and again.json()["error"]["status"] == "FAILED_PRECONDITION"
    missing = await scene.as_admin.post(runs_url(scene.workspace, f"{uuid4()}:cancel"), json={})
    assert missing.status_code == 404


async def test_retry_takes_failed_and_cancelled_tasks_into_a_new_run(
    scene: Scene, sessions: Sessions
) -> None:
    done = await document(sessions, scene.handbook)
    broken = await document(sessions, scene.handbook)
    stopped = await document(sessions, scene.handbook)
    board = await document(sessions, scene.board)
    created = await _create(
        scene.as_admin,
        scene,
        {"selector": {"items": [item_ref(item) for item in (done, broken, stopped, board)]}},
    )
    run_id = run_id_of(created.json())
    url = runs_url(scene.workspace, f"{run_id}:retry")

    running = await scene.as_admin.post(url, json={})
    assert running.status_code == 400 and running.json()["error"]["status"] == "FAILED_PRECONDITION"

    await set_run(sessions, run_id, status="failed")
    await set_task(sessions, run_id, done.id, status="succeeded")
    await set_task(sessions, run_id, broken.id, status="failed")
    await set_task(sessions, run_id, stopped.id, status="cancelled")
    await set_task(sessions, run_id, board.id, status="failed")
    request_id = str(uuid4())

    # The editor may only process the handbook: the board document is left out.
    retried = await scene.as_editor.post(url, json={}, params={"requestId": request_id})
    replayed = await scene.as_editor.post(url, json={}, params={"requestId": request_id})

    assert retried.status_code == 200, retried.text
    body = retried.json()
    assert body["retryOf"] == f"workspaces/{scene.workspace.id}/ingestionRuns/{run_id}"
    assert body["trigger"] == "MANUAL" and body["state"] == "QUEUED"
    assert set(await task_items(sessions, run_id_of(body))) == {broken.id, stopped.id}
    assert replayed.json()["name"] == body["name"]
    assert (await scene.as_outsider.post(url, json={})).status_code == 403


async def test_reading_images_needs_the_vision_model(scene: Scene, sessions: Sessions) -> None:
    target = await document(sessions, scene.handbook)

    response = await _create(
        scene.as_admin, scene, {"selector": {"items": [item_ref(target)]}, "readImages": True}
    )

    assert response.status_code == 400, response.text
    assert reason(response) == "VISION_MODEL_UNAVAILABLE"


async def test_a_run_reads_images_when_asked_and_its_retry_keeps_it(
    scene: Scene, sessions: Sessions, runtime: AppRuntime, monkeypatch: pytest.MonkeyPatch
) -> None:
    vision = VisionModel(api_key="key", base_url="https://vision.test", model="vision")
    monkeypatch.setattr(runtime, "vision_model", lambda: vision)
    slides = await document(sessions, scene.handbook)
    memo = await document(sessions, scene.handbook)

    reading = await _create(
        scene.as_admin, scene, {"selector": {"items": [item_ref(slides)]}, "readImages": True}
    )
    plain = await _create(scene.as_admin, scene, {"selector": {"items": [item_ref(memo)]}})

    assert reading.status_code == 200, reading.text
    assert reading.json()["readImages"] is True
    assert plain.json()["readImages"] is False
    run_id = run_id_of(reading.json())
    await set_run(sessions, run_id, status="failed")
    await set_task(sessions, run_id, slides.id, status="failed")
    retried = await scene.as_admin.post(runs_url(scene.workspace, f"{run_id}:retry"), json={})
    assert retried.status_code == 200, retried.text
    assert retried.json()["readImages"] is True


async def test_a_document_names_its_latest_run_and_why_it_failed(
    scene: Scene, sessions: Sessions
) -> None:
    broken = await document(sessions, scene.handbook)
    done = await document(sessions, scene.handbook)
    created = await _create(
        scene.as_admin, scene, {"selector": {"items": [item_ref(broken), item_ref(done)]}}
    )
    run_id = run_id_of(created.json())
    error = {"code": 13, "message": "The file has no text to index."}
    await set_run(sessions, run_id, status="failed")
    await set_task(sessions, run_id, broken.id, status="failed", error=error)
    await set_task(sessions, run_id, done.id, status="succeeded")

    async def index_status(item: Item, status: str) -> None:
        async with sessions.begin() as session:
            await session.execute(
                update(ItemIndexState)
                .where(ItemIndexState.item_id == item.id)
                .values(index_status=status)
            )

    async def facet(item: Item) -> dict[str, Any]:
        response = await scene.as_admin.get(f"/api/v1/workspaces/{scene.workspace.id}/items/{item.id}")
        assert response.status_code == 200, response.text
        return response.json()["document"]

    await index_status(broken, "failed")
    run = f"workspaces/{scene.workspace.id}/ingestionRuns/{run_id}"
    failed = await facet(broken)
    assert failed["indexingState"] == "FAILED"
    assert failed["lastIngestionRun"] == run and failed["indexingError"] == error
    succeeded = await facet(done)
    assert succeeded["lastIngestionRun"] == run and succeeded.get("indexingError") is None
    # A later content change resets the state, and with it the reason; the run stays named.
    await index_status(broken, "pending")
    reset = await facet(broken)
    assert reset["lastIngestionRun"] == run and reset.get("indexingError") is None


# -- Summarize ---------------------------------------------------------------------


async def test_summarize_reports_queue_throughput_failures_and_error_classes(
    scene: Scene, sessions: Sessions, world: World, client: ApiClient
) -> None:
    docs = [await document(sessions, scene.handbook) for _ in range(5)]
    created = await _create(
        scene.as_admin, scene, {"selector": {"items": [item_ref(doc) for doc in docs]}}
    )
    run_id = run_id_of(created.json())
    now = datetime.now(UTC)
    for doc in docs[:2]:
        await set_task(sessions, run_id, doc.id, status="succeeded", finished_at=now)
    await set_task(
        sessions, run_id, docs[2].id, status="failed", error_class="unsupported_format", finished_at=now
    )
    await set_task(sessions, run_id, docs[3].id, status="running")
    other = await world.make_workspace(await world.make_user())
    url = runs_url(scene.workspace) + ":summarize"

    mine = await scene.as_admin.get(url)
    across = await scene.as_operator.get(runs_url("-") + ":summarize")
    future = await scene.as_admin.get(
        url, params={"filter": f'createTime >= "{(now + timedelta(hours=1)).isoformat()}"'}
    )

    assert mine.status_code == 200, mine.text
    (summary,) = mine.json()["workspaceSummaries"]
    assert summary == {
        "workspace": f"workspaces/{scene.workspace.id}",
        "queuedTaskCount": 1,
        "runningTaskCount": 1,
        "throughputPerHour": 2.0,
        "failureRate": pytest.approx(1 / 3),
        "errorClasses": [{"errorClass": "unsupported_format", "taskCount": 1}],
    }
    rows = {row["workspace"]: row for row in across.json()["workspaceSummaries"]}
    assert set(rows) >= {f"workspaces/{scene.workspace.id}", f"workspaces/{other.id}"}
    assert rows[f"workspaces/{other.id}"]["queuedTaskCount"] == 0
    assert future.json()["workspaceSummaries"][0]["queuedTaskCount"] == 0
    assert (await scene.as_admin.get(runs_url("-") + ":summarize")).status_code == 403
    assert (await scene.as_editor.get(url)).status_code == 403
    assert (await scene.as_admin.get(url, params={"filter": "state = FAILED"})).status_code == 400
