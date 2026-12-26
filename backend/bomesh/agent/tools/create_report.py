"""Start a Work report from a topic, documents or an unfinished text (the chat route to CreateArtifact ``DRAFT``)."""

from __future__ import annotations

import re
from uuid import NAMESPACE_OID, uuid5

from bomesh.agent import ReportRequest
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec
from bomesh.agent.tools.work_artifact import (
    call_request_id,
    document_problem,
    failure,
    start_artifact,
)

TOOL_NAME = "create_report"
#: Documents one report is written from, beside the author's own unfinished text.
MAX_DOCUMENTS = 10
#: The generator picks the report type from the request.
AUTO_TYPE = "auto"
#: A report type is a profile key of the report-writing skill, so a new type needs no change here.
_TYPE_PATTERN = r"^[a-z][a-z0-9_-]{0,31}$"
_TYPE = re.compile(_TYPE_PATTERN)
#: Namespace of the per-call CreateArtifact ``requestId``.
_REQUEST_NAMESPACE = uuid5(NAMESPACE_OID, "bomesh.agent.tools.create_report")


class CreateReport(Tool):
    """Ask the artifact service for a report (a DRAFT) and return as soon as it is being written.

    The tool only validates what the model sent and names the topic, the
    documents and the unfinished text; the Work module, permissions, readable
    sources, audit, the outline and every chapter belong to CreateArtifact and
    the report generator. The ``requestId`` is derived from the turn and the
    call, so the same call can never create a second report; another turn (a
    retry of the message included) is another request.
    """

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name=TOOL_NAME,
            description=(
                "Start a student report the user reads, edits and downloads in the app: a "
                "structured academic document laid out for Word. Use it when the user asks to "
                "write, draft, outline or continue a course report, project report, essay, thesis "
                "or internship report — not for a short answer and not for a file made in the "
                "sandbox. The tool never writes text itself, so do not write the report or its "
                "outline yourself. It returns as soon as writing starts and the user sees a card "
                "that opens the report, where it is written chapter by chapter, checked and "
                "downloaded as Word. title: the topic of the report, in the user's language. "
                f"type: {AUTO_TYPE} unless the user names the kind — course, project (a project "
                "report or an essay), thesis or internship. document_ids: resource ids of up to "
                f"{MAX_DOCUMENTS} documents of this conversation (attached, referenced or found by "
                "search) to write from, or an empty list; the report generator then searches the "
                "workspace library. draft_document_id: the resource id of the user's own "
                "unfinished text to continue, a document of this conversation, or null. "
                "requirements: the lecturer's or the user's requirements, word for word, or null."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "title": {"type": "string", "minLength": 1},
                    "type": {"type": "string", "pattern": _TYPE_PATTERN},
                    "document_ids": {
                        "type": "array",
                        "items": {"type": "string", "minLength": 1},
                        "maxItems": MAX_DOCUMENTS,
                    },
                    "draft_document_id": {"type": ["string", "null"]},
                    "requirements": {"type": ["string", "null"]},
                },
                "required": ["title", "type", "document_ids", "draft_document_id", "requirements"],
                "additionalProperties": False,
            },
            activity_label="Create report",
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        creator = invocation.session.services.work_creator
        if creator is None:
            return failure("Reports cannot be created here.", "unavailable")
        arguments = invocation.payload.arguments
        title = " ".join(str(arguments["title"]).split())
        type_ = str(arguments["type"]).strip()
        documents = tuple(dict.fromkeys(str(value) for value in arguments["document_ids"]))
        draft = str(arguments.get("draft_document_id") or "").strip() or None
        problem = _request_problem(title, type_) or _sources_problem(invocation, documents, draft)
        if problem is not None:
            return failure(problem, "invalid_input")
        request = ReportRequest(
            request_id=call_request_id(_REQUEST_NAMESPACE, invocation),
            title=title,
            type=type_,
            source_ids=documents,
            draft_id=draft,
            # The person's words reach the generator as written; only the ends are trimmed.
            requirements=str(arguments.get("requirements") or "").strip() or None,
        )
        artifact = await start_artifact(invocation, creator.create_report(request))
        if isinstance(artifact, ToolResult):
            return artifact
        return ToolResult(
            content=(
                f"Started the report {artifact.title}. It is being written now, chapter by "
                "chapter; the user already sees it as a card in this chat and opens the report "
                "from there to follow, check and download it. Tell them in one sentence that the "
                "report is being written and is opened from its card, without a link, and do not "
                "write the report yourself."
            ),
            metadata={"outcome": "success", "result_count": 1},
        )


def _request_problem(title: str, type_: str) -> str | None:
    if not title:
        return "title must not be blank."
    if _TYPE.fullmatch(type_) is None:
        return (
            f"type must be {AUTO_TYPE} or the key of a report type, such as course, project, "
            "thesis or internship (lowercase letters, digits, - and _, at most 32 characters)."
        )
    return None


def _sources_problem(
    invocation: ToolInvocation, documents: tuple[str, ...], draft: str | None
) -> str | None:
    """Why the report's documents or its unfinished text cannot be used, or ``None``.

    The unfinished text is a document of the step's resources like every
    source: it becomes a source item of the same CreateArtifact.
    """

    if len(documents) > MAX_DOCUMENTS:
        return f"Give at most {MAX_DOCUMENTS} document ids."
    candidates = documents if draft is None else (*documents, draft)
    return next(
        (problem for document in candidates if (problem := document_problem(invocation, document))),
        None,
    )


__all__ = ["CreateReport", "TOOL_NAME"]
