"""Shared parts of the artifact services: dependencies, access, per-reader records, audience.

Access (``api_design.md`` §7): the owner may do everything; while the
audience is SPACE, live members of the artifact's space may also read it (Get,
List, Export). Anyone else gets NOT_FOUND (the workspace permission was
already checked), a space reader calling an owner-only method PERMISSION_DENIED.
Readability of sources and citations is re-checked on every read.
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh import etag as etags
from bomesh.db.engine import SessionFactory, transaction_scope
from bomesh.db.models import Artifact, EvidenceReviewCell, Item, ItemRevision
from bomesh.document_structure import CitationTarget
from bomesh.errors import FailedPrecondition, NotFound, PermissionDenied
from bomesh.iam.authorizer import ItemRef
from bomesh.iam.visibility import visible_to
from bomesh.services.artifacts.artifact_store import (
    ArtifactService,
    artifact_mime_type,
    artifact_name,
    artifact_states,
    cells_of,
    current_outlines,
    current_revision_numbers,
    load_artifact,
    matrix_keys,
    source_ids,
    source_ids_of,
)
from bomesh.services.artifacts.outline import outline_record
from bomesh.services.artifacts.records import (
    ArtifactRecord,
    CellRecord,
    EvidenceReviewRecord,
    ReviewEntry,
    SnapshotRecord,
)
from bomesh.services.artifacts.templates import ArtifactTemplate
from bomesh.services.collaboration.membership import (
    is_space_member,
    space_codes,
    space_id_for_code,
    space_member_ids,
)
from bomesh.services.conversations.citations import citation_record, unreadable_items
from bomesh.services.conversations.references import conversation_codes
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.retention import is_purged, purge_time
from bomesh.services.artifacts.quiz_draft import DraftQuestion, QuizDraft
from bomesh.services.kernel.workspaces import WorkspaceResolver
from bomesh.services.knowledge_items.item_store import artifact_copy_id
from bomesh.services.knowledge_items.summary import ItemSummary, get_item_summaries
from bomesh.services.workspaces.members import active_member_ids

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime

AUDIENCE_CANNOT_READ_SOURCES = "AUDIENCE_CANNOT_READ_SOURCES"
UNAVAILABLE_TEXT = "[Unavailable: this part cites sources you cannot open now.]"
TEXT_KINDS = frozenset({"draft", "study_guide", "quiz"})


@dataclass(frozen=True, slots=True)
class ArtifactDeps:
    runtime: AppRuntime
    sessions: SessionFactory
    engine: ArtifactService
    workspaces: WorkspaceResolver
    request_hash_secret: bytes
    #: The report and quiz templates the skills ship, read once per process.
    templates: tuple[ArtifactTemplate, ...]

    @classmethod
    def from_runtime(cls, runtime: AppRuntime) -> ArtifactDeps:
        sessions = runtime.sessions()
        return cls(
            runtime=runtime,
            sessions=sessions,
            engine=runtime.artifact_service(),
            workspaces=WorkspaceResolver(),
            request_hash_secret=runtime.request_hash_secret(),
            templates=runtime.artifact_templates(),
        )


def revision_name(workspace_id: UUID, artifact_id: UUID, number: int) -> str:
    return f"{artifact_name(workspace_id, artifact_id)}/revisions/{number}"


def etag_of(workspace_id: UUID, item: Item) -> str:
    """The artifact etag: its Item's ``updated_at``, which every artifact change moves."""
    return etags.compute(artifact_name(workspace_id, item.id), item.updated_at)


def is_text(artifact: Artifact, item: Item) -> bool:
    """Text kinds, and FILE artifacts whose content is text."""
    return artifact.kind in TEXT_KINDS or (
        artifact.kind == "file" and artifact_mime_type(item, artifact).startswith("text/")
    )


# -- Access ------------------------------------------------------------------------------


async def open_artifact(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    artifact_id: UUID,
    permission: str,
    *,
    owner_only: bool,
    for_update: bool = False,
) -> tuple[Item, Artifact]:
    """The artifact if the caller may use it with ``permission`` (see the module docstring)."""
    name = artifact_name(workspace_id, artifact_id)
    row = await load_artifact(session, workspace_id, artifact_id, for_update=for_update)
    if row is None or is_purged(row[0].deleted_at):
        raise NotFound(f"Resource '{name}' was not found.")
    item, artifact = row
    if item.owner_user_id == ctx.user_id:
        return item, artifact
    if not await is_space_reader(session, ctx, workspace_id, item, artifact):
        raise NotFound(f"Resource '{name}' was not found.")
    if owner_only:
        raise PermissionDenied(
            f"Permission '{permission}' denied on resource '{name}' (or it might not exist)."
        )
    return item, artifact


async def is_space_reader(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, item: Item, artifact: Artifact
) -> bool:
    return (
        artifact.audience == "space"
        and artifact.space_id is not None
        and item.deleted_at is None
        and await is_space_member(session, workspace_id, artifact.space_id, ctx.user_id)
    )


async def require_state(
    session: AsyncSession, item: Item, *, allowed: Iterable[str], action: str
) -> None:
    state = (await artifact_states(session, (item.id,)))[item.id]
    if state not in allowed:
        raise FailedPrecondition(f"An artifact in state {state} cannot be {action}.")


def require_etag(workspace_id: UUID, item: Item, expected: str | None) -> None:
    etags.check(expected, etag_of(workspace_id, item))


# -- Spaces and audience -------------------------------------------------------------------


async def member_space(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, code: str, *, permission: str
) -> UUID:
    """The live space ``code`` the caller is a member of; PERMISSION_DENIED otherwise."""
    space_id = await space_id_for_code(session, workspace_id, code)
    if space_id is None or not await is_space_member(session, workspace_id, space_id, ctx.user_id):
        raise PermissionDenied(
            f"Permission '{permission}' denied on resource "
            f"'workspaces/{workspace_id}/spaces/{code}' (or it might not exist)."
        )
    return space_id


def _audience_cannot_read() -> FailedPrecondition:
    return FailedPrecondition(
        "Some members of the audience cannot read every source of this artifact.",
        reason=AUDIENCE_CANNOT_READ_SOURCES,
    )


async def require_space_reads(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    space_id: UUID,
    sources: Sequence[UUID],
) -> None:
    """AUDIENCE_CANNOT_READ_SOURCES unless every member of the space can read every source now."""
    if sources and await unreadable_items(
        ctx.authorizer, workspace_id, await space_member_ids(session, workspace_id, space_id), sources
    ):
        raise _audience_cannot_read()


async def require_collection_reads(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    collection_id: UUID,
    sources: Sequence[UUID],
) -> None:
    """AUDIENCE_CANNOT_READ_SOURCES unless every ACTIVE member who reads the live
    collection ``collection_id`` can read every source now.

    Readers of the collection and their reads of the sources come from one
    set-based computation (:func:`visible_to`), constant in the member count.
    """
    if not sources:
        return
    destination = ItemRef(workspace_id, collection_id)
    refs = [ItemRef(workspace_id, source) for source in sources]
    visible = await visible_to(
        ctx.authorizer, await active_member_ids(session, workspace_id), [destination, *refs]
    )
    if any(not visible[destination] <= visible[ref] for ref in refs):
        raise _audience_cannot_read()


# -- Per-reader records ------------------------------------------------------------------------


def review_entries(value: Any) -> tuple[ReviewEntry, ...]:
    return tuple(
        ReviewEntry(
            key=str(entry["key"]),
            display_name=entry.get("display_name"),
            description=entry.get("description"),
        )
        for entry in (value or [])
    )


def review_json(entries: Iterable[ReviewEntry]) -> list[dict[str, Any]]:
    return [
        {"key": entry.key, "display_name": entry.display_name, "description": entry.description}
        for entry in entries
    ]


def stored_citations(value: Any) -> tuple[CitationTarget, ...]:
    """The readable targets of a JSON copy (``CitationTarget.to_json`` entries)."""
    targets = (CitationTarget.from_json(entry) for entry in (value or []))
    return tuple(target for target in targets if target is not None)


async def render_review(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    review: dict[str, Any],
    stored_cells: Sequence[tuple[str, str, str, str | None, tuple[CitationTarget, ...]]] | None,
) -> EvidenceReviewRecord:
    """The matrix for the caller: cells and the synthesis citing what they cannot read are withheld."""
    readable = (
        await get_item_summaries(
            session, ctx.authorizer, ctx.principal, workspace_id, _review_citations(review, stored_cells)
        )
        if stored_cells is not None
        else {}
    )
    return _review_record(workspace_id, review, stored_cells, readable)


def _review_citations(
    review: dict[str, Any],
    stored_cells: Sequence[tuple[str, str, str, str | None, tuple[CitationTarget, ...]]],
) -> list[UUID]:
    """Every item the cells and the synthesis cite."""
    return [
        *(c.item_id for *_, citations in stored_cells for c in citations),
        *(c.item_id for c in stored_citations(review.get("synthesis_citations"))),
    ]


def _review_record(
    workspace_id: UUID,
    review: dict[str, Any],
    stored_cells: Sequence[tuple[str, str, str, str | None, tuple[CitationTarget, ...]]] | None,
    readable: Mapping[UUID, ItemSummary],
) -> EvidenceReviewRecord:
    """:func:`render_review` given ``readable``: the caller's ``get_item_summaries``
    over (at least) :func:`_review_citations`."""
    options, criteria = review_entries(review.get("options")), review_entries(review.get("criteria"))
    if stored_cells is None:
        return EvidenceReviewRecord(options, criteria, None, None, None)
    synthesis_citations = stored_citations(review.get("synthesis_citations"))
    rendered: list[CellRecord] = []
    for option, criterion, state, summary, citations in stored_cells:
        if any(c.item_id not in readable for c in citations):
            rendered.append(CellRecord(option=option, criterion=criterion, available=False))
            continue
        rendered.append(
            CellRecord(
                option=option,
                criterion=criterion,
                available=True,
                state=state.upper(),
                summary=summary,
                citations=tuple(citation_record(workspace_id, c, readable) for c in citations),
            )
        )
    synthesis = review.get("synthesis")
    synthesis_available = all(c.item_id in readable for c in synthesis_citations)
    return EvidenceReviewRecord(
        options=options,
        criteria=criteria,
        cells=tuple(rendered),
        synthesis=synthesis if synthesis_available else None,
        synthesis_available=synthesis_available if synthesis is not None else None,
    )


def cell_rows(
    artifact: Artifact, rows: Sequence[EvidenceReviewCell]
) -> list[tuple[str, str, str, str | None, tuple[CitationTarget, ...]]]:
    """Cells in matrix order (options first)."""
    by_key = {(row.option_key, row.criterion_key): row for row in rows}
    return [
        (
            option,
            criterion,
            by_key[(option, criterion)].state,
            by_key[(option, criterion)].summary,
            stored_citations(by_key[(option, criterion)].citations),
        )
        for option, criterion in matrix_keys(artifact)
        if (option, criterion) in by_key
    ]


async def readable_sources(
    session: AsyncSession, ctx: RequestContext, workspace_id: UUID, artifact: Artifact
) -> tuple[list[ItemSummary], int]:
    """The sources the caller can read now, and how many are withheld."""
    sources = await source_ids(session, artifact.item_id)
    readable = await get_item_summaries(session, ctx.authorizer, ctx.principal, workspace_id, sources)
    return [readable[value] for value in sources if value in readable], len(sources) - len(
        [value for value in sources if value in readable]
    )


async def artifact_record(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    item: Item,
    artifact: Artifact,
    *,
    full: bool = True,
) -> ArtifactRecord:
    """The Artifact as the caller may see it now."""
    return (await artifact_records(session, ctx, workspace_id, [(item, artifact)], full=full))[0]


async def artifact_records(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    rows: Sequence[tuple[Item, Artifact]],
    *,
    full: bool = True,
) -> list[ArtifactRecord]:
    """:func:`artifact_record` of each row, in a number of queries constant in ``rows``."""
    ids = [item.id for item, _ in rows]
    sources = await source_ids_of(session, ids)
    stored = (
        await cells_of(
            session, [a.item_id for _, a in rows if a.evidence_review is not None]
        )
        if full
        else {}
    )
    matrices = {
        artifact.item_id: cell_rows(artifact, stored[artifact.item_id])
        for _, artifact in rows
        if artifact.item_id in stored
    }
    drafts = {
        item.id: draft
        for item, artifact in rows
        if full
        and item.owner_user_id == ctx.user_id
        and (draft := QuizDraft.from_json(artifact.quiz_draft)) is not None
    }
    readable = await get_item_summaries(
        session,
        ctx.authorizer,
        ctx.principal,
        workspace_id,
        [
            *(value for values in sources.values() for value in values),
            *(value for draft in drafts.values() for value in _draft_sources(draft)),
            *(
                value
                for _, artifact in rows
                if artifact.item_id in matrices
                for value in _review_citations(artifact.evidence_review or {}, matrices[artifact.item_id])
            ),
        ],
    )
    revisions = await current_revision_numbers(session, ids)
    outlines = await current_outlines(session, ids)
    states = await artifact_states(session, ids)
    spaces = await space_codes(session, (a.space_id for _, a in rows if a.space_id))
    conversations = await conversation_codes(
        session, (a.conversation_id for _, a in rows if a.conversation_id)
    )
    # The copy lives in the owner's My files: only the owner is shown it.
    copies = await live_copies(
        session, workspace_id, (item.id for item, _ in rows if item.owner_user_id == ctx.user_id)
    )
    records: list[ArtifactRecord] = []
    for item, artifact in rows:
        shown = [readable[value] for value in sources[item.id] if value in readable]
        records.append(
            ArtifactRecord(
                workspace_id=workspace_id,
                artifact_id=item.id,
                display_name=item.item_name,
                kind=artifact.kind.upper(),  # type: ignore[arg-type]
                mime_type=artifact_mime_type(item, artifact),
                owner_id=item.owner_user_id,
                conversation=(
                    f"workspaces/{workspace_id}/conversations/{conversations[artifact.conversation_id]}"
                    if artifact.conversation_id in conversations
                    else None
                ),
                space=(
                    f"workspaces/{workspace_id}/spaces/{spaces[artifact.space_id]}"
                    if artifact.space_id in spaces
                    else None
                ),
                audience=artifact.audience.upper(),  # type: ignore[arg-type]
                source_items=tuple(dict.fromkeys(summary.item_id for summary in shown)),
                hidden_source_count=len(sources[item.id]) - len(shown),
                evidence_review=(
                    _review_record(
                        workspace_id,
                        artifact.evidence_review,
                        matrices.get(artifact.item_id),
                        readable,
                    )
                    if artifact.evidence_review is not None
                    else None
                ),
                state=states[item.id],  # type: ignore[arg-type]
                revision=revisions.get(item.id),
                create_time=item.created_at,
                update_time=item.updated_at,
                delete_time=item.deleted_at,
                purge_time=purge_time(item.deleted_at),
                library_item=copies.get(item.id),
                # Its words come from the text: withheld with it.
                outline=outline_record(outlines.get(item.id)) if len(shown) == len(sources[item.id]) else None,
                quiz_draft=(
                    _readable_draft(drafts[item.id], readable)
                    if item.id in drafts and len(shown) == len(sources[item.id])
                    else None
                ),
            )
        )
    return records


def _draft_sources(draft: QuizDraft) -> list[UUID]:
    """The documents the questions of a draft rest on (a quiz on a topic has no others yet)."""
    return [
        item
        for entry in draft.questions
        if entry.question is not None
        and entry.question.source is not None
        and (item := entry.question.source.item) is not None
    ]


def _readable_draft(draft: QuizDraft, readable: Mapping[UUID, ItemSummary]) -> QuizDraft:
    """The draft without the questions from a document its owner cannot read now: their places
    wait, as going on writes them anew."""

    def withheld_question(entry: DraftQuestion) -> bool:
        source = entry.question.source if entry.question is not None else None
        return source is not None and source.item not in readable

    return replace(
        draft,
        questions=tuple(
            DraftQuestion(entry.id, spare=entry.spare) if withheld_question(entry) else entry
            for entry in draft.questions
        ),
    )


async def live_copies(
    session: AsyncSession, workspace_id: UUID, artifact_ids: Iterable[UUID]
) -> dict[UUID, UUID]:
    """The live My-files copy of each artifact that has one, in one query."""
    wanted = {artifact_copy_id(workspace_id, artifact_id): artifact_id for artifact_id in artifact_ids}
    if not wanted:
        return {}
    live = await session.scalars(
        select(Item.id).where(Item.id.in_(list(wanted)), Item.deleted_at.is_(None))
    )
    return {wanted[copy_id]: copy_id for copy_id in live}


async def withheld(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    artifact: Artifact,
    review: EvidenceReviewRecord | None,
) -> bool:
    """Whether a revision holds content the caller cannot read now.

    Text is derived from all sources together, so a single unreadable source
    withholds it; a matrix is withheld cell by cell, so only a withheld cell
    or synthesis counts.
    """
    if review is not None:
        return any(not cell.available for cell in review.cells or ()) or (
            review.synthesis_available is False
        )
    _, hidden = await readable_sources(session, ctx, workspace_id, artifact)
    return hidden > 0


async def revision_review(
    session: AsyncSession,
    ctx: RequestContext,
    workspace_id: UUID,
    artifact: Artifact,
    data: bytes,
) -> EvidenceReviewRecord:
    """The matrix a revision object froze, for the caller."""
    document = json.loads(data)
    rows = [
        (
            cell["option"],
            cell["criterion"],
            cell["state"],
            cell.get("summary"),
            stored_citations(cell.get("citations")),
        )
        for cell in document.get("cells", [])
    ]
    return await render_review(session, ctx, workspace_id, document, rows)


async def snapshot_record(
    deps: ArtifactDeps,
    ctx: RequestContext,
    workspace_id: UUID,
    item: Item,
    artifact: Artifact,
    revision: ItemRevision,
    *,
    structure: bool,
    hidden: bool | None = None,
) -> SnapshotRecord:
    """One revision for the caller, with its Structured Document when ``structure``.

    Runs outside the caller's transaction: objects are read and a Structured
    Document parsed between short read scopes. ``hidden`` is :func:`withheld` of
    a text artifact when the caller already knows it (a list computes it once).
    """
    engine = deps.engine
    if artifact.kind == "evidence_review":
        data = await engine.read_revision(item, revision)
        async with transaction_scope(deps.sessions) as session:
            review = await revision_review(session, ctx, workspace_id, artifact, data)
        return SnapshotRecord(
            mime_type=revision.mime_type, size_bytes=revision.size_bytes, evidence_review=review
        )
    if hidden is None:
        async with transaction_scope(deps.sessions) as session:
            hidden = await withheld(session, ctx, workspace_id, artifact, None)
    if hidden:
        return SnapshotRecord(mime_type=revision.mime_type, size_bytes=revision.size_bytes)
    text = None
    content_uri = None
    if revision.mime_type.startswith("text/"):
        text = (await engine.read_revision(item, revision)).decode("utf-8", errors="replace")
    else:
        content_uri = engine.download_uri(item, revision)
    structure_version = await engine.revision_structure(item, revision) if structure else None
    return SnapshotRecord(
        mime_type=revision.mime_type,
        size_bytes=revision.size_bytes,
        text=text,
        content_uri=content_uri,
        structure_version=structure_version,
    )


__all__ = [
    "AUDIENCE_CANNOT_READ_SOURCES",
    "TEXT_KINDS",
    "UNAVAILABLE_TEXT",
    "ArtifactDeps",
    "artifact_record",
    "artifact_records",
    "cell_rows",
    "etag_of",
    "is_space_reader",
    "is_text",
    "live_copies",
    "member_space",
    "open_artifact",
    "readable_sources",
    "render_review",
    "require_collection_reads",
    "require_etag",
    "require_space_reads",
    "require_state",
    "review_entries",
    "review_json",
    "revision_name",
    "revision_review",
    "snapshot_record",
    "stored_citations",
    "withheld",
]
