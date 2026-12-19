"""What every Knowledge item use case shares: dependencies, loading and projection."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import func, select, true, union_all
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from bomesh import etag as etags
from bomesh.db.engine import SessionFactory
from bomesh.db.models import (
    Concept,
    ConceptScheme,
    Contribution,
    ExternalResource,
    IngestionRunItem,
    IngestionSource,
    Item,
    ItemShortcut,
    ItemUpload,
)
from bomesh.db.models.knowledge import OPEN_CONTRIBUTION_STATES
from bomesh.document_index import ItemIndex
from bomesh.errors import (
    FailedPrecondition,
    InvalidArgument,
    NotFound,
    PermissionDenied,
)
from bomesh.iam.authorizer import ItemNode, ItemRef, not_found, permission_denied
from bomesh.iam.visibility import (
    ItemVisibility,
    below_document,
    governing_collection_id,
    require_visible_item,
)
from bomesh.services import analysis_version
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.retention import purge_time
from bomesh.services.kernel.workspaces import WorkspaceResolver
from bomesh.services.knowledge_curation.access import deciding_collection, is_reviewer
from bomesh.services.knowledge_items import queries
from bomesh.services.knowledge_items.indexing import ItemIngestionService
from bomesh.services.knowledge_items.item_store import (
    HIDDEN_TYPES,
    ItemService,
    catalog_visibility,
    has_open_contribution,
    is_personal,
    purpose,
    visible_item_ids,
)
from bomesh.services.knowledge_items.names import item_name
from bomesh.services.knowledge_items.records import (
    Acknowledgement,
    Ancestor,
    Applicability,
    Assessment,
    CollectionFacet,
    ConceptKey,
    DocumentFacet,
    Issuance,
    ItemRecord,
    Origin,
    Verification,
)
from bomesh.services.previews.covers import resolve_cover
from bomesh.services.previews.engine import PreviewEngine
from bomesh.services.taxonomy.assignments import assignment_records
from bomesh.services.taxonomy.profiles import ProfileRecord, profile_records
from bomesh.storage import DocumentStorage
from bomesh.storage.keys import content_key

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime
    from bomesh.services.ingestion.run_engine import IngestionRunService
    from bomesh.services.knowledge_items.structure_store import StructureStore

READ = "items.get"
EDIT = "items.update"
OWN = "items.setIamPolicy"


@dataclass(frozen=True, slots=True)
class KnowledgeDeps:
    """Infrastructure the Knowledge item services use, taken from the runtime."""

    sessions: SessionFactory
    storage: DocumentStorage
    index: ItemIndex
    previews: PreviewEngine
    payloads: ItemIngestionService
    #: Publishing starts indexing here (:meth:`IngestionRunService.enqueue_publication`).
    runs: IngestionRunService
    structures: StructureStore
    processing_version: Callable[[], str]
    request_hash_secret: bytes
    max_upload_bytes: int
    upload_url_seconds: int
    download_url_seconds: int
    cover_url_seconds: int

    @classmethod
    def from_runtime(cls, runtime: AppRuntime) -> KnowledgeDeps:
        sessions = runtime.sessions()
        index = runtime.item_index()
        return cls(
            sessions=sessions,
            storage=runtime.object_storage(),
            index=index,
            previews=runtime.preview_engine(),
            payloads=ItemIngestionService(sessions, index=index),
            runs=runtime.ingestion_run_service(),
            structures=runtime.structure_store(),
            processing_version=runtime.processing_version,
            request_hash_secret=runtime.request_hash_secret(),
            max_upload_bytes=runtime.config.upload.max_upload_bytes,
            upload_url_seconds=runtime.config.upload.upload_url_seconds,
            download_url_seconds=runtime.config.preview.url_seconds,
            cover_url_seconds=runtime.config.preview.cover_url_seconds,
        )

    @property
    def workspaces(self) -> WorkspaceResolver:
        return WorkspaceResolver()


# -- Loading ------------------------------------------------------------------


async def load_item(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    item_id: UUID,
    *,
    permission: str = READ,
    include_deleted: bool = False,
    reviewer_exception: bool = False,
    for_update: bool = False,
) -> Item:
    """An item of the items API the caller holds ``permission`` on (AIP-211 otherwise).

    Items of the hidden artifacts collection answer like absent ones.
    """
    ref = ItemRef(workspace_id, item_id)
    item = await require_visible_item(
        session,
        ctx.authorizer,
        ctx.principal,
        ref,
        permission=permission,
        include_deleted=include_deleted,
        reviewer_exception=reviewer_exception,
        for_update=for_update,
    )
    if await is_hidden_item(ctx, item_id):
        raise await absent(ctx, ref, permission)
    return item


async def load_content_source(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    item_id: UUID,
    *,
    reviewer_exception: bool = False,
) -> Item:
    """An item whose content is about to be served: DELETED ones are NOT_FOUND.

    A caller who may see the DELETED item (``items.undelete``) learns that it
    exists through GetItem, but its content and bytes are never served.
    """
    item = await load_item(
        session,
        ctx,
        workspace_id,
        item_id,
        include_deleted=True,
        reviewer_exception=reviewer_exception,
    )
    if item.deleted_at is not None:
        raise not_found(ItemRef(workspace_id, item_id))
    return item


async def load_referenced(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    item_id: UUID,
    *,
    permission: str,
    include_deleted: bool = False,
) -> Item:
    """An item a request names in a field: unreadable is always PERMISSION_DENIED."""
    try:
        return await load_item(
            session,
            ctx,
            workspace_id,
            item_id,
            permission=permission,
            include_deleted=include_deleted,
        )
    except NotFound:
        raise permission_denied(permission, ItemRef(workspace_id, item_id)) from None


async def require_catalog_items(
    session: AsyncSession,
    visibility: ItemVisibility,
    workspace_id: UUID,
    item_ids: Iterable[UUID],
) -> None:
    """A visitor's request may name (``parentItem``, ``ancestors``) only items of its
    catalog (``visibility``); any other is PERMISSION_DENIED, absent or not."""
    wanted = list(dict.fromkeys(item_ids))
    shown = await visible_item_ids(session, visibility, wanted)
    for item_id in wanted:
        if item_id not in shown:
            raise permission_denied(READ, ItemRef(workspace_id, item_id))


def catalog_record(record: ItemRecord) -> ItemRecord:
    """``record`` as a visitor reads it: its catalog fields only (``ItemRecord.catalog``)."""
    return replace(record, catalog=True)


async def is_hidden_item(ctx: RequestContext, item_id: UUID) -> bool:
    return any(node.item_type in HIDDEN_TYPES for node in await ctx.authorizer.ancestry(item_id))


async def absent(ctx: RequestContext, ref: ItemRef, permission: str) -> NotFound | PermissionDenied:
    if permission in await ctx.authorizer.workspace_permissions(ctx.principal, ref.workspace_id):
        return not_found(ref)
    return permission_denied(permission, ref)


def item_etag(item: Item) -> str:
    return etags.compute(item_name(item.tenant_id, item.id), item.updated_at)


def check_etag(item: Item, expected: str | None) -> None:
    etags.check(expected, item_etag(item))


def require_document(item: Item, *, error: type[InvalidArgument | FailedPrecondition] = InvalidArgument) -> None:
    if item.item_kind != "document":
        raise error("This method applies to DOCUMENT items only.")


async def require_no_open_contribution(session: AsyncSession, *items: Item) -> None:
    """None of ``items`` is frozen by an open contribution (one statement for all of them)."""
    if await has_open_contribution(session, *(item.id for item in items)):
        raise FailedPrecondition(
            "A contribution on this item is open; its content cannot change.",
            reason="CONTRIBUTION_OPEN",
        )


async def governing_collection(session: AsyncSession, item: Item) -> Item | None:
    """The nearest COLLECTION of the item's canonical path (the item itself for one)."""
    current: Item | None = item
    while current is not None and current.item_kind != "collection":
        current = (
            await session.get(Item, current.parent_item_id)
            if current.parent_item_id is not None
            else None
        )
    return current


async def boundary_of(ctx: RequestContext, item_id: UUID) -> UUID | None:
    """The access boundary governing ``item_id``: its first non-inheriting collection."""
    for node in await ctx.authorizer.ancestry(item_id):
        if node.item_kind == "collection" and not node.inherit_access:
            return node.item_id
    return None


# -- Projection -----------------------------------------------------------------

_INDEXING_STATES = {
    "pending": "PENDING",
    "processing": "RUNNING",
    "analyzed": "ANALYZED",
    "held": "HELD",
    "ready": "SUCCEEDED",
    "failed": "FAILED",
    "unsupported": "UNSUPPORTED",
}


def indexing_state(item: Item, processing_version: str) -> str:
    """``Document.indexingState``: SUCCEEDED/ANALYZED made with another version is OUTDATED."""
    state = _INDEXING_STATES.get(item.index_status or "pending", "PENDING")
    if state == "SUCCEEDED" and item.processed_version != processing_version:
        return "OUTDATED"
    if state == "ANALYZED" and item.processed_version != analysis_version():
        return "OUTDATED"
    return state


def verification(item: Item, now: datetime) -> Verification:
    if item.verified_at is None:
        return Verification(state="UNVERIFIED")
    next_review = item.next_review_at
    return Verification(
        state="REVIEW_DUE" if next_review is not None and next_review <= now else "VERIFIED",
        verifier_id=item.verified_by_user_id,
        verify_time=item.verified_at,
        next_review_time=next_review,
    )


class Projector:
    """Turn rows into :class:`ItemRecord` for one caller in one workspace.

    Projection is set-based: :meth:`project_many` costs a fixed number of
    queries whatever the number of rows (``project`` is the one-row case).
    ``visibility`` is the caller's live catalog visibility when the caller
    already has it; otherwise it is computed only if a projection needs it.
    """

    def __init__(
        self,
        session: AsyncSession,
        ctx: RequestContext,
        workspace_id: UUID,
        deps: KnowledgeDeps,
        *,
        visibility: ItemVisibility | None = None,
    ) -> None:
        self._session = session
        self._ctx = ctx
        self._workspace_id = workspace_id
        self._deps = deps
        self._known_visibility = visibility
        self._processing_version: str | None = None
        self._now: datetime | None = None

    async def _visibility(self) -> ItemVisibility:
        if self._known_visibility is None:
            self._known_visibility = await catalog_visibility(
                self._session, self._ctx.authorizer, self._ctx.principal, self._workspace_id
            )
        return self._known_visibility

    async def project(self, item: Item, *, full: bool = False) -> ItemRecord:
        (record,) = await self.project_many((item,), full=full)
        return record

    async def project_many(self, items: Sequence[Item], *, full: bool = False) -> list[ItemRecord]:
        """Project ``items`` in order; ``full`` adds ``ancestors`` (view FULL)."""
        if not items:
            return []
        authorizer = self._ctx.authorizer
        paths = await authorizer.ancestries(item.id for item in items)
        keys = [(item.id, item.deleted_at is not None) for item in items]
        if full:
            keys += [
                (node.item_id, True)
                for item in items
                for node in _ancestor_collections(paths[item.id])
            ]
        held = await authorizer.collection_permissions_many(self._ctx.principal, keys)
        collections = await self._collections(
            [item for item in items if item.item_kind == "collection"]
        )
        documents = await self._documents(
            [item for item in items if item.item_kind == "document"], held
        )
        ancestors = await self._ancestors(items, paths, held) if full else {}
        return [
            ItemRecord(
                workspace_id=item.tenant_id,
                item_id=item.id,
                item_kind=item.item_kind.upper(),
                item_type=item.item_type.upper(),
                display_name=item.item_name,
                parent_id=item.parent_item_id,
                access=_access(held[(item.id, item.deleted_at is not None)]),
                state="DELETED" if item.deleted_at is not None else "ACTIVE",
                creator_id=item.created_by_user_id,
                create_time=item.created_at,
                update_time=item.updated_at,
                delete_time=item.deleted_at,
                purge_time=purge_time(item.deleted_at),
                ancestors=ancestors[item.id] if full else None,
                collection=collections.get(item.id),
                document=documents.get(item.id),
            )
            for item in items
        ]

    @staticmethod
    def locked(item: Item) -> ItemRecord:
        """The LOCKED projection of a discoverable root the caller cannot read."""
        return ItemRecord(
            workspace_id=item.tenant_id,
            item_id=item.id,
            item_kind="COLLECTION",
            item_type=item.item_type.upper(),
            display_name=item.item_name,
            parent_id=None,
            access="LOCKED",
            state="ACTIVE",
            creator_id=None,
            create_time=item.created_at,
            update_time=item.updated_at,
            delete_time=None,
            purge_time=None,
            collection=CollectionFacet(
                owner_id=None,
                owner_summary=None,
                description=item.description,
                inherit_access=False,
                discoverable=True,
                accepts_contributions=False,
                child_count=None,
                document_count=None,
                shortcut_count=None,
            ),
        )

    async def _ancestors(
        self,
        items: Sequence[Item],
        paths: Mapping[UUID, tuple[ItemNode, ...]],
        held: Mapping[tuple[UUID, bool], frozenset[str]],
    ) -> dict[UUID, tuple[Ancestor, ...]]:
        """Root-first collections the caller can read, plus discoverable roots."""
        known = self._known_visibility
        # A visitor holds no grant of its own: its catalog's collections are what it reads.
        catalog = known.readable if known is not None and known.visitor else frozenset()
        shown = {
            item.id: [
                node.item_id
                for node in _ancestor_collections(paths[item.id])
                if READ in held[(node.item_id, True)]
                or node.item_id in catalog
                or node.parent_item_id is None
            ]
            for item in items
        }
        wanted = {identifier for chain in shown.values() for identifier in chain}
        rows = (
            {
                row.id: row
                for row in await self._session.scalars(select(Item).where(Item.id.in_(wanted)))
            }
            if wanted
            else {}
        )
        # A root shows when discoverable or readable (only then is visibility needed).
        roots = {
            identifier
            for identifier, row in rows.items()
            if row.parent_item_id is None and not row.discoverable
        }
        readable = (await self._visibility()).readable if roots else frozenset()
        return {
            item_id: tuple(
                Ancestor(item_id=identifier, display_name=rows[identifier].item_name)
                for identifier in chain
                if identifier in rows and (identifier not in roots or identifier in readable)
            )
            for item_id, chain in shown.items()
        }

    async def _collections(self, items: Sequence[Item]) -> dict[UUID, CollectionFacet]:
        if not items:
            return {}
        children, documents, shortcuts = await self._collection_counts(
            [item.id for item in items if item.deleted_at is None]
        )
        facets: dict[UUID, CollectionFacet] = {}
        for item in items:
            personal = is_personal(item)
            live = item.deleted_at is None
            facets[item.id] = CollectionFacet(
                owner_id=item.created_by_user_id if personal else None,
                owner_summary=None,
                description=item.description,
                inherit_access=bool(item.inherit_access),
                discoverable=bool(item.discoverable),
                accepts_contributions=bool(item.accepts_contributions),
                child_count=children.get(item.id, 0) if live else None,
                document_count=documents.get(item.id, 0) if live else None,
                shortcut_count=shortcuts.get(item.id, 0) if live else None,
            )
        return facets

    async def _collection_counts(
        self, collection_ids: list[UUID]
    ) -> tuple[dict[UUID, int], dict[UUID, int], dict[UUID, int]]:
        """Visible children, visible published documents of the live subtree and
        visible shortcuts of each live collection: one grouped query each."""
        if not collection_ids:
            return {}, {}, {}
        visibility = await self._visibility()
        visible = visibility.clause()
        children = await self._session.execute(
            select(Item.parent_item_id, func.count())
            .where(Item.parent_item_id.in_(collection_ids), visible)
            .group_by(Item.parent_item_id)
        )
        # The live collections of each subtree (only collections have collection
        # children); its documents are found from their parent, by index.
        tree = (
            select(Item.id.label("root_id"), Item.id.label("id"))
            .where(Item.id.in_(collection_ids), Item.deleted_at.is_(None))
            .cte("collection_subtree", recursive=True)
        )
        child = aliased(Item, name="subtree_collection")
        tree = tree.union_all(
            select(tree.c.root_id, child.id).where(
                child.parent_item_id == tree.c.id,
                child.item_kind == "collection",
                child.deleted_at.is_(None),
            )
        )
        counted = (
            Item.item_kind == "document",
            Item.deleted_at.is_(None),
            Item.is_published,
            visible,
        )
        direct = (
            select(tree.c.root_id).join(Item, Item.parent_item_id == tree.c.id).where(*counted)
        )
        # A document below another document counts under its governing collection.
        nested = (
            select(tree.c.root_id)
            .select_from(Item)
            .join(tree, tree.c.id == governing_collection_id(Item, live=True))
            .where(
                Item.tenant_id == self._workspace_id,
                below_document(Item, self._workspace_id),
                *counted,
            )
        )
        governed = union_all(direct, nested).subquery("governed")
        documents = await self._session.execute(
            select(governed.c.root_id, func.count()).group_by(governed.c.root_id)
        )
        shortcut_rows = (
            visible_shortcuts(visibility)
            .where(ItemShortcut.collection_item_id.in_(collection_ids))
            .subquery()
        )
        shortcuts = await self._session.execute(
            select(shortcut_rows.c.collection_item_id, func.count()).group_by(
                shortcut_rows.c.collection_item_id
            )
        )
        return (
            {key: int(count) for key, count in children},
            {key: int(count) for key, count in documents},
            {key: int(count) for key, count in shortcuts},
        )

    async def _documents(
        self, items: Sequence[Item], held: Mapping[tuple[UUID, bool], frozenset[str]]
    ) -> dict[UUID, DocumentFacet]:
        if not items:
            return {}
        ids = [item.id for item in items]
        revisions = await ItemService(self._session).current_revision_numbers(ids)
        concepts = await assignment_records(self._session, ids)
        profiles = await profile_records(self._session, ids)
        keys = await _concept_keys(
            self._session,
            {
                concept_id
                for record in profiles.values()
                for concept_id in (
                    record.issuer_id,
                    record.campus_id,
                    *record.unit_ids,
                    *record.program_ids,
                )
                if concept_id is not None
            },
        )
        uploaders = await self._uploaders([item.id for item in items if _awaits_upload(item)])
        # One statement: the collection kind; for a document a Source registered, its origin
        # (the provider identity; a live one first); and its latest ingestion task — its run,
        # and why it failed (document_contract.md "States").
        last = (
            select(IngestionRunItem.run_id, IngestionRunItem.status, IngestionRunItem.error)
            .where(IngestionRunItem.item_id == Item.id)
            .order_by(IngestionRunItem.created_at.desc())
            .limit(1)
            .lateral()
        )
        personal: set[UUID] = set()
        sourced: dict[UUID, Origin] = {}
        last_task: dict[UUID, tuple[UUID, str, Mapping[str, Any] | None]] = {}
        rows = await self._session.execute(
            select(
                Item.id,
                queries.collection_kind(self._workspace_id),
                IngestionSource.code,
                ExternalResource.source_url,
                ExternalResource.provider_data["path"].astext,
                ExternalResource.external_updated_at,
                last.c.run_id,
                last.c.status,
                last.c.error,
            )
            .outerjoin(ExternalResource, ExternalResource.item_id == Item.id)
            .outerjoin(IngestionSource, IngestionSource.id == ExternalResource.ingestion_source_id)
            .outerjoin(last, true())
            .where(Item.id.in_(ids))
            .order_by(Item.id, ExternalResource.deleted_at.desc().nulls_first())
        )
        for item_id, kind, code, url, path, updated, run_id, status, error in rows:
            if kind == "PERSONAL":
                personal.add(item_id)
            if code is not None and item_id not in sourced:
                sourced[item_id] = Origin(
                    source_code=code,
                    external_uri=url or None,
                    path=path or None,
                    source_update_time=updated,
                )
            if run_id is not None:
                last_task[item_id] = (run_id, status, error)
        if self._processing_version is None:
            self._processing_version = self._deps.processing_version()
        if self._now is None:
            self._now = await self._session.scalar(select(func.now()))
        assert self._now is not None
        assessments = await self._assessments(items, held, profiles, revisions)
        return {
            item.id: DocumentFacet(
                file_name=item.file_name,
                mime_type=item.mime_type,
                size_bytes=item.size_bytes,
                purpose=purpose(item).upper(),
                concepts=concepts.get(item.id, ()),
                issuance=_issuance(profiles.get(item.id), keys),
                applicability=_applicability(profiles.get(item.id), keys),
                summary=item.description,
                language_code=item.language_code,
                owner_id=item.owner_user_id,
                content_state=(item.content_state or "pending").upper(),
                publication_state="UNPUBLISHED" if item.is_published is False else "PUBLISHED",
                collection_kind="PERSONAL" if item.id in personal else "STANDARD",
                indexing_state=indexing_state(item, self._processing_version),
                revision=revisions.get(item.id),
                indexed_revision=item.indexed_revision_number,
                verification=verification(item, self._now),
                origin=sourced.get(item.id),
                upload_uri=(
                    self._upload_uri(item)
                    if uploaders.get(item.id) == self._ctx.user_id
                    else None
                ),
                cover=resolve_cover(
                    self._deps.storage, item, expires_seconds=self._deps.cover_url_seconds
                ),
                editor=EDIT in held[(item.id, item.deleted_at is not None)],
                last_run_id=last_task[item.id][0] if item.id in last_task else None,
                indexing_error=_failure(item, last_task.get(item.id)),
                assessment=assessments.get(item.id),
            )
            for item in items
        }

    async def _assessments(
        self,
        items: Sequence[Item],
        held: Mapping[tuple[UUID, bool], frozenset[str]],
        profiles: Mapping[UUID, ProfileRecord],
        revisions: Mapping[UUID, int],
    ) -> dict[UUID, Assessment]:
        """``document.assessment`` of the documents the caller edits, or reviews through an
        open contribution; near duplicates the caller cannot read are left out."""
        assessed = {
            item.id: record.assessment
            for item in items
            if (record := profiles.get(item.id)) is not None and record.assessment is not None
        }
        if not assessed:
            return {}
        shown = {
            item.id
            for item in items
            if item.id in assessed and EDIT in held[(item.id, item.deleted_at is not None)]
        }
        others = [item_id for item_id in assessed if item_id not in shown]
        if others:
            contributions = list(
                await self._session.scalars(
                    select(Contribution).where(
                        Contribution.item_id.in_(others),
                        Contribution.state.in_(OPEN_CONTRIBUTION_STATES),
                    )
                )
            )
            # The grants on every deciding collection is_reviewer reads, loaded once.
            await self._ctx.authorizer.collection_permissions_many(
                self._ctx.principal,
                [
                    (collection_id, False)
                    for contribution in contributions
                    if (collection_id := deciding_collection(contribution)) is not None
                ],
            )
            for contribution in contributions:
                if contribution.item_id not in shown and await is_reviewer(
                    self._ctx.authorizer, self._ctx.principal, contribution
                ):
                    shown.add(contribution.item_id)
        wanted = {
            duplicate for item_id in shown for duplicate in assessed[item_id].duplicates
        }
        readable: set[UUID] = set()
        if wanted:
            visibility = await self._visibility()
            readable = set(
                await self._session.scalars(
                    select(Item.id).where(Item.id.in_(wanted), visibility.clause())
                )
            )
        result: dict[UUID, Assessment] = {}
        for item_id in shown:
            record = assessed[item_id]
            current = revisions.get(item_id)
            acknowledged = (
                Acknowledgement(
                    user_id=record.acknowledged_by,
                    time=record.acknowledged_at,
                    note=record.note,
                )
                if record.acknowledged_at is not None
                and current is not None
                and record.acknowledged_revision == current
                else None
            )
            result[item_id] = Assessment(
                verdict=record.verdict,
                value=record.value,
                flags=record.flags,
                reasons=record.reasons,
                duplicates=tuple(d for d in record.duplicates if d in readable),
                revision_number=record.revision_number,
                acknowledged=acknowledged,
            )
        return result

    async def _uploaders(self, item_ids: list[UUID]) -> dict[UUID, UUID]:
        """Who uploads each of the documents still awaiting their bytes."""
        if not item_ids:
            return {}
        rows = await self._session.execute(
            select(ItemUpload.item_id, ItemUpload.owner_user_id).where(
                ItemUpload.item_id.in_(item_ids)
            )
        )
        return {item_id: owner for item_id, owner in rows}

    def _upload_uri(self, item: Item) -> str:
        """``uploadUri`` of a document with an upload ledger (its content is the upload's promise)."""
        assert item.content_id is not None and item.mime_type is not None
        return self._deps.storage.presign_upload(
            content_key(item.workspace_code, item.content_id),
            content_type=item.mime_type,
            expires_seconds=self._deps.upload_url_seconds,
        ).url


async def _concept_keys(session: AsyncSession, ids: set[UUID]) -> dict[UUID, ConceptKey]:
    """(scheme code, notation) of each concept a profile names."""
    if not ids:
        return {}
    rows = await session.execute(
        select(Concept.id, ConceptScheme.code, Concept.notation)
        .join(ConceptScheme, ConceptScheme.id == Concept.scheme_id)
        .where(Concept.id.in_(ids))
    )
    return {concept_id: (code, notation) for concept_id, code, notation in rows}


def _issuance(record: ProfileRecord | None, keys: Mapping[UUID, ConceptKey]) -> Issuance | None:
    if record is None:
        return None
    return Issuance(
        issuer=keys.get(record.issuer_id) if record.issuer_id else None,
        campus=keys.get(record.campus_id) if record.campus_id else None,
        number=record.number,
        issued_on=record.issued_on,
        effective_on=record.effective_on,
        supersedes=tuple(record.supersedes),
    )


def _applicability(
    record: ProfileRecord | None, keys: Mapping[UUID, ConceptKey]
) -> Applicability | None:
    if record is None:
        return None
    return Applicability(
        level=record.level,
        units=tuple(keys[cid] for cid in record.unit_ids if cid in keys),
        programs=tuple(keys[cid] for cid in record.program_ids if cid in keys),
        cohorts=tuple(record.cohorts),
    )


def _awaits_upload(item: Item) -> bool:
    """A live document that may still expect its bytes (:meth:`Projector._uploaders` confirms)."""
    return item.content_state == "pending" and item.deleted_at is None


def _failure(
    item: Item, task: tuple[UUID, str, Mapping[str, Any] | None] | None
) -> Mapping[str, Any] | None:
    """``indexingError``: the latest task's user-safe Status while the document is FAILED (a later
    content change resets the state, and with it the reason)."""
    if task is None or item.index_status != "failed" or task[1] != "failed":
        return None
    return task[2]


def _ancestor_collections(path: tuple[ItemNode, ...]) -> list[ItemNode]:
    """The non-hidden collections strictly above ``path[0]``, root first."""
    return [
        node
        for node in reversed(path[1:])
        if node.item_kind == "collection" and node.item_type not in HIDDEN_TYPES
    ]


#: The shortcut's target (``visible_shortcuts``).
SHORTCUT_TARGET = aliased(Item, name="shortcut_target")


def visible_shortcuts(visibility: ItemVisibility, collection_id: UUID | None = None) -> Any:
    """``SELECT ItemShortcut, target`` of live shortcuts whose target the visibility admits."""
    target = SHORTCUT_TARGET
    statement = (
        select(ItemShortcut, target)
        .join(target, target.id == ItemShortcut.target_item_id)
        .where(
            ItemShortcut.deleted_at.is_(None),
            visibility.clause(target),
        )
    )
    if collection_id is not None:
        statement = statement.where(ItemShortcut.collection_item_id == collection_id)
    return statement


def _access(held: frozenset[str]) -> str | None:
    if OWN in held:
        return "OWNER"
    if EDIT in held:
        return "EDITOR"
    if READ in held:
        return "READER"
    return None


__all__ = [
    "EDIT",
    "OWN",
    "READ",
    "SHORTCUT_TARGET",
    "KnowledgeDeps",
    "Projector",
    "absent",
    "boundary_of",
    "catalog_record",
    "check_etag",
    "governing_collection",
    "indexing_state",
    "is_hidden_item",
    "item_etag",
    "load_content_source",
    "load_item",
    "load_referenced",
    "require_catalog_items",
    "require_document",
    "require_no_open_contribution",
    "verification",
    "visible_shortcuts",
]
