"""The agent's resource read: a document's Structured Document as Markdown.

A processed document is read from its stored Structured Document and never
parsed again; one without parses its original once, never converting it.
"""

from __future__ import annotations

import unicodedata
from datetime import date, timedelta
from io import BytesIO
from typing import Any
from uuid import UUID

import docx
import pytest
from docling_core.types.doc import DocItemLabel, DoclingDocument, ImageRef, Size

from bomesh.agent import COLLECTION_MIME_TYPE, ResourceQuery, ResourceRef, ResourceText
from bomesh.document_structure import StructureManifest
from bomesh.iam.authorizer import Authorizer, Principal, WorkspaceAccess
from bomesh.runtime import AppRuntime
from bomesh.db.engine import transaction_scope
from bomesh.db.models import Artifact, Item
from bomesh.services import DocumentNotFoundError
from bomesh.services.agent_runtime.item_resource_resolver import ItemResourceResolver
from bomesh.services.knowledge_items.item_store import ItemService, artifact_copy_id, ensure_personal_collection
from harness import World
from knowledge_support import Knowledge, upload

pytestmark = pytest.mark.asyncio

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _resolver(runtime: AppRuntime, knowledge: Knowledge, user: Any, workspace: Any) -> ItemResourceResolver:
    return ItemResourceResolver(
        runtime.sessions(),
        access=WorkspaceAccess(Principal(user.id), workspace.id, Authorizer(knowledge.sessions)),
        structures=runtime.structure_store(),
        originals=runtime.original_parser(),
        max_read_characters=10_000,
    )


def _ref(item_id: UUID) -> ResourceRef:
    return ResourceRef(id=str(item_id), name="document", mime_type="application/octet-stream")


async def _read(
    resolver: ItemResourceResolver, item_id: UUID, *, offset: int = 1, limit: int | None = None, max_characters: int = 10_000
) -> ResourceText:
    return await resolver.read(_ref(item_id), offset=offset, limit=limit, max_characters=max_characters)


async def test_a_processed_document_is_read_from_its_structure(
    world: World, knowledge: Knowledge, runtime: AppRuntime, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    collection = await world.make_collection(workspace)
    document = await world.make_document(collection)
    structure = DoclingDocument(name="plan")
    structure.add_heading("Budget", level=1)
    structure.add_text(label=DocItemLabel.TEXT, text="Travel takes most of it.")
    structure.add_picture(
        image=ImageRef(mimetype="image/png", dpi=72, size=Size(width=64, height=64), uri=f"{'a' * 64}.png")
    )
    await knowledge.store_structure(document, structure)

    async def never(*args: Any, **kwargs: Any) -> Any:
        raise AssertionError("a processed document is never parsed again")

    monkeypatch.setattr(runtime.structure_store(), "ensure", never)
    resolver = _resolver(runtime, knowledge, admin, workspace)

    whole = await _read(resolver, document.id)
    first = await _read(resolver, document.id, max_characters=12)

    assert whole.text == "## Budget\n\nTravel takes most of it.\n\n<!-- image -->"
    assert (whole.first_line, whole.last_line, whole.total_lines) == (1, 5, 5)
    # Page after page gives the whole text, a line longer than a page included.
    pages = [first]
    while pages[-1].last_line < pages[-1].total_lines:
        pages.append(await _read(resolver, document.id, offset=pages[-1].last_line + 1, max_characters=12))
    assert first.text.startswith("## Budget") and all(len(page.text) <= 12 for page in pages)
    assert "".join("".join(page.text.split()) for page in pages) == "".join(whole.text.split())
    past = await _read(resolver, document.id, offset=6)
    assert (past.text, past.last_line) == ("", 5)


async def test_an_unprocessed_document_is_parsed_once_without_conversion(
    client, world: World, knowledge: Knowledge, runtime: AppRuntime, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    collection = await world.make_collection(workspace)
    word = docx.Document()
    word.add_paragraph("Twelve days of leave a year.")
    data = BytesIO()
    word.save(data)
    response = await upload(
        await client.as_(admin), collection, data=data.getvalue(), file_name="leave.docx", mime_type=DOCX
    )
    assert response.status_code == 200, response.text
    document_id = UUID(response.json()["name"].rsplit("/", 1)[1])
    structures = runtime.structure_store()
    calls: list[dict[str, Any]] = []
    original = structures.ensure

    async def recorded(*args: Any, **kwargs: Any) -> Any:
        calls.append(kwargs)
        return await original(*args, **kwargs)

    monkeypatch.setattr(structures, "ensure", recorded)
    resolver = _resolver(runtime, knowledge, admin, workspace)

    first = await _read(resolver, document_id)
    second = await _read(resolver, document_id)

    assert first.text == second.text == "Twelve days of leave a year."
    assert len(calls) == 1 and calls[0]["convert"] is False
    revision = (await knowledge.row(document_id)).current_revision
    assert revision is not None and StructureManifest.parse(revision.exports) is not None


def _collection(item_id: UUID) -> ResourceRef:
    return ResourceRef(id=str(item_id), name="collection", mime_type=COLLECTION_MIME_TYPE)


async def test_a_collection_holds_its_readable_published_entries_at_any_depth(
    world: World, knowledge: Knowledge, runtime: AppRuntime
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    reader = await world.add_member(workspace)
    root = await world.make_collection(workspace, item_name="Course plans", grants={reader: "roles/collectionViewer"})
    folder = await world.make_collection(workspace, root, item_name="Archive")
    plans = [await world.make_document(root, item_name=f"Plan {letter}") for letter in "BC"]
    plans.append(await world.make_document(folder, item_name="Plan A"))
    await world.make_document(root, item_name="Draft plan", published=False)
    hidden = await world.make_collection(workspace, item_name="Restricted")
    resolver = _resolver(runtime, knowledge, reader, workspace)

    within = (_collection(root.id),)
    first = await resolver.find(ResourceQuery(order="name", limit=3), within=within)
    rest = await resolver.find(ResourceQuery(order="name", offset=4, limit=3), within=within)

    # Sub-collections first, then published documents by name; the draft is never listed.
    assert first.total == rest.total == 4
    assert [entry.resource.name for entry in first.entries] == ["Archive", "Plan A", "Plan B"]
    assert first.entries[0].resource.id == str(folder.id) and first.entries[0].resource.is_collection
    assert [entry.resource.name for entry in rest.entries] == ["Plan C"]
    listed = {entry.resource.id for entry in (*first.entries, *rest.entries)}
    assert listed - {str(folder.id)} == {str(p.id) for p in plans}
    assert [entry.location for entry in first.entries] == ["Course plans", "Archive", "Course plans"]
    # A collection the caller cannot read is refused like an absent one.
    with pytest.raises(DocumentNotFoundError):
        await resolver.find(ResourceQuery(), within=(_collection(hidden.id),))


async def test_my_files_lists_every_upload_once_indexed_or_not(
    world: World, knowledge: Knowledge, runtime: AppRuntime
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    member = await world.add_member(workspace)
    async with transaction_scope(knowledge.sessions) as session:
        own_id = await ensure_personal_collection(session, workspace.id, member.id)
    own = await knowledge.row(own_id)
    copies = [await world.make_document(own, item_name="Routing.pptx", creator=member) for _ in range(2)]
    newest = copies[-1]
    draft = await world.make_document(own, item_name="My draft.docx", published=False, creator=member)
    shared = await world.make_collection(workspace, item_name="Shared", grants={member: "roles/collectionViewer"})
    twins = [await world.make_document(shared, item_name="Notes.pdf") for _ in range(2)]
    resolver = _resolver(runtime, knowledge, member, workspace)

    mine = await resolver.find(ResourceQuery(), within=(_collection(own_id),))
    folder = await resolver.find(ResourceQuery(), within=(_collection(shared.id),))

    # Nothing here is indexed; the same upload is one entry, the newest.
    assert mine.total == 2
    assert [(entry.resource.id, entry.copies) for entry in mine.entries] == [(str(draft.id), 1), (str(newest.id), 2)]
    assert mine.entries[0].resource.address == f"/doc/{draft.id}"
    # In a shared folder two documents of one name stay two documents.
    assert {entry.resource.id for entry in folder.entries} == {str(twin.id) for twin in twins}

    # The copies are one file: once one of them has been read, it is the one offered.
    older = next(copy for copy in copies if copy.id != newest.id)
    await knowledge.store_structure(older, DoclingDocument(name="routing"))
    again = await resolver.find(ResourceQuery(), within=(_collection(own_id),))
    assert str(older.id) in {entry.resource.id for entry in again.entries}


async def test_resources_are_found_by_their_facts(
    world: World, knowledge: Knowledge, runtime: AppRuntime
) -> None:
    admin = await world.make_user()
    workspace = await world.make_workspace(admin)
    member, other = await world.add_member(workspace), await world.add_member(workspace)
    async with transaction_scope(knowledge.sessions) as session:
        own_id = await ensure_personal_collection(session, workspace.id, member.id)
        others_id = await ensure_personal_collection(session, workspace.id, other.id)
    own = await knowledge.row(own_id)

    async def work(name: str, kind: str, *, deleted: bool = False) -> tuple[UUID, UUID]:
        """A Work artifact and its copy in My files."""
        async with transaction_scope(knowledge.sessions) as session:
            item = await ItemService(session).create_artifact_item(
                workspace.id, member.id, item_name=name, mime_type=DOCX, file_name=f"{name}.docx"
            )
            session.add(Artifact(item_id=item.id, kind=kind))
            if deleted:
                item.deleted_at = item.created_at
            copy = Item(
                id=artifact_copy_id(workspace.id, item.id), tenant_id=workspace.id, item_kind="document",
                item_type="word", parent_item_id=own_id, item_name=name, purpose="knowledge",
                is_published=False, owner_user_id=member.id, created_by_user_id=member.id,
            )
            session.add(copy)
            return item.id, copy.id

    upload_ = await world.make_document(own, item_name="Bài giảng Mạng máy tính.pdf", published=False, creator=member)
    first_quiz, _ = await work("Đề mạng chương 1", "quiz")
    last_quiz, last_copy = await work("Đề mạng chương 2", "quiz")
    _, gone_copy = await work("Đề mạng cũ", "quiz", deleted=True)
    await work("Báo cáo mạng LAN", "draft")
    shared = await world.make_collection(workspace, item_name="Shared", grants={member: "roles/collectionViewer"})
    public = await world.make_document(shared, item_name="Quy chế mạng.pdf")
    await world.make_document(await knowledge.row(others_id), item_name="Mạng của người khác.pdf", creator=other)
    resolver = _resolver(runtime, knowledge, member, workspace)

    async def names(**facts: Any) -> list[str]:
        return [entry.resource.name for entry in (await resolver.find(ResourceQuery(**facts))).entries]

    # "The last quiz about networks I made": one answer, the work itself.
    latest = await resolver.find(ResourceQuery(name="mạng", types=("quiz",), origin="made", limit=1))
    (entry,) = latest.entries
    assert (entry.resource.id, entry.resource.address, entry.type) == (str(last_copy), f"/work/{last_quiz}", "quiz")
    assert latest.total == 2 and entry.location == "My files"
    # Work that was deleted is only the file it left.
    assert await names(types=("word",)) == ["Đề mạng cũ"]
    gone = (await resolver.find(ResourceQuery(types=("word",)))).entries[0]
    assert gone.resource.address == f"/doc/{gone_copy}" and gone.made_by_assistant
    # Whose, where and of what kind; never what the caller cannot read.
    assert await names(origin="uploaded") == ["Bài giảng Mạng máy tính.pdf"]
    assert await names(types=("pdf",), order="name") == ["Bài giảng Mạng máy tính.pdf", "Quy chế mạng.pdf"]
    assert await names(types=("collection",), name="shared") == ["Shared"]
    places = (await resolver.find(ResourceQuery(types=("collection",), order="name"))).entries
    assert [place.resource.address for place in places] == ["/knowledge/library?tab=files", f"/knowledge?kb={shared.id}"]
    assert await names(added_from=date.today() + timedelta(days=2)) == []
    assert (await names())[0] == "Quy chế mạng.pdf"
    assert (await names(order="oldest", types=("pdf", "quiz")))[0] == "Bài giảng Mạng máy tính.pdf"
    # Names match whatever the case, and without accents; a word typed with them keeps them.
    assert await names(name="MANG chuong 1") == ["Đề mạng chương 1"]
    assert await names(name="de mang cu") == ["Đề mạng cũ"]
    assert await names(name="mãng") == []
    decomposed = unicodedata.normalize("NFD", "Điện tử số.pdf")
    await world.make_document(shared, item_name=decomposed)
    assert await names(name="dien tu") == await names(name="điện tử") == [decomposed]
    # No name holds every word: the closest first, said as such.
    partial = await resolver.find(ResourceQuery(name="mạng chương 9"))
    assert partial.partial and {str(entry.resource.name) for entry in partial.entries[:2]} == {
        "Đề mạng chương 1", "Đề mạng chương 2",
    }
    # Named documents and collections are the limit.
    scope = (_ref(public.id), _collection(own_id))
    assert len((await resolver.find(ResourceQuery(name="mạng"), within=scope)).entries) == 6
    only = await resolver.find(ResourceQuery(), within=(_ref(upload_.id),))
    assert [found.resource.id for found in only.entries] == [str(upload_.id)]
    assert first_quiz != last_quiz
