"""Start a Work report from a topic, documents or an unfinished text (the chat route to CreateArtifact ``DRAFT``)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any
from uuid import NAMESPACE_OID, uuid5

from bomesh.agent import ReportRequest
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec
from bomesh.agent.tools.work_artifact import (
    call_request_id,
    document_problem,
    failure,
    named_documents,
    scans_problem,
    start_artifact,
    template_lines,
)

TOOL_NAME = "create_report"
#: Documents one report is written from, beside the author's own unfinished text.
MAX_DOCUMENTS = 10
#: The generator picks the report type from the request.
AUTO_TYPE = "auto"
#: Namespace of the per-call CreateArtifact ``requestId``.
_REQUEST_NAMESPACE = uuid5(NAMESPACE_OID, "bomesh.agent.tools.create_report")


class CreateReport(Tool):
    """Ask the artifact service for a report (a DRAFT) and return as soon as it is being written.

    The tool only validates what the model sent and names the topic, the type
    (a report template's key), the documents, the unfinished text and the page
    layout; the Work module, permissions, readable sources, audit, the
    template's request lines, the layout's values, the outline and every
    chapter belong to CreateArtifact, its port and the report generator. The
    ``requestId`` is derived from the turn and the call, so the same call can
    never create a second report; another turn (a retry of the message
    included) is another request.

    ``templates`` are the DRAFT templates' keys (the report types) with a
    one-line summary each, and ``layout_schema`` the strict JSON schema of a
    report's page layout; both are static per deployment.
    """

    def __init__(self, *, templates: Mapping[str, str], layout_schema: Mapping[str, Any]) -> None:
        self._templates = dict(templates)
        self._layout_schema = dict(layout_schema)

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
                f"type: {AUTO_TYPE} unless the user names the kind, else the key of the report "
                f"template — {template_lines(self._templates)}. document_ids: resource ids of up "
                f"to {MAX_DOCUMENTS} documents of this conversation (attached, referenced or found "
                "by search) to write from, or an empty list; the report generator then searches "
                "the workspace library. draft_document_id: the resource id of the user's own "
                "unfinished text to continue, a document of this conversation, or null. layout: "
                "the page layout read from a department's sample file (font, font size in points, "
                "line spacing, margins in centimetres, page-number position, running header), or "
                "null for the standard one. requirements: the lecturer's or the user's "
                "requirements and the outline agreed with the user, word for word, or null."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "title": {"type": "string", "minLength": 1},
                    "type": {"type": "string", "enum": [AUTO_TYPE, *self._templates]},
                    "document_ids": {
                        "type": "array",
                        "items": {"type": "string", "minLength": 1},
                        "maxItems": MAX_DOCUMENTS,
                    },
                    "draft_document_id": {"type": ["string", "null"]},
                    "layout": {**self._layout_schema, "type": ["object", "null"]},
                    "requirements": {"type": ["string", "null"]},
                },
                "required": [
                    "title",
                    "type",
                    "document_ids",
                    "draft_document_id",
                    "layout",
                    "requirements",
                ],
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
        documents = named_documents(invocation, arguments["document_ids"])
        [named_draft] = named_documents(invocation, (arguments.get("draft_document_id") or "",))
        draft = named_draft or None
        layout = arguments.get("layout")
        problem = self._request_problem(title, type_, layout) or _sources_problem(
            invocation, documents, draft
        )
        if problem is not None:
            return failure(problem, "invalid_input")
        if scans := await scans_problem(invocation, (*documents, *((draft,) if draft else ()))):
            return failure(scans, "failed_precondition")
        request = ReportRequest(
            request_id=call_request_id(_REQUEST_NAMESPACE, invocation),
            title=title,
            type=type_,
            source_ids=documents,
            draft_id=draft,
            # The person's words reach the generator as written; only the ends are trimmed.
            requirements=str(arguments.get("requirements") or "").strip() or None,
            layout=dict(layout) if layout is not None else None,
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

    def _request_problem(self, title: str, type_: str, layout: object) -> str | None:
        if not title:
            return "title must not be blank."
        if type_ != AUTO_TYPE and type_ not in self._templates:
            keys = ", ".join((AUTO_TYPE, *self._templates))
            return f"type must be one of {keys}."
        if layout is not None and not isinstance(layout, Mapping):
            return "layout must be an object or null."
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
