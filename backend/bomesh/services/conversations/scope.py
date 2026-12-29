"""What a conversation turn may read: its scope and this turn's attachments.

Every entry must be readable by the caller now (``item_model.md`` §6); the
contribution-reviewer exception never applies. Unreadable entries are
PERMISSION_DENIED, entries of the wrong kind INVALID_ARGUMENT.
"""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.models import Artifact, Conversation, Item
from bomesh.errors import FailedPrecondition, InvalidArgument, PermissionDenied
from bomesh.iam.authorizer import ItemRef, SpaceRef, permission_denied
from bomesh.services.collaboration.membership import space_id_for_code
from bomesh.services.collaboration.records import space_name
from bomesh.services.collaboration.support import parse_space_name
from bomesh.services.kernel.context import RequestContext
from bomesh.services.knowledge_items.item_store import personal_collection_id
from bomesh.services.knowledge_items.names import parse_item
from bomesh.services.knowledge_items.summary import (
    ItemSummary,
    get_item_summary,
    space_material_items,
)

_READ_ITEM = "items.get"
_READ_SPACE = "spaces.get"


async def require_scope(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    collections: Sequence[str],
    spaces: Sequence[str],
    documents: Sequence[str],
) -> tuple[tuple[UUID, ...], tuple[UUID, ...], tuple[UUID, ...]]:
    """The IDs of ``scope.collections``, ``scope.spaces`` and ``scope.documents`` names, each readable."""
    collection_ids = tuple(
        dict.fromkeys(parse_item(name, workspace_id, field="scope.collections") for name in collections)
    )
    space_codes = tuple(
        dict.fromkeys(parse_space_name(name, workspace_id, field="scope.spaces") for name in spaces)
    )
    for item_id in collection_ids:
        summary = await _readable(session, ctx, workspace_id, item_id)
        if summary.item_kind != "COLLECTION":
            raise InvalidArgument.for_field(
                "scope.collections", f"Item '{item_id}' is not a COLLECTION item."
            )
    space_ids: list[UUID] = []
    for code in space_codes:
        space_id = await space_id_for_code(session, workspace_id, code)
        if space_id is None or not await _can_read_space(ctx, SpaceRef(workspace_id, space_id)):
            raise PermissionDenied(
                f"Permission '{_READ_SPACE}' denied on resource "
                f"'{space_name(workspace_id, code)}' (or it might not exist)."
            )
        space_ids.append(space_id)
    document_ids = await _documents(session, ctx, workspace_id, documents, field="scope.documents")
    return collection_ids, tuple(space_ids), document_ids


async def retrieval_roots(
    session: AsyncSession, ctx: RequestContext, conversation: Conversation
) -> tuple[tuple[UUID, ...], tuple[UUID, ...]]:
    """The collection subtrees and single documents this turn searches.

    A conversation without scope searches every collection the caller can
    read. A scoped one re-checks its entries (a revoked one is
    PERMISSION_DENIED) and adds the materials of its spaces: Collections as
    subtrees, Documents on their own like the scope's own; the retriever still
    narrows every candidate to what the caller can read.
    """
    workspace_id = conversation.tenant_id
    if not _is_scoped(conversation):
        collections = await ctx.authorizer.allowed_collections(
            ctx.principal, workspace_id, _READ_ITEM
        )
        return tuple(collections), ()
    for item_id in (*conversation.scope_collection_ids, *conversation.scope_document_ids):
        await _readable(session, ctx, workspace_id, item_id)
    for space_id in conversation.scope_space_ids:
        ref = SpaceRef(workspace_id, space_id)
        if not await _can_read_space(ctx, ref):
            raise permission_denied(_READ_SPACE, ref)
    collections, documents = await space_material_items(
        session, workspace_id, conversation.scope_space_ids
    )
    return (
        tuple(dict.fromkeys((*conversation.scope_collection_ids, *collections))),
        tuple(dict.fromkeys((*conversation.scope_document_ids, *documents))),
    )


def scope_entries(
    ctx: RequestContext,
    conversation: Conversation,
    collections: Sequence[UUID],
    documents: Sequence[UUID],
) -> tuple[UUID, ...]:
    """The items the agent is told this conversation covers, given its retrieval roots.

    A scoped conversation: those roots. One without scope covers everything the
    caller can read, which search finds; only their My files is named, because
    what a member uploads is not indexed and search alone would never find it.
    """
    if _is_scoped(conversation):
        return tuple(dict.fromkeys((*collections, *documents)))
    return (personal_collection_id(conversation.tenant_id, ctx.user_id),)


def _is_scoped(conversation: Conversation) -> bool:
    return bool(
        conversation.scope_collection_ids
        or conversation.scope_space_ids
        or conversation.scope_document_ids
    )


async def require_attachments(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, attachments: Sequence[str]
) -> tuple[UUID, ...]:
    """The readable DOCUMENT items ``attachments`` name."""
    return await _documents(session, ctx, workspace_id, attachments, field="attachments")


async def _documents(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, names: Sequence[str], *, field: str
) -> tuple[UUID, ...]:
    """The IDs of the DOCUMENT items ``names`` of the request's ``field``, each readable."""
    resolved: list[UUID] = []
    for name in dict.fromkeys(names):
        summary = await _readable(session, ctx, workspace_id, parse_item(name, workspace_id, field=field))
        if summary.item_kind != "DOCUMENT":
            raise InvalidArgument.for_field(field, f"Item '{name}' is not a DOCUMENT item.")
        resolved.append(summary.item_id)
    return tuple(dict.fromkeys(resolved))


async def require_edit_artifact(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    conversation: Conversation,
    name: str,
) -> UUID:
    """The item of ``name``, a file artifact of ``conversation`` the caller may change now.

    Only a FILE (what the sandbox exported) is rewritten by a turn: the turn
    exports it again under its name. Not this conversation's file, or deleted →
    INVALID_ARGUMENT; still being written → FAILED_PRECONDITION.
    """
    # Artifacts depend on conversations; this one read goes the other way.
    from bomesh.services.artifacts.artifact_store import artifact_states

    prefix = f"workspaces/{workspace_id}/artifacts/"
    try:
        artifact_id = UUID(name.removeprefix(prefix)) if name.startswith(prefix) else None
    except ValueError:
        artifact_id = None
    item = (
        await session.scalar(
            select(Item)
            .join(Artifact, Artifact.item_id == Item.id)
            .where(
                Item.id == artifact_id,
                Item.tenant_id == workspace_id,
                Item.owner_user_id == ctx.user_id,
                Item.deleted_at.is_(None),
                Artifact.conversation_id == conversation.id,
                Artifact.kind == "file",
            )
        )
        if artifact_id is not None
        else None
    )
    if item is None:
        raise InvalidArgument.for_field("editArtifact", f"'{name}' is not an artifact of this conversation.")
    state = (await artifact_states(session, (item.id,)))[item.id]
    if state == "GENERATING":
        raise FailedPrecondition("The artifact is being written; ask for changes once it is ready.")
    return item.id


async def _can_read_space(ctx: RequestContext, ref: SpaceRef) -> bool:
    return bool(await ctx.authorizer.test_permissions(ctx.principal, ref, (_READ_SPACE,)))


async def _readable(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, item_id: UUID
) -> ItemSummary:
    summary = await get_item_summary(session, ctx.authorizer, ctx.principal, workspace_id, item_id)
    if summary is None:
        raise permission_denied(_READ_ITEM, ItemRef(workspace_id, item_id))
    return summary


__all__ = [
    "require_attachments",
    "require_edit_artifact",
    "require_scope",
    "retrieval_roots",
    "scope_entries",
]
