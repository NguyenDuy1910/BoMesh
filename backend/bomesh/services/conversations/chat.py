"""Run one grounded chat turn and stream it as one OpenResponses response.

The agent samples the model once per step (a tool round is a step), and every
step is its own provider response. A conversation turn is one reply, so the
stream the client sees is folded into a single response: one
``response.created`` naming the assistant message, the steps' output items,
text deltas, annotations and tool activity with output indexes continuing
across steps, and one terminal event sent after the message is stored:

- ``response.completed``: stored with state ``completed``;
- ``response.incomplete``: the model stopped early; stored ``interrupted``;
- ``response.failed``: stored ``failed``; ``error`` is a ``google.rpc.Status``.

A client that goes away stores the partial answer as ``interrupted``.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID, uuid4

import anyio

from bomesh.agent import (
    Agent,
    AgentStreamEvent,
    ArtifactRef,
    AttachmentInput,
    AttachmentRef,
    ImageInput,
    ResourceRef,
    ResourceResolver,
    SandboxRuntime,
    TextInput,
    UserTurn,
    WorkCreator,
)
from bomesh.agent.agent import PROVIDER_LIMIT_REACHED
from bomesh.agent.models import AgentContext
from bomesh.agent.modes import AssistantMode
from bomesh.agent.protocol import (
    DOCUMENT_CITATION_TYPE,
    ErrorEvent,
    IncompleteDetails,
    Response,
    ResponseCompletedEvent,
    ResponseCreatedEvent,
    ResponseError,
    ResponseFailedEvent,
    ResponseIncompleteEvent,
    ResponseInProgressEvent,
    ResponseOutputTextDeltaEvent,
    ResponseQueuedEvent,
    ResponseStatus,
)
from bomesh.agent.tools.revise_artifact import TOOL_NAME as REVISE_TOOL_NAME
from bomesh.db.engine import SessionFactory
from bomesh.document_structure import CitationTarget, Highlight
from bomesh.errors import (
    Internal,
    InvalidArgument,
    ServiceError,
    Unavailable,
    rpc_status,
)
from bomesh.iam import WorkspaceAccess
from bomesh.services.ai_usage.metering import AI_USAGE, ai_usage_scope
from bomesh.services.conversations.records import AnswerCitation
from bomesh.services.conversations.turn_store import (
    ConversationService,
    GenerationState,
)
from bomesh.services.kernel.context import RequestContext

#: Tools that work in the conversation's sandbox: offered only with file work.
_SANDBOX_TOOL_NAMES = frozenset(
    {"run_shell", "materialize_sandbox_resource", "export_sandbox_file"}
)
#: Tools that create or change Work artifacts: offered only while the Work module is on.
_WORK_TOOL_NAMES = frozenset({"create_quiz", "create_report", REVISE_TOOL_NAME})
_STEP_START_EVENTS = (ResponseCreatedEvent, ResponseQueuedEvent, ResponseInProgressEvent)

_log = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class TurnRequest:
    """One authorized turn: everything below was checked by the caller.

    ``collection_ids`` are the collection subtrees and ``document_ids`` the single
    documents retrieval may search (the conversation scope, or every readable
    collection when it has none). ``scope_ids`` are the items the conversation
    covers, named to the agent so it can list and read them (:func:`scope_entries`).
    ``question_id`` is the user message the turn stores (the client's
    ``clientMessageId`` when it sent one) and ``message_id`` the assistant
    message; ``metadata`` is reported on the response (conversation, question
    and message names). ``mode`` is the conversation's mode, available in the
    workspace (checked by the caller).
    """

    conversation_id: UUID
    #: The conversation's code, as its resource name has it.
    conversation: str
    question_id: UUID
    message_id: UUID
    text: str
    attachment_ids: tuple[UUID, ...]
    replace_from: UUID | None
    collection_ids: tuple[UUID, ...]
    document_ids: tuple[UUID, ...]
    scope_ids: tuple[UUID, ...]
    workspace_instructions: str
    file_work: bool
    #: The workspace's Work module is on: the turn may create and change Work
    #: artifacts (``create_quiz``, ``create_report``, ``revise_artifact``).
    work_module: bool
    mode: AssistantMode
    #: The artifact of this conversation the message asks to change (``editArtifact``).
    edit_artifact_id: UUID | None = None
    #: The code of the space a quiz the turn creates is made in (the conversation's
    #: one scoped space the caller is a member of), else ``None``.
    work_space: str | None = None
    metadata: dict[str, str] = field(default_factory=dict)


def offers_file_work(mode: AssistantMode) -> bool:
    """Whether ``mode`` offers the sandbox tools (it can work on, and change, files)."""

    return not _SANDBOX_TOOL_NAMES.isdisjoint(mode.tools)


class TurnFailedEvent(ResponseFailedEvent):
    """``response.failed`` of a turn; ``error`` is the failure's ``google.rpc.Status``."""

    error: dict[str, Any]


class ChatService:
    """Load a turn's context, stream the agent, and persist the exchange."""

    def __init__(
        self,
        session_factory: SessionFactory,
        *,
        agent: Agent,
        conversations: ConversationService,
        resource_resolver: Callable[[WorkspaceAccess], ResourceResolver] | None = None,
        sandbox_runtime: Callable[[WorkspaceAccess, UUID], SandboxRuntime | None]
        | None = None,
        work_creator: Callable[[RequestContext, UUID, UUID, str, str | None], WorkCreator]
        | None = None,
    ) -> None:
        self._sessions = session_factory
        self._agent = agent
        self._conversations = conversations
        self._resource_resolver = resource_resolver
        self._sandbox_runtime = sandbox_runtime
        self._work_creator = work_creator

    async def stream_turn(
        self, ctx: RequestContext, workspace_id: UUID, turn: TurnRequest
    ) -> AsyncGenerator[AgentStreamEvent, None]:
        """Store the user message, then return the turn's event stream.

        The server owns history: earlier answered turns come from storage.
        ``turn.replace_from`` names the user message a retry or edit
        replaces; history and referenced resources stop before it and
        ``start_turn`` supersedes it and everything after it. ``ctx`` is the
        converse request's: what the turn writes is audited as that request.
        """

        access = ctx.in_workspace(workspace_id)
        allowed = self._tool_names(
            file_work=turn.file_work, work_module=turn.work_module, mode=turn.mode
        )
        # File work (the sandbox and its budget) needs the capability and a mode that works on files.
        file_work = turn.file_work and offers_file_work(turn.mode)
        work = (
            self._work_creator(ctx, workspace_id, turn.conversation_id, turn.conversation, turn.work_space)
            if self._work_creator is not None and turn.work_module
            else None
        )
        # Independent reads, each in its own transaction: run them together.
        referenced, attachments, scope, history, editing, artifacts = await _gather(
            self._conversations.referenced_resources(
                turn.conversation_id, access=access, before_message=turn.replace_from
            ),
            self._conversations.resources(turn.attachment_ids, access=access),
            self._conversations.scope_resources(turn.scope_ids, access=access),
            self._conversations.history(
                turn.conversation_id,
                limit_messages=self._agent.configuration.max_history_messages,
                before_message=turn.replace_from,
            ),
            self._conversations.artifact_resource(turn.edit_artifact_id),
            _conversation_artifacts(work if REVISE_TOOL_NAME in allowed else None),
        )
        request_id = uuid4().hex
        context = AgentContext(
            user_id=str(access.user_id),
            tenant_id=str(access.workspace_id),
            collection_item_ids=tuple(str(value) for value in turn.collection_ids),
            document_item_ids=tuple(str(value) for value in turn.document_ids),
            conversation_id=str(turn.conversation_id),
            request_id=request_id,
            history=history,
            allowed_tool_names=allowed,
            resources=referenced,
            workspace_instructions=turn.workspace_instructions,
            file_work=file_work,
            mode_instructions=turn.mode.instructions,
            mode_skills=turn.mode.skills,
            artifacts=artifacts,
            scope=scope,
        )
        question = await self._conversations.start_turn(
            turn.conversation_id,
            access=access,
            message_id=turn.question_id,
            content=turn.text,
            attachment_ids=turn.attachment_ids,
            replace_from=turn.replace_from,
        )
        sandbox = (
            self._sandbox_runtime(access, turn.conversation_id)
            if self._sandbox_runtime is not None and file_work
            else None
        )
        # Built for every turn: documents a search finds are resources too. It only
        # stores the caller's access; each read is access-checked when it happens.
        resolver = self._resource_resolver(access) if self._resource_resolver is not None else None
        events = self._agent.run(
            _user_turn(turn.text, attachments, editing=editing),
            context,
            resource_resolver=resolver,
            sandbox_runtime=sandbox,
            work_creator=work,
        )
        return self._fold(
            events,
            _Turn(access=access, request=turn, question_id=question.id),
            resolver=resolver,
            sandbox=sandbox,
            work=work,
        )

    async def _fold(
        self,
        events: AsyncIterator[AgentStreamEvent],
        turn: _Turn,
        *,
        resolver: ResourceResolver | None,
        sandbox: SandboxRuntime | None,
        work: WorkCreator | None,
    ) -> AsyncGenerator[AgentStreamEvent, None]:
        """The turn's stream. A client that goes away closes it (``aclose``, which the API
        does as soon as the response ends): the partial answer is then stored as interrupted."""
        reply = _Reply(turn.request)
        yield reply.created()
        try:
            # The turn's model calls, its tools' included, count for the person who asked.
            with ai_usage_scope(
                tenant_id=turn.access.workspace_id, user_id=turn.access.user_id, purpose="chat"
            ):
                async for event in events:
                    forwarded = reply.accept(event)
                    if forwarded is not None:
                        yield forwarded
                else:
                    reply.finish()
        except Exception:  # noqa: BLE001 - a broken turn is stored and reported as failed
            _log.exception("chat turn failed: conversation=%s", turn.request.conversation_id)
            reply.fail(Internal("The assistant failed.", reason="AGENT_EXECUTION_FAILED"))
        finally:
            await events.aclose()
            # Persist even when the client went away: the stored message is
            # the record of the turn, so cancellation must not skip it.
            with anyio.CancelScope(shield=True):
                await self._store(
                    turn,
                    reply,
                    artifact_ids=_artifact_ids(sandbox, work),
                    read_ids=_read_ids(resolver, sandbox, work),
                )
            AI_USAGE.flush_soon()
        yield reply.terminal()

    async def _store(
        self, turn: _Turn, reply: _Reply, *, artifact_ids: tuple[UUID, ...], read_ids: tuple[UUID, ...]
    ) -> None:
        await self._conversations.finish_turn(
            turn.request.conversation_id,
            access=turn.access,
            question_id=turn.question_id,
            message_id=turn.request.message_id,
            content=reply.text,
            state=reply.state,
            citations=reply.citations,
            artifact_ids=artifact_ids,
            read_ids=read_ids,
        )

    def _tool_names(
        self, *, file_work: bool, work_module: bool, mode: AssistantMode
    ) -> tuple[str, ...]:
        """The registered chat tools this turn may use: the mode's, narrowed by the gates.

        The mode names the tools its conversations offer; the workspace then
        narrows them. The sandbox tools need the workspace's file-work
        capability; the Work tools (``create_quiz``, ``create_report``,
        ``revise_artifact``) need its Work module, and do not need the sandbox.
        Every read re-checks access. Registration order is kept, and a
        conversation keeps its mode, so the surface is constant per conversation.
        """

        return tuple(
            name
            for name, _ in self._agent.tools.executors()
            if name in mode.tools
            and (file_work or name not in _SANDBOX_TOOL_NAMES)
            and (work_module or name not in _WORK_TOOL_NAMES)
        )


@dataclass(frozen=True, slots=True)
class _Turn:
    access: WorkspaceAccess
    request: TurnRequest
    question_id: UUID


class _Reply:
    """Fold the agent's per-step responses into the turn's single response."""

    def __init__(self, request: TurnRequest) -> None:
        self._response_id = f"resp_{request.message_id.hex}"
        self._metadata = dict(request.metadata)
        self._sequence = 0
        self._offset = 0
        self._step_items = 0
        self._partial: list[str] = []
        self._answer = ""
        self._annotations: tuple[Any, ...] = ()
        self._leading = 0
        self._finished = False
        self._failure: ServiceError | None = None
        self._incomplete: str | None = None

    @property
    def state(self) -> GenerationState:
        if self._failure is not None:
            return "failed"
        if self._finished and self._answer:
            return "completed"
        return "interrupted"

    @property
    def text(self) -> str:
        return self._answer if self.state == "completed" else "".join(self._partial)

    @property
    def citations(self) -> list[AnswerCitation]:
        """The stored answer's citations, in first-use order: one per target and quote, with
        the character offsets (code points) of the ``[n]`` markers of the stored text it is
        attached to."""

        if self.state != "completed":
            return []
        stored: dict[tuple[object, ...], tuple[CitationTarget, list[int]]] = {}
        for annotation in self._annotations:
            citation = annotation.get("citation")
            if annotation.get("type") != DOCUMENT_CITATION_TYPE or not isinstance(citation, dict):
                continue
            target = _annotation_target(citation)
            _, markers = stored.setdefault((target.key, target.quote), (target, []))
            start = annotation.get("start_index")
            if isinstance(start, int) and 0 <= start - self._leading < len(self._answer):
                markers.append(start - self._leading)
        return [
            AnswerCitation(target=target, markers=tuple(sorted(set(markers))))
            for target, markers in stored.values()
        ]

    def created(self) -> AgentStreamEvent:
        return self._stamp(ResponseCreatedEvent(response=self._response("in_progress")))

    def accept(self, event: AgentStreamEvent) -> AgentStreamEvent | None:
        """The event to forward for one agent event, or ``None`` when it is folded."""

        if isinstance(event, _STEP_START_EVENTS):
            # A new step: its indexes follow everything the earlier steps output,
            # tool results included (those arrive after the step completed).
            self._offset += self._step_items
            self._step_items = 0
            self._partial.clear()
            return None
        if isinstance(event, ResponseCompletedEvent):
            raw = event.response.final_answer_text
            answer = raw.strip()
            if answer:
                self._answer = answer
                # Offsets of the stored text, which is stripped.
                self._leading = len(raw) - len(raw.lstrip())
                self._annotations = event.response.final_answer_annotations
            return None
        if isinstance(event, ResponseIncompleteEvent):
            details = event.response.incomplete_details
            self._incomplete = details.reason if details is not None else "incomplete"
            return None
        if isinstance(event, ResponseFailedEvent):
            self._failure = _failure(event.response.error)
            return None
        if isinstance(event, ErrorEvent):
            self._failure = Unavailable(event.error.message, reason="MODEL_STREAM_ERROR")
            return None
        if isinstance(event, ResponseOutputTextDeltaEvent):
            self._partial.append(event.delta)
        output_index = getattr(event, "output_index", None)
        if isinstance(output_index, int):
            self._step_items = max(self._step_items, output_index + 1)
            return self._stamp(event, output_index=self._offset + output_index)
        return self._stamp(event)

    def fail(self, error: ServiceError) -> None:
        self._failure = error

    def finish(self) -> None:
        """The agent stream ended on its own (not cut by the client)."""

        self._finished = self._incomplete is None and self._failure is None
        if self._finished and not self._answer:
            self._failure = Internal("The assistant returned no answer.", reason="EMPTY_ANSWER")

    def terminal(self) -> AgentStreamEvent:
        if self._failure is not None:
            error = ResponseError(
                code=self._failure.reason or "INTERNAL", message=self._failure.message
            )
            return self._stamp(
                TurnFailedEvent(
                    response=self._response("failed", error=error),
                    error=rpc_status(self._failure),
                )
            )
        if self.state == "completed":
            return self._stamp(ResponseCompletedEvent(response=self._response("completed")))
        details = IncompleteDetails(reason=self._incomplete or "interrupted")
        return self._stamp(
            ResponseIncompleteEvent(
                response=self._response("incomplete", incomplete_details=details)
            )
        )

    def _response(
        self,
        status: ResponseStatus,
        *,
        error: ResponseError | None = None,
        incomplete_details: IncompleteDetails | None = None,
    ) -> Response:
        # The output items were streamed as they settled (``response.output_item.done``); the terminal event
        # carries the status, error and metadata only, so a long turn never ends with every item sent again.
        return Response(
            id=self._response_id,
            status=status,
            error=error,
            incomplete_details=incomplete_details,
            metadata=self._metadata,
        )

    def _stamp(self, event: AgentStreamEvent, **update: Any) -> AgentStreamEvent:
        # One copy per forwarded event: the sequence number and any re-based output index together.
        self._sequence += 1
        return event.model_copy(update={**update, "sequence_number": self._sequence})


def _failure(error: ResponseError | None) -> ServiceError:
    if error is None:
        return Internal("The assistant failed.", reason="AGENT_EXECUTION_FAILED")
    reason = error.code.upper()
    if error.code == "invalid_request":
        return InvalidArgument(error.message, reason="INVALID_REQUEST")
    if error.code == PROVIDER_LIMIT_REACHED:
        # The provider's own limit or key, not the reader's quota: the web says so.
        return Unavailable(error.message, reason=reason)
    return Internal(error.message, reason=reason)


def _user_turn(text: str, attachments: Sequence[ResourceRef], *, editing: ResourceRef | None = None) -> UserTurn:
    """The model's input: the user's text, a note naming the file it asks to change, then the files."""

    note = (
        (
            TextInput(
                text=(
                    f"The user is asking for changes to the file {editing.name} (resource {editing.id}). "
                    "Open it in the sandbox, make the change, and export the changed file under the same "
                    f"file name, {editing.name}, so it becomes that file's next version."
                )
            ),
        )
        if editing is not None
        else ()
    )
    files = (*attachments, editing) if editing is not None else tuple(attachments)
    return UserTurn(
        inputs=(
            TextInput(text=text),
            *note,
            *(
                ImageInput(resource=resource)
                if resource.is_image
                else AttachmentInput(attachment=AttachmentRef(resource=resource))
                for resource in files
            ),
        )
    )


def _artifact_ids(
    sandbox: SandboxRuntime | None, work: WorkCreator | None
) -> tuple[UUID, ...]:
    """The artifacts the turn made, each once: files it exported, then Work artifacts it started."""

    return _ids(
        artifact.id
        for artifact in (
            *(sandbox.artifacts if sandbox is not None else ()),
            *(work.artifacts if work is not None else ()),
        )
    )


def _read_ids(
    resolver: ResourceResolver | None, sandbox: SandboxRuntime | None, work: WorkCreator | None
) -> tuple[UUID, ...]:
    """The documents and Work artifacts whose content the turn opened, each once."""

    return _ids(
        item_id for port in (resolver, sandbox, work) if port is not None for item_id in port.read_item_ids
    )


def _ids(values: Iterable[str]) -> tuple[UUID, ...]:
    """The values that are ids, each once, in order."""

    result: dict[UUID, None] = {}
    for value in values:
        try:
            result[UUID(value)] = None
        except ValueError:
            continue
    return tuple(result)


async def _conversation_artifacts(work: WorkCreator | None) -> tuple[ArtifactRef, ...]:
    """The conversation's Work artifacts, listed when the turn may change them."""

    return await work.conversation_artifacts() if work is not None else ()


def _annotation_target(citation: dict[str, Any]) -> CitationTarget:
    """The target of one ``bomesh:document_citation`` annotation (``CitationProjection``).

    ``item`` is ``workspaces/{w}/items/{i}`` and ``revision`` its
    ``…/revisions/{n}``; the annotation was built by this backend from the
    evidence retrieval issued, so a malformed one is a bug and raises.
    """

    item = str(citation["item"])
    parts = item.split("/")
    revision = str(citation["revision"]).removeprefix(f"{item}/revisions/")
    if len(parts) != 4 or parts[2] != "items" or not revision.isdigit():
        raise ValueError(f"not a document citation: {item!r}")
    return CitationTarget(
        item_id=UUID(parts[3]),
        revision_number=int(revision),
        structure_version=citation["structure_version"],
        refs=tuple(citation["refs"]),
        quote=citation.get("quote") or "",
        location=citation.get("location") or "",
        highlights=tuple(Highlight.from_wire(value) for value in citation.get("highlights") or ()),
    )


async def _gather(*operations: Awaitable[Any]) -> list[Any]:
    """Await operations concurrently; on the first failure cancel the rest.

    Unlike ``TaskGroup`` this re-raises the original exception, so service
    errors keep their HTTP mapping.
    """

    tasks = [asyncio.ensure_future(operation) for operation in operations]
    try:
        return await asyncio.gather(*tasks)
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise


__all__ = ["ChatService", "TurnFailedEvent", "TurnRequest", "offers_file_work"]
