"""Conversations (``workspaces/{w}/conversations/{c}``): CRUD, undelete and the converse turn.

Conversations are owner-private: every method needs its workspace permission,
then a conversation owned by someone else is PERMISSION_DENIED, except the
reads (Get, ListMessages, GetMessage) for someone a live share of it resolves
for (``readable_conversation``).
"""

from __future__ import annotations

import re
from collections.abc import (
    AsyncGenerator,
    Callable,
    Iterable,
    Mapping,
    Sequence,
)
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.agent import AgentStreamEvent
from bomesh.agent.modes import DEFAULT_MODE, MODE_NAME_PATTERN, AssistantMode, ModeRegistry
from bomesh.db.engine import SessionFactory, transaction_scope
from bomesh.db.models import Conversation, Message, Tenant
from bomesh.errors import (
    AlreadyExists,
    FailedPrecondition,
    InvalidArgument,
    NotFound,
    PermissionDenied,
)
from bomesh.iam.authorizer import WorkspaceRef
from bomesh.services.collaboration.membership import is_space_member, space_codes
from bomesh.services.collaboration.records import space_name
from bomesh.services.conversations.chat import ChatService, TurnRequest, offers_file_work
from bomesh.services.conversations.citations import outdated_sources
from bomesh.services.conversations.records import (
    ConversationRecord,
    conversation_name,
    message_name,
)
from bomesh.services.conversations.references import CONVERSATION_ID, parse_message_name
from bomesh.services.conversations.scope import (
    require_attachments,
    require_edit_artifact,
    require_scope,
    retrieval_roots,
)
from bomesh.services.kernel.audit import Audit
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.idempotency import Idempotency
from bomesh.services.kernel.listing import ListQuery
from bomesh.services.kernel.retention import require_restorable
from bomesh.services.kernel.workspaces import WorkspaceResolver, available_modes, module_enabled
from bomesh.services.workspaces.settings import assistant_settings
from bomesh.services.workspaces.shares import conversation_shared_with

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime

MAX_DISPLAY_NAME = 512
#: Characters of the latest completed answer a Conversation carries for list previews.
ANSWER_SNIPPET_LENGTH = 300
_MODE_KEY = re.compile(MODE_NAME_PATTERN)
_ANSWER_LENGTH_GUIDANCE = {
    "concise": "Keep answers short: lead with the answer and only the essential detail.",
    "detailed": "Give thorough answers with the relevant detail and context.",
}


class ConversationResourceService:
    """The Conversation resource and its ``:converse`` turn."""

    def __init__(
        self,
        sessions: SessionFactory,
        request_hash_secret: bytes,
        chat: Callable[[], ChatService],
        modes: Callable[[], ModeRegistry],
    ) -> None:
        self._sessions = sessions
        self._secret = request_hash_secret
        self._chat = chat
        self._modes = modes
        self._resolver = WorkspaceResolver()

    @classmethod
    def from_runtime(cls, runtime: AppRuntime) -> ConversationResourceService:
        return cls(runtime.sessions(), runtime.request_hash_secret(), runtime.chat_service, runtime.modes)

    async def create(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        *,
        conversation_id: str | None,
        display_name: str | None,
        pinned: bool,
        scope_collections: Sequence[str],
        scope_spaces: Sequence[str],
        request_id: UUID | None,
        validate_only: bool,
        mode: str | None = None,
    ) -> ConversationRecord:
        """A conversation owned by the caller; ``conversation_id`` taken is ALREADY_EXISTS.

        ``mode`` (default ``ask``) must name an assistant mode (else
        INVALID_ARGUMENT) the workspace offers now (else FAILED_PRECONDITION).
        """
        workspace = await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "conversations.create", write=True
        )
        key_of_mode = self._mode(workspace, mode or DEFAULT_MODE).name
        if ctx.principal.session_id is None:
            raise PermissionDenied("Creating a conversation needs a signed-in session.")
        row_id = uuid4()
        code = _conversation_id(conversation_id) if conversation_id else f"r{row_id.hex}"
        title = _display_name(display_name)
        async with transaction_scope(self._sessions) as session:
            idempotency = Idempotency(session, self._secret)
            key = None
            if request_id is not None and not validate_only:
                key = idempotency.key(
                    ctx.principal,
                    request_id,
                    method="CreateConversation",
                    parent=f"workspaces/{workspace_id}",
                    request={
                        "conversationId": conversation_id,
                        "displayName": title,
                        "pinned": pinned,
                        "mode": key_of_mode,
                        "scope": {"collections": list(scope_collections), "spaces": list(scope_spaces)},
                    },
                )
                if (replayed := await idempotency.replay(key)) is not None:
                    return await _record(session, ctx, await load_conversation(session, ctx, workspace_id, replayed.rsplit("/", 1)[-1]))
            collections, spaces = await require_scope(
                session, ctx, workspace_id, scope_collections, scope_spaces
            )
            taken = await session.scalar(
                select(Conversation.id).where(
                    Conversation.tenant_id == workspace_id, Conversation.code == code
                )
            )
            if taken is not None:
                raise AlreadyExists(f"The conversation ID '{code}' is already taken.")
            now = datetime.now(UTC)
            row = Conversation(
                id=row_id,
                tenant_id=workspace_id,
                code=code,
                owner_user_id=ctx.user_id,
                created_by_session_id=ctx.principal.session_id,
                conversation_name=title,
                pinned=pinned,
                mode=key_of_mode,
                scope_collection_ids=list(collections),
                scope_space_ids=list(spaces),
                state={},
                created_at=now,
                updated_at=now,
            )
            if validate_only:
                return await _record(session, ctx, row)
            session.add(row)
            await session.flush()
            name = conversation_name(workspace_id, code)
            await _audit(session, ctx, workspace_id, "CreateConversation", name)
            if key is not None:
                await idempotency.remember(key, name)
            return await _record(session, ctx, row)

    async def get(self, ctx: RequestContext, workspace_id: UUID, code: str) -> ConversationRecord:
        """The caller's conversation (deleted included), or one shared with them."""
        await self._resolver.open(ctx, WorkspaceRef(workspace_id), "conversations.get", write=False)
        async with transaction_scope(self._sessions) as session:
            row, owner = await readable_conversation(session, ctx, workspace_id, code)
            return await _record(session, ctx, row, owner=owner)

    async def list(
        self, ctx: RequestContext, workspace_id: UUID, query: ListQuery
    ) -> tuple[list[ConversationRecord], int]:
        """The caller's conversations (``showDeleted`` adds deleted ones) and their total."""
        await self._resolver.open(ctx, WorkspaceRef(workspace_id), "conversations.list", write=False)
        statement = _owned(workspace_id, ctx.user_id, show_deleted=query.show_deleted)
        async with transaction_scope(self._sessions) as session:
            rows = list(await session.scalars(query.apply(statement)))
            total = int(await session.scalar(query.count(statement)) or 0)
            names = await _space_names(
                session, workspace_id, {s for row in rows for s in row.scope_space_ids}
            )
            snippets = await _answer_snippets(session, [row.id for row in rows])
            outdated = await outdated_sources(
                session, ctx.authorizer, ctx.principal, workspace_id, [row.id for row in rows]
            )
        return [ConversationRecord.of(row, names, snippets, outdated) for row in rows], total

    async def update(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        code: str,
        changes: Mapping[str, Any],
    ) -> ConversationRecord:
        """``changes`` keyed by mask path: ``displayName``, ``pinned``, ``scope.collections``, ``scope.spaces``."""
        await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "conversations.update", write=True
        )
        async with transaction_scope(self._sessions) as session:
            row = await live_conversation(session, ctx, workspace_id, code)
            if "displayName" in changes:
                row.conversation_name = _display_name(changes["displayName"])
            if "pinned" in changes:
                row.pinned = bool(changes["pinned"])
            if "scope.collections" in changes or "scope.spaces" in changes:
                current = await _record(session, ctx, row)
                collections, spaces = await require_scope(
                    session,
                    ctx,
                    workspace_id,
                    _scope_change(changes, "scope.collections", current.scope_collections),
                    _scope_change(changes, "scope.spaces", current.scope_spaces),
                )
                row.scope_collection_ids = list(collections)
                row.scope_space_ids = list(spaces)
            row.updated_at = datetime.now(UTC)
            await session.flush()
            await _audit(session, ctx, workspace_id, "UpdateConversation", conversation_name(workspace_id, code))
            return await _record(session, ctx, row)

    async def delete(self, ctx: RequestContext, workspace_id: UUID, code: str) -> ConversationRecord:
        """Soft-delete; its live share stops resolving until ``:undelete``."""
        await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "conversations.delete", write=True
        )
        async with transaction_scope(self._sessions) as session:
            row = await load_conversation(session, ctx, workspace_id, code, for_update=True)
            if row.deleted_at is not None:
                raise NotFound(f"Conversation '{conversation_name(workspace_id, code)}' is already deleted.")
            row.deleted_at = row.updated_at = datetime.now(UTC)
            await session.flush()
            await _audit(session, ctx, workspace_id, "DeleteConversation", conversation_name(workspace_id, code))
            return await _record(session, ctx, row)

    async def undelete(self, ctx: RequestContext, workspace_id: UUID, code: str) -> ConversationRecord:
        """Restore a deleted conversation before its ``purgeTime``."""
        await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "conversations.undelete", write=True
        )
        async with transaction_scope(self._sessions) as session:
            row = await load_conversation(session, ctx, workspace_id, code, for_update=True)
            name = conversation_name(workspace_id, code)
            if row.deleted_at is None:
                raise AlreadyExists(f"Conversation '{name}' is not deleted.")
            require_restorable(row.deleted_at, name)
            row.deleted_at = None
            row.updated_at = datetime.now(UTC)
            await session.flush()
            await _audit(session, ctx, workspace_id, "UndeleteConversation", conversation_name(workspace_id, code))
            return await _record(session, ctx, row)

    async def converse(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        code: str,
        *,
        message: str,
        attachments: Sequence[str],
        replace_from_message: str | None,
        edit_artifact: str | None = None,
        client_message_id: UUID | None = None,
    ) -> AsyncGenerator[AgentStreamEvent, None]:
        """Authorize one turn, store the user message and return the reply's event stream.

        Errors are raised before the stream starts; once it runs, failures
        are reported in the stream (``response.failed``). ``client_message_id``
        becomes the stored user message's ID; an ID already used is
        ``ALREADY_EXISTS``, so a resent request never starts a second turn.
        """
        workspace = await self._resolver.open(
            ctx, WorkspaceRef(workspace_id), "conversations.converse", write=True
        )
        text = message.strip()
        if not text:
            raise InvalidArgument.for_field("message", "message must not be blank.")
        async with transaction_scope(self._sessions) as session:
            row = require_live(await load_conversation(session, ctx, workspace_id, code))
            if client_message_id is not None and await session.get(Message, client_message_id):
                raise AlreadyExists(
                    f"Resource '{message_name(workspace_id, code, client_message_id)}' already exists."
                )
            replace_from = (
                await _replaceable(session, row, replace_from_message)
                if replace_from_message
                else None
            )
            attachment_ids = await require_attachments(session, ctx, workspace_id, attachments)
            edit_artifact_id = (
                await require_edit_artifact(session, ctx, workspace_id, row, edit_artifact)
                if edit_artifact
                else None
            )
            roots, documents = await retrieval_roots(session, ctx, row)
            assistant = await assistant_settings(session, workspace_id)
            work_space = await _work_space(session, ctx, workspace_id, row)
        mode = self._mode(workspace, row.mode, stored=True)
        if edit_artifact_id is not None and not assistant.file_work:
            raise FailedPrecondition("File work is turned off for this workspace, so files cannot be changed.")
        if edit_artifact_id is not None and not offers_file_work(mode):
            raise FailedPrecondition(f"Files are not changed in a {mode.name} conversation.")
        question_id = client_message_id or uuid4()
        message_id = uuid4()
        turn = TurnRequest(
            conversation_id=row.id,
            question_id=question_id,
            message_id=message_id,
            text=text,
            attachment_ids=attachment_ids,
            edit_artifact_id=edit_artifact_id,
            replace_from=replace_from,
            collection_ids=roots,
            document_ids=documents,
            workspace_instructions=_workspace_instructions(
                assistant.instructions, assistant.answer_length
            ),
            file_work=assistant.file_work,
            work_module=module_enabled(workspace, "work"),
            mode=mode,
            work_space=work_space,
            metadata={
                "conversation": conversation_name(workspace_id, code),
                "message": message_name(workspace_id, code, message_id),
                "question": message_name(workspace_id, code, question_id),
            },
        )
        return await self._chat().stream_turn(ctx, workspace_id, turn)

    def _mode(self, workspace: Tenant, key: str, *, stored: bool = False) -> AssistantMode:
        """The mode ``key`` names, offered in ``workspace`` now.

        A key that names no mode is INVALID_ARGUMENT on ``mode`` when a request
        names it, FAILED_PRECONDITION ``MODE_UNAVAILABLE`` when a conversation
        already has it (``stored``: the mode was removed from the deployment). A
        mode whose module or workflow is off is FAILED_PRECONDITION
        ``MODE_UNAVAILABLE`` too.
        """
        found = self._modes().get(key) if _MODE_KEY.match(key) else None
        if found is None and not stored:
            raise InvalidArgument.for_field("mode", f"'{key}' is not an assistant mode.")
        if found is None or not available_modes((found,), workspace):
            raise FailedPrecondition(
                f"The {key} mode is not available in this workspace.",
                reason="MODE_UNAVAILABLE",
                metadata={"mode": key},
            )
        return found


# -- Loading ---------------------------------------------------------------------


async def load_conversation(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    code: str,
    *,
    for_update: bool = False,
) -> Conversation:
    """The caller's conversation ``code`` (deleted included).

    Absent → NOT_FOUND; owned by someone else → PERMISSION_DENIED. The
    caller already holds the method's workspace permission.
    """
    statement = select(Conversation).where(
        Conversation.tenant_id == workspace_id, Conversation.code == code
    )
    if for_update:
        statement = statement.with_for_update()
    row = await session.scalar(statement)
    name = conversation_name(workspace_id, code)
    if row is None:
        raise NotFound(f"Resource '{name}' was not found.")
    if row.owner_user_id != ctx.user_id:
        raise PermissionDenied(f"Conversation '{name}' belongs to another member.")
    return row


async def readable_conversation(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, code: str
) -> tuple[Conversation, bool]:
    """``(conversation, caller is its owner)`` for a read-only method.

    The owner reads it, deleted included. Anyone else reads a live
    conversation only when a live share targeting it resolves for them
    (``conversation_shared_with``); a deleted conversation is NOT_FOUND to
    them, and no share is PERMISSION_DENIED.
    """
    row = await session.scalar(
        select(Conversation).where(
            Conversation.tenant_id == workspace_id, Conversation.code == code
        )
    )
    name = conversation_name(workspace_id, code)
    if row is None:
        raise NotFound(f"Resource '{name}' was not found.")
    if row.owner_user_id == ctx.user_id:
        return row, True
    if row.deleted_at is not None:
        raise NotFound(f"Resource '{name}' was not found.")
    if not await conversation_shared_with(
        session, conversation_id=row.id, user_id=ctx.user_id, tenant_id=workspace_id
    ):
        raise PermissionDenied(f"Conversation '{name}' was not shared with you.")
    return row, False



async def live_conversation(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, code: str
) -> Conversation:
    """The caller's conversation, locked; a deleted one is FAILED_PRECONDITION."""
    return require_live(
        await load_conversation(session, ctx, workspace_id, code, for_update=True)
    )


def require_live(row: Conversation) -> Conversation:
    """``row`` unless it is deleted: writes to a deleted conversation are CONVERSATION_DELETED."""
    if row.deleted_at is not None:
        raise FailedPrecondition(
            f"Conversation '{conversation_name(row.tenant_id, row.code)}' is deleted; "
            "undelete it first.",
            reason="CONVERSATION_DELETED",
        )
    return row


def _owned(workspace_id: UUID, user_id: UUID, *, show_deleted: bool) -> Select[tuple[Conversation]]:
    statement = select(Conversation).where(
        Conversation.tenant_id == workspace_id, Conversation.owner_user_id == user_id
    )
    if not show_deleted:
        statement = statement.where(Conversation.deleted_at.is_(None))
    return statement


async def _record(
    session: AsyncSession, ctx: RequestContext, row: Conversation, *, owner: bool = True
) -> ConversationRecord:
    """A shared reader (``owner=False``) gets neither the answer preview nor the
    outdated sources: they are not re-filtered for them."""
    return ConversationRecord.of(
        row,
        await _space_names(session, row.tenant_id, row.scope_space_ids),
        await _answer_snippets(session, [row.id]) if owner else {},
        await outdated_sources(session, ctx.authorizer, ctx.principal, row.tenant_id, [row.id])
        if owner
        else None,
    )


async def _answer_snippets(
    session: AsyncSession, conversation_ids: Sequence[UUID]
) -> dict[UUID, str]:
    """Opening text of each conversation's latest completed answer, in one query."""
    if not conversation_ids:
        return {}
    rows = await session.execute(
        select(Message.conversation_id, func.left(Message.content, ANSWER_SNIPPET_LENGTH))
        .where(
            Message.conversation_id.in_(conversation_ids),
            Message.superseded_at.is_(None),
            Message.role == "assistant",
            Message.generation_state == "completed",
        )
        .distinct(Message.conversation_id)
        .order_by(Message.conversation_id, Message.sequence_number.desc())
    )
    return {conversation_id: text for conversation_id, text in rows.tuples() if text}


async def _space_names(
    session: AsyncSession, workspace_id: UUID, space_ids: Iterable[UUID]
) -> dict[UUID, str]:
    codes = await space_codes(session, space_ids)
    return {space_id: space_name(workspace_id, code) for space_id, code in codes.items()}


async def _work_space(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, row: Conversation
) -> str | None:
    """The code of the space a quiz the conversation's turns create is made in: its one
    scoped space, when the caller is a member of it (as New chat's Practice did)."""
    if len(row.scope_space_ids) != 1:
        return None
    [space_id] = row.scope_space_ids
    if not await is_space_member(session, workspace_id, space_id, ctx.user_id):
        return None
    return (await space_codes(session, (space_id,))).get(space_id)


async def _replaceable(session: AsyncSession, row: Conversation, name: str) -> UUID:
    """The active user message of ``row`` that ``replaceFromMessage`` names."""
    code, message_id = parse_message_name(name, row.tenant_id, field="replaceFromMessage")
    found = (
        code == row.code
        and await session.scalar(
            select(Message.id).where(
                Message.id == message_id,
                Message.conversation_id == row.id,
                Message.role == "user",
                Message.superseded_at.is_(None),
            )
        )
        is not None
    )
    if not found:
        raise InvalidArgument.for_field(
            "replaceFromMessage",
            f"'{name}' is not an active user message of this conversation.",
        )
    return message_id


# -- Validation ------------------------------------------------------------------


def _conversation_id(value: str) -> str:
    if not CONVERSATION_ID.match(value):
        raise InvalidArgument.for_field(
            "conversationId", "conversationId must match ^[a-z0-9-]{1,63}$."
        )
    return value


def _display_name(value: object) -> str | None:
    text = " ".join(value.split()) if isinstance(value, str) else ""
    if len(text) > MAX_DISPLAY_NAME:
        raise InvalidArgument.for_field(
            "displayName", f"displayName must be at most {MAX_DISPLAY_NAME} characters."
        )
    return text or None


def _scope_change(
    changes: Mapping[str, Any], path: str, current: Sequence[str]
) -> Sequence[str]:
    return list(changes[path] or ()) if path in changes else current


def _workspace_instructions(instructions: str, answer_length: str) -> str:
    """The workspace's assistant guidance, static per workspace (prompt-cache stable)."""
    sections = [instructions.strip()] if instructions.strip() else []
    if guidance := _ANSWER_LENGTH_GUIDANCE.get(answer_length):
        sections.append(guidance)
    return "\n\n".join(sections)


async def _audit(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, action: str, target: str
) -> None:
    await Audit(session).record(
        ctx, workspace_id=workspace_id, category="knowledge", action=action, target=target
    )


__all__ = [
    "MAX_DISPLAY_NAME",
    "ConversationResourceService",
    "live_conversation",
    "load_conversation",
    "readable_conversation",
    "require_live",
]
