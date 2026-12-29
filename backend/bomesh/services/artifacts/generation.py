"""The assistant side of CreateArtifact and ReviseArtifact, run behind their operation.

Generation uses the configured agent model only (``runtime.agent_transport()``)
and reads the artifact's sources with the owner's permissions as they are now.
What is shared by everything the assistant writes — the request, the material,
the model call, progress and saves — is the :class:`Workbench` of
``authoring.py``; what a kind adds is its writer (:func:`_writer`): a QUIZ is
written and checked by ``quiz_writer.py``, a report (a DRAFT that asks for one
or already is one) by ``report_writer.py``, every other text kind becomes one
Markdown revision written from retrieved passages here. An EVIDENCE_REVIEW
fills each requested cell from passages of the sources (no passage: NOT_FOUND
without a model call), then writes the synthesis and freezes the matrix as a
revision. The work settles its operation: complete with the artifact, or fail;
the finished operation leaves the artifact FAILED (no revision yet) or ACTIVE
again (its state is derived). A cancelled operation's work is stopped the same
way; what a long piece of writing already saved stays. The operation's
``progressPercent`` tells how far the work has got: reviewed cells, or for the
other kinds the bands of ``api_design.md`` "Artifact".
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import traceback
from collections.abc import Awaitable, Callable, Sequence
from contextlib import suppress
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.engine import transaction_scope
from bomesh.db.models import Artifact, EvidenceReviewCell, Item
from bomesh.document_structure import CitationTarget
from bomesh.errors import FailedPrecondition, ServiceError, Unavailable
from bomesh.iam.authorizer import ItemRef, Principal, WorkspaceAccess
from bomesh.iam.visibility import is_visible
from bomesh.provider_gate import refusal_reason
from bomesh.services import ARTIFACT_MIME_TYPE
from bomesh.services.ai_usage.metering import AI_USAGE, ai_usage_scope
from bomesh.services.artifacts.artifact_store import (
    EVIDENCE_REVIEW_MIME_TYPE,
    add_revision,
    artifact_name,
    cells,
    current_revision,
    load_artifact,
    matrix_object,
    source_ids,
    touch,
)
from bomesh.services.artifacts.authoring import (
    MAX_PASSAGES,
    GenerationFailed,
    Job,
    Step,
    Workbench,
    numbered,
)
from bomesh.services.artifacts.outline import work_outline
from bomesh.services.artifacts.quiz_draft import QuizDraft, left_over, stopped
from bomesh.services.artifacts.quiz_writer import write_quiz
from bomesh.services.artifacts.report_writer import is_report_job, write_report
from bomesh.services.artifacts.support import TEXT_KINDS, ArtifactDeps, stored_citations
from bomesh.services.kernel.operations import Operations, operation_name

log = logging.getLogger(__name__)

_CELL_STATES = frozenset({"SUPPORTED", "PARTIAL", "NOT_FOUND"})
#: ``progressPercent`` of a text-kind generation: passages retrieved (30), the answer
#: written (30-85), about to be stored (95); completion is 100.
_READ, _WRITTEN, _STORING = 30, 85, 95
#: Characters of a text answer that count as the whole writing stage; its length is unknown.
_WRITING_CHARACTERS = 6_000

_KIND_INSTRUCTIONS = {
    "file": "Write the requested document.",
    "draft": "Write a well-structured draft document.",
    "study_guide": (
        "Write a study guide: the key concepts with short explanations, a summary and "
        "review questions."
    ),
}
_TEXT_SYSTEM = (
    "You write documents for a business knowledge workspace. Answer in Markdown only, "
    "without any preamble. Ground every factual statement in the numbered source passages "
    "when they are given and never invent facts that they do not support."
)
_CELL_SYSTEM = (
    "You assess how well source passages support one criterion for one option. Reply with "
    'one JSON object only: {"state": "SUPPORTED" | "PARTIAL" | "NOT_FOUND", '
    '"summary": "<two sentences at most>", "citations": [<numbers of the passages used>]}.'
)
_SYNTHESIS_SYSTEM = (
    "You summarize an evidence review for a decision maker in a few short Markdown "
    "paragraphs, comparing the options against the criteria. Use only the findings given."
)
_NOTHING_FOUND = "No passage of the sources addresses this criterion."

#: A writer turns one job into the artifact's next text at a workbench.
Writer = Callable[[Workbench, Job], Awaitable[str]]


def _writer(job: Job) -> Writer:
    """Who writes ``job``: the only place that knows which kinds have a writer of their own."""
    if job.kind == "quiz":
        return write_quiz
    if is_report_job(job):
        return write_report
    return write_text


async def write_text(bench: Workbench, job: Job) -> str:
    """A draft, study guide or file: one Markdown answer written from retrieved passages."""
    reads = await _reading(bench, bench.sources)
    passages = await bench.passages(job.instructions or job.title)
    for read in reads:
        read.done()
    await bench.progress.report(_READ, stage=True)
    parts = [f"{_KIND_INSTRUCTIONS[job.kind]}\nTitle: {job.title}"]
    if job.instructions:
        parts.append(f"Instructions:\n{job.instructions}")
    if job.previous is not None:
        parts.append(f"Revise this current version:\n{job.previous}")
    if passages:
        parts.append(f"Source passages:\n{numbered(passages)}")

    async def written(text: str) -> None:
        # The answer's length is unknown, so it alone never reaches the end of the stage.
        await bench.progress.within(
            _READ, _WRITTEN, min(len(text), _WRITING_CHARACTERS), _WRITING_CHARACTERS
        )

    async with bench.progress.begin("WRITE"):
        return await bench.ask(_TEXT_SYSTEM, "\n\n".join(parts), on_text=written)


async def _reading(bench: Workbench, sources: Sequence[UUID]) -> list[Step]:
    """One READ step per source, begun: the writer ends them once the sources are consulted."""
    titles = await bench.source_titles(sources)
    return [
        bench.progress.begin("READ", titles.get(source), items=(bench.resource_name(source),))
        for source in sources
    ]


class ArtifactGenerator:
    """Runs one generation; started by the artifact service, settled here."""

    def __init__(self, deps: ArtifactDeps) -> None:
        self._deps = deps

    async def run(
        self,
        operation_id: UUID,
        workspace_id: UUID,
        artifact_id: UUID,
        *,
        instructions: str | None,
        cell_keys: Sequence[tuple[str, str]] | None,
        resume: bool = False,
    ) -> None:
        try:
            await self._generate(
                operation_id,
                workspace_id,
                artifact_id,
                instructions=instructions,
                cell_keys=cell_keys,
                resume=resume,
            )
        except asyncio.CancelledError:
            # A CancelOperation already ended the operation; a shutdown did not.
            await self._settle_failure(operation_id, workspace_id, artifact_id, _interrupted())
            raise
        except Exception as exc:  # noqa: BLE001 - any failure settles the operation
            expected = isinstance(exc, ServiceError | GenerationFailed)
            log.warning(
                "artifact generation failed artifact=%s error_type=%s%s",
                artifact_name(workspace_id, artifact_id),
                type(exc).__name__,
                # Where an unexpected failure happened; never its message, which may quote content.
                "" if expected else "\n" + "".join(traceback.format_tb(exc.__traceback__)),
            )
            await self._settle_failure(
                operation_id, workspace_id, artifact_id, failure(exc)
            )
        finally:
            AI_USAGE.flush_soon()

    async def _generate(
        self,
        operation_id: UUID,
        workspace_id: UUID,
        artifact_id: UUID,
        *,
        instructions: str | None,
        cell_keys: Sequence[tuple[str, str]] | None,
        resume: bool,
    ) -> None:
        async with transaction_scope(self._deps.sessions) as session:
            row = await load_artifact(session, workspace_id, artifact_id)
            assert row is not None
            item, artifact = row
            sources = await source_ids(session, artifact_id)
            current = await current_revision(session, artifact_id)
            title, kind, owner = item.item_name, artifact.kind, item.owner_user_id
            # Going on with a quiz: what it was asked for is kept with its unfinished questions.
            draft = QuizDraft.from_json(artifact.quiz_draft) if resume else None
            if draft is not None:
                instructions = draft.instructions
        assert owner is not None
        access = WorkspaceAccess(Principal(owner), workspace_id, self._deps.runtime.authorizer_factory())
        readable = [
            value
            for value in sources
            if await is_visible(access.authorizer, access.principal, ItemRef(workspace_id, value))
        ]
        # A revision keeps the artifact's MIME type (and so its file class).
        mime_type = (
            EVIDENCE_REVIEW_MIME_TYPE
            if kind == "evidence_review"
            else current.mime_type
            if current is not None
            else ARTIFACT_MIME_TYPE
        )
        bench = Workbench(
            self._deps,
            operation_id=operation_id,
            workspace_id=workspace_id,
            artifact_id=artifact_id,
            access=access,
            sources=readable,
            mime_type=mime_type,
        )
        try:
            with ai_usage_scope(
                tenant_id=workspace_id,
                user_id=owner,
                purpose="quiz" if kind == "quiz" else "report",
            ):
                if kind == "evidence_review":
                    data = await self._review(
                        operation_id, workspace_id, artifact_id, bench, instructions, cell_keys
                    )
                    stored = False
                else:
                    previous = (
                        (await self._deps.engine.read_revision(item, current)).decode(
                            "utf-8", errors="replace"
                        )
                        if current is not None and kind in TEXT_KINDS | {"file"}
                        else None
                    )
                    job = Job(
                        kind=kind,
                        title=title,
                        instructions=instructions,
                        previous=previous,
                        source_count=len(sources),
                        draft=draft,
                    )
                    text = await _writer(job)(bench, job)
                    data = text.encode()
                    # A writer that saves as it goes has stored its last text already.
                    stored = text == bench.saved
                    await bench.progress.report(_STORING, stage=True)
        except BaseException:
            # A step left running by a writer that raised or was cancelled has failed.
            bench.progress.abort()
            raise
        # The save ends with the operation: its commit marks the step DONE (or FAILED).
        bench.progress.begin("SAVE")
        await self._complete(
            operation_id, workspace_id, artifact_id, data, mime_type, instructions, stored=stored
        )

    # -- Evidence review -----------------------------------------------------------------------

    async def _review(
        self,
        operation_id: UUID,
        workspace_id: UUID,
        artifact_id: UUID,
        bench: Workbench,
        instructions: str | None,
        cell_keys: Sequence[tuple[str, str]] | None,
    ) -> bytes:
        async with transaction_scope(self._deps.sessions) as session:
            artifact = await session.get(Artifact, artifact_id)
            assert artifact is not None and artifact.evidence_review is not None
            review = dict(artifact.evidence_review)
            pending = [
                (cell.option_key, cell.criterion_key)
                for cell in await cells(session, artifact_id)
                if cell.state == "generating"
                and (cell_keys is None or (cell.option_key, cell.criterion_key) in cell_keys)
            ]
        labels = {
            entry["key"]: entry.get("display_name") or entry["key"]
            for entry in [*review.get("options", []), *review.get("criteria", [])]
        }
        descriptions = {
            entry["key"]: entry.get("description") or ""
            for entry in [*review.get("options", []), *review.get("criteria", [])]
        }
        reads = await _reading(bench, bench.sources)
        if not pending:
            for read in reads:
                read.done()
        writing = bench.progress.begin("WRITE")
        writing.count(0, len(pending))
        for done, (option, criterion) in enumerate(pending, start=1):
            state, summary, citations = await self._cell(
                bench,
                option=f"{labels[option]} {descriptions[option]}".strip(),
                criterion=f"{labels[criterion]} {descriptions[criterion]}".strip(),
                instructions=instructions,
            )
            # The first cell consulted the sources: they are read.
            for read in reads:
                read.done()
            async with transaction_scope(self._deps.sessions) as session:
                cell = await session.get(EvidenceReviewCell, (artifact_id, option, criterion))
                item = await session.get(Item, artifact_id)
                if cell is not None and item is not None:
                    cell.state = state
                    cell.summary = summary
                    cell.citations = [citation.to_json() for citation in citations]
                    await touch(session, item)
                await Operations(session).progress(operation_id, int(90 * done / len(pending)))
            writing.count(done, len(pending))
        writing.done()
        async with transaction_scope(self._deps.sessions) as session:
            artifact = await session.get(Artifact, artifact_id, with_for_update=True)
            assert artifact is not None
            rows = await cells(session, artifact_id)
            findings = [
                (labels[row.option_key], labels[row.criterion_key], row.state, row.summary or "")
                for row in rows
                if row.state in ("supported", "partial")
            ]
            cited = list(
                {
                    target.key: target.to_json()
                    for row in rows
                    if row.state in ("supported", "partial")
                    for target in stored_citations(row.citations)
                }.values()
            )
        lines = [f"Instructions: {instructions}"] if instructions else []
        lines += [
            f"- {option} / {criterion}: {state.upper()} — {summary}"
            for option, criterion, state, summary in findings
        ]
        async with bench.progress.begin("WRITE", "Summary"):
            synthesis = (
                await bench.ask(_SYNTHESIS_SYSTEM, "\n".join(lines))
                if findings
                else "None of the sources address the criteria of this review."
            )
        async with transaction_scope(self._deps.sessions) as session:
            row = await load_artifact(session, workspace_id, artifact_id, for_update=True)
            assert row is not None
            item, artifact = row
            artifact.evidence_review = {
                **dict(artifact.evidence_review or {}),
                "synthesis": synthesis,
                "synthesis_citations": cited,
            }
            await touch(session, item)
            return matrix_object(artifact, await cells(session, artifact_id))

    async def _cell(
        self,
        bench: Workbench,
        *,
        option: str,
        criterion: str,
        instructions: str | None,
    ) -> tuple[str, str | None, list[CitationTarget]]:
        passages = await bench.passages(f"{option} {criterion}")
        if not passages:
            return "not_found", _NOTHING_FOUND, []
        question = f"Option: {option}\nCriterion: {criterion}"
        if instructions:
            question += f"\nInstructions: {instructions}"
        try:
            answer = await bench.ask(
                _CELL_SYSTEM, f"{question}\n\nSource passages:\n{numbered(passages)}"
            )
            state, summary, numbers = _cell_answer(answer)
        except GenerationFailed:
            return "failed", None, []
        cited = list(
            {
                target.key: target
                for target in (passages[n - 1].citation() for n in numbers if 1 <= n <= len(passages))
            }.values()
        )
        if state != "NOT_FOUND" and not cited:
            return "failed", None, []
        return state.lower(), summary, cited

    # -- Settling -------------------------------------------------------------------------------

    async def _complete(
        self,
        operation_id: UUID,
        workspace_id: UUID,
        artifact_id: UUID,
        data: bytes,
        mime_type: str,
        instructions: str | None,
        *,
        stored: bool = False,
    ) -> None:
        """Store ``data`` as the new revision (unless it is ``stored`` already) and
        complete the operation, in one transaction."""
        engine = self._deps.engine
        if len(data) > engine.max_content_bytes:
            raise Unavailable("The generated artifact exceeds the size limit.")
        content_id = None if stored else await engine.put_content(workspace_id, data, mime_type)
        try:
            async with transaction_scope(self._deps.sessions) as session:
                row = await load_artifact(session, workspace_id, artifact_id, for_update=True)
                assert row is not None
                item, artifact = row
                if content_id is not None:
                    await add_revision(
                        session,
                        item,
                        content_id=content_id,
                        mime_type=mime_type,
                        size_bytes=len(data),
                        author="assistant",
                        creator_id=None,
                        summary=(instructions or "Generated by the assistant.")[:500],
                        outline=work_outline(artifact.kind, data),
                    )
                else:
                    await touch(session, item)
                draft = left_over(QuizDraft.from_json(artifact.quiz_draft))
                artifact.quiz_draft = draft.to_json() if draft is not None else None
                await Operations(session).complete(
                    operation_id, result_name=artifact_name(workspace_id, artifact_id)
                )
        except FailedPrecondition:
            # Cancelled while the answer was being stored: nothing was written.
            await self._settle_failure(operation_id, workspace_id, artifact_id, None)
            return
        # The finished generation is the artifact's complete revision: its My-files copy follows now.
        self._deps.engine.copy_soon(workspace_id, artifact_id, settled=True)

    async def _settle_failure(
        self,
        operation_id: UUID,
        workspace_id: UUID,
        artifact_id: UUID,
        error: ServiceError | None,
    ) -> None:
        """Restore the artifact and fail the operation; never raises (the task is ending)."""
        try:
            async with transaction_scope(self._deps.sessions) as session:
                await restore_unfinished(session, workspace_id, artifact_id)
                if error is not None:
                    with suppress(FailedPrecondition):  # already finished: cancelled
                        await Operations(session).fail(operation_id, error)
        except Exception:
            log.exception(
                "could not settle the failed operation %s", operation_name(operation_id)
            )


async def restore_unfinished(session: AsyncSession, workspace_id: UUID, artifact_id: UUID) -> None:
    """After generation stopped: every cell still GENERATING becomes FAILED, and a quiz's
    draft waits to be gone on with. The artifact's own state follows from its finished
    operation and its revisions."""
    row = await load_artifact(session, workspace_id, artifact_id, for_update=True)
    if row is None:
        return
    item, artifact = row
    unfinished = [cell for cell in await cells(session, artifact_id) if cell.state == "generating"]
    for cell in unfinished:
        cell.state = "failed"
    before = QuizDraft.from_json(artifact.quiz_draft)
    draft = stopped(before, published=item.current_revision_id is not None)
    if draft != before:
        artifact.quiz_draft = draft.to_json() if draft is not None else None
    if unfinished or draft != before:
        await touch(session, item)


def failure(exc: Exception) -> ServiceError:
    """What the operation says about ``exc``."""
    if isinstance(exc, ServiceError):
        return exc
    if refusal_reason(exc) is not None:
        return Unavailable(
            "The AI service cannot write now: its own limit or key refuses requests.",
            reason="AI_PROVIDER_LIMIT_REACHED",
        )
    return Unavailable("The assistant could not generate the artifact; try again.")


def _interrupted() -> Unavailable:
    return Unavailable("The server stopped before the artifact was finished; try again.")


def _cell_answer(text: str) -> tuple[str, str | None, list[int]]:
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if match is None:
        raise GenerationFailed("the cell answer is not JSON")
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError as exc:
        raise GenerationFailed("the cell answer is not JSON") from exc
    state = str(data.get("state", "")).upper()
    if state not in _CELL_STATES:
        raise GenerationFailed(f"unknown cell state {state!r}")
    summary = data.get("summary")
    numbers = [value for value in data.get("citations") or [] if isinstance(value, int)]
    return state, summary if isinstance(summary, str) and summary.strip() else None, numbers


__all__ = ["MAX_PASSAGES", "ArtifactGenerator", "GenerationFailed", "failure", "restore_unfinished"]
