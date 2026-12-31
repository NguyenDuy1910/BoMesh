"""Assistant interface — Conversations slice: Conversations, messages, converse (SSE) and feedback (`conversation_loop.md`).

Routes are mounted under ``/api/v1``; ``name`` is the contract ``operationId``.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from api.aip import fieldmask
from api.dto.conversations import (
    CONVERSATION_FIELDS,
    CONVERSATION_ORDER,
    MESSAGE_ORDER,
    ChatMessage,
    ConversationMessage,
    ConverseRequest,
    InterruptMessageRequest,
    InterruptMessageResponse,
    ListConversationsResponse,
    ListMessagesResponse,
    SubmitMessageFeedbackRequest,
    UndeleteConversationRequest,
    chat_message,
    conversation_filters,
    conversation_message,
    message_filters,
    sse_frame,
)
from api.v1.deps import Context, service
from api.v1.listing import ListParams, list_query
from bomesh.services.conversations.conversations import ConversationResourceService
from bomesh.services.conversations.messages import MessageService
from bomesh.services.conversations.records import conversation_name
from bomesh.services.conversations.turns import RunningTurn

router = APIRouter(tags=["Assistant"])

Conversations = Annotated[
    ConversationResourceService, Depends(service(ConversationResourceService.from_runtime))
]
Messages = Annotated[MessageService, Depends(service(MessageService.from_runtime))]
Listing = Annotated[ListParams, Depends()]
RequestId = Annotated[UUID | None, Query(alias="requestId")]

_CONVERSATIONS = "/workspaces/{workspace:id}/conversations"
_CONVERSATION = f"{_CONVERSATIONS}/{{conversation:id}}"
_MESSAGE = f"{_CONVERSATION}/messages/{{message:id}}"

# -- Conversations ----------------------------------------------------------------


@router.post(_CONVERSATIONS, name="CreateConversation")
async def create_conversation(
    workspace: UUID,
    body: ConversationMessage,
    ctx: Context,
    conversations: Conversations,
    conversation_id: Annotated[str | None, Query(alias="conversationId")] = None,
    request_id: RequestId = None,
    validate_only: Annotated[bool, Query(alias="validateOnly")] = False,
) -> ConversationMessage:
    scope = body.scope
    record = await conversations.create(
        ctx,
        workspace,
        conversation_id=conversation_id,
        display_name=body.display_name,
        pinned=bool(body.pinned),
        mode=body.mode,
        scope_collections=(scope.collections or []) if scope else [],
        scope_spaces=(scope.spaces or []) if scope else [],
        scope_documents=(scope.documents or []) if scope else [],
        request_id=request_id,
        validate_only=validate_only,
    )
    return conversation_message(record)


@router.get(_CONVERSATIONS, name="ListConversations")
async def list_conversations(
    workspace: UUID, params: Listing, ctx: Context, conversations: Conversations
) -> ListConversationsResponse:
    query, paging = list_query(
        params,
        parent=f"workspaces/{workspace}",
        filters=conversation_filters(workspace),
        order=CONVERSATION_ORDER,
    )
    records, total = await conversations.list(ctx, workspace, query)
    page = paging.page(records, total_size=total)
    return ListConversationsResponse(
        conversations=[conversation_message(record) for record in page.items],
        next_page_token=page.next_page_token or None,
        total_size=page.total_size,
    )


@router.get(_CONVERSATION, name="GetConversation")
async def get_conversation(
    workspace: UUID, conversation: str, ctx: Context, conversations: Conversations
) -> ConversationMessage:
    return conversation_message(await conversations.get(ctx, workspace, conversation))


@router.patch(_CONVERSATION, name="UpdateConversation")
async def update_conversation(
    workspace: UUID,
    conversation: str,
    body: ConversationMessage,
    ctx: Context,
    conversations: Conversations,
    update_mask: Annotated[str | None, Query(alias="updateMask")] = None,
) -> ConversationMessage:
    changes = fieldmask.apply(CONVERSATION_FIELDS.parse(update_mask, body), body)
    return conversation_message(await conversations.update(ctx, workspace, conversation, changes))


@router.delete(_CONVERSATION, name="DeleteConversation")
async def delete_conversation(
    workspace: UUID, conversation: str, ctx: Context, conversations: Conversations
) -> ConversationMessage:
    return conversation_message(await conversations.delete(ctx, workspace, conversation))


@router.post(f"{_CONVERSATION}:undelete", name="UndeleteConversation")
async def undelete_conversation(
    workspace: UUID,
    conversation: str,
    _: UndeleteConversationRequest,
    ctx: Context,
    conversations: Conversations,
) -> ConversationMessage:
    return conversation_message(await conversations.undelete(ctx, workspace, conversation))


#: Seconds of silence (a model thinking, a tool running) before a comment frame keeps the connection alive.
HEARTBEAT_SECONDS = 15.0


class _TurnStream(StreamingResponse):
    """The SSE response of one running turn, from the event after ``after`` to its end.

    It only reads the turn, which runs on its own: a client that goes away ends
    this response and nothing else. Every event frame carries ``id:`` (its
    ``sequence_number``) and, while nothing happens for ``HEARTBEAT_SECONDS``, a
    comment frame (``: ping``) goes out so proxies and the browser keep the
    connection open. All the events there are go out in one write (deltas arrive
    in bursts); nothing waits to batch.
    """

    def __init__(self, turn: RunningTurn, *, after: int = 0) -> None:
        super().__init__(
            _frames(turn, after),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )


async def _frames(turn: RunningTurn, after: int) -> AsyncIterator[str]:
    sent = after
    while True:
        if events := turn.events[sent:]:
            sent += len(events)
            yield "".join(map(sse_frame, events))
        elif turn.done:
            turn.raise_if_broken()  # a turn that broke fails the response
            return
        else:
            try:
                async with asyncio.timeout(HEARTBEAT_SECONDS):
                    await turn.changed()
            except TimeoutError:
                yield ": ping\n\n"


@router.post(f"{_CONVERSATION}:converse", name="ConverseConversation")
async def converse_conversation(
    workspace: UUID,
    conversation: str,
    body: ConverseRequest,
    ctx: Context,
    conversations: Conversations,
) -> StreamingResponse:
    turn = await conversations.converse(
        ctx,
        workspace,
        conversation,
        message=body.message,
        attachments=body.attachments or [],
        replace_from_message=body.replace_from_message,
        edit_artifact=body.edit_artifact,
        client_message_id=body.client_message_id,
    )
    return _TurnStream(turn)


# -- Messages ---------------------------------------------------------------------


@router.get(f"{_CONVERSATION}/messages", name="ListMessages")
async def list_messages(
    workspace: UUID, conversation: str, params: Listing, ctx: Context, messages: Messages
) -> ListMessagesResponse:
    query, paging = list_query(
        params,
        parent=conversation_name(workspace, conversation),
        filters=message_filters(workspace),
        order=MESSAGE_ORDER,
    )
    records, total = await messages.list(ctx, workspace, conversation, query)
    page = paging.page(records, total_size=total)
    return ListMessagesResponse(
        messages=[chat_message(record) for record in page.items],
        next_page_token=page.next_page_token or None,
        total_size=page.total_size,
    )


@router.get(_MESSAGE, name="GetMessage")
async def get_message(
    workspace: UUID, conversation: str, message: UUID, ctx: Context, messages: Messages
) -> ChatMessage:
    return chat_message(await messages.get(ctx, workspace, conversation, message))


@router.get(f"{_MESSAGE}:watch", name="WatchMessage")
async def watch_message(
    workspace: UUID,
    conversation: str,
    message: UUID,
    ctx: Context,
    messages: Messages,
    after_sequence: Annotated[int, Query(alias="afterSequence", ge=0)] = 0,
) -> StreamingResponse:
    turn = await messages.watch(ctx, workspace, conversation, message)
    return _TurnStream(turn, after=after_sequence)


@router.post(f"{_MESSAGE}:interrupt", name="InterruptMessage")
async def interrupt_message(
    workspace: UUID,
    conversation: str,
    message: UUID,
    _: InterruptMessageRequest,
    ctx: Context,
    messages: Messages,
) -> InterruptMessageResponse:
    await messages.interrupt(ctx, workspace, conversation, message)
    return InterruptMessageResponse()


@router.post(f"{_MESSAGE}:submitFeedback", name="SubmitMessageFeedback")
async def submit_message_feedback(
    workspace: UUID,
    conversation: str,
    message: UUID,
    body: SubmitMessageFeedbackRequest,
    ctx: Context,
    messages: Messages,
) -> ChatMessage:
    record = await messages.submit_feedback(
        ctx,
        workspace,
        conversation,
        message,
        rating=body.rating,
        reason=body.reason,
        comment=body.comment,
    )
    return chat_message(record)
