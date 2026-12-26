"""CreateArtifact of Work artifacts for one agent turn, as the turn's caller.

The port behind ``create_quiz`` (a ``QUIZ``) and ``create_report`` (a ``DRAFT``
that is a report).
"""

from __future__ import annotations

from uuid import UUID

from bomesh.agent import QuizRequest, ReportRequest, StartedArtifact
from bomesh.services.artifacts.artifacts import ArtifactResourceService
from bomesh.services.artifacts.quiz import QuizSettings
from bomesh.services.artifacts.records import NewArtifact
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.operations import operation_name


class ArtifactWorkCreator:
    """Turn a turn's request into the CreateArtifact the web's Work setup sends.

    Every rule (Work module, ``artifacts.create``, readable DOCUMENT sources,
    idempotency, audit) is the artifact service's; this only builds the request
    and remembers what the turn started, so the answer can be linked to it.
    ``ctx`` is the converse request's own context, so the audit event carries
    the same request metadata (IP address, request id) as an artifact made on
    the web.
    """

    def __init__(
        self, artifacts: ArtifactResourceService, *, ctx: RequestContext, workspace_id: UUID
    ) -> None:
        self._artifacts = artifacts
        self._ctx = ctx
        self._workspace_id = workspace_id
        self._started: dict[str, StartedArtifact] = {}

    @property
    def artifacts(self) -> tuple[StartedArtifact, ...]:
        return tuple(self._started.values())

    async def create_quiz(self, request: QuizRequest) -> StartedArtifact:
        return await self._start(
            NewArtifact(
                kind="QUIZ",
                display_name=request.title,
                source_items=tuple(UUID(value) for value in request.source_ids),
                # The line grammar the web client writes and generation reads is quiz.py's.
                instructions=QuizSettings(
                    questions=request.question_count,
                    difficulty=request.difficulty,
                    focus=request.focus,
                ).instructions(),
            ),
            title=request.title,
            request_id=request.request_id,
        )

    async def create_report(self, request: ReportRequest) -> StartedArtifact:
        draft = UUID(request.draft_id) if request.draft_id is not None else None
        documents = [UUID(value) for value in request.source_ids]
        return await self._start(
            NewArtifact(
                kind="DRAFT",
                display_name=request.title,
                # The unfinished text is a source item too (``Continue:`` names which), once.
                source_items=tuple(dict.fromkeys(documents if draft is None else [*documents, draft])),
                instructions=_report_instructions(request.type, draft, request.requirements),
            ),
            title=request.title,
            request_id=request.request_id,
        )

    async def _start(self, spec: NewArtifact, *, title: str, request_id: UUID) -> StartedArtifact:
        """Create ``spec`` once per ``request_id`` and remember the artifact it started."""

        operation = await self._artifacts.create(
            self._ctx, self._workspace_id, spec, request_id=request_id
        )
        # The operation targets ``workspaces/{w}/artifacts/{a}``; a replay returns the same one.
        artifact = StartedArtifact(
            id=operation.target.rsplit("/", 1)[-1],
            kind=spec.kind,
            title=title,
            operation=operation_name(operation.id),
        )
        return self._started.setdefault(artifact.id, artifact)


def _report_instructions(type_: str, draft: UUID | None, requirements: str | None) -> str:
    """The ``generationInstructions`` of a report: its request lines, then the person's words.

    The lines come first because the server reads the first occurrence of each
    key: a requirement that happens to start with ``Report:`` or ``Continue:``
    can then never replace them. The requirements follow as they were given.
    """

    lines = [f"Report: {type_}"]
    if draft is not None:
        lines.append(f"Continue: {draft}")
    words = (requirements or "").strip()
    if words:
        lines.append(words)
    return "\n".join(lines)


__all__ = ["ArtifactWorkCreator"]
