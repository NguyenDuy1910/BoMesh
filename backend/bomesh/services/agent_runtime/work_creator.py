"""Work artifacts of one agent turn, as the turn's caller.

The port behind ``create_quiz`` (a ``QUIZ``), ``create_report`` (a ``DRAFT``
that is a report), ``revise_artifact`` (ReviseArtifact) and the artifact
reads of ``read_resource``; it also lists the conversation's Work artifacts
for the turn context.
"""

from __future__ import annotations

import json
from typing import Any
from uuid import UUID

from pydantic import ValidationError

from bomesh.agent import (
    ArtifactContent,
    ArtifactRef,
    QuizRequest,
    ReportRequest,
    ReviseRequest,
    StartedArtifact,
)
from bomesh.db.models import Operation
from bomesh.errors import InvalidArgument
from bomesh.services.artifacts.artifacts import ArtifactResourceService
from bomesh.services.artifacts.quiz import QuizSettings
from bomesh.services.artifacts.records import ArtifactRecord, NewArtifact, Revise
from bomesh.services.artifacts.report import Layout
from bomesh.services.artifacts.templates import ArtifactTemplate, TemplateKind
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.operations import operation_name


class ArtifactWorkCreator:
    """Turn a turn's request into the CreateArtifact or ReviseArtifact the web sends.

    Every rule (Work module, ``artifacts.create`` / ``artifacts.revise``, readable
    DOCUMENT sources, the space's membership, owner only, state, idempotency,
    audit) is the artifact service's; this only builds the request — a
    template expanded as the web's template tile did, the request lines in the
    web's order — and remembers what the turn started, so the answer can be
    linked to it. ``ctx`` is the converse request's own context, so the audit
    event carries the same request metadata (IP address, request id) as an
    artifact made on the web. ``conversation_id`` is the turn's conversation
    (its artifacts are listed and read) and ``conversation`` its code, recorded
    on what the turn makes so its page leads back here; ``space`` is the code of
    the space a quiz is made in: the conversation's one scoped space the caller
    is a member of, else ``None``.
    """

    def __init__(
        self,
        artifacts: ArtifactResourceService,
        *,
        ctx: RequestContext,
        workspace_id: UUID,
        conversation_id: UUID | None = None,
        conversation: str | None = None,
        space: str | None = None,
    ) -> None:
        self._artifacts = artifacts
        self._ctx = ctx
        self._workspace_id = workspace_id
        self._conversation_id = conversation_id
        self._conversation = conversation
        self._space = space
        self._started: dict[str, StartedArtifact] = {}
        self._read: dict[str, None] = {}

    @property
    def artifacts(self) -> tuple[StartedArtifact, ...]:
        return tuple(self._started.values())

    @property
    def read_item_ids(self) -> tuple[str, ...]:
        return tuple(self._read)

    async def create_quiz(self, request: QuizRequest) -> StartedArtifact:
        # A template sets the number and the level, as its tile did; what the request names wins.
        preset = (
            QuizSettings.parse((await self._template("QUIZ", request.template)).instructions)
            if request.template is not None
            else QuizSettings()
        )
        settings = QuizSettings(
            questions=request.question_count if request.question_count is not None else preset.questions,
            difficulty=request.difficulty or preset.difficulty or "balanced",
            focus=request.focus,
        )
        return await self._start(
            NewArtifact(
                kind="QUIZ",
                display_name=request.title,
                source_items=tuple(UUID(value) for value in request.source_ids),
                space=self._space,
                conversation=self._conversation,
                # The line grammar the web client writes and generation reads is quiz.py's.
                instructions=settings.instructions(),
            ),
            title=request.title,
            request_id=request.request_id,
        )

    async def create_report(self, request: ReportRequest) -> StartedArtifact:
        draft = UUID(request.draft_id) if request.draft_id is not None else None
        documents = [UUID(value) for value in request.source_ids]
        template = (
            await self._template("DRAFT", request.type) if request.type != "auto" else None
        )
        return await self._start(
            NewArtifact(
                kind="DRAFT",
                display_name=request.title,
                conversation=self._conversation,
                # The unfinished text is a source item too (``Continue:`` names which), once.
                source_items=tuple(dict.fromkeys(documents if draft is None else [*documents, draft])),
                instructions=_report_instructions(
                    template.instructions if template is not None else "Report: auto",
                    _layout(request.layout),
                    draft,
                    request.requirements,
                ),
            ),
            title=request.title,
            request_id=request.request_id,
        )

    async def revise(self, request: ReviseRequest) -> StartedArtifact:
        artifact_id = UUID(request.artifact_id)
        operation = await self._artifacts.revise(
            self._ctx,
            self._workspace_id,
            artifact_id,
            Revise(instructions=request.instructions),
            etag=None,
            request_id=request.request_id,
        )
        record = await self._artifacts.get(self._ctx, self._workspace_id, artifact_id, full=False)
        return self._remember(operation, kind=record.kind, title=record.display_name)

    async def read(self, artifact_id: str, *, max_characters: int) -> ArtifactContent:
        record, text = await self._artifacts.read_text(
            self._ctx, self._workspace_id, UUID(artifact_id), max_characters=max_characters
        )
        self._read[artifact_id] = None
        return ArtifactContent(artifact=_reference(record), text=text)

    async def conversation_artifacts(self) -> tuple[ArtifactRef, ...]:
        if self._conversation_id is None:
            return ()
        records = await self._artifacts.in_conversation(
            self._ctx, self._workspace_id, self._conversation_id
        )
        return tuple(_reference(record) for record in records)

    async def _template(self, kind: TemplateKind, key: str) -> ArtifactTemplate:
        templates = await self._artifacts.templates(self._ctx, self._workspace_id, kind=kind)
        found = next((template for template in templates if template.key == key), None)
        if found is None:
            raise InvalidArgument(f"{key} is not a {kind} template.")
        return found

    async def _start(self, spec: NewArtifact, *, title: str, request_id: UUID) -> StartedArtifact:
        """Create ``spec`` once per ``request_id`` and remember the artifact it started."""

        operation = await self._artifacts.create(
            self._ctx, self._workspace_id, spec, request_id=request_id
        )
        return self._remember(operation, kind=spec.kind, title=title)

    def _remember(self, operation: Operation, *, kind: str, title: str) -> StartedArtifact:
        # The operation targets ``workspaces/{w}/artifacts/{a}``; a replay returns the same one.
        artifact = StartedArtifact(
            id=operation.target.rsplit("/", 1)[-1],
            kind=kind,
            title=title,
            operation=operation_name(operation.id),
        )
        return self._started.setdefault(artifact.id, artifact)


def _reference(record: ArtifactRecord) -> ArtifactRef:
    return ArtifactRef(
        id=str(record.artifact_id),
        kind=record.kind,
        title=record.display_name,
        state=record.state,
        revision=record.revision,
    )


def _layout(value: dict[str, Any] | None) -> str | None:
    """The ``Layout:`` value of a page layout (the report header's ``layout``), validated."""

    if value is None:
        return None
    try:
        layout = Layout.model_validate(value)
    except ValidationError as exc:
        problem = exc.errors()[0]
        where = ".".join(("layout", *(str(part) for part in problem["loc"])))
        raise InvalidArgument(f"{where}: {problem['msg']}") from exc
    return json.dumps(layout.model_dump(mode="json"), ensure_ascii=False, separators=(",", ":"))


def _report_instructions(
    type_lines: str, layout: str | None, draft: UUID | None, requirements: str | None
) -> str:
    """The ``generationInstructions`` of a report, as the web's ``reportRequest`` writes them:
    the type's lines (its template's), ``Layout:``, ``Continue:``, then the person's words.

    The lines come first because the server reads the first occurrence of each
    key: a requirement that happens to start with ``Report:`` or ``Continue:``
    can then never replace them. The requirements follow as they were given.
    """

    lines = [line.strip() for line in type_lines.splitlines() if line.strip()]
    if layout is not None:
        lines.append(f"Layout: {layout}")
    if draft is not None:
        lines.append(f"Continue: {draft}")
    words = (requirements or "").strip()
    if words:
        lines.append(words)
    return "\n".join(lines)


__all__ = ["ArtifactWorkCreator"]
