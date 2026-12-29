"""What the tools that start or change a Work artifact share (``create_quiz``,
``create_report``, ``revise_artifact``).

Such a tool validates what the model sent, asks the request-scoped
``WorkCreator`` port once and reports the started artifact; it never writes
content and holds no database access.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Iterable, Mapping
from uuid import UUID, uuid5

from bomesh.agent import ResourceRef, StartedArtifact
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import ToolInvocation, safe_tool_failure
from bomesh.errors import FailedPrecondition, InvalidArgument, ResourceExhausted
from bomesh.provider_gate import ProviderUnavailableError

#: How long a start waits to learn whether its PDFs can be read; within a tool's own budget.
_SCAN_CHECK_SECONDS = 20.0


def template_lines(templates: Mapping[str, str]) -> str:
    """The templates a tool offers, for its description: ``key: summary`` each."""

    if not templates:
        return "no template is offered"
    return "; ".join(f"{key}: {summary}" for key, summary in templates.items())


def failure(message: str, outcome: str) -> ToolResult:
    return ToolResult(content="", error=message, metadata={"outcome": outcome, "result_count": 0})


def call_request_id(namespace: UUID, invocation: ToolInvocation) -> UUID:
    """The CreateArtifact ``requestId`` of this call.

    Derived from the turn and the call, so running the same call again replays
    the stored operation instead of making a second artifact; another call or
    another turn (a retry of the message included) is another request.
    """

    return uuid5(namespace, f"{invocation.turn.id}:{invocation.call_id}")


def document_problem(invocation: ToolInvocation, document: str) -> str | None:
    """Why ``document`` cannot be a source item of the artifact, or ``None``.

    A source is a document of the step's resources (attached, referenced,
    found or listed), the same snapshot the other resource tools resolve ids
    against; whether its owner can read it is the service's check.
    """

    resource = invocation.resource(document)
    if resource is None or resource.is_collection or not _is_uuid(resource.id):
        return (
            f"{document} is not a document of this conversation. Use the resource id of an "
            "attached, referenced or found document."
        )
    return None


def named_documents(invocation: ToolInvocation, ids: Iterable[object]) -> tuple[str, ...]:
    """The ids the model gave, each once, as the turn's resources have them; one the turn
    does not have stays as given, for :func:`document_problem` to refuse."""

    given = (str(value).strip() for value in ids)
    return tuple(
        dict.fromkeys(
            resource.id if (resource := invocation.resource(value)) else value for value in given
        )
    )


async def scans_problem(invocation: ToolInvocation, documents: Iterable[str]) -> str | None:
    """Which of ``documents`` are scans nothing can read now, or ``None``.

    A generation never writes without a source whose text is unknown: it stops
    (``api_design.md`` "Artifact"). Asked here first, the model can leave the
    scan out and tell the user, instead of starting work that fails. Only PDFs
    can be scans; one read before answers from its stored text, a first read is
    kept for the generation, and one that takes too long is left to it.
    """

    resolver = invocation.resource_resolver
    if resolver is None:
        return None

    async def unreadable(resource: ResourceRef) -> bool:
        try:
            async with asyncio.timeout(_SCAN_CHECK_SECONDS):
                await resolver.read(resource, offset=1, limit=1, max_characters=1)
        except ProviderUnavailableError:
            return True
        except Exception:  # noqa: BLE001 - too slow, damaged or gone: the generation's own rules apply
            return False
        return False

    pdfs = [
        resource
        for document in documents
        if (resource := invocation.resource(document)) and resource.mime_type == "application/pdf"
    ]
    found = await asyncio.gather(*(unreadable(resource) for resource in pdfs))
    names = [resource.name for resource, blocked in zip(pdfs, found, strict=True) if blocked]
    if not names:
        return None
    return (
        f"These are scanned pages that cannot be read now, because the service that reads text "
        f"in pictures is not available: {', '.join(names)}. Call again without them when other "
        "documents remain, and tell the user which you left out and why; with none left, say "
        "that it has to wait."
    )


async def start_artifact(
    invocation: ToolInvocation, started: Awaitable[StartedArtifact]
) -> StartedArtifact | ToolResult:
    """Await the port's CreateArtifact and show the artifact, or return the refusal for the model.

    The service's refusals the member can act on (a bad argument, the Work
    module off, a source they may not read) become tool errors the model
    explains; anything else stays an internal failure of the executor.
    """

    try:
        artifact = await started
    except InvalidArgument as exc:
        return failure(exc.message, "invalid_input")
    except FailedPrecondition as exc:
        # MODULE_DISABLED, a workspace that is not usable: the model tells the user.
        return failure(exc.message, "failed_precondition")
    except ResourceExhausted as exc:
        # An AI limit reached since the turn started: what runs finishes, nothing new starts.
        return failure(exc.message, "resource_exhausted")
    except Exception as exc:
        refusal = safe_tool_failure(exc)
        if refusal is None:
            raise
        return refusal
    await invocation.report_progress("artifact", {"artifact": artifact.reference()})
    return artifact


def _is_uuid(value: str) -> bool:
    try:
        UUID(value)
    except ValueError:
        return False
    return True


__all__ = [
    "call_request_id",
    "document_problem",
    "failure",
    "named_documents",
    "scans_problem",
    "start_artifact",
    "template_lines",
]
