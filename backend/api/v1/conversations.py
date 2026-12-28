"""Assistant interface — Conversations slice: Conversations, messages, converse (SSE) and feedback (`conversation_loop.md`).

Routes are mounted under ``/api/v1``; ``name`` is the contract ``operationId``.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator
from typing import Annotated
from uuid import UUID

import anyio
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from api.aip import fieldmask
from api.dto.conversations import (
    CONVERSATION_FIELDS,
    CONVERSATION_ORDER,
    MESSAGE_ORDER,
    ChatMessage,
    ConversationMessage,
    ConverseRequest,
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
from bomesh.agent import AgentStreamEvent
from bomesh.services.conversations.conversations import ConversationResourceService
from bomesh.services.conversations.messages import MessageService
from bomesh.services.conversations.records import conversation_name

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
    """The SSE response of one turn; it ends only once the turn is closed.

    Every event frame carries ``id:`` (its ``sequence_number``) and, while
    nothing happens for ``HEARTBEAT_SECONDS``, a comment frame (``: ping``)
    goes out so proxies and the browser keep the connection open.

    The turn runs in a task of its own and queues its events; the response
    writes every frame already queued in one write. Deltas arrive in bursts
    (several per network read of the model's stream), so a busy process makes
    one write per burst instead of one per token, and no task is created per
    event. Nothing waits to batch: a frame goes out as soon as it is queued.

    When the client goes away Starlette cancels the streaming task. The turn's
    task is then cancelled through its own cancel scope (so the turn's shielded
    store still runs to the end) and awaited, and the event stream closed: the
    partial answer is stored INTERRUPTED before the request ends instead of
    whenever the abandoned stream is collected.
    """

    def __init__(self, events: AsyncGenerator[AgentStreamEvent, None]) -> None:
        self._events = events
        self._turn: asyncio.Task[None] | None = None
        # An anyio scope, not ``Task.cancel``: a native cancel would break into the turn's shielded store.
        self._cancel = anyio.CancelScope()
        super().__init__(
            self._frames(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    async def _run(self, queue: asyncio.Queue[AgentStreamEvent | None]) -> None:
        # Unbounded: a turn's events are bounded by the turn itself, and the end marker must always fit.
        try:
            with self._cancel:
                async for event in self._events:
                    queue.put_nowait(event)
        finally:
            queue.put_nowait(None)

    async def _frames(self) -> AsyncGenerator[str, None]:
        queue: asyncio.Queue[AgentStreamEvent | None] = asyncio.Queue()
        self._turn = asyncio.create_task(self._run(queue))
        while True:
            try:
                async with asyncio.timeout(HEARTBEAT_SECONDS):
                    event = await queue.get()
            except TimeoutError:
                yield ": ping\n\n"
                continue
            frames: list[str] = []
            while event is not None:
                frames.append(sse_frame(event))
                if queue.empty():
                    break
                event = queue.get_nowait()
            if frames:
                yield "".join(frames)
            if event is None:
                await self._turn  # a turn that broke fails the response, as it always did
                return

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            # Shielded: this runs when the client has gone and the request is being cancelled.
            with anyio.CancelScope(shield=True):
                self._cancel.cancel()
                if self._turn is not None:
                    await asyncio.gather(self._turn, return_exceptions=True)
                await self._events.aclose()


@router.post(f"{_CONVERSATION}:converse", name="ConverseConversation")
async def converse_conversation(
    workspace: UUID,
    conversation: str,
    body: ConverseRequest,
    ctx: Context,
    conversations: Conversations,
) -> StreamingResponse:
    events = await conversations.converse(
        ctx,
        workspace,
        conversation,
        message=body.message,
        attachments=body.attachments or [],
        replace_from_message=body.replace_from_message,
        edit_artifact=body.edit_artifact,
        client_message_id=body.client_message_id,
    )
    return _TurnStream(events)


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
