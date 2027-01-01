"""Resolve authorized Item resources for one agent run."""

from __future__ import annotations

import asyncio
import re
import textwrap
import unicodedata
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from typing import TYPE_CHECKING
from uuid import UUID

from docling_core.types.doc import DoclingDocument, ImageRefMode
from sqlalchemy import ColumnElement, and_, case, func, literal, null, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import aliased

from bomesh.agent import (
    COLLECTION_MIME_TYPE,
    ListedResource,
    ModelContent,
    ResourceListing,
    ResourceQuery,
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
    in_tree,
    personal_collection_id,
    visible_item_ids,
)
from bomesh.services.knowledge_items.structure_store import StructureUnavailable

if TYPE_CHECKING:
    from bomesh.services.knowledge_items.original_parser import OriginalParser
    from bomesh.services.knowledge_items.structure_store import StructureStore

#: The longest line a read shows as one: a page always advances, and a table row stays whole.
_MAX_LINE_CHARACTERS = 2_000
#: The resource type of each kind of Work; an exported ``file`` is typed by its own format.
_WORK = {
    "quiz": "quiz",
    "draft": "report",
    "study_guide": "study_guide",
    "evidence_review": "evidence_review",
}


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
        facts = {
            "id": str(item.id),
            "name": item.item_name,
            "type": "collection" if item.item_kind == "collection" else item.item_type,
            "mine": item.owner_user_id == self._access.user_id,
            "added": item.created_at.date().isoformat(),
            "updated": item.updated_at.date().isoformat(),
        }
        if item.item_kind == "collection":
            return facts
        return {
            **facts,
            "file_name": item.file_name,
            "mime_type": item.mime_type or "application/octet-stream",
            "size_bytes": item.size_bytes,
            "index_status": item.index_status,
        }

    async def find(
        self, query: ResourceQuery, *, within: tuple[ResourceRef, ...] = ()
    ) -> ResourceListing:
        """Collections and documents by their facts, indexed or not, among what the caller can read.

        One ``within`` must be readable, and each entry passes the catalog
        visibility rule (``item_model.md`` §6), the predicate every list, search
        and count uses. Unpublished documents are found only in the caller's own
        My files, as retrieval never returns them. There the same file uploaded
        again (name, type and size) is one entry (the copy already read, else the
        newest), and the copy of a quiz or report the caller still has is that
        work: its type, and the page that opens it.
        """
        roots = [UUID(resource.id) for resource in within]
        workspace_id, user_id = self._access.workspace_id, self._access.user_id
        async with transaction_scope(self._sessions) as session:
            made = {
                artifact_copy_id(workspace_id, artifact_id): (
                    # Work that was deleted is only its copy, a plain file, now.
                    (str(artifact_id), _WORK[kind]) if kind in _WORK and deleted_at is None else None
                )
                for artifact_id, kind, deleted_at in await session.execute(
                    select(Item.id, Artifact.kind, Item.deleted_at)
                    .join(Artifact, Artifact.item_id == Item.id)
                    .where(Item.tenant_id == workspace_id, Item.owner_user_id == user_id)
                )
            }
            visibility = await catalog_visibility(
                session, self._access.authorizer, self._access.principal, workspace_id
            )
            if roots and not await visible_item_ids(session, visibility, roots):
                raise DocumentNotFoundError("resource not found")
            mine = in_tree(
                Item,
                select(literal(personal_collection_id(workspace_id, user_id))),
                workspace_id,
                include_roots=False,
            )
            conditions = [
                Item.tenant_id == workspace_id,
                visibility.clause(),
                or_(Item.item_kind == "collection", Item.is_published, mine),
                *_facts(query, made, mine=mine, user_id=user_id),
            ]
            if roots:
                # A document named is itself what to find; a collection is what it holds.
                conditions.append(in_tree(Item, roots, workspace_id, include_roots=True))
                conditions.append(or_(Item.item_kind == "document", Item.id.not_in(roots)))
            words = _words(query.name)
            matched = sum(
                (case((_name_holds(word), 1), else_=0) for word in words), start=literal(0)
            )
            found = await self._page(session, query, conditions, matched, mine, made, least=len(words))
            if found.total or len(words) < 2:
                return found
            return replace(
                await self._page(session, query, conditions, matched, mine, made, least=1), partial=True
            )

    async def _page(
        self,
        session: AsyncSession,
        query: ResourceQuery,
        conditions: list[ColumnElement[bool]],
        matched: ColumnElement[int],
        mine: ColumnElement[bool],
        made: dict[UUID, tuple[str, str] | None],
        *,
        least: int,
    ) -> ResourceListing:
        """The page of the items meeting ``conditions`` whose name holds ``least`` words or more."""

        parent = aliased(Item)
        # Uploads of one file in My files are one entry; elsewhere every document is its own.
        same = (
            case((and_(mine, Item.item_kind == "document"), null()), else_=Item.id),
            Item.item_name,
            ItemRevision.mime_type,
            ItemRevision.size_bytes,
        )
        entries = (
            select(
                Item.id,
                Item.item_kind,
                Item.item_name,
                Item.item_type,
                Item.created_at,
                ItemRevision.mime_type,
                parent.id.label("parent_id"),
                parent.item_name.label("parent_name"),
                matched.label("matched"),
                func.count().over(partition_by=same).label("copies"),
                func.row_number()
                .over(
                    partition_by=same,
                    order_by=(
                        # The copies are one file: the one already read answers at once.
                        func.coalesce(ItemRevision.exports.has_key("structure"), False).desc(),
                        Item.created_at.desc(),
                        Item.id,
                    ),
                )
                .label("shown"),
            )
            .outerjoin(ItemRevision, ItemRevision.id == Item.current_revision_id)
            .outerjoin(parent, parent.id == Item.parent_item_id)
            .where(*conditions, matched >= least)
            .subquery()
        )
        total = await session.scalar(
            select(func.count()).select_from(entries).where(entries.c.shown == 1)
        )
        order = {
            "newest": (entries.c.created_at.desc(),),
            "oldest": (entries.c.created_at,),
            "name": (entries.c.item_kind,),
        }[query.order]
        rows = await session.execute(
            select(entries)
            .where(entries.c.shown == 1)
            .order_by(entries.c.matched.desc(), *order, entries.c.item_name, entries.c.id)
            .offset(query.offset - 1)
            .limit(query.limit)
        )
        own = personal_collection_id(self._access.workspace_id, self._access.user_id)
        return ResourceListing(
            entries=tuple(
                ListedResource(
                    resource=ResourceRef(
                        id=str(row.id),
                        name=row.item_name or str(row.id),
                        mime_type=COLLECTION_MIME_TYPE
                        if row.item_kind == "collection"
                        else (row.mime_type or "application/octet-stream"),
                        personal=row.id == own,
                        work_id=work[0] if (work := made.get(row.id)) else None,
                    ),
                    type="collection" if row.item_kind == "collection" else work[1] if work else row.item_type,
                    location="My files" if row.parent_id == own else row.parent_name,
                    added_at=row.created_at,
                    copies=row.copies,
                    made_by_assistant=row.id in made,
                )
                for row in rows
            ),
            total=int(total or 0),
            offset=query.offset,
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
        return _text_page(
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


def _facts(
    query: ResourceQuery,
    made: dict[UUID, tuple[str, str] | None],
    *,
    mine: ColumnElement[bool],
    user_id: UUID,
) -> Iterator[ColumnElement[bool]]:
    """The conditions of a query's type, origin and dates."""

    works = {item_id: work[1] for item_id, work in made.items() if work is not None}
    if query.types:
        files = set(query.types) - {"collection", *_WORK.values()}
        yield or_(
            and_(Item.item_kind == "collection", literal("collection" in query.types)),
            Item.id.in_([item_id for item_id, type_ in works.items() if type_ in query.types]),
            and_(Item.item_kind == "document", Item.item_type.in_(files), Item.id.not_in(works)),
        )
    if query.origin is not None:
        yield and_(Item.item_kind == "document", or_(mine, Item.owner_user_id == user_id))
    if query.origin == "uploaded":
        yield Item.id.not_in(made)
    elif query.origin == "made":
        yield Item.id.in_(made)
    if query.added_from is not None:
        yield Item.created_at >= datetime.combine(query.added_from, time.min, tzinfo=UTC)
    if query.added_to is not None:
        yield Item.created_at < datetime.combine(query.added_to + timedelta(days=1), time.min, tzinfo=UTC)


def _words(name: str | None) -> list[str]:
    return list(dict.fromkeys(re.findall(r"\w+", unicodedata.normalize("NFC", name or "").lower())))


def _name_holds(word: str) -> ColumnElement[bool]:
    """The name holds ``word``, whatever its case; one typed without accents matches either way."""

    name = func.lower(Item.item_name)
    if word != _plain(word):
        return func.normalize(name).contains(word, autoescape=True)
    # A pattern, not a transformed name: names are matched as stored, composed or decomposed.
    return name.regexp_match("".join(f"[{letter}{_ACCENTED.get(letter, '')}]{_MARKS}" for letter in word))


def _plain(word: str) -> str:
    marks = unicodedata.normalize("NFD", word)
    return "".join(c for c in marks if not unicodedata.combining(c)).replace("đ", "d")


#: Any combining marks (the accents of a decomposed name).
_MARKS = "[\u0300-\u036f]*"


def _accented() -> dict[str, str]:
    """Each plain Latin letter's accented forms."""

    forms: dict[str, str] = {}
    for code in (*range(0xC0, 0x250), *range(0x1E00, 0x1F00)):
        letter = chr(code)
        plain = _plain(letter)
        if letter == letter.lower() and plain != letter and len(plain) == 1:
            forms[plain] = forms.get(plain, "") + letter
    return forms


_ACCENTED = _accented()


def _text_page(text: str, *, offset: int, limit: int | None, max_characters: int) -> ResourceText:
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
