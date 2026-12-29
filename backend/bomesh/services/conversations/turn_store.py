"""Durable turns of a server-owned conversation, as the streaming chat stores them.

The Conversation resource itself (create, scope, delete) belongs to
``bomesh.services.conversations``; this engine stores and reads the turns:
the user message (``start_turn``), the assistant answer (``finish_turn``), the
answered history the agent replays, and the resources earlier turns referenced.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from bomesh.agent import COLLECTION_MIME_TYPE, ResourceRef
from bomesh.agent.models import ConversationMessage
from bomesh.db.engine import transaction_scope
from bomesh.db.models import Conversation, Item, Message, MessageCitation, MessageItem
from bomesh.services.conversations.records import AnswerCitation
from bomesh.errors import AlreadyExists, FailedPrecondition, InvalidArgument
from bomesh.iam import ItemRef, WorkspaceAccess
from bomesh.iam.visibility import visible_items
from bomesh.services.knowledge_items.item_store import ItemService, personal_collection_id

GenerationState = Literal["completed", "interrupted", "failed"]

_TITLE_LENGTH = 120


class ConversationService:
    """Persist and read turns without coupling storage to the agent loop."""

    def __init__(self, session_factory: async_sessionmaker[AsyncSession]) -> None:
        self._session_factory = session_factory

    async def start_turn(
        self,
        conversation_id: UUID,
        *,
        access: WorkspaceAccess,
        message_id: UUID,
        content: str,
        attachment_ids: Sequence[UUID],
        replace_from: UUID | None = None,
    ) -> Message:
        """Store the user's message ``message_id``, replacing an earlier turn when asked.

        ``replace_from`` names an active user message of the conversation:
        under the conversation row lock it and every later message are
        superseded (kept, never deleted) before the new message is stored.
        ``message_id`` already taken is ``ALREADY_EXISTS``: checked under the
        same lock, so two sends of one client turn store it once.
        """

        text = content.strip()
        async with transaction_scope(self._session_factory) as session:
            conversation = await _locked_conversation(session, conversation_id, access)
            if await session.get(Message, message_id) is not None:
                raise AlreadyExists(f"Message {message_id} already exists.")
            now = datetime.now(UTC)
            if replace_from is not None:
                start = await _replaceable_sequence(session, conversation.id, replace_from)
                await session.execute(
                    update(Message)
                    .where(
                        Message.conversation_id == conversation.id,
                        Message.superseded_at.is_(None),
                        Message.sequence_number >= start,
                    )
                    .values(superseded_at=now)
                )
            message = Message(
                id=message_id,
                conversation_id=conversation.id,
                role="user",
                content=text,
                sequence_number=await _next_sequence(session, conversation.id),
            )
            session.add(message)
            conversation.last_message_at = now
            if not conversation.conversation_name:
                conversation.conversation_name = " ".join(text.split())[:_TITLE_LENGTH]
            await session.flush()
            items = ItemService(session)
            for position, attachment_id in enumerate(attachment_ids):
                await items.link_message(
                    message.id, attachment_id, "attachment", access=access, position=position
                )
            return message

    async def finish_turn(
        self,
        conversation_id: UUID,
        *,
        access: WorkspaceAccess,
        question_id: UUID,
        message_id: UUID,
        content: str,
        state: GenerationState,
        citations: Sequence[AnswerCitation],
        artifact_ids: Iterable[UUID],
        read_ids: Iterable[UUID],
    ) -> Message:
        """Store the answer ``message_id`` to ``question_id``, the message ``start_turn`` stored.

        Every turn stores its answer, partial or empty, with its generation
        state. A retry or edit can supersede the question while its answer is
        still streaming; the late answer is then stored superseded too, so it
        never enters history after the replacement question.
        """

        async with transaction_scope(self._session_factory) as session:
            conversation = await session.scalar(
                select(Conversation)
                .where(
                    Conversation.id == conversation_id,
                    Conversation.tenant_id == access.workspace_id,
                    Conversation.owner_user_id == access.user_id,
                )
                .with_for_update()
            )
            if conversation is None:
                raise FailedPrecondition(f"Conversation {conversation_id} no longer exists.")
            now = datetime.now(UTC)
            active_question = await session.scalar(
                select(Message.id).where(
                    Message.id == question_id,
                    Message.conversation_id == conversation.id,
                    Message.role == "user",
                    Message.superseded_at.is_(None),
                )
            )
            message = Message(
                id=message_id,
                conversation_id=conversation.id,
                role="assistant",
                content=content.strip(),
                sequence_number=await _next_sequence(session, conversation.id),
                generation_state=state,
                superseded_at=now if active_question is None else None,
            )
            session.add(message)
            conversation.last_message_at = now
            await session.flush()
            session.add_all(
                MessageCitation(
                    message_id=message.id,
                    position=position,
                    item_id=citation.target.item_id,
                    revision_number=citation.target.revision_number,
                    structure_version=citation.target.structure_version,
                    refs=list(citation.target.refs),
                    quote=citation.target.quote,
                    location=citation.target.location,
                    highlights=[highlight.to_json() for highlight in citation.target.highlights],
                    markers=list(citation.markers),
                )
                for position, citation in enumerate(citations)
            )
            items = ItemService(session)
            # A document the turn created or revised is the answer's artifact.
            for position, artifact_id in enumerate(dict.fromkeys(artifact_ids)):
                await items.link_message(
                    message.id, artifact_id, "artifact", access=access, position=position
                )
            # Reading it was authorized then; the link is kept even if access ended since.
            session.add_all(
                MessageItem(message_id=message.id, item_id=item_id, relation_type="read", position=position)
                for position, item_id in enumerate(dict.fromkeys(read_ids))
            )
            return message

    async def resources(
        self,
        resource_ids: Sequence[UUID],
        *,
        access: WorkspaceAccess,
    ) -> tuple[ResourceRef, ...]:
        """Stable references for this turn's attachments (already authorized documents:
        ``require_attachments``), in the order given, loaded in one query."""

        ids = list(dict.fromkeys(resource_ids))
        if not ids:
            return ()
        async with transaction_scope(self._session_factory) as session:
            rows = await session.scalars(
                select(Item).where(Item.id.in_(ids), Item.tenant_id == access.workspace_id)
            )
            by_id = {item.id: item for item in rows}
        return tuple(_resource_ref(by_id[item_id]) for item_id in ids if item_id in by_id)

    async def artifact_resource(self, artifact_id: UUID | None) -> ResourceRef | None:
        """The stable reference of an artifact a turn edits (already authorized: ``require_edit_artifact``)."""

        if artifact_id is None:
            return None
        async with transaction_scope(self._session_factory) as session:
            item = await session.get(Item, artifact_id)
        return _resource_ref(item) if item is not None else None

    async def history(
        self,
        conversation_id: UUID,
        *,
        limit_messages: int,
        before_message: UUID | None = None,
    ) -> tuple[ConversationMessage, ...]:
        """Answered turns the agent may read, oldest first.

        Only active messages count, so superseded attempts never return. An
        answer the user stopped stays, marked as cut short, so a follow-up
        ("continue", or any question about it) reads what was already written.
        A question without an answer (failed, still streaming, or stopped
        before any text) is skipped, and the result always starts with a
        question. ``before_message`` stops at the message a retry or edit is
        about to replace.
        """

        if limit_messages < 1:
            return ()
        async with transaction_scope(self._session_factory) as session:
            conditions = await _active_before(session, conversation_id, before_message)
            # Unanswered questions are dropped below, so read past them a little.
            rows = await session.execute(
                select(Message.role, Message.content, Message.generation_state)
                .where(*conditions)
                .order_by(Message.sequence_number.desc())
                .limit(2 * limit_messages)
            )
            newest_first = rows.all()
        return _answered_turns(reversed(newest_first), limit_messages)

    async def scope_resources(
        self, item_ids: Sequence[UUID], *, access: WorkspaceAccess
    ) -> tuple[ResourceRef, ...]:
        """The collections and documents a conversation covers, as resources the agent can
        list and read, in the order given; the ones the caller cannot read now are left out."""

        ids = list(dict.fromkeys(item_ids))
        if not ids:
            return ()
        async with transaction_scope(self._session_factory) as session:
            rows = await session.scalars(
                select(Item).where(
                    Item.id.in_(ids),
                    Item.tenant_id == access.workspace_id,
                    Item.deleted_at.is_(None),
                )
            )
            by_id = {item.id: item for item in rows}
        visible = await visible_items(
            access.authorizer,
            access.principal,
            (ItemRef(access.workspace_id, item_id) for item_id in ids if item_id in by_id),
        )
        own = personal_collection_id(access.workspace_id, access.user_id)
        return tuple(
            ResourceRef(
                id=str(ref.item_id),
                name=by_id[ref.item_id].item_name,
                mime_type=COLLECTION_MIME_TYPE,
                personal=ref.item_id == own,
            )
            if by_id[ref.item_id].item_kind == "collection"
            else _resource_ref(by_id[ref.item_id])
            for ref in visible
        )

    async def referenced_resources(
        self,
        conversation_id: UUID,
        *,
        access: WorkspaceAccess,
        limit: int = 10,
        before_message: UUID | None = None,
    ) -> tuple[ResourceRef, ...]:
        """Accessible resources linked by earlier turns of this conversation.

        These are the durable ``MessageItem`` links ``start_turn`` and
        ``finish_turn`` recorded: attachments and the artifacts a turn
        exported, so a follow-up can reopen them without a second search.
        Only identities the caller can still read are returned, newest
        reference first; superseded messages and the turns a retry or edit is
        about to replace (``before_message``) do not count.
        """

        if limit < 1:
            return ()
        async with transaction_scope(self._session_factory) as session:
            conditions = await _active_before(session, conversation_id, before_message)
            last_reference = func.max(Message.sequence_number)
            rows = await session.execute(
                select(Item)
                .join(MessageItem, MessageItem.item_id == Item.id)
                .join(Message, Message.id == MessageItem.message_id)
                .where(
                    *conditions,
                    MessageItem.relation_type != "read",
                    MessageItem.deleted_at.is_(None),
                    Item.tenant_id == access.workspace_id,
                    Item.item_kind == "document",
                    Item.deleted_at.is_(None),
                )
                .group_by(Item.id)
                .order_by(last_reference.desc(), Item.id)
                .limit(limit)
            )
            candidates = list(rows.scalars())
        # Access is re-checked now, for every candidate at once: a permission revoked after
        # the turn that referenced a document removes it from context.
        by_id = {item.id: item for item in candidates}
        visible = await visible_items(
            access.authorizer,
            access.principal,
            (ItemRef(access.workspace_id, item.id) for item in candidates),
        )
        return tuple(_resource_ref(by_id[ref.item_id]) for ref in visible)


async def _locked_conversation(
    session: AsyncSession, conversation_id: UUID, access: WorkspaceAccess
) -> Conversation:
    conversation = await session.scalar(
        select(Conversation)
        .where(
            Conversation.id == conversation_id,
            Conversation.tenant_id == access.workspace_id,
            Conversation.owner_user_id == access.user_id,
        )
        .with_for_update()
    )
    if conversation is None or conversation.deleted_at is not None:
        raise FailedPrecondition(
            f"Conversation {conversation_id} is deleted.", reason="CONVERSATION_DELETED"
        )
    return conversation


async def _replaceable_sequence(
    session: AsyncSession, conversation_id: UUID, message_id: UUID
) -> int:
    """Sequence number of an active user message of the conversation."""

    sequence = await session.scalar(
        select(Message.sequence_number).where(
            Message.id == message_id,
            Message.conversation_id == conversation_id,
            Message.role == "user",
            Message.superseded_at.is_(None),
        )
    )
    if sequence is None:
        raise InvalidArgument.for_field(
            "replaceFromMessage",
            "replaceFromMessage must name an active user message of this conversation.",
        )
    return int(sequence)


async def _active_before(
    session: AsyncSession, conversation_id: UUID, before_message: UUID | None
) -> list[Any]:
    conditions: list[Any] = [
        Message.conversation_id == conversation_id,
        Message.superseded_at.is_(None),
    ]
    if before_message is not None:
        start = await session.scalar(
            select(Message.sequence_number).where(
                Message.id == before_message, Message.conversation_id == conversation_id
            )
        )
        if start is not None:
            conditions.append(Message.sequence_number < start)
    return conditions


async def _next_sequence(session: AsyncSession, conversation_id: UUID) -> int:
    current = await session.scalar(
        select(func.max(Message.sequence_number)).where(
            Message.conversation_id == conversation_id
        )
    )
    return int(current or 0) + 1


#: Follows a stopped answer in the model's history: what it says was cut short, not finished.
_STOPPED_NOTE = "[The user stopped this answer here, before it was finished.]"


def _answered_turns(
    messages: Iterable[tuple[str, str, str]], limit: int
) -> tuple[ConversationMessage, ...]:
    """Pair each answer (completed, or stopped with text) with its question; drop questions left unanswered."""

    turns: list[ConversationMessage] = []
    question: str | None = None
    for role, content, state in messages:
        if role == "user":
            # A later question replaces one that never got an answer.
            question = content
        elif question is not None and content and state in ("completed", "interrupted"):
            answer = content if state == "completed" else f"{content.rstrip()}\n\n{_STOPPED_NOTE}"
            turns.append(ConversationMessage(role="user", content=question))
            turns.append(ConversationMessage(role="assistant", content=answer))
            question = None
        else:
            question = None
    selected = turns[-limit:]
    if selected and selected[0].role == "assistant":
        selected = selected[1:]
    return tuple(selected)


def _resource_ref(item: Item) -> ResourceRef:
    return ResourceRef(
        id=str(item.id),
        name=item.file_name or item.item_name,
        mime_type=item.mime_type or "application/octet-stream",
        size_bytes=item.size_bytes,
        index_status=item.index_status,
    )


__all__ = ["ConversationService", "GenerationState"]
