"""Resolve authorized Item resources for one agent run."""

from __future__ import annotations

import asyncio
import textwrap
from typing import TYPE_CHECKING
from uuid import UUID

from docling_core.types.doc import DoclingDocument, ImageRefMode
from sqlalchemy import String, and_, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from bomesh.agent import (
    COLLECTION_MIME_TYPE,
    ListedResource,
    ModelContent,
    ResourceListing,
    ResourceRef,
    ResourceText,
)
from bomesh.agent.protocol import InputImage
from bomesh.db.engine import transaction_scope
from bomesh.db.models import Artifact, Item, ItemRevision
from bomesh.document_structure import StructureManifest, StructureRef
from bomesh.iam import WorkspaceAccess
from bomesh.services import DocumentNotFoundError, DocumentProcessingError
from bomesh.services.knowledge_items.item_store import (
    ItemService,
    artifact_copy_id,
    catalog_visibility,
    personal_collection_id,
)
from bomesh.services.knowledge_items.structure_store import StructureUnavailable

if TYPE_CHECKING:
    from bomesh.services.knowledge_items.original_parser import OriginalParser
    from bomesh.services.knowledge_items.structure_store import StructureStore

#: The longest line a read shows as one: a page always advances, and a table row stays whole.
_MAX_LINE_CHARACTERS = 2_000


class ItemResourceResolver:
    """Map stable Item identities to explicit, access-checked capabilities."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        access: WorkspaceAccess,
        structures: StructureStore,
        originals: OriginalParser,
        max_read_characters: int,
    ) -> None:
        if max_read_characters < 1:
            raise ValueError("resource read limit must be greater than zero")
        self._sessions = session_factory
        self._access = access
        self._structures = structures
        self._originals = originals
        self._max_read_characters = max_read_characters
        self._read: dict[str, None] = {}

    @property
    def read_item_ids(self) -> tuple[str, ...]:
        return tuple(self._read)

    async def inspect(self, resource: ResourceRef) -> dict[str, object]:
        item = await self._item(resource)
        if item.item_kind == "collection":
            return {"id": str(item.id), "name": item.item_name, "kind": "collection"}
        return {
            "id": str(item.id),
            "name": item.file_name or item.item_name,
            "mime_type": item.mime_type or "application/octet-stream",
            "size_bytes": item.size_bytes,
            "kind": "image" if (item.mime_type or "").startswith("image/") else "file",
            "index_status": item.index_status,
        }

    async def list(self, resource: ResourceRef, *, offset: int, limit: int) -> ResourceListing:
        """A collection's sub-collections, then its documents, by name, indexed or not.

        The collection itself must be visible to the caller, and each entry passes
        the catalog visibility rule (``item_model.md`` §6), the predicate every
        list, search and count uses; unpublished drafts are never listed, as
        retrieval never returns them. The caller's own My files lists every file
        they keep there: the same file uploaded again (name, type and size) is one
        entry (the copy already read, else the newest), and the copies of the
        assistant's work come last, marked.
        """
        if offset < 1 or limit < 1:
            raise ValueError("listing offset and limit must be positive")
        collection = await self._item(resource)
        if collection.item_kind != "collection":
            raise DocumentNotFoundError("resource is not a collection")
        workspace_id, user_id = self._access.workspace_id, self._access.user_id
        own = collection.id == personal_collection_id(workspace_id, user_id)
        async with transaction_scope(self._sessions) as session:
            made = (
                [
                    artifact_copy_id(workspace_id, artifact_id)
                    for artifact_id in await session.scalars(
                        select(Item.id)
                        .join(Artifact, Artifact.item_id == Item.id)
                        .where(Item.tenant_id == workspace_id, Item.owner_user_id == user_id)
                    )
                ]
                if own
                else []
            )
            visibility = await catalog_visibility(
                session, self._access.authorizer, self._access.principal, workspace_id
            )
            same = (
                (Item.item_kind, Item.item_name, ItemRevision.mime_type, ItemRevision.size_bytes)
                if own
                else (cast(Item.id, String),)
            )
            entries = (
                select(
                    Item.id,
                    Item.item_kind,
                    Item.item_name,
                    Item.item_type,
                    Item.id.in_(made).label("made"),
                    Item.created_at,
                    ItemRevision.mime_type,
                    func.count().over(partition_by=same).label("copies"),
                    func.row_number()
                    # The copies are one file: the one already read answers at once.
                    .over(
                        partition_by=same,
                        order_by=(
                            func.coalesce(ItemRevision.exports.has_key("structure"), False).desc(),
                            Item.created_at.desc(),
                            Item.id,
                        ),
                    )
                    .label("shown"),
                )
                .outerjoin(ItemRevision, ItemRevision.id == Item.current_revision_id)
                .where(
                    and_(
                        Item.parent_item_id == collection.id,
                        visibility.clause(),
                        or_(own, Item.item_kind == "collection", Item.is_published),
                    )
                )
                .subquery()
            )
            total = await session.scalar(
                select(func.count()).select_from(entries).where(entries.c.shown == 1)
            )
            rows = (
                await session.execute(
                    select(entries)
                    .where(entries.c.shown == 1)
                    .order_by(
                        entries.c.item_kind, entries.c.made, entries.c.item_name, entries.c.id
                    )
                    .offset(offset - 1)
                    .limit(limit)
                )
            ).all()
        return ResourceListing(
            entries=tuple(
                ListedResource(
                    resource=ResourceRef(
                        id=str(row.id),
                        name=row.item_name or str(row.id),
                        mime_type=COLLECTION_MIME_TYPE
                        if row.item_kind == "collection"
                        else (row.mime_type or "application/octet-stream"),
                    ),
                    file_type="" if row.item_kind == "collection" else row.item_type,
                    added_at=row.created_at,
                    copies=row.copies,
                    made_by_assistant=row.made,
                )
                for row in rows
            ),
            total=int(total or 0),
            offset=offset,
        )

    async def read(
        self, resource: ResourceRef, *, offset: int, limit: int | None, max_characters: int
    ) -> ResourceText:
        """The current revision's Structured Document as Markdown, from line ``offset``.

        A processed document is read from its stored Structured Document; one
        without parses its original once (never converting a legacy format).
        """
        if offset < 1 or max_characters < 1 or (limit is not None and limit < 1):
            raise ValueError("resource read bounds must be greater than zero")
        item = await self._item(resource)
        async with transaction_scope(self._sessions) as session:
            revision = await ItemService(session).current_revision(item.id)
        if revision is None:
            raise DocumentProcessingError("resource content is not available")
        document = await self._document(item, revision)
        text = (
            await asyncio.to_thread(
                document.export_to_markdown, image_mode=ImageRefMode.PLACEHOLDER
            )
        ).strip()
        self._read[str(item.id)] = None
        return _page(
            text,
            offset=offset,
            limit=limit,
            max_characters=min(max_characters, self._max_read_characters),
        )

    async def materialize(self, resource: ResourceRef) -> tuple[ModelContent, ...]:
        item = await self._item(resource)
        mime_type = item.mime_type or ""
        if not mime_type.startswith("image/"):
            raise DocumentProcessingError("resource cannot be materialized as an image")
        self._read[str(item.id)] = None
        return (InputImage(image_url=await self._originals.image_data_url(item)),)

    async def _document(self, item: Item, revision: ItemRevision) -> DoclingDocument:
        manifest = StructureManifest.parse(revision.exports)
        if manifest is not None:
            try:
                return await self._structures.document(
                    StructureRef(item.workspace_code, revision.content_id, manifest.fingerprint)
                )
            except StructureUnavailable:
                pass
        parsed = await self._structures.ensure(item, revision=revision, convert=False)
        return parsed.document

    async def _item(self, resource: ResourceRef) -> Item:
        try:
            item_id = UUID(resource.id)
        except ValueError as exc:
            raise DocumentNotFoundError("resource not found") from exc
        async with transaction_scope(self._sessions) as session:
            return await ItemService(session).get_item(item_id, access=self._access)


def _page(text: str, *, offset: int, limit: int | None, max_characters: int) -> ResourceText:
    """Whole lines from ``offset`` within the limits; an over-long line is several lines."""

    width = min(_MAX_LINE_CHARACTERS, max_characters)
    lines = [
        part
        for line in text.splitlines()
        for part in (
            textwrap.wrap(line, width, replace_whitespace=False, drop_whitespace=False)
            if len(line) > width
            else (line,)
        )
    ]
    shown: list[str] = []
    used = 0
    for line in lines[offset - 1 : None if limit is None else offset - 1 + limit]:
        if shown and used + len(line) + 1 > max_characters:
            break
        shown.append(line)
        used += len(line) + 1
    return ResourceText(
        text="\n".join(shown),
        first_line=offset,
        last_line=offset - 1 + len(shown),
        total_lines=len(lines),
    )


__all__ = ["ItemResourceResolver"]
