"""``import``: create the planned documents, UNPUBLISHED, in their folders.

Through the same service methods as the API, acting as the profile's member:
CreateItem (``published=False``) → the object stored at the upload's key →
CompleteItemUpload. Archives (ZIP, RAR, 7z) are uploaded as they are; the
ingestion run that processes them expands them (``ArchiveExpansionService``).

A document of a record (records layout) is named after the record's title,
described by its abstract, and gets the record: its ``source_metadata`` and
the profile fields the record states (``write_source_profile``: field source
``source``). When a record changes after import, the next ``import`` applies
it again — the name and summary only while they are still the ones the import
set (a person's edit wins).

Idempotent: a document the ledger holds is never created again; the CreateItem
``requestId`` derives from the content (``sha256``), and before creating, a
live document of the same name and size the member created in the folder is
checked by content and taken over. Files changed on disk since the plan fail
with a reason (run ``plan`` again).
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import mimetypes
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any
from uuid import UUID

from sqlalchemy import select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import Item, ItemUpload, RequestIdempotency
from bomesh.runtime import AppRuntime
from bomesh.services.knowledge_items.item_store import (
    PURPOSE_KNOWLEDGE,
)
from bomesh.services.knowledge_items.items import KnowledgeItemService
from bomesh.services.knowledge_items.names import item_name
from bomesh.services.knowledge_items.records import NewDocument, NewItem
from bomesh.services.taxonomy.profiles import write_source_profile
from bomesh.storage.keys import IMMUTABLE_CACHE_CONTROL, content_key
from script.ingestion_prod.catalogue import ConceptIndex, stated_profile
from script.ingestion_prod.ledger import IMPORT_FAILED, PLANNED, Document, Ledger
from script.ingestion_prod.profile import ImportSettings
from script.ingestion_prod.workspace import Target

log = logging.getLogger(__name__)

#: requestIds are UUIDv5 of the workspace and the content: a retried create is the same request.
REQUEST_NAMESPACE = uuid.UUID("0b6f0d3e-4a59-4d43-9a43-2f1c7b52c0a1")
#: Office formats ``mimetypes`` may not know on every system.
MIME_TYPES = {
    ".doc": "application/msword",
    ".docm": "application/vnd.ms-word.document.macroEnabled.12",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".pdf": "application/pdf",
    ".zip": "application/zip",
    ".rar": "application/vnd.rar",
    ".7z": "application/x-7z-compressed",
}
#: Consecutive failures that stop the import (the stack is down, not one file).
MAX_CONSECUTIVE_FAILURES = 20


class ImportAborted(RuntimeError):
    pass


def record_summary(snapshot: dict[str, Any] | None) -> str | None:
    """The record's abstract as the document's summary (``description``)."""
    normalized = (snapshot or {}).get("normalized") or {}
    abstract = normalized.get("abstract")
    return " ".join(abstract.split()) if isinstance(abstract, str) and abstract.strip() else None


def record_language(snapshot: dict[str, Any] | None) -> str | None:
    normalized = (snapshot or {}).get("normalized") or {}
    language = normalized.get("language")
    return language if isinstance(language, str) and language in ("vi", "en") else None


@dataclass
class ImportProgress:
    total: int
    imported: int = 0
    reused: int = 0
    failed: int = 0
    #: Documents whose changed record was applied again.
    refreshed: int = 0
    started: float = field(default_factory=time.monotonic)
    consecutive_failures: int = 0

    @property
    def done(self) -> int:
        return self.imported + self.reused + self.failed

    def line(self) -> str:
        elapsed = max(time.monotonic() - self.started, 1e-6)
        rate = (self.imported + self.reused) / elapsed * 60
        return (
            f"import {self.done}/{self.total} · created {self.imported} · existing {self.reused}"
            f" · failed {self.failed} · record updates {self.refreshed} · {rate:.1f}/min"
        )


def mime_type(file_name: str) -> str:
    suffix = PurePosixPath(file_name).suffix.lower()
    if suffix in MIME_TYPES:
        return MIME_TYPES[suffix]
    guessed, _ = mimetypes.guess_type(file_name, strict=False)
    return (guessed or "application/octet-stream").casefold()


def request_id(workspace_code: str, sha256: str) -> UUID:
    return uuid.uuid5(REQUEST_NAMESPACE, f"{workspace_code}:{sha256}:item")


class Importer:
    def __init__(
        self,
        runtime: AppRuntime,
        target: Target,
        ledger: Ledger,
        corpus_root: Path,
        *,
        concurrency: int,
        settings: ImportSettings | None = None,
        on_change: Callable[[ImportProgress], None] | None = None,
    ) -> None:
        self._runtime = runtime
        self._target = target
        self._ledger = ledger
        self._root = corpus_root
        self._concurrency = concurrency
        self._items = KnowledgeItemService.from_runtime(runtime)
        self._storage = runtime.object_storage()
        self._on_change = on_change
        self._settings = settings or ImportSettings()
        self._concepts: ConceptIndex | None = None
        self._facts = {
            row["path"]: (row["size"], row["mtime_ns"])
            for row in ledger.query("SELECT path, size, mtime_ns FROM files")
        }

    async def run(self, stop: asyncio.Event, *, limit: int | None = None) -> ImportProgress:
        """Import what the ledger plans (failed imports again), ``concurrency`` at a time."""
        documents = self._ledger.documents((PLANNED, IMPORT_FAILED), limit=limit)
        progress = ImportProgress(total=len(documents))
        await self._refresh(stop, progress)
        queue: asyncio.Queue[Document] = asyncio.Queue()
        for document in documents:
            queue.put_nowait(document)

        async def worker() -> None:
            while not stop.is_set():
                try:
                    document = queue.get_nowait()
                except asyncio.QueueEmpty:
                    return
                await self._one(document, progress)
                if progress.consecutive_failures >= MAX_CONSECUTIVE_FAILURES:
                    stop.set()
                    raise ImportAborted(
                        f"{progress.consecutive_failures} imports failed in a row; "
                        "last error in the log — is the stack up?"
                    )

        workers = [asyncio.create_task(worker()) for _ in range(self._concurrency)]
        try:
            await asyncio.gather(*workers)
        finally:
            for task in workers:
                task.cancel()
            await asyncio.gather(*workers, return_exceptions=True)
        return progress

    async def _refresh(self, stop: asyncio.Event, progress: ImportProgress) -> None:
        """Apply the records that changed since their documents were imported."""
        for document in self._ledger.stale_metadata():
            if stop.is_set():
                return
            assert document.item_id is not None
            try:
                await self._apply_record(UUID(document.item_id), document)
            except Exception as error:  # noqa: BLE001 - the next import tries again
                log.warning("record update failed path=%s error=%s: %s", document.path, type(error).__name__, error)
                continue
            progress.refreshed += 1
            if self._on_change:
                self._on_change(progress)

    async def _apply_record(self, item_id: UUID, document: Document) -> None:
        """The record's metadata on the document: name, summary, language, profile, source_metadata."""
        if document.record_id is None:
            return
        found = self._ledger.record(document.record_id)
        if found is None:
            return
        digest, snapshot = found
        shared = self._ledger.sharing(document.sha256, document.record_id)
        if shared:
            snapshot["also"] = shared
        if self._concepts is None:
            self._concepts = await ConceptIndex.load(self._runtime, self._target.workspace_id)
        stated = stated_profile(snapshot, self._concepts, self._settings)
        title, summary, language = document.display_name, record_summary(snapshot), record_language(snapshot)
        async with transaction_scope(self._runtime.sessions()) as session:
            item = await session.get(Item, item_id)
            if item is None or item.deleted_at is not None:
                raise LookupError(f"document {item_id} does not exist")
            held = (item.item_name, item.description, item.language_code)
        first = document.applied_digest is None
        changes: dict[str, Any] = {}
        if held[0] != title and (first or held[0] == document.applied_title):
            changes["displayName"] = title
        if summary and held[1] != summary and (first or held[1] == document.applied_summary):
            changes["document.summary"] = summary
        if language and not held[2]:
            changes["document.languageCode"] = language
        if changes:
            ctx = self._target.context(self._runtime)
            await self._items.update(ctx, self._target.workspace_id, item_id, changes, etag=None)
        async with transaction_scope(self._runtime.sessions()) as session:
            await write_source_profile(session, item_id, self._target.workspace_id, stated)
        self._ledger.mark_applied(document.sha256, digest, title, summary)

    async def _one(self, document: Document, progress: ImportProgress) -> None:
        try:
            item_id, reused = await self.import_document(document)
        except Exception as error:  # noqa: BLE001 - recorded per document; the next import retries
            message = f"{type(error).__name__}: {error}"
            log.warning("import failed path=%s error=%s", document.path, message)
            self._ledger.mark_import_failed(document.sha256, message)
            progress.failed += 1
            progress.consecutive_failures += 1
        else:
            self._ledger.mark_imported(document.sha256, str(item_id))
            log.info("imported path=%s item=%s reused=%s", document.path, item_id, reused)
            progress.consecutive_failures = 0
            if reused:
                progress.reused += 1
            else:
                progress.imported += 1
        if self._on_change:
            self._on_change(progress)

    async def import_document(self, document: Document) -> tuple[UUID, bool]:
        """The document's Item, created and completed; ``True`` when it existed already."""
        folder_id = self._target.folders.get(document.folder)
        if folder_id is None:
            raise LookupError(f"target folder {document.folder!r} does not exist")
        path = self._root / document.path
        stat = path.stat()
        if self._facts.get(document.path, (stat.st_size, stat.st_mtime_ns)) != (
            stat.st_size,
            stat.st_mtime_ns,
        ):
            raise RuntimeError("the file changed on disk since the plan; run plan again")
        item_id = UUID(document.item_id) if document.item_id else None
        if item_id is not None and not await self._live(item_id):
            item_id = None
        reused = item_id is not None
        if item_id is None:
            item_id = await self._existing(document, folder_id, path)
            reused = item_id is not None
        if item_id is None:
            item_id = await self._create(document, folder_id, path)
        state, upload_key, mime = await self._content(item_id)
        if state == "available":
            await self._apply_record(item_id, document)
            return item_id, reused
        if upload_key is None:
            raise RuntimeError(f"document {item_id} is {state} and has no pending upload")
        await asyncio.to_thread(
            self._storage.put_path,
            path,
            upload_key,
            content_type=mime,
            cache_control=IMMUTABLE_CACHE_CONTROL,
        )
        ctx = self._target.context(self._runtime)
        await self._items.complete_upload(ctx, self._target.workspace_id, item_id, etag=None)
        state, _, _ = await self._content(item_id)
        if state != "available":
            raise RuntimeError(f"the stored file did not validate (content {state})")
        await self._apply_record(item_id, document)
        return item_id, reused

    async def _create(self, document: Document, folder_id: UUID, path: Path) -> UUID:
        ctx = self._target.context(self._runtime)
        found = self._ledger.record(document.record_id) if document.record_id else None
        snapshot = found[1] if found else None
        spec = NewItem(
            item_kind="document",
            display_name=document.display_name,
            parent_id=folder_id,
            document=NewDocument(
                mime_type=mime_type(path.name),
                file_name=path.name,
                size_bytes=document.size,
                purpose=PURPOSE_KNOWLEDGE,
                summary=record_summary(snapshot),
                language_code=record_language(snapshot),
            ),
        )
        record = await self._items.create(
            ctx,
            self._target.workspace_id,
            spec,
            request_id=request_id(self._target.workspace_code, document.sha256),
            published=False,
        )
        return record.item_id

    async def _live(self, item_id: UUID) -> bool:
        async with transaction_scope(self._runtime.sessions()) as session:
            item = await session.get(Item, item_id)
            return item is not None and item.deleted_at is None

    async def _content(self, item_id: UUID) -> tuple[str | None, str | None, str | None]:
        """The document's content state and, while it waits for bytes, the upload's key and type."""
        async with transaction_scope(self._runtime.sessions()) as session:
            item = await session.get(Item, item_id)
            if item is None:
                raise LookupError(f"document {item_id} does not exist")
            if item.content_state == "available":
                return item.content_state, None, None
            upload = await session.get(ItemUpload, item_id)
            if upload is None:
                return item.content_state, None, None
            return (
                item.content_state,
                content_key(item.workspace_code, upload.content_id),
                upload.mime_type,
            )

    async def _existing(self, document: Document, folder_id: UUID, path: Path) -> UUID | None:
        """A live document of the member in the folder holding this content (or waiting for it).

        An available one is taken over when its stored bytes hash to the content; one still
        waiting for its bytes only when this content's CreateItem ``requestId`` created it
        (an interrupted import), never a same-name, same-size upload of other bytes.
        """
        async with transaction_scope(self._runtime.sessions()) as session:
            candidates = list(
                await session.scalars(
                    select(Item).where(
                        Item.tenant_id == self._target.workspace_id,
                        Item.parent_item_id == folder_id,
                        Item.item_kind == "document",
                        Item.deleted_at.is_(None),
                        Item.created_by_user_id == self._target.user_id,
                        Item.file_name == path.name,
                        Item.size_bytes == document.size,
                    ).order_by(Item.created_at)
                )
            )
            facts = [
                (
                    item.id,
                    item.content_state,
                    content_key(item.workspace_code, item.content_id) if item.content_id else None,
                )
                for item in candidates
            ]
            # Kept past its replay retention: the record of which Item this content's create made.
            created = (
                await session.scalar(
                    select(RequestIdempotency.result_name).where(
                        RequestIdempotency.user_id == self._target.user_id,
                        RequestIdempotency.request_id
                        == request_id(self._target.workspace_code, document.sha256),
                        RequestIdempotency.method == "CreateItem",
                    )
                )
                if any(state != "available" for _, state, _ in facts)
                else None
            )
        for item_id, state, key in facts:
            if state != "available":
                if created == item_name(self._target.workspace_id, item_id):
                    return item_id  # created by an interrupted import of this content, bytes still to come
                continue
            if key is None:
                continue
            stored = await self._storage.read(key, max_bytes=document.size)
            if hashlib.sha256(stored).hexdigest() == document.sha256:
                return item_id
        return None


__all__ = [
    "ImportAborted",
    "ImportProgress",
    "Importer",
    "mime_type",
    "record_language",
    "record_summary",
    "request_id",
]
