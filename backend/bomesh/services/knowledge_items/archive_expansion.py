"""Expand an uploaded ZIP, RAR or 7z archive into ordinary Documents of its Collection.

An archive is not knowledge by itself; the files inside it are. Each accepted
member becomes an upload in the archive's own Collection — the same Item,
upload record and object a person gets by uploading that file directly —
registered ``pending`` with its original stored. Expansion happens inside the
Ingestion Run that processes the archive; the run then takes the members in
as its own items, so they go through the same core as everything else. This
module knows nothing of runs or the worker executing them.

Children sit directly under the Collection, not under the archive Document:
retrieval scopes every chunk by its Document's Collection
(``IndexingContext.collection_item_id``), so a child nested under another
Document would be indexed out of every reader's reach. Each child's upload
record points back to the archive through ``item_uploads.archive_item_id`` and
``archive_path``; the archive's own expansion summary is
``item_revisions.exports.archive`` of the revision it expanded.

Expansion is idempotent. A child's Item ID is derived from the archive and
the member's path, and its bytes are stored only while its content is still
pending, so a retry resumes where a failed attempt stopped; an archive already
expanded answers with the children it produced.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import mimetypes
import tempfile
from collections.abc import AsyncIterator, Mapping
from contextlib import aclosing
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import NAMESPACE_URL, UUID, uuid5

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import joinedload

from bomesh.connector.file.archive import (
    ArchiveError,
    ArchiveLimits,
    ArchiveListing,
    ArchiveMember,
    extract_members,
    list_archive,
)
from bomesh.db.engine import transaction_scope
from bomesh.db.models import Item, ItemRevision, ItemUpload
from bomesh.document_index import IndexProgress
from bomesh.identity import PERSISTED_IDENTITY_NAMESPACE as _NS
from bomesh.services import DocumentProcessingError, DocumentUnavailableError
from bomesh.services.knowledge_items.item_store import (
    PURPOSE_KNOWLEDGE,
    ItemService,
    item_content_key,
)
from bomesh.storage import DocumentStorage, ObjectStorageError
from bomesh.storage.keys import (
    IMMUTABLE_CACHE_CONTROL,
    archive_member_content_id,
    content_key,
)

log = logging.getLogger(__name__)

#: Skipped members kept on the archive record; the count is always complete.
_MAX_REPORTED_SKIPS = 200


@dataclass(frozen=True, slots=True)
class ArchiveExpansionResult:
    archive_id: UUID
    #: Children still waiting to be processed (not ready yet).
    document_ids: tuple[UUID, ...]
    skipped: int


class ArchiveExpansionService:
    """Own the lifecycle from stored archive to registered child Documents."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        *,
        object_storage: DocumentStorage,
        limits: ArchiveLimits = ArchiveLimits(),
    ) -> None:
        self._session_factory = session_factory
        self._object_storage = object_storage
        self._limits = limits

    async def expand_if_archive(
        self,
        document_id: UUID,
        *,
        tenant_id: UUID,
        processed_version: str,
        progress: IndexProgress | None = None,
    ) -> ArchiveExpansionResult | None:
        """Expand ``document_id`` when it is an archive; ``None`` for any other file.

        A successful expansion marks the archive processed with
        ``processed_version`` and removes it: what it held now lives in its
        Collection as ordinary pending Documents, and the archive record stays
        only as their lineage. A failed one keeps it, so the failure stays
        visible and retryable.
        """

        archive = await self._load(document_id, tenant_id=tenant_id)
        if archive.item_type != "archive":
            return None
        owner_user_id = (
            archive.upload.owner_user_id
            if archive.upload is not None
            else archive.created_by_user_id
        )
        if owner_user_id is None:
            raise DocumentUnavailableError("archive has no uploader to own its members")
        if archive.deleted_at is not None:
            # A retried attempt after the expansion already finished.
            summary = await self._summary(archive)
            return ArchiveExpansionResult(
                archive_id=archive.id,
                document_ids=await self._waiting_children(archive.id, tenant_id=tenant_id),
                skipped=int(summary.get("skipped_count") or 0),
            )
        async with transaction_scope(self._session_factory) as session:
            await ItemService(session).mark_index_processing(archive.id)
        try:
            with tempfile.TemporaryDirectory(prefix="bomesh-archive-") as directory:
                workdir = Path(directory)
                # The bytes say which format it is (``list_archive``), not the name.
                archive_path = workdir / "archive"
                if progress is not None:
                    progress("downloading", 0, 0)
                await self._download(archive, archive_path)
                listing = await asyncio.to_thread(list_archive, archive_path, self._limits)
                children: dict[UUID, Item] = {}
                targets: list[tuple[ArchiveMember, Path]] = []
                for member in listing.members:
                    child = await self._register_child(archive, member, owner_user_id=owner_user_id)
                    children[child.id] = child
                    if child.current_revision_id is None:
                        # The destination name is ours, never the member's: an
                        # entry name cannot choose where its bytes land.
                        targets.append((member, workdir / f"member-{child.id}"))
                stored = len(children) - len(targets)
                if progress is not None:
                    progress("expanding", stored, len(children))
                async with aclosing(self._extracted(archive_path, targets)) as extracted:
                    async for member, destination in extracted:
                        child_id = _child_id(archive.id, member.path)
                        children[child_id] = await self._store_child(
                            archive, children[child_id], member, destination
                        )
                        stored += 1
                        if progress is not None:
                            progress("expanding", stored, len(children))
        except ArchiveError as exc:
            # The bytes are what they are; retrying cannot make them readable.
            await self._record(archive.id, status="failed", error=str(exc))
            raise DocumentProcessingError(str(exc)) from exc
        await self._record(
            archive.id,
            status="ready",
            listing=listing,
            children=list(children.values()),
            processed_version=processed_version,
        )
        log.info(
            "archive expanded archive_id=%s documents=%d skipped=%d",
            archive.id,
            len(children),
            len(listing.skipped),
        )
        return ArchiveExpansionResult(
            archive_id=archive.id,
            document_ids=tuple(
                child.id
                for child in children.values()
                if child.index_status not in {"ready", "unsupported"}
            ),
            skipped=len(listing.skipped),
        )

    async def _load(self, document_id: UUID, *, tenant_id: UUID) -> Item:
        async with transaction_scope(self._session_factory) as session:
            document = await session.scalar(
                select(Item)
                .options(joinedload(Item.upload))
                .where(
                    Item.id == document_id,
                    Item.tenant_id == tenant_id,
                    Item.item_kind == "document",
                )
            )
        if document is None:
            raise DocumentUnavailableError("document was removed")
        if document.item_type == "archive" and (
            document.upload is None or document.upload.status != "available"
        ):
            raise DocumentUnavailableError("archive content is not available")
        return document

    async def _waiting_children(
        self, archive_id: UUID, *, tenant_id: UUID
    ) -> tuple[UUID, ...]:
        async with transaction_scope(self._session_factory) as session:
            return tuple(
                await session.scalars(
                    select(Item.id)
                    .join(ItemUpload, ItemUpload.item_id == Item.id)
                    .where(
                        ItemUpload.archive_item_id == archive_id,
                        Item.tenant_id == tenant_id,
                        Item.item_kind == "document",
                        Item.deleted_at.is_(None),
                        Item.index_status.not_in(("ready", "unsupported")),
                    )
                    .order_by(Item.id)
                )
            )

    async def _summary(self, archive: Item) -> Mapping[str, Any]:
        """The expansion summary recorded on the archive's revision (empty when none)."""
        if archive.current_revision_id is None:
            return {}
        async with transaction_scope(self._session_factory) as session:
            exports = await session.scalar(
                select(ItemRevision.exports).where(ItemRevision.id == archive.current_revision_id)
            )
        summary = (exports or {}).get("archive")
        return summary if isinstance(summary, Mapping) else {}

    async def _download(self, archive: Item, path: Path) -> None:
        if archive.current_revision_id is None:
            raise DocumentUnavailableError("archive has no stored original")
        await self._object_storage.download_to_path(
            item_content_key(archive),
            path,
            max_bytes=max(archive.size_bytes or 0, 1),
        )

    async def _register_child(
        self, archive: Item, member: ArchiveMember, *, owner_user_id: UUID
    ) -> Item:
        """The member's Document, registered ``pending`` (or as a retry left it).

        It is published exactly when the archive is: an archive uploaded
        UNPUBLISHED (a bulk import, a source sync) expands into unpublished documents.
        """

        assert archive.parent_item_id is not None and archive.content_id is not None
        async with transaction_scope(self._session_factory) as session:
            collection = await session.get(Item, archive.parent_item_id)
            assert collection is not None
            return await ItemService(session).create_document(
                workspace_id=archive.tenant_id,
                parent=collection,
                item_id=_child_id(archive.id, member.path),
                item_name=member.name,
                mime_type=_content_type(member.name),
                size_bytes=member.size_bytes,
                file_name=member.name,
                purpose=PURPOSE_KNOWLEDGE,
                created_by_user_id=owner_user_id,
                uploader_user_id=owner_user_id,
                content_id=archive_member_content_id(archive.content_id, member.path),
                archive_item_id=archive.id,
                archive_path=member.path,
                published=bool(archive.is_published),
            )

    async def _extracted(
        self, archive_path: Path, targets: list[tuple[ArchiveMember, Path]]
    ) -> AsyncIterator[tuple[ArchiveMember, Path]]:
        """Each member as soon as its bytes are on disk: one pass over the archive.

        A solid RAR or 7z decompresses every member before the one asked for,
        so the members are read in archive order, never one by one.
        """

        if not targets:
            return
        destinations = {member.entry_index: destination for member, destination in targets}
        members = extract_members(archive_path, targets, self._limits)
        try:
            while (extracted := await asyncio.to_thread(next, members, None)) is not None:
                member, _ = extracted
                destination = destinations[member.entry_index]
                try:
                    yield member, destination
                finally:
                    destination.unlink(missing_ok=True)
        finally:
            await asyncio.to_thread(members.close)

    async def _store_child(
        self, archive: Item, child: Item, member: ArchiveMember, destination: Path
    ) -> Item:
        """Store the member's extracted bytes as the child's original and make it available."""

        assert child.content_id is not None
        content_type = _content_type(member.name)
        stored = await asyncio.to_thread(
            self._object_storage.put_path,
            destination,
            content_key(archive.workspace_code, child.content_id),
            content_type=content_type,
            cache_control=IMMUTABLE_CACHE_CONTROL,
        )
        if stored.size_bytes != member.size_bytes:
            # A storage fault, not a property of the archive: retryable.
            raise ObjectStorageError(
                f"{member.path} was stored with an unexpected size"
            )
        async with transaction_scope(self._session_factory) as session:
            locked = await session.get(Item, child.id, with_for_update=True)
            assert locked is not None
            # Listing admits only the formats knowledge ingests, so every
            # member is processed, as a direct upload of it would be.
            return await ItemService(session).mark_upload_available(
                locked, size_bytes=stored.size_bytes, processable=True
            )

    async def _record(
        self,
        archive_id: UUID,
        *,
        status: str,
        listing: ArchiveListing | None = None,
        children: list[Item] | None = None,
        error: str | None = None,
        processed_version: str | None = None,
    ) -> None:
        summary: dict[str, object] = {
            "status": status,
            "expanded_at": datetime.now(UTC).isoformat(),
        }
        if listing is not None:
            summary["document_count"] = len(children or [])
            summary["skipped_count"] = len(listing.skipped)
            summary["skipped"] = [
                {"path": skip.path, "reason": skip.reason}
                for skip in listing.skipped[:_MAX_REPORTED_SKIPS]
            ]
        if error is not None:
            summary["error"] = error
        async with transaction_scope(self._session_factory) as session:
            items = ItemService(session)
            await items.record_archive_expansion(archive_id, summary)
            if status == "ready":
                assert processed_version is not None
                await items.mark_index_ready(archive_id, processed_version=processed_version)
                await items.tombstone(archive_id)
            else:
                await items.mark_index_failed(archive_id)


def _child_id(archive_id: UUID, member_path: str) -> UUID:
    """A member's stable Item ID: a retried expansion resumes instead of duplicating."""
    digest = hashlib.sha256(member_path.encode("utf-8")).hexdigest()[:48]
    return uuid5(NAMESPACE_URL, f"{_NS}:archive-member:{archive_id}:{digest}")


def _content_type(file_name: str) -> str:
    guessed, _ = mimetypes.guess_type(file_name, strict=False)
    if file_name.casefold().endswith((".md", ".markdown")):
        return "text/markdown"
    return (guessed or "application/octet-stream").casefold()


__all__ = ["ArchiveExpansionResult", "ArchiveExpansionService"]
