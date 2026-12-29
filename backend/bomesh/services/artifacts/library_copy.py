"""Each artifact's copy in its owner's My files (``item_model.md`` §4.5).

What the assistant makes for a member is also the member's file. The copy is
an ordinary KNOWLEDGE document of the owner's PERSONAL collection whose ID
derives from the artifact (:func:`artifact_copy_id`), so nothing stores the
link and every sync is idempotent. It holds what the owner would download: a
FILE's own revision (its bytes reused, never copied), the DOCX export of a
DRAFT, STUDY_GUIDE or QUIZ (a report laid out like its export), an
EVIDENCE_REVIEW's Markdown. Each copy revision records the artifact revision
it was made from in ``external_version``; the display name is the artifact's
title when the copy is created, and later revisions never rename it.

A sync writes nothing for an artifact that is generating, failed or deleted,
whose owner left the workspace or cannot read every source now (the copy
keeps its last revision), in a format My files refuses (images, archives), or
whose copy the owner deleted: a deleted copy is never recreated. Deleting the
artifact leaves the copy. The engine schedules syncs
(:meth:`ArtifactService.copy_soon`); the serving process turns them on with
:func:`keep_library_copies`.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.engine import transaction_scope
from bomesh.db.models import Artifact, Item, ItemRevision
from bomesh.iam.authorizer import Principal
from bomesh.services.artifacts.artifact_store import (
    artifact_state,
    current_revision,
    current_revision_numbers,
    load_artifact,
)
from bomesh.services.artifacts.rendering import (
    DOCX,
    MARKDOWN,
    export_file_name,
    export_source,
    library_pictures,
    render,
)
from bomesh.services.artifacts.support import ArtifactDeps, withheld
from bomesh.services.kernel.context import RequestContext
from bomesh.services.knowledge_items.file_types import ItemTypeMismatchError, file_class
from bomesh.services.knowledge_items.item_store import (
    ItemService,
    artifact_copy_id,
    is_knowledge_format,
)

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime

log = logging.getLogger(__name__)

#: How long a person's edits must rest before the copy follows them (autosave bursts).
COPY_QUIET_SECONDS = 30.0
#: File classes My files refuses as KNOWLEDGE (an upload of them fails the same way).
_REFUSED = frozenset({"image", "archive"})


@dataclass(frozen=True, slots=True)
class _Content:
    """One copy revision to write: new bytes, or the artifact revision it ``reuses``."""

    content_id: UUID
    mime_type: str
    size_bytes: int
    file_name: str
    reuses: ItemRevision | None


def keep_library_copies(runtime: AppRuntime) -> None:
    """Turn on the copies for this process (the API's startup)."""
    runtime.artifact_service().keep_copies(
        lambda workspace_id, artifact_id: sync_copy(
            ArtifactDeps.from_runtime(runtime), workspace_id, artifact_id
        ),
        quiet_seconds=COPY_QUIET_SECONDS,
    )


async def sync_copy(deps: ArtifactDeps, workspace_id: UUID, artifact_id: UUID) -> bool:
    """Bring the artifact's My-files copy to its current revision; ``True`` when a copy
    revision (the first one creating the copy) was written."""
    copy_id = artifact_copy_id(workspace_id, artifact_id)
    async with transaction_scope(deps.sessions) as session:
        row = await load_artifact(session, workspace_id, artifact_id)
        if row is None:
            return False
        item, artifact = row
        if item.owner_user_id is None or await artifact_state(session, item) != "ACTIVE":
            return False
        current = await current_revision(session, artifact_id)
        assert current is not None  # ACTIVE has a current revision
        version = str(current.revision_number)
        if not await _behind(session, copy_id, version):
            return False
    owner_id = item.owner_user_id
    ctx = RequestContext(principal=Principal(owner_id), authorizer=deps.runtime.authorizer_factory())
    if not await ctx.authorizer.is_active_member(ctx.principal, workspace_id):
        return False
    content = await _content(deps, ctx, workspace_id, item, artifact, current)
    if content is None:
        return False
    async with transaction_scope(deps.sessions) as session:
        if (await current_revision_numbers(session, (artifact_id,))).get(artifact_id) != int(version):
            return False  # a newer revision exists: its own sync writes it
        return await _write(
            session,
            workspace_id,
            copy_id,
            owner_id=owner_id,
            title=item.item_name,
            version=version,
            summary=current.summary,
            content=content,
        )


async def sync_workspace_copies(
    deps: ArtifactDeps, workspace_id: UUID, *, owner_id: UUID | None = None
) -> tuple[int, int]:
    """Catch up every live artifact of a workspace (or of one owner); returns (written, checked).

    Idempotent: an up-to-date or deleted copy is left as it is. It repairs
    syncs lost while no API process ran (a stop drops the pending ones).
    """
    async with transaction_scope(deps.sessions) as session:
        statement = (
            select(Item.id)
            .join(Artifact, Artifact.item_id == Item.id)
            .where(Item.tenant_id == workspace_id, Item.deleted_at.is_(None))
            .order_by(Item.created_at)
        )
        if owner_id is not None:
            statement = statement.where(Item.owner_user_id == owner_id)
        artifact_ids = list(await session.scalars(statement))
    written = 0
    for artifact_id in artifact_ids:
        try:
            written += await sync_copy(deps, workspace_id, artifact_id)
        except Exception:  # noqa: BLE001 - one artifact never stops the catch-up
            log.warning("artifact copy sync failed artifact=%s", artifact_id, exc_info=True)
    return written, len(artifact_ids)


async def _behind(session: AsyncSession, copy_id: UUID, version: str) -> bool:
    """Whether the copy is missing (and may be created) or shows an older artifact revision."""
    copy = await session.get(Item, copy_id)
    if copy is None:
        return True
    if copy.deleted_at is not None:
        return False
    shown = await ItemService(session).current_revision(copy_id)
    return shown is None or shown.external_version != version


async def _content(
    deps: ArtifactDeps,
    ctx: RequestContext,
    workspace_id: UUID,
    item: Item,
    artifact: Artifact,
    current: ItemRevision,
) -> _Content | None:
    """What the owner would download of ``current`` now; ``None`` when nothing may be copied."""
    if artifact.kind == "file":
        if file_class(current.mime_type, current.file_name) in _REFUSED:
            return None
        async with transaction_scope(deps.sessions) as session:
            if await withheld(session, ctx, workspace_id, artifact, None):
                return None
        return _Content(
            content_id=current.content_id,
            mime_type=current.mime_type,
            size_bytes=current.size_bytes,
            file_name=current.file_name,
            reuses=current,
        )
    data = await deps.engine.read_revision(item, current)
    async with transaction_scope(deps.sessions) as session:
        source = await export_source(session, ctx, workspace_id, item, artifact, current.mime_type, data)
        if await withheld(session, ctx, workspace_id, artifact, source.review):
            return None
    target = MARKDOWN if source.review is not None else DOCX
    rendered = await render(
        source,
        target,
        converter=deps.runtime.gotenberg(),
        read_picture=library_pictures(deps.engine, ctx.in_workspace(workspace_id)),
    )
    # Derived bytes are new content of their own.
    return _Content(
        content_id=await deps.engine.put_content(workspace_id, rendered, target),
        mime_type=target,
        size_bytes=len(rendered),
        file_name=export_file_name(current.file_name, target),
        reuses=None,
    )


async def _write(
    session: AsyncSession,
    workspace_id: UUID,
    copy_id: UUID,
    *,
    owner_id: UUID,
    title: str,
    version: str,
    summary: str | None,
    content: _Content,
) -> bool:
    """Create the copy on its first revision, or append one; under the copy's row lock."""
    items = ItemService(session)
    copy = await session.get(Item, copy_id, with_for_update=True, populate_existing=True)
    created = copy is None
    if copy is None:
        parent = await session.get(Item, await items.ensure_personal_collection(workspace_id, owner_id))
        assert parent is not None
        await items.create_document(
            workspace_id=workspace_id,
            parent=parent,
            item_name=title,
            mime_type=content.mime_type,
            size_bytes=content.size_bytes,
            file_name=content.file_name,
            created_by_user_id=owner_id,
            item_id=copy_id,
        )
        copy = await session.get(Item, copy_id, with_for_update=True, populate_existing=True)
        assert copy is not None
    if copy.deleted_at is not None:
        return False
    shown = await items.current_revision(copy_id)
    if shown is not None and shown.external_version == version:
        return False
    try:
        await items.append_revision(
            copy,
            content_id=content.content_id,
            mime_type=content.mime_type,
            size_bytes=content.size_bytes,
            file_name=content.file_name,
            created_by_user_id=owner_id,
            external_version=version,
            summary=summary,
            reuses=content.reuses,
        )
    except ItemTypeMismatchError:
        log.warning("artifact copy has another file class copy=%s", copy_id)
        return False
    if created and not is_knowledge_format(content.file_name):
        await items.set_index_state((copy,), index_status="unsupported")
    return True


__all__ = ["COPY_QUIET_SECONDS", "keep_library_copies", "sync_copy", "sync_workspace_copies"]
