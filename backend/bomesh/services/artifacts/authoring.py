"""What every assistant-written artifact shares: its request, its material, the model and its saves.

A generation is one pipeline whatever it writes — read the request, read the
material the owner can read now, ask the configured agent model, check the
answer, store it. The steps that do not depend on what is written live here,
once: the request lines of ``generationInstructions`` (:func:`request_lines`),
the :class:`Material` it is written from (passages of the sources or of the
library, the full text of a source, one model call), the :class:`Workbench` a
generation adds to it (progress, a save while the work goes on) and the reading
of a model's JSON answer. A writer (the quiz's,
the report's, the plain text's) only adds what is its own: its prompt, its
validation and its canonical text.
"""

from __future__ import annotations

import logging
import re
import time
from collections.abc import AsyncGenerator, Awaitable, Callable, Collection, Iterable, Sequence
from contextlib import aclosing
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from types import TracebackType
from typing import Any
from uuid import UUID

from sqlalchemy import select

from bomesh.agent.protocol import (
    InputText,
    MessageItem,
    Prompt,
    Reasoning,
    ReasoningEffort,
    ResponseOutputTextDeltaEvent,
)
from bomesh.agent.reducer import ResponseReducer
from bomesh.agent.transports import response_stream
from bomesh.db.engine import SessionFactory, transaction_scope
from bomesh.db.models import Artifact, Item, ItemRevision, Tenant, User
from bomesh.document_structure import CitationTarget, ContentNode
from bomesh.errors import FailedPrecondition, Unavailable
from bomesh.iam.authorizer import ItemRef, WorkspaceAccess
from bomesh.iam.visibility import is_visible
from bomesh.knowledge import Evidence
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.services import DocumentProcessingError
from bomesh.services.artifacts.answers import json_value
from bomesh.services.artifacts.artifact_store import add_revision, add_sources, load_artifact, touch
from bomesh.services.artifacts.outline import work_outline
from bomesh.services.artifacts.quiz_draft import QuizDraft
from bomesh.services.artifacts.support import ArtifactDeps
from bomesh.services.kernel.operations import (
    OperationStep,
    Operations,
    StepCount,
    StepKind,
    StepState,
)
from bomesh.services.knowledge_items.indexing import RevisionChunks
from bomesh.services.knowledge_items.item_store import ItemService
from bomesh.services.knowledge_items.names import item_name
from bomesh.services.knowledge_items.search import retrieve_passages
from bomesh.services.knowledge_items.structure_store import StructureUnavailable

log = logging.getLogger(__name__)

#: Passages a prompt may carry.
MAX_PASSAGES = 8
#: Passages of a document's beginning read from the search index.
_OPENING_CHUNKS = 6
#: Characters of one passage a prompt carries unless the writer sends it whole.
PASSAGE_CHARACTERS = 1_500
#: The least time between two progress writes of one generation (stage boundaries excepted).
PROGRESS_INTERVAL = 1.0

_REQUEST_LINE = re.compile(r"^\s*([A-Za-z]+)\s*:\s*(.*?)\s*$")


class GenerationFailed(Exception):
    """The model did not produce a usable answer."""


# -- The request --------------------------------------------------------------------------------


def request_lines(instructions: str | None, keys: Collection[str]) -> tuple[dict[str, str], str]:
    """The ``Key: value`` lines of ``instructions`` a writer reads, and the person's own words.

    ``keys`` are lower case; a key is matched whatever its case and its first
    line wins. Every other line is returned as it was written: the topic, the
    description, the lecturer's requirements.
    """
    found: dict[str, str] = {}
    rest: list[str] = []
    for line in (instructions or "").splitlines():
        match = _REQUEST_LINE.match(line)
        key = match.group(1).casefold() if match else ""
        if match and key in keys:
            found.setdefault(key, match.group(2))
        else:
            rest.append(line)
    return found, "\n".join(rest).strip()


# -- Material -----------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Passage:
    evidence: Evidence

    def citation(self) -> CitationTarget:
        return self.evidence.target


def numbered(
    passages: Sequence[Passage], *, limit: int | None = PASSAGE_CHARACTERS, mark: str = ""
) -> str:
    """The passages as the model reads them, each cut at ``limit`` characters (``None``: whole)
    and numbered ``[1]``, or ``[p1]`` with ``mark`` ``p``."""
    return "\n\n".join(
        f"[{mark}{number}] {passage.evidence.title}"
        + "".join(f" ({part})" for part in _whereabouts(passage.evidence.target))
        + f"\n{passage.evidence.content[:limit]}"
        for number, passage in enumerate(passages, start=1)
    )


def _whereabouts(target: CitationTarget) -> list[str]:
    """Where the passage is in its document, as a reader would say it."""
    parts = [target.location] if target.location else []
    if target.page is not None:
        parts.append(f"page {target.page}")
    return parts


# -- Progress -----------------------------------------------------------------------------------


class Progress:
    """The ``progressPercent`` of one generation, and the steps of its work.

    The percent only rises (``api_design.md`` "Artifact"). Each write is its own
    transaction, as a review cell's is, so a poll sees it while the work goes on.
    Within a stage writes come at most once per ``PROGRESS_INTERVAL`` (a streamed
    answer must not write per token); a stage boundary is written at once.

    Steps (:meth:`begin`) are what WatchOperation shows: in memory, at once, never
    stored. A writer begins one at the real point of its work — reading a source,
    searching the library, writing a chapter — and ends it DONE or FAILED; one it
    leaves running when it raises is FAILED by :meth:`abort`.
    """

    def __init__(self, sessions: SessionFactory, operation_id: UUID) -> None:
        self._sessions = sessions
        self._operation_id = operation_id
        self._percent = 0
        self._written_at = float("-inf")
        self._steps = 0
        self._running: dict[str, Step] = {}

    def due(self) -> bool:
        """Whether a write within a stage may happen now; its value is computed only then."""
        return time.monotonic() - self._written_at >= PROGRESS_INTERVAL

    async def report(self, percent: int, *, stage: bool = False) -> None:
        """Write ``percent`` when it is higher than the last write and due (a ``stage``
        boundary is always due)."""
        if percent <= self._percent or not (stage or self.due()):
            return
        async with transaction_scope(self._sessions) as session:
            await Operations(session).progress(self._operation_id, percent)
        self._percent = percent
        self._written_at = time.monotonic()

    async def within(self, low: int, high: int, done: int, total: int) -> None:
        """``done`` of ``total`` steps of the band ``low``–``high``; never reaches ``high``
        before the last step, which the next stage boundary writes."""
        if total <= 0 or not self.due():
            return
        await self.report(min(high - 1, low + (high - low) * min(done, total) // total))

    def begin(
        self, kind: StepKind, subject: str | None = None, items: Iterable[str] = ()
    ) -> Step:
        """Start a step of ``kind`` about ``subject`` (the document, chapter, question or
        query), over the resource names ``items`` (documents read or found)."""
        self._steps += 1
        step = Step(
            self,
            OperationStep(
                id=str(self._steps),
                kind=kind,
                state="RUNNING",
                start_time=datetime.now(UTC),
                subject=subject,
                items=tuple(items),
            ),
        )
        self._running[step.current.id] = step
        step._publish()
        return step

    def abort(self) -> None:
        """Every step still running has failed: the writer raised or was cancelled."""
        for step in list(self._running.values()):
            step.fail()


class Step:
    """One running step; also an async context manager that ends it DONE, or FAILED on an exception."""

    __slots__ = ("_progress", "current")

    def __init__(self, progress: Progress, current: OperationStep) -> None:
        self._progress = progress
        self.current = current

    def count(self, done: int, total: int) -> None:
        """How far the step is: ``done`` of ``total`` (published when it changes)."""
        count = StepCount(done, total)
        if self.current.state == "RUNNING" and count != self.current.count:
            self._set(count=count)

    def done(self, *, items: Iterable[str] | None = None) -> None:
        """End the step DONE; ``items`` replaces what it read or found (a search's adopted
        documents, known at the end). Ending an ended step only updates its items."""
        self._end("DONE", items)

    def fail(self) -> None:
        self._end("FAILED", None)

    def _end(self, state: StepState, items: Iterable[str] | None) -> None:
        changes: dict[str, Any] = {}
        if items is not None:
            changes["items"] = tuple(items)
        if self.current.state == "RUNNING":
            changes.update(state=state, end_time=datetime.now(UTC))
            self._progress._running.pop(self.current.id, None)
        if changes:
            self._set(**changes)

    def _set(self, **changes: Any) -> None:
        self.current = replace(self.current, **changes)
        self._publish()

    def _publish(self) -> None:
        Operations.step(self._progress._operation_id, self.current)

    async def __aenter__(self) -> Step:
        return self

    async def __aexit__(
        self, exc_type: type[BaseException] | None, exc: BaseException | None, tb: TracebackType | None
    ) -> None:
        if exc_type is None:
            self.done()
        else:
            self.fail()


# -- The workbench ------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Job:
    """What one generation was asked: the artifact as it is and the request."""

    kind: str
    title: str
    instructions: str | None
    #: The current revision's text when the artifact is being revised.
    previous: str | None
    #: How many sources the artifact was given (readable now or not).
    source_count: int
    #: The unfinished questions this job goes on from (``Write: empty`` of a QUIZ).
    draft: QuizDraft | None = None

    @property
    def has_sources(self) -> bool:
        return self.source_count > 0


class Material:
    """What the assistant writes from: the owner's access, the readable sources and the model.

    Everything is read with the owner's permissions as they are now; ``sources``
    holds only the documents the owner can still read. Nothing is stored here.
    ``effort`` is the ``reasoning.effort`` of its model calls (``None`` omits it).
    """

    def __init__(
        self,
        deps: ArtifactDeps,
        *,
        workspace_id: UUID,
        access: WorkspaceAccess,
        sources: Sequence[UUID],
        effort: ReasoningEffort | None = None,
    ) -> None:
        self._deps = deps
        self._effort = effort
        self.workspace_id = workspace_id
        self.access = access
        self.sources = tuple(sources)

    # -- Material ---------------------------------------------------------------------------

    async def passages(
        self,
        query: str | Sequence[str],
        *,
        sources: Sequence[UUID] | None = None,
        limit: int = MAX_PASSAGES,
    ) -> list[Passage]:
        """Passages of ``sources`` (default: the artifact's readable ones) for ``query``
        (one, or several searched together), best first."""
        wanted = self.sources if sources is None else tuple(sources)
        if not wanted:
            return []
        found = await retrieve_passages(
            self._deps.runtime.knowledge_retriever(),
            self.access,
            [query] if isinstance(query, str) else query,
            (),
            limit=limit,
            documents=wanted,
        )
        return [Passage(evidence) for evidence in found]

    async def library(self, queries: Sequence[str], *, limit: int = MAX_PASSAGES) -> list[Passage]:
        """Passages for ``queries`` from every collection the owner can read: the material
        of a request that names a topic and no document."""
        found = await retrieve_passages(
            self._deps.runtime.knowledge_retriever(),
            self.access,
            [query for query in queries if query.strip()][:3],
            None,
            limit=limit,
        )
        return [Passage(evidence) for evidence in found][:limit]

    async def full_text(self, source: UUID) -> list[Evidence]:
        """A readable source's current revision as passages in reading order, each
        with the target a citation of it stores; ``[]`` when it has no readable
        text. Indexed or not: the revision's Structured Document is read, or parsed
        once; nothing is converted (no PDF representation is made, so a legacy
        format not converted yet has no text and a Word file's passages may carry
        no boxes)."""
        item, revision, read = await self._read(source)
        if item is None or revision is None or read is None:
            return []
        version = read.structure.ref.fingerprint
        return [
            Evidence(
                id=chunk.id,
                item_id=chunk.item_id,
                chunk_id=chunk.id,
                title=item.item_name,
                content=chunk.chunk_text,
                target=CitationTarget(
                    item_id=item.id,
                    revision_number=revision.revision_number,
                    structure_version=version,
                    refs=chunk.refs,
                    quote=chunk.quote,
                    location=chunk.location,
                    highlights=chunk.highlights,
                ),
            )
            for chunk in read.chunks
        ]

    async def indexed_opening(self, source: UUID) -> str:
        """The beginning of a document as the search index holds it, ``""`` when it is not
        indexed: for a document a search just found, without reading it whole."""
        chunks = await self._deps.runtime.item_index().get_item_chunks(
            tenant_id=str(self.workspace_id), chunks={str(source): range(_OPENING_CHUNKS)}
        )
        return "\n".join(chunk.chunk_text for chunk in chunks)

    async def reading_flow(self, source: UUID) -> tuple[str, tuple[ContentNode, ...]]:
        """A readable source's name and its blocks in reading order (headings, paragraphs,
        lists, tables…): how the author's own unfinished text is taken over. ``()`` when
        it has no readable text."""
        item, _, read = await self._read(source)
        if item is None or read is None:
            return item.item_name if item is not None else "", ()
        try:
            view = await self._deps.runtime.structure_store().view(read.structure.ref)
        except StructureUnavailable as exc:
            log.info("source has no readable text item=%s reason=%s", source, exc)
            return item.item_name, ()
        return item.item_name, view.window(start=0, size=max(view.total, 1)).nodes

    async def _read(
        self, source: UUID
    ) -> tuple[Item | None, ItemRevision | None, RevisionChunks | None]:
        """The document ``source``, its current revision and that revision's chunks; no
        chunks when it has no readable text.

        Scanned pages and pictures are read by a model. While that model cannot be
        reached the document's text is unknown — which is not "no text": the run
        stops with that reason rather than write without the document.
        """
        async with transaction_scope(self._deps.sessions) as session:
            item = await session.scalar(
                select(Item).where(Item.id == source, Item.tenant_id == self.workspace_id)
            )
            revision = await ItemService(session).current_revision(source)
        if item is None or item.item_kind != "document" or revision is None:
            return None, None, None
        try:
            read = await self._deps.runtime.ingestion_service().revision_chunks(
                item, revision, convert=False
            )
        except DocumentProcessingError as exc:
            log.info("source has no readable text item=%s reason=%s", source, exc)
            return item, revision, None
        except ProviderUnavailableError as exc:
            # A fixed sentence: clients translate it by its wording.
            raise FailedPrecondition(
                "A scanned source cannot be read right now: the service that reads text in "
                "pictures is not available. Try again later, or use a document whose text "
                "can be selected."
            ) from exc
        return item, revision, read

    async def identity(self) -> tuple[str, str]:
        """The workspace's name and the owner's name: all a writer knows about who writes."""
        async with transaction_scope(self._deps.sessions) as session:
            workspace = await session.get(Tenant, self.workspace_id)
            owner = await session.get(User, self.access.user_id)
        return (
            workspace.tenant_name if workspace is not None else "",
            (owner.user_name or "") if owner is not None else "",
        )

    async def source_titles(self, sources: Sequence[UUID]) -> dict[UUID, str]:
        """The name of each document of ``sources``, in one query: what a READ step is about."""
        if not sources:
            return {}
        async with transaction_scope(self._deps.sessions) as session:
            rows = await session.execute(
                select(Item.id, Item.item_name).where(
                    Item.id.in_(sources), Item.tenant_id == self.workspace_id
                )
            )
        return {row[0]: row[1] for row in rows}

    def resource_name(self, source: UUID) -> str:
        """The resource name of a source document (``items`` of a step)."""
        return item_name(self.workspace_id, source)

    def skill_file(self, skill_name: str, path: str) -> str:
        """A file of a built-in skill: the rules of a kind of writing are kept only there."""
        return (self.skill_root(skill_name) / path).read_text(encoding="utf-8").strip()

    def skill_root(self, skill_name: str) -> Any:
        skill = self._deps.runtime.skills().get(skill_name)
        if skill is None:
            raise RuntimeError(f"the built-in {skill_name} skill is missing")
        return skill.meta.root

    # -- The model --------------------------------------------------------------------------

    async def ask(
        self,
        instructions: str,
        text: str,
        *,
        on_text: Callable[[str], Awaitable[None]] | None = None,
    ) -> str:
        """One request to the configured agent model; its whole output text.

        ``on_text`` is awaited with the output text so far after each streamed
        delta, so the caller can report how far the answer has got."""
        written = ""
        async with aclosing(self.stream(instructions, text)) as deltas:
            async for delta in deltas:
                written += delta
                if on_text is not None:
                    await on_text(written)
        if not written.strip():
            raise GenerationFailed("the model returned no answer")
        return written.strip()

    async def stream(self, instructions: str, text: str) -> AsyncGenerator[str, None]:
        """One request to the configured agent model: its output text as it is written.

        An answer the provider does not complete raises :class:`GenerationFailed`
        after its last delta. Closing the generator, or cancelling the task that
        reads it, ends the request."""
        stream = response_stream(self._deps.runtime.agent_transport())
        prompt = Prompt(
            input=(MessageItem(role="user", content=(InputText(text=text),)),),
            model=stream.model,
            instructions=instructions,
            reasoning=Reasoning(effort=self._effort) if self._effort is not None else None,
        )
        reducer = ResponseReducer()
        async for event in stream.stream(prompt):
            reducer.apply(event)
            if isinstance(event, ResponseOutputTextDeltaEvent) and event.delta:
                yield event.delta
        response = reducer.response
        if response is None or response.status != "completed":
            raise GenerationFailed("the model returned no answer")

    async def ask_json(self, instructions: str, text: str, *, attempts: int = 2) -> Any:
        """:meth:`ask` for an answer that must be JSON; asked again when it is not."""
        for _ in range(attempts):
            try:
                value = json_value(await self.ask(instructions, text))
            except GenerationFailed:
                value = None
            if value is not None:
                return value
        raise GenerationFailed("the model's answer is not JSON")


class Workbench(Material):
    """Where a generation works: its material, its operation's progress and its saves."""

    def __init__(
        self,
        deps: ArtifactDeps,
        *,
        operation_id: UUID,
        workspace_id: UUID,
        artifact_id: UUID,
        access: WorkspaceAccess,
        sources: Sequence[UUID],
        mime_type: str,
    ) -> None:
        super().__init__(deps, workspace_id=workspace_id, access=access, sources=sources)
        self._artifact_id = artifact_id
        self._mime_type = mime_type
        self.progress = Progress(deps.sessions, operation_id)
        #: The text of the last :meth:`save`; the generator does not store it twice.
        self.saved: str | None = None

    # -- Saves ------------------------------------------------------------------------------

    async def save(self, text: str, summary: str) -> None:
        """Store ``text`` as an assistant revision while the work goes on.

        A long piece of writing saves each finished part, so the reader sees it
        and a failure later keeps it. The operation stays unfinished: the
        artifact is still GENERATING and nothing else writes it meanwhile.
        """
        if text == self.saved:
            return
        engine = self._deps.engine
        data = text.encode()
        if len(data) > engine.max_content_bytes:
            raise Unavailable("The generated artifact exceeds the size limit.")
        content_id = await engine.put_content(self.workspace_id, data, self._mime_type)
        async with transaction_scope(self._deps.sessions) as session:
            row = await load_artifact(session, self.workspace_id, self._artifact_id, for_update=True)
            assert row is not None
            item, artifact = row
            await add_revision(
                session,
                item,
                content_id=content_id,
                mime_type=self._mime_type,
                size_bytes=len(data),
                author="assistant",
                creator_id=None,
                summary=summary[:500],
                outline=work_outline(artifact.kind, data),
            )
        self.saved = text

    async def change_artifact(self, change: Callable[[Artifact], bool]) -> None:
        """Apply ``change`` to the artifact's row under its lock; ``False`` from it stores nothing.

        What the work keeps beside its revisions while it goes on (a quiz's
        draft): the owner's changes take the same lock, so neither is lost."""
        async with transaction_scope(self._deps.sessions) as session:
            row = await load_artifact(session, self.workspace_id, self._artifact_id, for_update=True)
            assert row is not None
            item, artifact = row
            if change(artifact):
                await touch(session, item)

    async def readable(self, items: Collection[UUID]) -> set[UUID]:
        """Those of ``items`` the owner can read now."""
        return {
            value
            for value in items
            if await is_visible(
                self.access.authorizer, self.access.principal, ItemRef(self.workspace_id, value)
            )
        }

    async def adopt(self, items: Sequence[UUID]) -> None:
        """Record library documents the writing rests on as sources of the artifact.

        A request by topic alone has no document; what the writer then takes
        from the library (found with the owner's permissions) must be a source
        like any other, so a reader who cannot open it has the text withheld.
        """
        fresh = [item for item in dict.fromkeys(items) if item not in self.sources]
        if not fresh:
            return
        async with transaction_scope(self._deps.sessions) as session:
            row = await load_artifact(session, self.workspace_id, self._artifact_id, for_update=True)
            assert row is not None
            item, artifact = row
            await add_sources(session, artifact, fresh)
            await touch(session, item)
        self.sources = (*self.sources, *fresh)


__all__ = [
    "MAX_PASSAGES",
    "PASSAGE_CHARACTERS",
    "PROGRESS_INTERVAL",
    "GenerationFailed",
    "Job",
    "Material",
    "Passage",
    "Progress",
    "Step",
    "Workbench",
    "json_value",
    "numbered",
    "request_lines",
]
