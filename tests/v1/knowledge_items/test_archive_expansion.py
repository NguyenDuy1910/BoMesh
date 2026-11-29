"""A RAR or 7z upload expands into ordinary pending Documents, like a ZIP."""

from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from archive_fixtures import rar4, seven_zip
from knowledge_support import upload
from sqlalchemy import select

from bomesh.db.models import Item, ItemUpload
from bomesh.storage.keys import content_key

pytestmark = pytest.mark.asyncio

EDITOR = "roles/collectionEditor"


async def _expand(client: Any, world: Any, runtime: Any, data: bytes, file_name: str) -> tuple[Any, UUID]:
    admin = await world.make_user()
    ws = await world.make_workspace(admin)
    editor = await world.add_member(ws)
    root = await world.make_collection(ws, grants={editor: EDITOR})
    response = await upload(
        await client.as_(editor), root, data=data, file_name=file_name, mime_type="application/octet-stream"
    )
    assert response.status_code == 200, response.text
    assert response.json()["itemType"] == "ARCHIVE"
    archive_id = UUID(response.json()["name"].rsplit("/", 1)[1])
    result = await runtime.archive_expansion_service().expand_if_archive(
        archive_id, tenant_id=ws.id, processed_version="test-v1"
    )
    assert result is not None
    return result, archive_id


async def _children(sessions: Any, archive_id: UUID) -> dict[str, Item]:
    async with sessions() as session:
        rows = await session.execute(
            select(ItemUpload.archive_path, Item)
            .join(Item, Item.id == ItemUpload.item_id)
            .where(ItemUpload.archive_item_id == archive_id)
        )
        return {path: item for path, item in rows.all()}


async def test_a_rar_expands_with_the_zip_policies(client, world, runtime, sessions, fakes) -> None:
    data = rar4(
        [
            ("handbook", b"", "directory"),
            ("handbook/leave-policy.txt", b"Leave is 12 days a year.", "file"),
            ("handbook/salaries.txt", b"secret", "encrypted"),
            ("../escape.txt", b"evil", "file"),
            ("handbook/inner.rar", b"Rar!\x1a\x07\x00", "file"),
            ("handbook/notes.md", b"# Notes", "file"),
        ]
    )

    result, archive_id = await _expand(client, world, runtime, data, "handbook.rar")

    children = await _children(sessions, archive_id)
    assert sorted(children) == ["handbook/leave-policy.txt", "handbook/notes.md"]
    assert set(result.document_ids) == {child.id for child in children.values()}
    assert result.skipped == 3
    leave = children["handbook/leave-policy.txt"]
    stored = fakes.storage.objects[content_key(leave.workspace_code, leave.content_id)]
    assert stored.data == b"Leave is 12 days a year."


async def test_a_7z_expands_in_one_pass_and_a_retry_resumes(
    client, world, runtime, sessions, fakes, tmp_path: Path
) -> None:
    data = seven_zip(
        tmp_path / "bundle.7z",
        {f"docs/part-{index}.txt": f"Part {index} of the handbook.".encode() for index in range(4)}
        | {"docs/.env": b"SECRET=1", "docs/inner.zip": b"PK\x05\x06" + bytes(18)},
    ).read_bytes()

    result, archive_id = await _expand(client, world, runtime, data, "bundle.7z")

    children = await _children(sessions, archive_id)
    assert sorted(children) == [f"docs/part-{index}.txt" for index in range(4)]
    assert result.skipped == 2
    for path, child in children.items():
        stored = fakes.storage.objects[content_key(child.workspace_code, child.content_id)]
        assert stored.data == f"Part {path[-5]} of the handbook.".encode()
    # Expanded once: asking again answers with the same waiting children.
    async with sessions() as session:
        archive = await session.get(Item, archive_id)
        assert archive is not None and archive.deleted_at is not None
    again = await runtime.archive_expansion_service().expand_if_archive(
        archive_id, tenant_id=archive.tenant_id, processed_version="test-v1"
    )
    assert again is not None and set(again.document_ids) == set(result.document_ids)
