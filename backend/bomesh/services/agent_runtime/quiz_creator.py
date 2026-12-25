"""CreateArtifact of a QUIZ for one agent turn, as the turn's caller (``create_quiz``)."""

from __future__ import annotations

from uuid import UUID

from bomesh.agent import QuizRequest, StartedArtifact
from bomesh.services.artifacts.artifacts import ArtifactResourceService
from bomesh.services.artifacts.records import NewArtifact
from bomesh.services.artifacts.quiz import QuizSettings
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.operations import operation_name


class ArtifactQuizCreator:
    """Turn a :class:`QuizRequest` into the CreateArtifact the web's quiz setup sends.

    Every rule (Work module, ``artifacts.create``, readable DOCUMENT sources,
    idempotency, audit) is the artifact service's; this only builds the request
    and remembers what the turn started, so the answer can be linked to it.
    ``ctx`` is the converse request's own context, so the audit event carries
    the same request metadata (IP address, request id) as a quiz made on the web.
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
        operation = await self._artifacts.create(
            self._ctx,
            self._workspace_id,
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
            request_id=request.request_id,
        )
        # The operation targets ``workspaces/{w}/artifacts/{a}``; a replay returns the same one.
        artifact = StartedArtifact(
            id=operation.target.rsplit("/", 1)[-1],
            kind="QUIZ",
            title=request.title,
            operation=operation_name(operation.id),
        )
        self._started.setdefault(artifact.id, artifact)
        return artifact


__all__ = ["ArtifactQuizCreator"]
