from __future__ import annotations

from abc import ABC
from dataclasses import dataclass
from enum import StrEnum
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any, Literal, TypeAlias

from bomesh.agent import ArtifactRef, ModelContent, ResourceRef, ResourceResolver, StartedArtifact
from bomesh.agent.models import AgentContext, CitationReferences, ToolResult
from bomesh.agent.protocol import FunctionCallOutputItem, FunctionTool
from bomesh.errors import NotFound, PermissionDenied
from bomesh.services import (
    ArtifactValidationError,
    DocumentNotFoundError,
)


if TYPE_CHECKING:
    from bomesh.agent import Session, StepContext, TurnContext

JsonSchema = dict[str, Any]
@dataclass(frozen=True, slots=True)
class ToolSpec:
    """Model-facing contract describing a tool."""

    name: str
    description: str
    input_schema: JsonSchema
    output_schema: JsonSchema | None = None
    defer_loading: bool = False
    activity_label: str | None = None
    activity_category: Literal["retrieval", "tool"] = "tool"
    requires_sandbox: bool = False
    # A tool that legitimately runs longer than the session-wide budget
    # declares its own here. The orchestrator uses it in place of that budget,
    # so a slow tool is not cancelled before it can report its own outcome.
    timeout_seconds: float | None = None
    # Exempt from the duplicate-call guard: re-running an identical call is
    # legitimate (verification re-runs the same command after a fix).
    repeatable: bool = False


@dataclass(frozen=True, slots=True)
class ToolExecutionBatch:
    """Canonical observations and accounting from one completed tool round."""

    output_items: tuple[FunctionCallOutputItem, ...]
    model_content: tuple[ModelContent, ...]
    duration_ms: int
    executed_call_count: int


class ToolExposure(StrEnum):
    DIRECT = "direct"
    DEFERRED = "deferred"
    HIDDEN = "hidden"


class ToolCallSource(StrEnum):
    MODEL = "model"
    RUNTIME = "runtime"


@dataclass(frozen=True, slots=True)
class ToolPayload:
    arguments: dict[str, Any]


@dataclass(frozen=True, slots=True)
class ToolProgress:
    """A public progress update emitted while a tool is still executing."""

    call_id: str
    tool_name: str
    event_type: str
    data: dict[str, Any]


ToolProgressReporter: TypeAlias = Callable[[ToolProgress], Awaitable[None]]


@dataclass(frozen=True, slots=True)
class ToolInvocation:
    """A normalized call bound to the StepContext that exposed its tool."""

    session: "Session"
    turn: "TurnContext"
    step_context: "StepContext"
    call_id: str
    tool_name: str
    source: ToolCallSource
    payload: ToolPayload
    resources: tuple[ResourceRef, ...] = ()
    progress_reporter: ToolProgressReporter | None = None

    @property
    def agent_context(self) -> AgentContext:
        return self.turn.environment.agent_context

    @property
    def references(self) -> CitationReferences:
        return self.turn.references

    @property
    def resource_resolver(self) -> ResourceResolver | None:
        return self.session.resource_resolver

    def resource(self, resource_id: str) -> ResourceRef | None:
        """The turn's resource ``resource_id`` names, else ``None``.

        A model picking from a long list can give a file's name for its id, or
        copy a character of the id wrong. A name, or an id's first block (eight
        characters), that only one of the turn's resources has names that
        resource: nothing outside the turn is ever reached, and every read
        re-checks access.
        """

        block, dash, _ = resource_id.partition("-")
        prefix = f"{block}-" if dash and len(block) == 8 else None
        named: list[ResourceRef] = []
        close: list[ResourceRef] = []
        for resource in self.resources:
            if resource.id == resource_id:
                return resource
            if resource.name == resource_id:
                named.append(resource)
            elif prefix is not None and resource.id.startswith(prefix):
                close.append(resource)
        meant = named or close
        return meant[0] if len(meant) == 1 else None

    def artifact(self, artifact_id: str) -> ArtifactRef | StartedArtifact | None:
        """The conversation's Work artifact of this id (listed for the turn, or started in it)."""

        # Only a session with the Work port has artifacts; a resource call never needs one.
        services = getattr(self.session, "services", None)
        creator = services.work_creator if services is not None else None
        if creator is None:
            return None
        known = (*creator.artifacts, *self.agent_context.artifacts)
        return next((artifact for artifact in known if artifact.id == artifact_id), None)

    async def report_progress(self, event_type: str, data: dict[str, Any]) -> None:
        """Send a non-terminal update without coupling a tool to transport."""

        if self.progress_reporter is not None:
            await self.progress_reporter(
                ToolProgress(
                    call_id=self.call_id,
                    tool_name=self.tool_name,
                    event_type=event_type,
                    data=data,
                )
            )


class Tool(ABC):
    """A model-visible declaration and its executable implementation."""

    def spec(self) -> ToolSpec:
        """Describe the tool to the model."""
        raise NotImplementedError

    def exposure(self) -> ToolExposure:
        return ToolExposure.DIRECT

    def supports_parallel_tool_calls(self) -> bool:
        return True

    def as_function_tool(self) -> FunctionTool:
        """Project this tool's declaration onto the provider-neutral protocol."""

        definition = self.spec()
        return FunctionTool(
            name=definition.name,
            description=definition.description,
            parameters=definition.input_schema,
            strict=True,
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        """Execute the tool and return its output."""
        raise NotImplementedError


# Tool is the core runtime contract. Retain the former public name for current
# integrations while concrete implementations migrate at their own boundary.
ToolExecutor = Tool


def safe_tool_failure(exc: Exception) -> ToolResult | None:
    """Turn a failure the model can act on into an observation, else ``None``.

    Validation, authorization and missing-document errors carry messages
    written for this purpose; anything else is left to the executor's generic
    failure path so no internal detail reaches the model.
    """

    if isinstance(exc, ArtifactValidationError):
        outcome = "invalid_input"
    elif isinstance(exc, (DocumentNotFoundError, NotFound)):
        outcome = "not_found"
    elif isinstance(exc, PermissionDenied):
        outcome = "forbidden"
    else:
        return None
    return ToolResult(
        content="",
        error=str(exc) or outcome,
        metadata={"outcome": outcome, "result_count": 0},
    )


def format_size(size_bytes: int) -> str:
    if size_bytes < 1024:
        return f"{size_bytes} B"
    if size_bytes < 1024 * 1024:
        return f"{size_bytes / 1024:.1f} KB"
    return f"{size_bytes / (1024 * 1024):.1f} MB"


# The core package owns the runtime coordination classes. This package retains
# the shared contracts used by every concrete tool and core implementation.
from bomesh.agent.tools.core.orchestrator import ToolOrchestrator  # noqa: E402
from bomesh.agent.tools.core.registry import ToolRegistry  # noqa: E402
from bomesh.agent.tools.core.router import ToolRouter  # noqa: E402


__all__ = [
    "JsonSchema",
    "ToolCallSource",
    "ToolExecutor",
    "ToolExecutionBatch",
    "ToolExposure",
    "ToolInvocation",
    "ToolOrchestrator",
    "ToolPayload",
    "ToolProgress",
    "ToolProgressReporter",
    "ToolRouter",
    "ToolRegistry",
    "ToolSpec",
    "Tool",
    "format_size",
    "safe_tool_failure",
]
