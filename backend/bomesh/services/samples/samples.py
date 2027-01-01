"""The Sample resource: read the shipped samples, copy one into the caller's files (``api_design.md`` §7).

Reading needs no session, workspace or database: :mod:`bomesh.samples` holds
the files. A copy is ordinary private content of the caller, made through the
Item and artifact stores: the source document in My files, with the Structured
Document the sample was built with (so it is readable at once, parsed by
nobody), and the finished quiz or report as an artifact resting on it.

A copy is recognised by what its first revision came from
(``item_revisions.external_version``, as the My-files copy of an artifact names
the artifact revision it holds): ``samples/{source}@{digest of the document}``
and ``samples/{sample}@{digest of the result}``. The mark survives a rename and
later revisions, and a sample that changed with a new version of BoMesh is
another copy, whose citations fit its own document. No model is called, so the
AI quota is not asked.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from hashlib import sha256
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh import samples as shipped
from bomesh.db.engine import transaction_scope
from bomesh.db.models import Artifact, ArtifactSourceItem, Item, ItemRevision
from bomesh.document_structure import CitationTarget, StructureRef
from bomesh.errors import InvalidArgument, NotFound
from bomesh.iam.authorizer import WorkspaceRef
from bomesh.samples import PDF, Sample, SampleCitation, SampleFile
from bomesh.services import ARTIFACT_MIME_TYPE
from bomesh.services.artifacts.artifact_store import (
    add_revision,
    artifact_name,
    create_artifact,
    file_name_for,
)
from bomesh.services.artifacts.outline import work_outline
from bomesh.services.artifacts.quiz import QuizQuestion, QuizSource, render_quiz
from bomesh.services.artifacts.report import parse, serialize, with_header
from bomesh.services.artifacts.support import ArtifactDeps
from bomesh.services.kernel.audit import Audit
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.workspaces import require_module, workspace_code
from bomesh.services.knowledge_items.item_store import (
    PURPOSE_ATTACHMENT,
    ItemService,
)
from bomesh.services.knowledge_items.names import item_name

SampleFileKind = Literal["SOURCE", "SOURCE_COVER", "REPORT_PDF", "REPORT_DOCX"]
_ARTIFACT_KINDS = {"QUIZ": "quiz", "REPORT": "draft"}


@dataclass(frozen=True, slots=True)
class SampleCopy:
    """Resource names of the caller's copies."""

    source_item: str
    artifact: str | None


class SampleService:
    """One canonical service for ``samples``."""

    def __init__(self, deps: ArtifactDeps) -> None:
        self._deps = deps

    @classmethod
    def from_runtime(cls, runtime: Any) -> SampleService:
        return cls(ArtifactDeps.from_runtime(runtime))

    # -- Reads (public) -----------------------------------------------------------------------

    @staticmethod
    def list() -> Sequence[Sample]:
        return shipped.samples()

    @staticmethod
    def get(sample_id: str) -> Sample:
        found = shipped.sample(sample_id)
        if found is None:
            raise NotFound(f"Resource 'samples/{sample_id}' was not found.")
        return found

    @classmethod
    def read_file(cls, sample_id: str, which: SampleFileKind) -> SampleFile:
        file = cls.get(sample_id).file(which)
        if file is None:
            raise InvalidArgument.for_field("file", "This sample has no report.")
        return file

    # -- Copy ---------------------------------------------------------------------------------

    async def copy(
        self, ctx: RequestContext, workspace_id: UUID, sample_id: str, *, include_result: bool
    ) -> SampleCopy:
        """CopySample: the caller's live copies of the source and, asked for, of the result;
        what they do not have is made."""
        workspace = await self._deps.workspaces.open(
            ctx, WorkspaceRef(workspace_id), "artifacts.create", write=True
        )
        sample = self.get(sample_id)
        wants_result = include_result and sample.kind in _ARTIFACT_KINDS
        if wants_result:
            require_module(workspace, "work")
        source_id = await self._source(ctx, workspace_id, sample)
        artifact_id = await self._result(ctx, workspace_id, sample, source_id) if wants_result else None
        return SampleCopy(
            source_item=item_name(workspace_id, source_id),
            artifact=artifact_name(workspace_id, artifact_id) if artifact_id is not None else None,
        )

    async def _source(self, ctx: RequestContext, workspace_id: UUID, sample: Sample) -> UUID:
        """The caller's copy of the sample's document in My files."""
        source = sample.source
        origin = f"samples/{source.id}@{source.sha256[:16]}"
        async with transaction_scope(self._deps.sessions) as session:
            collection = await ItemService(session).ensure_personal_collection(workspace_id, ctx.user_id)
            existing = await _copied_document(session, collection, origin)
            code = await workspace_code(session, workspace_id)
        if existing is not None:
            return existing
        data = source.pdf()
        content_id = await self._deps.engine.put_content(workspace_id, data, PDF)
        structure = StructureRef(code, content_id, source.structure.fingerprint)
        await self._deps.runtime.structure_store().put(structure, source.structured_document())
        async with transaction_scope(self._deps.sessions) as session:
            items = ItemService(session)
            parent = await _locked(session, collection)
            existing = await _copied_document(session, collection, origin)
            if existing is not None:  # asked twice at once: the other request made it
                return existing
            item = await items.create_document(
                workspace_id=workspace_id,
                parent=parent,
                item_name=source.display_name,
                mime_type=PDF,
                size_bytes=len(data),
                file_name=source.file_name,
                purpose=PURPOSE_ATTACHMENT,
                created_by_user_id=ctx.user_id,
                language_code=source.language,
            )
            revision = await items.append_revision(
                item,
                content_id=content_id,
                mime_type=PDF,
                size_bytes=len(data),
                file_name=source.file_name,
                created_by_user_id=ctx.user_id,
                external_version=origin,
            )
            revision.exports = {**revision.exports, "structure": source.structure.model_dump(mode="json")}
            await self._audit(session, ctx, workspace_id, item_name(workspace_id, item.id), sample, "knowledge")
            return item.id

    async def _result(
        self, ctx: RequestContext, workspace_id: UUID, sample: Sample, source_id: UUID
    ) -> UUID:
        """The caller's artifact holding the sample's quiz or report, resting on their copy of its document."""
        text = _quiz_text(sample, source_id) if sample.kind == "QUIZ" else _report_text(sample, source_id)
        # The digest of the result as shipped: the text of a copy names the caller's own document.
        result = sample.model_dump_json(exclude={"starts"}).encode()
        origin = f"samples/{sample.id}@{sha256(result).hexdigest()[:16]}"
        async with transaction_scope(self._deps.sessions) as session:
            existing = await _copied_artifact(session, ctx.user_id, workspace_id, source_id, origin)
        if existing is not None:
            return existing
        data = text.encode()
        content_id = await self._deps.engine.put_content(workspace_id, data, ARTIFACT_MIME_TYPE)
        async with transaction_scope(self._deps.sessions) as session:
            await _locked(session, source_id)
            existing = await _copied_artifact(session, ctx.user_id, workspace_id, source_id, origin)
            if existing is not None:
                return existing
            kind = _ARTIFACT_KINDS[sample.kind]
            item, _ = await create_artifact(
                session,
                workspace_id=workspace_id,
                owner_id=ctx.user_id,
                kind=kind,
                item_name=sample.display_name,
                mime_type=ARTIFACT_MIME_TYPE,
                file_name=file_name_for(sample.display_name, ARTIFACT_MIME_TYPE),
                source_ids=(source_id,),
            )
            await add_revision(
                session,
                item,
                content_id=content_id,
                mime_type=ARTIFACT_MIME_TYPE,
                size_bytes=len(data),
                author="assistant",
                creator_id=None,
                # What a generated artifact's first revision says: the request that makes it.
                summary=sample.prompt,
                outline=work_outline(kind, data),
                external_version=origin,
            )
            await self._audit(session, ctx, workspace_id, artifact_name(workspace_id, item.id), sample, "files")
            return item.id

    @staticmethod
    async def _audit(
        session: AsyncSession,
        ctx: RequestContext,
        workspace_id: UUID,
        target: str,
        sample: Sample,
        category: Literal["knowledge", "files"],
    ) -> None:
        await Audit(session).record(
            ctx,
            workspace_id=workspace_id,
            category=category,
            action="CopySample",
            target=target,
            details={"sample": f"samples/{sample.id}"},
        )


# -- The caller's copies ------------------------------------------------------------------------


def _first_from(origin: str) -> Any:
    """The Item's first revision came from ``origin``."""
    return exists().where(
        ItemRevision.item_id == Item.id,
        ItemRevision.revision_number == 1,
        ItemRevision.external_version == origin,
    )


async def _copied_document(session: AsyncSession, collection_id: UUID, origin: str) -> UUID | None:
    return await session.scalar(
        select(Item.id)
        .where(Item.parent_item_id == collection_id, Item.deleted_at.is_(None), _first_from(origin))
        .order_by(Item.created_at, Item.id)
        .limit(1)
    )


async def _copied_artifact(
    session: AsyncSession, user_id: UUID, workspace_id: UUID, source_id: UUID, origin: str
) -> UUID | None:
    """A live copy resting on ``source_id``: one whose document was deleted can no longer be read."""
    return await session.scalar(
        select(Item.id)
        .join(Artifact, Artifact.item_id == Item.id)
        .join(ArtifactSourceItem, ArtifactSourceItem.artifact_item_id == Item.id)
        .where(
            ArtifactSourceItem.item_id == source_id,
            Item.tenant_id == workspace_id,
            Item.owner_user_id == user_id,
            Item.deleted_at.is_(None),
            _first_from(origin),
        )
        .order_by(Item.created_at, Item.id)
        .limit(1)
    )


async def _locked(session: AsyncSession, item_id: UUID) -> Item:
    """The Item under its row lock: two copies asked for at once are made one after the other."""
    item = await session.get(Item, item_id, with_for_update=True, populate_existing=True)
    if item is None:
        raise NotFound("The copy's document no longer exists.")
    return item


# -- The result as the caller's text --------------------------------------------------------------


def _target(sample: Sample, citation: SampleCitation, source_id: UUID) -> CitationTarget:
    """``citation`` on the caller's copy of the document (its first revision)."""
    return CitationTarget(
        item_id=source_id,
        revision_number=1,
        structure_version=sample.source.structure.fingerprint,
        refs=citation.refs,
        quote=citation.quote,
        location=citation.section,
        highlights=citation.highlights,
    )


def _quiz_text(sample: Sample, source_id: UUID) -> str:
    return render_quiz(
        [
            QuizQuestion(
                topic=question.topic,
                text=question.text,
                options=question.options,
                answer=question.answer,
                explanation=question.explanation,
                source=QuizSource.of(
                    sample.source.display_name, _target(sample, question.citation, source_id)
                ),
            )
            for question in sample.questions
        ]
    )


def _report_text(sample: Sample, source_id: UUID) -> str:
    """The report with every reference opening the caller's copy: they all name its document."""
    assert sample.report is not None
    report = parse(sample.report)
    references = {
        key: reference.model_copy(update={"source": f"/doc/{source_id}"})
        for key, reference in report.header.references.items()
    }
    return serialize(with_header(report, report.header.model_copy(update={"references": references})))


__all__ = ["SampleCopy", "SampleFileKind", "SampleService"]
