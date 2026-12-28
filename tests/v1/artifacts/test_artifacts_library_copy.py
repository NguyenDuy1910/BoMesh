"""Each artifact's copy in its owner's My files (``item_model.md`` §4.5)."""

from __future__ import annotations

import asyncio
import io
import zipfile
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select

from artifacts_support import Scene, artifact_id, draft, review, revise, script
from bomesh.db.models import Item, ItemRevision
from bomesh.iam.authorizer import Principal, WorkspaceAccess
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts import library_copy
from bomesh.services.artifacts.artifact_store import ArtifactService
from bomesh.services.artifacts.library_copy import keep_library_copies, sync_workspace_copies
from bomesh.services.artifacts.support import ArtifactDeps
from bomesh.services.knowledge_items.item_store import artifact_copy_id, personal_collection_id
from harness import Sessions

pytestmark = pytest.mark.asyncio


@pytest.fixture
def copies(runtime: AppRuntime) -> ArtifactService:
    """Copies on, as the API's startup turns them on; edits rest 0.3 s instead of 30 s."""
    keep_library_copies(runtime)
    engine = runtime.artifact_service()
    engine.copy_quiet_seconds = 0.3
    return engine


async def synced(engine: ArtifactService) -> None:
    """Every scheduled copy sync has run."""
    while engine._copy_tasks:
        await asyncio.gather(*list(engine._copy_tasks), return_exceptions=True)


def url(name: str, suffix: str = "") -> str:
    return f"/api/v1/{name}{suffix}"


def copy_id_of(scene: Scene, artifact: dict[str, Any]) -> UUID:
    return artifact_copy_id(scene.workspace.id, artifact_id(artifact["name"]))


async def copy_of(sessions: Sessions, copy_id: UUID) -> tuple[Item | None, list[ItemRevision]]:
    async with sessions() as session:
        item = await session.get(Item, copy_id)
        revisions = list(
            await session.scalars(
                select(ItemRevision)
                .where(ItemRevision.item_id == copy_id)
                .order_by(ItemRevision.revision_number)
            )
        )
    return item, revisions


async def word_text(engine: ArtifactService, item: Item, revision: ItemRevision) -> str:
    data = await engine.read_revision(item, revision)
    with zipfile.ZipFile(io.BytesIO(data)) as document:
        return document.read("word/document.xml").decode()


async def commit(scene: Scene, artifact: dict[str, Any], text: str) -> None:
    response = await scene.as_owner.post(url(artifact["name"], ":commit"), json={"text": text})
    assert response.status_code == 200, response.text


async def test_a_finished_draft_is_a_word_document_in_its_owners_my_files(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, copies: ArtifactService
) -> None:
    artifact = await draft(scene, runtime, "# Trip\n\nBook economy class.", displayName="Trip plan")
    await synced(copies)

    copy_id = copy_id_of(scene, artifact)
    shown = (await scene.as_owner.get(url(artifact["name"]))).json()
    assert shown["libraryItem"] == f"workspaces/{scene.workspace.id}/items/{copy_id}"
    item = (await scene.as_owner.get(url(shown["libraryItem"]))).json()
    assert (item["displayName"], item["itemKind"], item["itemType"]) == ("Trip plan", "DOCUMENT", "WORD")
    personal = personal_collection_id(scene.workspace.id, scene.owner.id)
    assert item["parentItem"] == f"workspaces/{scene.workspace.id}/items/{personal}"
    assert item["document"]["collectionKind"] == "PERSONAL"
    assert item["document"]["publicationState"] == "PUBLISHED"
    assert item["document"]["contentState"] == "AVAILABLE"
    assert item["document"]["indexingState"] == "PENDING"
    stored, revisions = await copy_of(sessions, copy_id)
    assert stored is not None and [r.external_version for r in revisions] == ["1"]
    assert revisions[0].file_name == "Trip plan.docx"
    assert "Book economy class." in await word_text(copies, stored, revisions[0])


async def test_a_space_artifact_is_copied_to_its_owner_only(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, copies: ArtifactService
) -> None:
    artifact = await draft(
        scene, runtime, sourceItems=[scene.item(scene.policy)], space=scene.space_name, audience="SPACE"
    )
    await synced(copies)

    copy_id = copy_id_of(scene, artifact)
    as_reader = (await scene.as_reader.get(url(artifact["name"]))).json()
    assert "libraryItem" not in as_reader
    assert (await scene.as_reader.get(url(f"workspaces/{scene.workspace.id}/items/{copy_id}"))).status_code in (403, 404)
    stored, _ = await copy_of(sessions, copy_id)
    assert stored is not None
    assert stored.parent_item_id == personal_collection_id(scene.workspace.id, scene.owner.id)


async def test_a_new_assistant_revision_revises_the_same_copy(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, copies: ArtifactService
) -> None:
    artifact = await draft(scene, runtime, "# Trip\n\nFirst plan.")
    await synced(copies)
    script(runtime, "# Trip\n\nSecond plan.")
    done = await revise(scene, artifact, "Rewrite it.")
    assert "error" not in done, done
    await synced(copies)

    stored, revisions = await copy_of(sessions, copy_id_of(scene, artifact))
    assert stored is not None
    assert [(r.revision_number, r.external_version) for r in revisions] == [(1, "1"), (2, "2")]
    assert stored.current_revision_id == revisions[1].id
    assert "Second plan." in await word_text(copies, stored, revisions[1])


async def test_a_burst_of_edits_becomes_one_copy_revision(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, copies: ArtifactService
) -> None:
    artifact = await draft(scene, runtime, "# Notes\n\nStart.")
    await synced(copies)

    for text in ("# Notes\n\nOne.", "# Notes\n\nTwo.", "# Notes\n\nThree."):
        await commit(scene, artifact, text)
    await synced(copies)

    stored, revisions = await copy_of(sessions, copy_id_of(scene, artifact))
    assert stored is not None
    assert [r.external_version for r in revisions] == ["1", "4"]
    assert "Three." in await word_text(copies, stored, revisions[1])


async def test_a_deleted_copy_is_never_recreated_and_outlives_its_artifact(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, copies: ArtifactService
) -> None:
    artifact = await draft(scene, runtime)
    await synced(copies)
    copy_id = copy_id_of(scene, artifact)
    deleted = await scene.as_owner.delete(url(f"workspaces/{scene.workspace.id}/items/{copy_id}"))
    assert deleted.status_code == 200, deleted.text

    await commit(scene, artifact, "# Draft\n\nEdited.")
    await synced(copies)

    stored, revisions = await copy_of(sessions, copy_id)
    assert stored is not None and stored.deleted_at is not None
    assert [r.external_version for r in revisions] == ["1"]
    assert "libraryItem" not in (await scene.as_owner.get(url(artifact["name"]))).json()

    kept = await draft(scene, runtime)
    await synced(copies)
    gone = await scene.as_owner.delete(url(kept["name"]))
    assert gone.status_code == 200, gone.text
    stored, _ = await copy_of(sessions, copy_id_of(scene, kept))
    assert stored is not None and stored.deleted_at is None


async def test_a_failed_sync_never_fails_the_artifact_and_the_next_revision_retries(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    copies: ArtifactService,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rendering = library_copy.render

    async def broken(*args: Any, **kwargs: Any) -> bytes:
        raise RuntimeError("converter down")

    monkeypatch.setattr(library_copy, "render", broken)
    artifact = await draft(scene, runtime)
    await commit(scene, artifact, "# Draft\n\nEdited while broken.")
    await synced(copies)

    assert (await scene.as_owner.get(url(artifact["name"]))).json()["state"] == "ACTIVE"
    stored, _ = await copy_of(sessions, copy_id_of(scene, artifact))
    assert stored is None

    monkeypatch.setattr(library_copy, "render", rendering)
    await commit(scene, artifact, "# Draft\n\nEdited again.")
    await synced(copies)

    stored, revisions = await copy_of(sessions, copy_id_of(scene, artifact))
    assert stored is not None and [r.external_version for r in revisions] == ["3"]
    assert "Edited again." in await word_text(copies, stored, revisions[0])


async def test_a_file_reuses_its_revision_and_an_image_is_not_copied(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, copies: ArtifactService
) -> None:
    access = WorkspaceAccess(Principal(scene.owner.id), scene.workspace.id, runtime.authorizer_factory())

    table = await copies.record_generated(
        access, conversation_id=None, file_name="totals.csv", mime_type="text/csv", data=b"a\n1\n", summary="v1"
    )
    picture = await copies.record_generated(
        access, conversation_id=None, file_name="chart.png", mime_type="image/png", data=b"\x89PNG", summary="v1"
    )
    await synced(copies)

    stored, revisions = await copy_of(sessions, artifact_copy_id(scene.workspace.id, table.artifact_id))
    async with sessions() as session:
        original = await session.scalar(select(ItemRevision).where(ItemRevision.item_id == table.artifact_id))
    assert stored is not None and original is not None
    assert (stored.item_name, stored.item_type) == (table.display_name, "spreadsheet")
    assert [(r.content_id, r.file_name) for r in revisions] == [(original.content_id, "totals.csv")]
    assert (await copy_of(sessions, artifact_copy_id(scene.workspace.id, picture.artifact_id)))[0] is None


async def test_an_evidence_review_is_copied_as_markdown(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, copies: ArtifactService
) -> None:
    artifact = await review(scene, runtime, sessions)
    await synced(copies)

    stored, revisions = await copy_of(sessions, copy_id_of(scene, artifact))
    assert stored is not None and stored.item_name == "Vendors"
    assert [r.mime_type for r in revisions] == ["text/markdown"]
    text = (await copies.read_revision(stored, revisions[0])).decode()
    assert "Plan A" in text and "Economy only." in text


async def test_the_catch_up_copies_existing_artifacts_once(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await draft(scene, runtime)  # copies are off: written before they existed
    deps = ArtifactDeps.from_runtime(runtime)

    first = await sync_workspace_copies(deps, scene.workspace.id, owner_id=scene.owner.id)
    second = await sync_workspace_copies(deps, scene.workspace.id)

    assert (first, second) == ((1, 1), (0, 1))
    stored, revisions = await copy_of(sessions, copy_id_of(scene, artifact))
    assert stored is not None and len(revisions) == 1
