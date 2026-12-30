"""The Artifact resource: create and revise (operations), read, update, lifecycle, commit,
export and publish (``api_design.md`` §7)."""

from __future__ import annotations

import re
from collections.abc import AsyncGenerator, Callable, Sequence
from dataclasses import replace
from typing import Any
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.engine import transaction_scope
from bomesh.db.models import Artifact, Item, ItemRevision, Message, MessageItem, Operation
from bomesh.errors import (
    AlreadyExists,
    FailedPrecondition,
    InvalidArgument,
    NotFound,
    PermissionDenied,
)
from bomesh.iam.authorizer import (
    ItemRef,
    Principal,
    WorkspaceAccess,
    WorkspaceRef,
    permission_denied,
)
from bomesh.services.ai_usage.limits import ensure_ai_allowed
from bomesh.services.artifacts.artifact_store import (
    EVIDENCE_REVIEW_MIME_TYPE,
    MAX_TITLE_LENGTH,
    add_revision,
    add_sources,
    artifact_name,
    cells,
    create_artifact,
    current_revision,
    drop_cells_outside,
    file_name_for,
    live_revision,
    matrix_keys,
    reset_cells,
    set_item,
    source_ids,
    touch,
)
from bomesh.services.artifacts.authoring import Material
from bomesh.services.artifacts.generation import ArtifactGenerator, restore_unfinished
from bomesh.services.artifacts.outline import work_outline
from bomesh.services.artifacts.quiz import QuizQuestion, read_quiz
from bomesh.services.artifacts.quiz_draft import (
    DRAFT_CLOSED,
    QuestionEdit,
    QuizDraft,
    asked_again,
    edited,
)
from bomesh.services.artifacts.quiz_paper import (
    QuizAnswer,
    QuizGradesRecord,
    QuizPaperRecord,
    grade,
    paper,
)
from bomesh.services.artifacts.reading import artifact_text
from bomesh.services.artifacts.records import (
    ArtifactRecord,
    ArtifactUpdate,
    Download,
    NewArtifact,
    ReviewEntry,
    Revise,
)
from bomesh.services.artifacts.rendering import (
    MARKDOWN,
    export_file_name,
    export_source,
    library_pictures,
    render,
    review_markdown,
)
from bomesh.services.artifacts.report import ReportError, is_report, parse
from bomesh.services.artifacts.report.header import address_item
from bomesh.services.artifacts.suggesting import (
    SUGGESTED_KINDS,
    EditedDocument,
    EditRequest,
    SuggestionEvent,
    suggest_edit,
)
from bomesh.services.artifacts.support import (
    ArtifactDeps,
    artifact_record,
    artifact_records,
    cell_rows,
    is_text,
    member_space,
    open_artifact,
    render_review,
    require_collection_reads,
    require_etag,
    require_space_reads,
    require_state,
    review_json,
    revision_review,
    withheld,
)
from bomesh.services.artifacts.templates import ArtifactTemplate
from bomesh.services.collaboration.membership import member_space_ids
from bomesh.services.conversations.references import own_conversation_id
from bomesh.services.kernel.audit import Audit
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.idempotency import Idempotency
from bomesh.services.kernel.listing import ListQuery
from bomesh.services.kernel.operations import (
    OPERATION_HANDLERS,
    Operations,
    operation_name,
)
from bomesh.services.kernel.retention import require_restorable
from bomesh.services.kernel.workspaces import require_module
from bomesh.services.knowledge_items.items import KnowledgeItemService, create_document
from bomesh.services.knowledge_items.records import UploadedFile
from bomesh.services.knowledge_items.summary import get_item_summaries, get_item_summary

MAX_SOURCES = 50
MAX_MATRIX_SIDE = 20
#: ReviseArtifact's request to go on with a quiz's unfinished questions.
_WRITE_EMPTY = re.compile(r"write\s*:\s*empty", re.IGNORECASE)
_KEY = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_DEFAULT_TITLES = {
    "FILE": "Document",
    "DRAFT": "Draft",
    "EVIDENCE_REVIEW": "Evidence review",
    "STUDY_GUIDE": "Study guide",
    "QUIZ": "Quiz",
}
_MUTABLE = frozenset(
    {"displayName", "audience", "space", "evidenceReview.options", "evidenceReview.criteria"}
)

KIND = func.upper(Artifact.kind)


class ArtifactResourceService:
    """One canonical service for ``workspaces/{w}/artifacts``."""

    def __init__(self, deps: ArtifactDeps) -> None:
        self._deps = deps
        self._generator = ArtifactGenerator(deps)

    @classmethod
    def from_runtime(cls, runtime: Any) -> ArtifactResourceService:
        return cls(ArtifactDeps.from_runtime(runtime))

    # -- Create and revise (operations) ---------------------------------------------------

    async def create(
        self, ctx: RequestContext, workspace_id: UUID, spec: NewArtifact, *, request_id: UUID | None
    ) -> Operation:
        """CreateArtifact: the artifact exists at once (GENERATING); the operation finishes it."""
        workspace = await self._deps.workspaces.open(
            ctx, WorkspaceRef(workspace_id), "artifacts.create", write=True
        )
        if spec.kind != "FILE":
            require_module(workspace, "work")
        _validate_new(spec)
        parent = f"workspaces/{workspace_id}"
        async with transaction_scope(self._deps.sessions) as session:
            idempotency = Idempotency(session, self._deps.request_hash_secret)
            key = None
            if request_id is not None:
                key = idempotency.key(
                    ctx.principal,
                    request_id,
                    method="CreateArtifact",
                    parent=parent,
                    request=spec.fingerprint(),
                )
                if (replayed := await idempotency.replay(key)) is not None:
                    return await _own_operation(session, ctx, replayed)
            await ensure_ai_allowed(session, workspace_id, ctx.user_id)
            sources = await self._sources(session, ctx, workspace_id, spec.source_items)
            space_id = (
                await member_space(session, ctx, workspace_id, spec.space, permission="artifacts.create")
                if spec.space
                else None
            )
            if spec.audience == "SPACE":
                if space_id is None:
                    raise InvalidArgument.for_field("space", "A SPACE audience needs a space.")
                await require_space_reads(session, ctx, workspace_id, space_id, sources)
            conversation_id = None
            if spec.conversation:
                conversation_id = await own_conversation_id(
                    session, workspace_id, ctx.user_id, spec.conversation
                )
                if conversation_id is None:
                    raise PermissionDenied(
                        "Permission 'artifacts.create' denied on resource "
                        f"'{parent}/conversations/{spec.conversation}' (or it might not exist)."
                    )
            review = (
                {"options": review_json(spec.options), "criteria": review_json(spec.criteria)}
                if spec.kind == "EVIDENCE_REVIEW"
                else None
            )
            display_name = (spec.display_name or "").strip() or _DEFAULT_TITLES[spec.kind]
            mime_type = EVIDENCE_REVIEW_MIME_TYPE if review is not None else MARKDOWN
            item, artifact = await create_artifact(
                session,
                workspace_id=workspace_id,
                owner_id=ctx.user_id,
                kind=spec.kind.lower(),
                item_name=display_name,
                mime_type=mime_type,
                file_name=file_name_for(display_name, mime_type),
                conversation_id=conversation_id,
                space_id=space_id,
                audience=spec.audience.lower(),
                evidence_review=review,
                source_ids=sources,
            )
            if review is not None:
                await reset_cells(session, artifact, matrix_keys(artifact))
            name = artifact_name(workspace_id, item.id)
            operation = await Operations(session).create(
                ctx.principal, verb="createArtifact", target=name, workspace_id=workspace_id
            )
            await Audit(session).record(
                ctx, workspace_id=workspace_id, category="files", action="CreateArtifact", target=name
            )
            if key is not None:
                await idempotency.remember(key, operation_name(operation.id))
        self._deps.engine.start(
            operation.id,
            self._generator.run(
                operation.id,
                workspace_id,
                item.id,
                instructions=spec.instructions,
                cell_keys=None,
            ),
        )
        return operation

    async def revise(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        request: Revise,
        *,
        etag: str | None,
        request_id: UUID | None = None,
    ) -> Operation:
        """ReviseArtifact: a new assistant revision, or the named cells regenerated.

        A ``request_id`` already used for the same request replays its operation,
        also while the revision it started is still running."""
        await self._deps.workspaces.open(
            ctx, WorkspaceRef(workspace_id), "artifacts.revise", write=True
        )
        instructions = (request.instructions or "").strip() or None
        resume = instructions is not None and _WRITE_EMPTY.fullmatch(instructions) is not None
        name = artifact_name(workspace_id, artifact_id)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.revise", owner_only=True, for_update=True
            )
            idempotency = Idempotency(session, self._deps.request_hash_secret)
            key = None
            if request_id is not None:
                key = idempotency.key(
                    ctx.principal,
                    request_id,
                    method="ReviseArtifact",
                    parent=name,
                    request={
                        "instructions": instructions,
                        "cells": [[cell.option, cell.criterion] for cell in request.cells],
                    },
                )
                if (replayed := await idempotency.replay(key)) is not None:
                    return await _own_operation(session, ctx, replayed)
            await ensure_ai_allowed(session, workspace_id, ctx.user_id)
            require_etag(workspace_id, item, etag)
            resume = resume and artifact.kind == "quiz"
            if resume and artifact.quiz_draft is None:
                raise FailedPrecondition("This quiz has no unfinished questions.")
            # A quiz stopped before its first revision goes on from its draft.
            await require_state(
                session, item, allowed=("ACTIVE", "FAILED") if resume else ("ACTIVE",), action="revised"
            )
            keys: list[tuple[str, str]] | None = None
            if artifact.kind == "evidence_review":
                matrix = matrix_keys(artifact)
                keys = [(cell.option, cell.criterion) for cell in request.cells] or matrix
                unknown = [key for key in keys if key not in matrix]
                if unknown:
                    raise InvalidArgument.for_field(
                        "cells", f"{unknown[0][0]} × {unknown[0][1]} is not a cell of this review."
                    )
                await reset_cells(session, artifact, keys)
            else:
                if request.cells:
                    raise InvalidArgument.for_field("cells", "Only an EVIDENCE_REVIEW has cells.")
                if artifact.kind == "file":
                    raise FailedPrecondition(
                        "A file is changed by a turn of its conversation (editArtifact), not revised here."
                    )
                if not is_text(artifact, item):
                    raise FailedPrecondition("Only text artifacts can be revised by the assistant.")
                if instructions is None:
                    raise InvalidArgument.for_field("instructions", "instructions are required.")
            # The unfinished operation makes the artifact GENERATING.
            await touch(session, item)
            operation = await Operations(session).create(
                ctx.principal, verb="reviseArtifact", target=name, workspace_id=workspace_id
            )
            await Audit(session).record(
                ctx, workspace_id=workspace_id, category="files", action="ReviseArtifact", target=name
            )
            if key is not None:
                await idempotency.remember(key, operation_name(operation.id))
        self._deps.engine.start(
            operation.id,
            self._generator.run(
                operation.id,
                workspace_id,
                artifact_id,
                instructions=instructions,
                cell_keys=keys,
                resume=resume,
            ),
        )
        return operation

    async def suggest_edit(
        self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID, request: EditRequest
    ) -> AsyncGenerator[SuggestionEvent, None]:
        """SuggestArtifactEdit: the events of a proposed text for one place; stores nothing.

        The rules of ReviseArtifact hold (owner, AI quota, an ACTIVE artifact) and are
        checked, with the stored text read, before the stream starts: their refusal is
        the response. No transaction is open while the model writes."""
        await self._deps.workspaces.open(
            ctx, WorkspaceRef(workspace_id), "artifacts.revise", write=True
        )
        request.check()
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.revise", owner_only=True
            )
            await ensure_ai_allowed(session, workspace_id, ctx.user_id)
            await require_state(session, item, allowed=("ACTIVE",), action="revised")
            if artifact.kind not in SUGGESTED_KINDS:
                raise FailedPrecondition("Only a DRAFT or a STUDY_GUIDE takes a suggested edit.")
            if await withheld(session, ctx, workspace_id, artifact, None):
                raise PermissionDenied("The artifact contains content from sources you cannot read now.")
            sources = await source_ids(session, artifact_id)
            current = await current_revision(session, artifact_id)
        assert current is not None  # ACTIVE: it has a revision
        text = (await self._deps.engine.read_revision(item, current)).decode("utf-8", errors="replace")
        document = EditedDocument.read(item.item_name, text)
        if request.action == "CITE" and document.header is None:
            raise FailedPrecondition("This document has no reference list to cite from.")
        material = Material(
            self._deps,
            workspace_id=workspace_id,
            access=WorkspaceAccess(ctx.principal, workspace_id, ctx.authorizer),
            sources=sources,
            effort=self._deps.runtime.config.agent.reasoning_effort,
        )
        return suggest_edit(material, document, request)

    async def _sources(
        self, session: AsyncSession, ctx: RequestContext, workspace_id: UUID, items: Sequence[UUID]
    ) -> list[UUID]:
        """The source documents, each readable by the caller (no reviewer exception)."""
        resolved: list[UUID] = []
        for item_id in dict.fromkeys(items):
            summary = await get_item_summary(session, ctx.authorizer, ctx.principal, workspace_id, item_id)
            if summary is None:
                raise permission_denied("items.get", ItemRef(workspace_id, item_id))
            if summary.item_kind != "DOCUMENT":
                raise InvalidArgument.for_field("sourceItems", "Every source item must be a DOCUMENT.")
            if summary.item_id not in resolved:
                resolved.append(summary.item_id)
        return resolved

    # -- Reads -------------------------------------------------------------------------------

    async def get(
        self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID, *, full: bool = True
    ) -> ArtifactRecord:
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.get", write=False)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.get", owner_only=False
            )
            return await artifact_record(session, ctx, workspace_id, item, artifact, full=full)

    async def read_text(
        self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID, *, max_characters: int
    ) -> tuple[ArtifactRecord, str | None]:
        """The owner's artifact and its current text as the assistant reads it (``reading.py``);
        ``None`` before a revision is saved.

        What a turn of the artifact's conversation reads: owner only, and, like
        ``alt=media``, content whose sources the owner cannot all read now is
        PERMISSION_DENIED.
        """
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.get", write=False)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.get", owner_only=True
            )
            record = await artifact_record(session, ctx, workspace_id, item, artifact, full=False)
            current = await current_revision(session, artifact_id)
        if current is None:
            return record, None
        data = await self._deps.engine.read_revision(item, current)
        async with transaction_scope(self._deps.sessions) as session:
            review = (
                await revision_review(session, ctx, workspace_id, artifact, data)
                if artifact.kind == "evidence_review"
                else None
            )
            hidden = await withheld(session, ctx, workspace_id, artifact, review)
        if hidden:
            raise PermissionDenied("The artifact contains content from sources you cannot read now.")
        text = (
            review_markdown(item.item_name, review)
            if review is not None
            else data.decode("utf-8", errors="replace")
        )
        return record, artifact_text(record.kind, text, max_characters=max_characters)

    async def in_conversation(
        self, ctx: RequestContext, workspace_id: UUID, conversation_id: UUID
    ) -> list[ArtifactRecord]:
        """The caller's Work artifacts (every kind but FILE) the active messages of their
        conversation ``conversation_id`` link, the first linked first.

        A turn links what it created or revised to its answer, so these are the
        artifacts the conversation made or changed; deleted ones are left out.
        """
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.list", write=False)
        async with transaction_scope(self._deps.sessions) as session:
            linked = (
                select(
                    MessageItem.item_id,
                    func.min(Message.sequence_number).label("first_message"),
                    func.min(MessageItem.position).label("position"),
                )
                .join(Message, Message.id == MessageItem.message_id)
                .where(
                    Message.conversation_id == conversation_id,
                    Message.superseded_at.is_(None),
                    MessageItem.relation_type == "artifact",
                    MessageItem.deleted_at.is_(None),
                )
                .group_by(MessageItem.item_id)
                .subquery()
            )
            rows = await session.execute(
                select(Item, Artifact)
                .join(Artifact, Artifact.item_id == Item.id)
                .join(linked, linked.c.item_id == Item.id)
                .where(
                    Item.tenant_id == workspace_id,
                    Item.owner_user_id == ctx.user_id,
                    Item.deleted_at.is_(None),
                    Artifact.kind != "file",
                )
                .order_by(linked.c.first_message, linked.c.position, Item.id)
            )
            return await artifact_records(
                session, ctx, workspace_id, [(item, artifact) for item, artifact in rows], full=False
            )

    async def media(self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID) -> Download:
        """GetArtifact ``alt=media``: the current revision as stored, unless it holds unreadable content."""
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.get", write=False)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.get", owner_only=False
            )
            current = await current_revision(session, artifact_id)
        if current is None:
            raise FailedPrecondition("The artifact has no content yet.")
        data = await self._deps.engine.read_revision(item, current)
        async with transaction_scope(self._deps.sessions) as session:
            review = (
                await revision_review(session, ctx, workspace_id, artifact, data)
                if artifact.kind == "evidence_review"
                else None
            )
            hidden = await withheld(session, ctx, workspace_id, artifact, review)
        if hidden:
            raise PermissionDenied("The artifact contains content from sources you cannot read now.")
        return Download(data=data, mime_type=current.mime_type, file_name=current.file_name)

    async def list(
        self, ctx: RequestContext, workspace_id: UUID, query: ListQuery, *, full: bool
    ) -> tuple[list[ArtifactRecord], int]:
        """Own artifacts plus SPACE-audience artifacts of the caller's spaces."""
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.list", write=False)
        async with transaction_scope(self._deps.sessions) as session:
            spaces = await member_space_ids(session, workspace_id, ctx.user_id)
            own = Item.owner_user_id == ctx.user_id
            shared = and_(
                Artifact.audience == "space",
                Artifact.space_id.in_(spaces) if spaces else False,
                Item.deleted_at.is_(None),
            )
            statement = (
                select(Item, Artifact)
                .join(Artifact, Artifact.item_id == Item.id)
                .where(Item.tenant_id == workspace_id, or_(own, shared))
            )
            if not query.show_deleted:
                statement = statement.where(Item.deleted_at.is_(None))
            rows = [(item, artifact) for item, artifact in await session.execute(query.apply(statement))]
            total = await session.scalar(query.count(statement))
            records = await artifact_records(session, ctx, workspace_id, rows, full=full)
        return records, int(total or 0)

    async def templates(
        self, ctx: RequestContext, workspace_id: UUID, *, kind: str | None = None
    ) -> tuple[ArtifactTemplate, ...]:
        """The templates a caller who may create artifacts can start from (static per process).
        A visitor reads them too: they hold no workspace data, and making something asks to sign in."""
        await self._deps.workspaces.preview(ctx, workspace_id, "artifacts.create")
        templates = self._deps.templates
        if kind is not None:
            templates = tuple(template for template in templates if template.kind == kind)
        return templates

    # -- Update and lifecycle -------------------------------------------------------------------

    async def update(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        change: ArtifactUpdate,
        *,
        etag: str | None,
    ) -> ArtifactRecord:
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.update", write=True)
        unknown = change.paths - _MUTABLE
        if unknown:
            raise InvalidArgument.for_field("updateMask", f"'{min(unknown)}' cannot be updated.")
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.update", owner_only=True, for_update=True
            )
            require_etag(workspace_id, item, etag)
            await require_state(
                session, item, allowed=("ACTIVE", "GENERATING", "FAILED"), action="updated"
            )
            if "displayName" in change.paths:
                await set_item(session, item, item_name=_display_name(change.display_name))
            if "space" in change.paths:
                artifact.space_id = (
                    await member_space(session, ctx, workspace_id, change.space, permission="artifacts.update")
                    if change.space
                    else None
                )
            if "audience" in change.paths:
                if change.audience is None:
                    raise InvalidArgument.for_field("audience", "audience is required.")
                artifact.audience = change.audience.lower()
            review_paths = {"evidenceReview.options", "evidenceReview.criteria"} & change.paths
            if review_paths:
                await self._update_matrix(session, item, artifact, change, review_paths)
            if artifact.audience == "space":
                if artifact.space_id is None:
                    raise InvalidArgument.for_field("space", "A SPACE audience needs a space.")
                await require_space_reads(
                    session, ctx, workspace_id, artifact.space_id, await source_ids(session, artifact_id)
                )
            await touch(session, item)
            await self._audit(session, ctx, workspace_id, artifact_id, "UpdateArtifact")
            return await artifact_record(session, ctx, workspace_id, item, artifact)

    async def _update_matrix(
        self,
        session: AsyncSession,
        item: Item,
        artifact: Artifact,
        change: ArtifactUpdate,
        paths: set[str],
    ) -> None:
        if artifact.kind != "evidence_review":
            raise InvalidArgument.for_field(
                min(paths), "Only an EVIDENCE_REVIEW has options and criteria."
            )
        await require_state(
            session, item, allowed=("ACTIVE", "FAILED"), action="changed while generating"
        )
        review = dict(artifact.evidence_review or {})
        if "evidenceReview.options" in paths:
            _validate_entries(change.options, "evidenceReview.options")
            review["options"] = review_json(change.options)
        if "evidenceReview.criteria" in paths:
            _validate_entries(change.criteria, "evidenceReview.criteria")
            review["criteria"] = review_json(change.criteria)
        artifact.evidence_review = review
        await drop_cells_outside(session, artifact)

    async def delete(
        self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID, *, etag: str | None
    ) -> ArtifactRecord:
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.delete", write=True)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.delete", owner_only=True, for_update=True
            )
            require_etag(workspace_id, item, etag)
            if item.deleted_at is not None:
                raise FailedPrecondition("The artifact is already deleted.")
            await set_item(session, item, deleted=True)
            await self._audit(session, ctx, workspace_id, artifact_id, "DeleteArtifact")
            return await artifact_record(session, ctx, workspace_id, item, artifact)

    async def undelete(
        self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID, *, etag: str | None
    ) -> ArtifactRecord:
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.undelete", write=True)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.undelete", owner_only=True, for_update=True
            )
            require_etag(workspace_id, item, etag)
            if item.deleted_at is None:
                raise AlreadyExists(f"'{artifact_name(workspace_id, artifact_id)}' is not deleted.")
            require_restorable(item.deleted_at, artifact_name(workspace_id, artifact_id))
            await set_item(session, item, deleted=False)
            await self._audit(session, ctx, workspace_id, artifact_id, "UndeleteArtifact")
            return await artifact_record(session, ctx, workspace_id, item, artifact)

    # -- Commit, export, publish ------------------------------------------------------------------

    async def commit(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        *,
        text: str,
        change_summary: str | None,
        etag: str | None,
    ) -> ArtifactRecord:
        """CommitArtifact: a person's edit of a text artifact becomes a USER revision.

        A document the edited report's references open becomes one of its sources, so a
        reader who cannot open it has the text withheld."""
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.commit", write=True)
        data = text.encode()
        if len(data) > self._deps.engine.max_content_bytes:
            raise InvalidArgument.for_field("text", "The text exceeds the artifact size limit.")
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await self._editable(session, ctx, workspace_id, artifact_id, etag)
            mime_type = item.mime_type or MARKDOWN
        # A new content identity: a concurrent edit can never overwrite these bytes.
        content_id = await self._deps.engine.put_content(workspace_id, data, mime_type)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await self._editable(session, ctx, workspace_id, artifact_id, etag)
            await add_revision(
                session,
                item,
                content_id=content_id,
                mime_type=mime_type,
                size_bytes=len(data),
                author="user",
                creator_id=ctx.user_id,
                summary=(change_summary or "").strip()[:500] or None,
                outline=work_outline(artifact.kind, data),
            )
            await self._adopt_cited(session, ctx, workspace_id, artifact, text)
            await self._audit(session, ctx, workspace_id, artifact_id, "CommitArtifact")
            record = await artifact_record(session, ctx, workspace_id, item, artifact)
        # An autosave burst becomes one revision of the My-files copy, after the edits settle.
        self._deps.engine.copy_soon(workspace_id, artifact_id, settled=False)
        return record

    async def _adopt_cited(
        self, session: AsyncSession, ctx: RequestContext, workspace_id: UUID, artifact: Artifact, text: str
    ) -> None:
        """Record the documents a report's references open as its sources.

        One the owner cannot read is left out, as for a file the assistant writes: a
        reference is the person's own words, and saving them never fails on it."""
        if artifact.kind != "draft" or not is_report(text):
            return
        try:
            header = parse(text).header
        except ReportError:
            return  # an unfinished header is stored as written; the next edit is read again
        cited = {address_item(reference.source) for reference in header.references.values()}
        known = await source_ids(session, artifact.item_id)
        fresh = [item for item in cited if item is not None and item not in known]
        if not fresh:
            return
        readable = await get_item_summaries(session, ctx.authorizer, ctx.principal, workspace_id, fresh)
        documents = [
            readable[item].item_id
            for item in fresh
            if item in readable and readable[item].item_kind == "DOCUMENT"
        ]
        await add_sources(session, artifact, documents)

    # -- A quiz while it is written -------------------------------------------------------------

    async def edit_quiz_question(
        self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID, question: str, edit: QuestionEdit
    ) -> ArtifactRecord:
        """EditQuizQuestion: the owner's words take the place; the assistant never writes over them."""
        return await self._change_draft(
            ctx,
            workspace_id,
            artifact_id,
            lambda draft: edited(draft, question, edit),
            permission="artifacts.commit",
            action="EditQuizQuestion",
        )

    async def rewrite_quiz_question(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        question: str,
        *,
        note: str,
        overwrite: bool,
    ) -> ArtifactRecord:
        """RewriteQuizQuestion: the running generation writes another question for the place; a
        stopped quiz does when it goes on. An edited question needs ``overwrite``."""
        return await self._change_draft(
            ctx,
            workspace_id,
            artifact_id,
            lambda draft: asked_again(draft, question, note, overwrite=overwrite),
            permission="artifacts.revise",
            action="RewriteQuizQuestion",
        )

    async def _change_draft(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        change: Callable[[QuizDraft], QuizDraft],
        *,
        permission: str,
        action: str,
    ) -> ArtifactRecord:
        """Apply the owner's ``change`` to the questions being written, under the row lock the
        generation takes too, so neither writes over the other."""
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), permission, write=True)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, permission, owner_only=True, for_update=True
            )
            draft = QuizDraft.from_json(artifact.quiz_draft)
            # Once stored, a quiz is changed as a quiz (CommitArtifact, ReviseArtifact).
            if draft is None or item.current_revision_id is not None:
                raise FailedPrecondition("The quiz is finished: change it as a quiz.", reason=DRAFT_CLOSED)
            await require_state(session, item, allowed=("GENERATING", "FAILED"), action="changed")
            if await withheld(session, ctx, workspace_id, artifact, None):
                raise PermissionDenied("The artifact contains content from sources you cannot read now.")
            draft = replace(change(draft), version=draft.version + 1)
            artifact.quiz_draft = draft.to_json()
            await touch(session, item)
            await self._audit(session, ctx, workspace_id, artifact_id, action)
            return await artifact_record(session, ctx, workspace_id, item, artifact)

    async def _editable(
        self,
        session: AsyncSession,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        etag: str | None,
    ) -> tuple[Item, Artifact]:
        item, artifact = await open_artifact(
            session, ctx, workspace_id, artifact_id, "artifacts.commit", owner_only=True, for_update=True
        )
        require_etag(workspace_id, item, etag)
        await require_state(session, item, allowed=("ACTIVE",), action="edited")
        if not is_text(artifact, item):
            raise FailedPrecondition("Only text artifacts accept an edit.")
        return item, artifact

    async def export(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        *,
        mime_type: str,
        revision: int | None,
    ) -> Download:
        """ExportArtifact: a revision rendered for the caller; never creates anything."""
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.export", write=False)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.export", owner_only=False
            )
            stored = (
                await live_revision(session, item.id, revision)
                if revision is not None
                else await current_revision(session, item.id)
            )
        if stored is None:
            if revision is not None:
                raise NotFound(
                    f"Resource '{artifact_name(workspace_id, item.id)}/revisions/{revision}' "
                    "was not found."
                )
            raise FailedPrecondition("The artifact has no content yet.")
        data = await self._deps.engine.read_revision(item, stored)
        async with transaction_scope(self._deps.sessions) as session:
            source = await export_source(
                session,
                ctx,
                workspace_id,
                item,
                artifact,
                stored.mime_type,
                data,
                # Only who may edit a quiz (its owner, as CommitArtifact) exports its answer key.
                answer_key=item.owner_user_id == ctx.user_id,
            )
        return Download(
            data=await render(
                source,
                mime_type,
                converter=self._deps.runtime.gotenberg(),
                # A report's pictures are read as the caller, now: what they may not open is not exported.
                read_picture=library_pictures(self._deps.engine, ctx.in_workspace(workspace_id)),
            ),
            mime_type=mime_type,
            file_name=export_file_name(stored.file_name, mime_type),
        )

    # -- Taking a quiz --------------------------------------------------------------------------

    async def quiz_paper(
        self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID
    ) -> QuizPaperRecord:
        """ReadQuizPaper: the current revision's questions without the answer key."""
        number, questions = await self._quiz(ctx, workspace_id, artifact_id, None)
        return QuizPaperRecord(workspace_id, artifact_id, number, paper(questions))

    async def grade_quiz(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        *,
        revision: int,
        answers: Sequence[QuizAnswer],
    ) -> QuizGradesRecord:
        """GradeQuiz: the key of each submitted question of ``revision``, the current one."""
        number, questions = await self._quiz(ctx, workspace_id, artifact_id, revision)
        return QuizGradesRecord(workspace_id, artifact_id, number, grade(questions, answers))

    async def _quiz(
        self, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID, revision: int | None
    ) -> tuple[int, list[QuizQuestion]]:
        """The number and questions of the current revision of a quiz the caller reads
        (GetArtifact's rule); ``revision``, when given, must be that revision."""
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.get", write=False)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.get", owner_only=False
            )
            if artifact.kind != "quiz":
                raise FailedPrecondition("Only a QUIZ is taken.")
            current = await current_revision(session, artifact_id)
            if current is None:
                raise FailedPrecondition("The quiz has no content yet.")
            if revision is not None and revision != current.revision_number:
                raise FailedPrecondition(
                    f"Revision {revision} is no longer the quiz's current revision "
                    f"({current.revision_number}); read the quiz again."
                )
            hidden = await withheld(session, ctx, workspace_id, artifact, None)
        if hidden:
            raise PermissionDenied("The artifact contains content from sources you cannot read now.")
        data = await self._deps.engine.read_revision(item, current)
        questions = read_quiz(data.decode("utf-8", errors="replace"))
        if questions is None:
            raise FailedPrecondition("This quiz is not in the quiz form, so it cannot be taken.")
        return current.revision_number, questions

    async def publish(
        self,
        ctx: RequestContext,
        workspace_id: UUID,
        artifact_id: UUID,
        collection_id: UUID,
        *,
        etag: str | None,
        request_id: UUID | None,
    ) -> str:
        """PublishArtifact: a new PUBLISHED document in ``collection``; returns its item name."""
        await self._deps.workspaces.open(ctx, WorkspaceRef(workspace_id), "artifacts.publish", write=True)
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.publish", owner_only=True
            )
            require_etag(workspace_id, item, etag)
            await require_state(session, item, allowed=("ACTIVE",), action="published")
            collection = await get_item_summary(
                session, ctx.authorizer, ctx.principal, workspace_id, collection_id
            )
            if collection is None:
                raise permission_denied("items.create", ItemRef(workspace_id, collection_id))
            if collection.item_kind != "COLLECTION":
                raise InvalidArgument.for_field("collection", "collection must be a COLLECTION.")
            await require_collection_reads(
                session, ctx, workspace_id, collection.item_id, await source_ids(session, artifact_id)
            )
            current = await current_revision(session, artifact_id)
            assert current is not None
            markdown = (
                await self._review_markdown(session, ctx, workspace_id, item, artifact)
                if artifact.kind == "evidence_review"
                else None
            )
        # The revision's bytes are reused (never copied); a matrix is published as its markdown.
        file: UploadedFile | ItemRevision = (
            UploadedFile(
                data=markdown.encode(),
                file_name=export_file_name(current.file_name, MARKDOWN),
                content_type=MARKDOWN,
            )
            if markdown is not None
            else current
        )
        document_id = await create_document(
            KnowledgeItemService.from_runtime(self._deps.runtime),
            ctx,
            workspace_id,
            collection.item_id,
            file,
            display_name=item.item_name,
            request_id=request_id,
        )
        async with transaction_scope(self._deps.sessions) as session:
            await self._audit(session, ctx, workspace_id, artifact_id, "PublishArtifact")
        return f"workspaces/{workspace_id}/items/{document_id}"

    async def _review_markdown(
        self, session: AsyncSession, ctx: RequestContext, workspace_id: UUID, item: Item, artifact: Artifact
    ) -> str:
        review = await render_review(
            session,
            ctx,
            workspace_id,
            artifact.evidence_review or {},
            cell_rows(artifact, await cells(session, item.id)),
        )
        return review_markdown(item.item_name, review)

    async def _audit(
        self, session: AsyncSession, ctx: RequestContext, workspace_id: UUID, artifact_id: UUID, action: str
    ) -> None:
        await Audit(session).record(
            ctx,
            workspace_id=workspace_id,
            category="files",
            action=action,
            target=artifact_name(workspace_id, artifact_id),
        )

    # -- Operation results --------------------------------------------------------------------

    async def result(self, workspace_id: UUID, artifact_id: UUID) -> ArtifactRecord:
        """The finished operation's artifact, as its owner sees it (operations are own-only)."""
        async with transaction_scope(self._deps.sessions) as session:
            owner = await session.scalar(
                select(Item.owner_user_id)
                .join(Artifact, Artifact.item_id == Item.id)
                .where(Item.id == artifact_id, Item.tenant_id == workspace_id)
            )
            if owner is None:
                raise NotFound(f"Resource '{artifact_name(workspace_id, artifact_id)}' was not found.")
        ctx = RequestContext(
            principal=Principal(owner), authorizer=self._deps.runtime.authorizer_factory()
        )
        async with transaction_scope(self._deps.sessions) as session:
            item, artifact = await open_artifact(
                session, ctx, workspace_id, artifact_id, "artifacts.get", owner_only=True
            )
            return await artifact_record(session, ctx, workspace_id, item, artifact)

    async def stop(self, operation: Operation) -> None:
        """Cancel hook: stop the running work; it reverts the artifact's state itself."""
        self._deps.engine.cancel(operation.id)

    async def abandon(self, operation: Operation) -> None:
        """Abandon hook: the operation was failed while nothing runs it any more (a crash);
        its unfinished cells fail as if its generation had failed."""
        _, workspace, _, artifact = operation.target.split("/")
        async with transaction_scope(self._deps.sessions) as session:
            await restore_unfinished(session, UUID(workspace), UUID(artifact))


async def load_result(runtime: Any, result_name: str) -> ArtifactRecord:
    _, workspace, _, artifact = result_name.split("/")
    return await ArtifactResourceService.from_runtime(runtime).result(UUID(workspace), UUID(artifact))


async def stop_generation(runtime: Any, operation: Operation) -> None:
    await ArtifactResourceService.from_runtime(runtime).stop(operation)


async def abandon_generation(runtime: Any, operation: Operation) -> None:
    await ArtifactResourceService.from_runtime(runtime).abandon(operation)



async def _own_operation(session: AsyncSession, ctx: RequestContext, name: str) -> Operation:
    operation = await session.get(Operation, UUID(name.removeprefix("operations/")))
    if operation is None or operation.user_id != ctx.user_id:
        raise NotFound(f"Resource '{name}' was not found.")
    return operation


def _display_name(value: str | None) -> str:
    name = (value or "").strip()
    if not name:
        raise InvalidArgument.for_field("displayName", "displayName is required.")
    if len(name) > MAX_TITLE_LENGTH:
        raise InvalidArgument.for_field("displayName", f"displayName exceeds {MAX_TITLE_LENGTH} characters.")
    return name


def _validate_new(spec: NewArtifact) -> None:
    if spec.display_name is not None and spec.display_name.strip():
        _display_name(spec.display_name)
    if len(spec.source_items) > MAX_SOURCES:
        raise InvalidArgument.for_field("sourceItems", f"At most {MAX_SOURCES} source items.")
    if spec.kind == "EVIDENCE_REVIEW":
        _validate_entries(spec.options, "evidenceReview.options")
        _validate_entries(spec.criteria, "evidenceReview.criteria")
    elif spec.has_evidence_review:
        raise InvalidArgument.for_field("evidenceReview", "Only an EVIDENCE_REVIEW has one.")
    elif not spec.source_items and not (spec.instructions or "").strip():
        raise InvalidArgument.for_field(
            "generationInstructions", "Give generationInstructions or sourceItems."
        )


def _validate_entries(entries: Sequence[ReviewEntry], field: str) -> None:
    if not entries:
        raise InvalidArgument.for_field(field, f"{field} needs at least one entry.")
    if len(entries) > MAX_MATRIX_SIDE:
        raise InvalidArgument.for_field(field, f"{field} has at most {MAX_MATRIX_SIDE} entries.")
    keys = [entry.key for entry in entries]
    if len(set(keys)) != len(keys):
        raise InvalidArgument.for_field(field, f"{field} keys must be unique.")
    if not all(_KEY.match(key) for key in keys):
        raise InvalidArgument.for_field(field, "A key is 1-64 letters, digits, '_' or '-'.")


# Registered on import: the operation hooks exist whenever the service does.
for _verb in ("createArtifact", "reviseArtifact"):
    OPERATION_HANDLERS.register_result(_verb, load_result)
    OPERATION_HANDLERS.register_cancel(_verb, stop_generation)
    OPERATION_HANDLERS.register_abandon(_verb, abandon_generation)


__all__ = ["KIND", "ArtifactResourceService"]
