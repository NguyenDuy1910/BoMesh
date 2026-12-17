"""The OpenResponses request and response envelopes."""

from __future__ import annotations

from typing import Any, Literal, TypeAlias

from pydantic import Field

from bomesh.agent.protocol import ProtocolModel
from bomesh.agent.protocol.content import Annotation, OutputText
from bomesh.agent.protocol.items import FunctionCallItem, Item, MessageItem
from bomesh.agent.protocol.tools import Tool, ToolChoice

ResponseStatus: TypeAlias = Literal[
    "queued",
    "in_progress",
    "completed",
    "incomplete",
    "failed",
    "cancelled",
]
"""The response state machine: ``queued`` → ``in_progress`` → terminal."""

TERMINAL_RESPONSE_STATUSES = frozenset(
    {"completed", "incomplete", "failed", "cancelled"}
)


class InputTokensDetails(ProtocolModel):
    cached_tokens: int = 0


class OutputTokensDetails(ProtocolModel):
    reasoning_tokens: int = 0


class ResponseUsage(ProtocolModel):
    """Token accounting for one response."""

    input_tokens: int = 0
    input_tokens_details: InputTokensDetails = Field(default_factory=InputTokensDetails)
    output_tokens: int = 0
    output_tokens_details: OutputTokensDetails = Field(
        default_factory=OutputTokensDetails
    )
    total_tokens: int = 0


class ResponseError(ProtocolModel):
    """Why a response reached the ``failed`` status."""

    code: str
    message: str


class IncompleteDetails(ProtocolModel):
    """Why a response reached the ``incomplete`` status."""

    reason: str


ReasoningEffort: TypeAlias = Literal["none", "minimal", "low", "medium", "high"]
"""How much hidden reasoning a model may spend; ``none`` turns it off."""


class Reasoning(ProtocolModel):
    """The ``reasoning`` request configuration.

    Only ``effort`` is modelled: BoMesh never asks for reasoning summaries or
    encrypted reasoning content, because nothing replays them.
    """

    effort: ReasoningEffort


class Prompt(ProtocolModel):
    """One provider-neutral model request.

    Field names follow ``CreateResponseBody``. ``provider_options`` is the
    request-level escape hatch: an adapter merges it into the native request
    body verbatim, which keeps provider-only knobs (routing preferences,
    plugins) out of the common contract.

    ``prompt_cache_key`` groups requests that share a prompt prefix so the
    provider can route them to a warm cache; the agent sets it to the
    conversation id.

    ``previous_response_id`` names the response this one continues. BoMesh
    replays the full item history on every request, so an adapter must not
    forward it to a provider that would then re-expand server-side state; it is
    stamped onto the emitted :class:`Response` so a client can chain the
    responses of one turn.
    """

    input: tuple[Item, ...]
    model: str | None = None
    instructions: str | None = None
    tools: tuple[Tool, ...] = ()
    tool_choice: ToolChoice | None = None
    parallel_tool_calls: bool | None = None
    max_output_tokens: int | None = Field(default=None, ge=1)
    max_tool_calls: int | None = Field(default=None, ge=1)
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    top_p: float | None = Field(default=None, ge=0.0, le=1.0)
    reasoning: Reasoning | None = None
    prompt_cache_key: str | None = Field(default=None, min_length=1, max_length=256)
    previous_response_id: str | None = None
    store: bool | None = None
    metadata: dict[str, str] = Field(default_factory=dict)
    provider_options: dict[str, Any] = Field(default_factory=dict)


class Response(ProtocolModel):
    """One model response as an ordered collection of output items."""

    status: ResponseStatus
    id: str = ""
    created_at: int = 0
    completed_at: int | None = None
    model: str | None = None
    previous_response_id: str | None = None
    output: tuple[Item, ...] = ()
    usage: ResponseUsage | None = None
    error: ResponseError | None = None
    incomplete_details: IncompleteDetails | None = None
    metadata: dict[str, str] = Field(default_factory=dict)

    @property
    def messages(self) -> tuple[MessageItem, ...]:
        """Return the assistant messages, in output order."""

        return tuple(
            item
            for item in self.output
            if isinstance(item, MessageItem) and item.role == "assistant"
        )

    @property
    def output_text(self) -> str:
        """Concatenate the text of every assistant message item."""

        return "".join(item.text for item in self.messages)

    @property
    def final_answer_text(self) -> str:
        """Concatenate only the text the model marked as its final answer.

        Falls back to every assistant message when no message declares a
        ``phase``, which is how a provider that predates the field behaves.
        """

        return "".join(item.text for item in self._final_answer_messages())

    @property
    def final_answer_annotations(self) -> tuple[Annotation, ...]:
        """The annotations of :attr:`final_answer_text`, their ``start_index`` and
        ``end_index`` moved from their part's text into that concatenated text."""

        annotations: list[Annotation] = []
        offset = 0
        for item in self._final_answer_messages():
            for part in item.content:
                if not isinstance(part, OutputText):
                    continue
                for annotation in part.annotations:
                    moved = dict(annotation)
                    for field in ("start_index", "end_index"):
                        if isinstance(moved.get(field), int):
                            moved[field] += offset
                    annotations.append(moved)
                offset += len(part.text)
        return tuple(annotations)

    def _final_answer_messages(self) -> tuple[MessageItem, ...]:
        answers = tuple(
            item for item in self.messages if item.phase == "final_answer"
        )
        if answers:
            return answers
        if any(item.phase == "commentary" for item in self.messages):
            return ()
        return self.messages

    @property
    def commentary_text(self) -> str:
        """Concatenate the text the model marked as intermediate commentary."""

        return "".join(
            item.text for item in self.messages if item.phase == "commentary"
        )

    @property
    def function_calls(self) -> tuple[FunctionCallItem, ...]:
        """Return the function calls the model requested, in output order."""

        return tuple(item for item in self.output if isinstance(item, FunctionCallItem))

    @property
    def output_annotations(self) -> tuple[Annotation, ...]:
        """Flatten the annotations attached to every output text part."""

        return tuple(
            annotation
            for item in self.output
            if isinstance(item, MessageItem)
            for part in item.content
            if isinstance(part, OutputText)
            for annotation in part.annotations
        )


__all__ = [
    "TERMINAL_RESPONSE_STATUSES",
    "IncompleteDetails",
    "InputTokensDetails",
    "OutputTokensDetails",
    "Response",
    "ResponseError",
    "Prompt",
    "Reasoning",
    "ReasoningEffort",
    "ResponseStatus",
    "ResponseUsage",
]
