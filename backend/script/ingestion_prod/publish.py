"""``publish``: publish a reviewed scope of what the script imported — never automatically.

The scope is the documents the ledger imported and the documents their
archives expanded into, still UNPUBLISHED and processed (``index_status``
ready), under ``--folder`` (and its subfolders) or everywhere
(``--all-processed``). Each is published through ``KnowledgeItemService.publish``
as the acting member: one audited PublishItem per document.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import or_, select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import Item, ItemUpload
from bomesh.runtime import AppRuntime
from bomesh.services.knowledge_items.items import KnowledgeItemService
from script.ingestion_prod.ledger import IN_WORKSPACE, Ledger
from script.ingestion_prod.workspace import Target

log = logging.getLogger(__name__)
_CHUNK = 1000


@dataclass(frozen=True, slots=True)
class Candidate:
    item_id: UUID
    name: str
    folder: str


def folder_scope(target: Target, folder: str | None) -> dict[UUID, str]:
    """Folder id → its path, for ``folder`` and its subfolders (every folder when ``None``)."""
    if folder is None:
        return {item_id: path for path, item_id in target.folders.items()}
    folder = folder.strip("/")
    if folder not in target.folders:
        raise LookupError(f"folder {folder!r} does not exist in the collection")
    return {
        item_id: path
        for path, item_id in target.folders.items()
        if path == folder or path.startswith(f"{folder}/") or folder == ""
    }


async def candidates(
    runtime: AppRuntime, target: Target, ledger: Ledger, *, folder: str | None
) -> list[Candidate]:
    """Unpublished, processed documents of the scope, in folder and name order."""
    imported = [UUID(item) for item in ledger.by_item()]
    scope = folder_scope(target, folder)
    found: list[Candidate] = []
    for start in range(0, len(imported), _CHUNK):
        ids = imported[start : start + _CHUNK]
        async with transaction_scope(runtime.sessions()) as session:
            rows = (
                await session.execute(
                    select(Item.id, Item.item_name, Item.parent_item_id)
                    .outerjoin(ItemUpload, ItemUpload.item_id == Item.id)
                    .where(
                        Item.tenant_id == target.workspace_id,
                        or_(Item.id.in_(ids), ItemUpload.archive_item_id.in_(ids)),
                        Item.item_kind == "document",
                        Item.deleted_at.is_(None),
                        Item.is_published.is_(False),
                        Item.index_status == "ready",
                        Item.parent_item_id.in_(list(scope)),
                    )
                )
            ).all()
        found += [Candidate(item_id, name, scope[parent]) for item_id, name, parent in rows]
    return sorted(found, key=lambda candidate: (candidate.folder, candidate.name))


async def publish(
    runtime: AppRuntime, target: Target, ledger: Ledger, scope: list[Candidate]
) -> tuple[int, list[tuple[Candidate, str]]]:
    """Publish ``scope`` one document at a time, each recorded in the ledger as soon as
    it is published (a kill between the two is caught by :func:`settle_published`); the
    count published and the failures."""
    items = KnowledgeItemService.from_runtime(runtime)
    published = 0
    failures: list[tuple[Candidate, str]] = []
    for candidate in scope:
        ctx = target.context(runtime)
        try:
            await items.publish(ctx, target.workspace_id, candidate.item_id, etag=None)
        except Exception as error:  # noqa: BLE001 - reported per document
            log.warning("publish failed item=%s error=%s", candidate.item_id, error)
            failures.append((candidate, f"{type(error).__name__}: {error}"))
        else:
            ledger.mark_published(str(candidate.item_id))
            published += 1
            log.info("published item=%s folder=%s", candidate.item_id, candidate.folder)
    return published, failures


async def settle_published(runtime: AppRuntime, target: Target, ledger: Ledger) -> int:
    """Record in the ledger the imported documents the database shows published but the
    ledger does not (a publish killed between PublishItem and its mark); how many."""
    unmarked = [
        UUID(doc.item_id)
        for doc in ledger.documents(IN_WORKSPACE)
        if doc.item_id is not None and doc.published_at is None
    ]
    settled = 0
    for start in range(0, len(unmarked), _CHUNK):
        async with transaction_scope(runtime.sessions()) as session:
            published = await session.scalars(
                select(Item.id).where(
                    Item.tenant_id == target.workspace_id,
                    Item.id.in_(unmarked[start : start + _CHUNK]),
                    Item.is_published.is_(True),
                )
            )
            for item_id in published:
                ledger.mark_published(str(item_id))
                settled += 1
    return settled


__all__ = ["Candidate", "candidates", "folder_scope", "publish", "settle_published"]
