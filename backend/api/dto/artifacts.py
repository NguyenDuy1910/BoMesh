"""Artifact messages (``openapi.yaml`` tag Assistant, Artifact part) and their field maps."""

from __future__ import annotations

import json
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from api.aip.fieldmask import FieldMask
from api.aip.filtering import (
    FilterSchema,
    Operator,
    Restriction,
    enum,
    filter_error,
    parse,
    resource_name,
    string,
)
from api.aip.messages import Int64, ProtoMessage, Timestamp
from api.aip.ordering import OrderSchema
from api.dto.conversations import CitationMessage, citation_message
from api.dto.operations import register_response_message
from bomesh import etag as etags
from bomesh.db.models import Artifact, Item
from bomesh.errors import InvalidArgument, rpc_status
from bomesh.services.artifacts.artifact_store import ARTIFACT_STATE, artifact_name
from bomesh.services.artifacts.artifacts import KIND
from bomesh.services.artifacts.quiz import LETTERS
from bomesh.services.artifacts.quiz_draft import DraftQuestion, QuestionEdit, QuizDraft
from bomesh.services.artifacts.quiz_paper import QuizAnswer, QuizGradesRecord, QuizPaperRecord
from bomesh.services.artifacts.records import (
    ArtifactRecord,
    ArtifactUpdate,
    CellKey,
    EvidenceReviewRecord,
    NewArtifact,
    ReviewEntry,
    Revise,
    RevisionRecord,
)
from bomesh.services.artifacts.report_plan import AssistScope
from bomesh.services.artifacts.suggesting import (
    EditAction,
    EditRequest,
    SuggestionDelta,
    SuggestionDone,
    SuggestionEvent,
    SuggestionStep,
)
from bomesh.services.artifacts.support import revision_name
from bomesh.services.artifacts.templates import TEMPLATE_KINDS, ArtifactTemplate, TemplateKind
from bomesh.services.collaboration.membership import space_id_by_code
from bomesh.services.collaboration.support import parse_space_name
from bomesh.services.conversations.references import (
    conversation_id_by_code,
    parse_conversation_name,
)
from bomesh.services.knowledge_items.names import item_name, parse_item
from bomesh.services.workspaces.records import member_name, parse_member_name

Kind = Literal["FILE", "DRAFT", "EVIDENCE_REVIEW", "STUDY_GUIDE", "QUIZ"]
Audience = Literal["PRIVATE", "SPACE"]
View = Literal["BASIC", "FULL"]

KINDS = ("FILE", "DRAFT", "EVIDENCE_REVIEW", "STUDY_GUIDE", "QUIZ")
STATES = ("GENERATING", "ACTIVE", "FAILED", "DELETED")


# -- Artifact ------------------------------------------------------------------------------


class EvidenceReviewEntry(ProtoMessage):
    """``EvidenceReviewOption`` / ``EvidenceReviewCriterion``."""

    key: str
    display_name: str | None = None
    description: str | None = None


class EvidenceReviewCellMessage(ProtoMessage):
    option: str | None = None
    criterion: str | None = None
    state: Literal["GENERATING", "SUPPORTED", "PARTIAL", "NOT_FOUND", "FAILED"] | None = None
    summary: str | None = None
    citations: list[CitationMessage] | None = None
    available: bool | None = None


class EvidenceReviewMessage(ProtoMessage):
    options: list[EvidenceReviewEntry] | None = None
    criteria: list[EvidenceReviewEntry] | None = None
    cells: list[EvidenceReviewCellMessage] | None = None
    synthesis: str | None = None
    synthesis_available: bool | None = None


class ArtifactOutlineMessage(ProtoMessage):
    question_count: int | None = None
    topics: list[str] | None = None
    title: str | None = None
    type_label: str | None = None
    chapter_count: int | None = None


Choice = Literal["A", "B", "C", "D"]


class QuizSourceMessage(ProtoMessage):
    label: str
    uri: str


class QuizDraftQuestionMessage(ProtoMessage):
    key: str
    state: Literal["WAITING", "WRITING", "CHECKING", "DONE", "FAILED"]
    topic: str | None = None
    text: str | None = None
    options: list[str] | None = None
    correct_choice: Choice | None = None
    explanation: str | None = None
    source: QuizSourceMessage | None = None
    edited: bool | None = None
    rewrite_requested: bool | None = None
    rewrite_failed: bool | None = None


class QuizDraftMessage(ProtoMessage):
    """``QuizDraft``: a quiz's questions while they are written. Output only."""

    version: int
    requested_count: int | None = None
    difficulty: Literal["EASY", "BALANCED", "HARD"] | None = None
    parts: list[str] | None = None
    questions: list[QuizDraftQuestionMessage]


class ArtifactMessage(ProtoMessage):
    """``Artifact``. Output-only fields sent on input are ignored."""

    name: str | None = None
    display_name: str | None = Field(default=None, max_length=512)
    kind: Kind | None = None
    mime_type: str | None = None
    owner: str | None = None
    conversation: str | None = None
    space: str | None = None
    audience: Audience | None = None
    source_items: list[str] | None = None
    hidden_source_count: int | None = None
    evidence_review: EvidenceReviewMessage | None = None
    state: Literal["GENERATING", "ACTIVE", "FAILED", "DELETED"] | None = None
    revision: str | None = None
    etag: str | None = None
    create_time: Timestamp | None = None
    update_time: Timestamp | None = None
    delete_time: Timestamp | None = None
    purge_time: Timestamp | None = None
    library_item: str | None = None
    outline: ArtifactOutlineMessage | None = None
    quiz_draft: QuizDraftMessage | None = None
    generation_instructions: str | None = None


class ListArtifactsResponse(ProtoMessage):
    artifacts: list[ArtifactMessage]
    next_page_token: str | None = None
    total_size: int | None = None


# -- ArtifactTemplate ----------------------------------------------------------------------


class ChapterRange(ProtoMessage):
    min: int
    max: int


class OutlineMessage(ProtoMessage):
    """``ArtifactTemplate.outline``: the parts of a DRAFT template's document."""

    cover: list[str]
    front: list[str]
    chapters: ChapterRange


class ArtifactTemplateAssistMessage(ProtoMessage):
    """``ArtifactTemplateAssist``: a quick request of a document type."""

    label: dict[str, str]
    instruction: dict[str, str]
    scope: AssistScope


class ArtifactTemplateMessage(ProtoMessage):
    """``ArtifactTemplate``. Output only."""

    name: str
    kind: TemplateKind
    key: str
    title: dict[str, str]
    description: dict[str, str]
    instructions: str
    examples: list[dict[str, str]]
    icon: str | None = None
    tone: str | None = None
    outline: OutlineMessage | None = None
    options: dict[str, str] | None = None
    assists: list[ArtifactTemplateAssistMessage] | None = None


class ListArtifactTemplatesResponse(ProtoMessage):
    artifact_templates: list[ArtifactTemplateMessage]
    next_page_token: str | None = None


def artifact_template_message(workspace_id: UUID, template: ArtifactTemplate) -> ArtifactTemplateMessage:
    outline = template.outline
    return ArtifactTemplateMessage(
        name=f"workspaces/{workspace_id}/artifactTemplates/{template.id}",
        kind=template.kind,
        key=template.key,
        title=dict(template.title),
        description=dict(template.description),
        instructions=template.instructions,
        examples=[dict(example) for example in template.examples],
        icon=template.icon,
        tone=template.tone,
        outline=(
            OutlineMessage(
                cover=list(outline.cover),
                front=list(outline.front),
                chapters=ChapterRange(min=outline.chapters[0], max=outline.chapters[1]),
            )
            if outline is not None
            else None
        ),
        options=dict(template.options) if template.options is not None else None,
        assists=[
            ArtifactTemplateAssistMessage(
                label=dict(assist.label), instruction=dict(assist.instruction), scope=assist.scope
            )
            for assist in template.assists
        ]
        or None,
    )


def template_kind_filter(filter: str | None) -> TemplateKind | None:
    """``filter`` of ListArtifactTemplates: ``kind = DRAFT`` or ``kind = QUIZ``, or nothing.

    The list is a handful of static entries, so the filter is one equality on
    ``kind``; anything else is INVALID_ARGUMENT like an unknown field would be.
    """
    node = parse(filter)
    if node is None:
        return None
    if not isinstance(node, Restriction) or node.field != "kind" or node.operator is not Operator.EQ:
        raise filter_error("only 'kind = DRAFT' or 'kind = QUIZ' is supported")
    if node.value.text not in TEMPLATE_KINDS:
        raise filter_error(f"invalid value for kind: expected one of {', '.join(TEMPLATE_KINDS)}")
    return node.value.text  # type: ignore[return-value]


def artifact_message(record: ArtifactRecord) -> ArtifactMessage:
    ws = record.workspace_id
    name = artifact_name(ws, record.artifact_id)
    return ArtifactMessage(
        name=name,
        display_name=record.display_name,
        kind=record.kind,
        mime_type=record.mime_type,
        owner=member_name(ws, record.owner_id),
        conversation=record.conversation,
        space=record.space,
        audience=record.audience,
        source_items=[item_name(ws, item_id) for item_id in record.source_items],
        hidden_source_count=record.hidden_source_count,
        evidence_review=(
            evidence_review_message(record.evidence_review)
            if record.evidence_review is not None
            else None
        ),
        state=record.state,
        revision=(
            revision_name(ws, record.artifact_id, record.revision)
            if record.revision is not None
            else None
        ),
        etag=etags.compute(name, record.update_time),
        create_time=record.create_time,
        update_time=record.update_time,
        delete_time=record.delete_time,
        purge_time=record.purge_time,
        library_item=(
            item_name(ws, record.library_item) if record.library_item is not None else None
        ),
        outline=(
            ArtifactOutlineMessage(
                question_count=record.outline.question_count,
                topics=list(record.outline.topics) or None,
                title=record.outline.title,
                type_label=record.outline.type_label,
                chapter_count=record.outline.chapter_count,
            )
            if record.outline is not None
            else None
        ),
        quiz_draft=quiz_draft_message(record.quiz_draft) if record.quiz_draft is not None else None,
    )


def quiz_draft_message(draft: QuizDraft) -> QuizDraftMessage:
    return QuizDraftMessage(
        version=draft.version,
        requested_count=draft.asked,
        difficulty=draft.difficulty.upper() if draft.difficulty else None,  # type: ignore[arg-type]
        parts=list(draft.parts),
        questions=[_draft_question(entry) for entry in draft.shown],
    )


def _draft_question(entry: DraftQuestion) -> QuizDraftQuestionMessage:
    message = QuizDraftQuestionMessage(
        key=entry.id,
        state=entry.state.upper(),  # type: ignore[arg-type]
        edited=entry.edited or None,
        rewrite_requested=entry.rewrite or None,
        rewrite_failed=entry.kept or None,
    )
    question = entry.question
    if question is None:
        return message
    return message.model_copy(
        update={
            "topic": question.topic or None,
            "text": question.text,
            "options": list(question.options),
            "correct_choice": LETTERS[question.answer],
            "explanation": question.explanation,
            "source": (
                QuizSourceMessage(label=question.source.label, uri=question.source.href)
                if question.source is not None
                else None
            ),
        }
    )


def evidence_review_message(record: EvidenceReviewRecord) -> EvidenceReviewMessage:
    return EvidenceReviewMessage(
        options=[_entry_message(entry) for entry in record.options],
        criteria=[_entry_message(entry) for entry in record.criteria],
        cells=(
            [
                EvidenceReviewCellMessage(
                    option=cell.option,
                    criterion=cell.criterion,
                    available=cell.available,
                    state=cell.state,  # type: ignore[arg-type]
                    summary=cell.summary,
                    citations=(
                        [citation_message(citation) for citation in cell.citations]
                        if cell.available
                        else None
                    ),
                )
                for cell in record.cells
            ]
            if record.cells is not None
            else None
        ),
        synthesis=record.synthesis,
        synthesis_available=record.synthesis_available,
    )


def _entry_message(entry: ReviewEntry) -> EvidenceReviewEntry:
    return EvidenceReviewEntry(
        key=entry.key, display_name=entry.display_name, description=entry.description
    )


def _entries(values: list[EvidenceReviewEntry] | None) -> tuple[ReviewEntry, ...]:
    return tuple(
        ReviewEntry(key=value.key, display_name=value.display_name, description=value.description)
        for value in values or []
    )


def new_artifact(message: ArtifactMessage, workspace_id: UUID) -> NewArtifact:
    """CreateArtifact's body as typed input."""
    if message.kind is None:
        raise InvalidArgument.for_field("kind", "kind is required.")
    review = message.evidence_review
    return NewArtifact(
        kind=message.kind,
        display_name=message.display_name,
        source_items=tuple(
            parse_item(name, workspace_id, field="sourceItems") for name in message.source_items or []
        ),
        space=parse_space_name(message.space, workspace_id, field="space") if message.space else None,
        audience=message.audience or "PRIVATE",
        conversation=(
            parse_conversation_name(message.conversation, workspace_id, field="conversation")
            if message.conversation
            else None
        ),
        instructions=(message.generation_instructions or "").strip() or None,
        options=_entries(review.options) if review is not None else (),
        criteria=_entries(review.criteria) if review is not None else (),
        has_evidence_review=review is not None,
    )


def artifact_update(mask: FieldMask, message: ArtifactMessage, workspace_id: UUID) -> ArtifactUpdate:
    review = message.evidence_review
    return ArtifactUpdate(
        paths=frozenset(mask.paths),
        display_name=message.display_name,
        audience=message.audience,
        space=(
            parse_space_name(message.space, workspace_id, field="space") if message.space else None
        ),
        options=_entries(review.options) if review is not None else (),
        criteria=_entries(review.criteria) if review is not None else (),
    )


# -- Requests --------------------------------------------------------------------------------


class UndeleteArtifactRequest(ProtoMessage):
    etag: str | None = None


class RollbackArtifactRequest(ProtoMessage):
    etag: str | None = None


class EvidenceReviewCellKey(ProtoMessage):
    option: str
    criterion: str


class ReviseArtifactRequest(ProtoMessage):
    instructions: str | None = None
    cells: list[EvidenceReviewCellKey] | None = None
    etag: str | None = None

    def revise(self) -> Revise:
        return Revise(
            instructions=self.instructions,
            cells=tuple(CellKey(cell.option, cell.criterion) for cell in self.cells or []),
        )


class SuggestArtifactEditRequest(ProtoMessage):
    text: str = Field(default="", max_length=20_000)
    before: str = Field(default="", max_length=6_000)
    after: str = Field(default="", max_length=3_000)
    inline: bool = False
    action: EditAction | None = None
    instruction: str = Field(default="", max_length=2_000)
    draft: str = Field(default="", max_length=20_000)

    def request(self) -> EditRequest:
        return EditRequest(
            text=self.text,
            before=self.before,
            after=self.after,
            inline=self.inline,
            action=self.action,
            instruction=self.instruction,
            draft=self.draft,
        )


class SuggestionStepMessage(ProtoMessage):
    """Data of ``suggestion.step``."""

    kind: str
    items: list[str]


class SuggestionDeltaMessage(ProtoMessage):
    """Data of ``suggestion.delta``."""

    text: str


class SuggestedReferenceMessage(ProtoMessage):
    key: str
    text: str
    source: str


class SuggestionMessage(ProtoMessage):
    """Data of ``suggestion.done``: ``ArtifactEditSuggestion``."""

    text: str
    references: list[SuggestedReferenceMessage]


def suggestion_event_frame(sequence: int, event: SuggestionEvent) -> str:
    """One Server-Sent Event of SuggestArtifactEdit; ``id`` is its sequence on the connection."""
    if isinstance(event, SuggestionStep):
        name, data = "step", SuggestionStepMessage(kind=event.kind, items=list(event.items)).model_dump_json()
    elif isinstance(event, SuggestionDelta):
        name, data = "delta", SuggestionDeltaMessage(text=event.text).model_dump_json()
    elif isinstance(event, SuggestionDone):
        message = SuggestionMessage(
            text=event.text,
            references=[
                SuggestedReferenceMessage(key=entry.key, text=entry.text, source=entry.source)
                for entry in event.references
            ],
        )
        name, data = "done", message.model_dump_json()
    else:
        name, data = "error", json.dumps(rpc_status(event.error), ensure_ascii=False)
    return f"id: {sequence}\nevent: suggestion.{name}\ndata: {data}\n\n"


class CommitArtifactRequest(ProtoMessage):
    text: str
    change_summary: str | None = None
    etag: str | None = None


class EditQuizQuestionRequest(ProtoMessage):
    question: str
    text: str = Field(max_length=4000)
    options: list[Annotated[str, Field(max_length=2000)]]
    correct_choice: Choice
    explanation: str = Field(default="", max_length=4000)

    def edit(self) -> QuestionEdit:
        return QuestionEdit(
            text=self.text,
            options=tuple(self.options),
            answer=LETTERS.index(self.correct_choice),
            explanation=self.explanation,
        )


class RewriteQuizQuestionRequest(ProtoMessage):
    question: str
    note: str = Field(default="", max_length=500)
    overwrite_edited: bool = False


class PublishArtifactRequest(ProtoMessage):
    collection: str
    etag: str | None = None


class PublishArtifactResponse(ProtoMessage):
    item: str


# -- Revisions --------------------------------------------------------------------------------


class ArtifactSnapshotMessage(ProtoMessage):
    mime_type: str | None = None
    text: str | None = None
    content_uri: str | None = None
    evidence_review: EvidenceReviewMessage | None = None
    size_bytes: Int64 | None = None
    structure_version: str | None = None


class ArtifactRevisionMessage(ProtoMessage):
    name: str | None = None
    snapshot: ArtifactSnapshotMessage | None = None
    author: Literal["ASSISTANT", "USER"] | None = None
    creator: str | None = None
    change_summary: str | None = None
    create_time: Timestamp | None = None


class ListArtifactRevisionsResponse(ProtoMessage):
    revisions: list[ArtifactRevisionMessage]
    next_page_token: str | None = None
    total_size: int | None = None


def revision_message(record: RevisionRecord) -> ArtifactRevisionMessage:
    ws, snapshot = record.workspace_id, record.snapshot
    return ArtifactRevisionMessage(
        name=revision_name(ws, record.artifact_id, record.number),
        snapshot=ArtifactSnapshotMessage(
            mime_type=snapshot.mime_type,
            text=snapshot.text,
            content_uri=snapshot.content_uri,
            evidence_review=(
                evidence_review_message(snapshot.evidence_review)
                if snapshot.evidence_review is not None
                else None
            ),
            size_bytes=snapshot.size_bytes,
            structure_version=snapshot.structure_version,
        ),
        author=record.author,
        creator=member_name(ws, record.creator_id) if record.creator_id else None,
        change_summary=record.change_summary,
        create_time=record.create_time,
    )


def parse_revision(value: str, workspace_id: UUID, artifact_id: UUID, *, field: str) -> int:
    """A revision ID, given as its number or as the revision's name."""
    prefix = f"{artifact_name(workspace_id, artifact_id)}/revisions/"
    number = value.removeprefix(prefix)
    if not number.isdigit() or int(number) < 1:
        raise InvalidArgument.for_field(field, f"'{value}' is not a revision of this artifact.")
    return int(number)


# -- Taking a quiz ------------------------------------------------------------------------------

#: An option of a quiz question by its letter.
class QuizPaperQuestionMessage(ProtoMessage):
    """``QuizPaperQuestion``. Output only."""

    number: int
    topic: str | None = None
    text: str
    options: list[str]
    cited: bool


class QuizPaperMessage(ProtoMessage):
    """``QuizPaper`` (ReadQuizPaper). Output only."""

    revision: str
    questions: list[QuizPaperQuestionMessage]


class QuizAnswerMessage(ProtoMessage):
    question: int = Field(ge=1)
    choice: Choice | None = None


class GradeQuizRequest(ProtoMessage):
    revision: str
    answers: list[QuizAnswerMessage]


class QuizGradeMessage(ProtoMessage):
    """``QuizGrade``. Output only."""

    question: int
    correct: bool
    correct_choice: Choice
    explanation: str
    source: QuizSourceMessage | None = None


class GradeQuizResponse(ProtoMessage):
    revision: str
    grades: list[QuizGradeMessage]


def quiz_paper_message(record: QuizPaperRecord) -> QuizPaperMessage:
    return QuizPaperMessage(
        revision=revision_name(record.workspace_id, record.artifact_id, record.revision),
        questions=[
            QuizPaperQuestionMessage(
                number=question.number,
                topic=question.topic or None,
                text=question.text,
                options=list(question.options),
                cited=question.cited,
            )
            for question in record.questions
        ],
    )


def quiz_answers(request: GradeQuizRequest) -> list[QuizAnswer]:
    """GradeQuiz's answers as typed input: a choice becomes its option index."""
    return [
        QuizAnswer(
            question=answer.question,
            choice=LETTERS.index(answer.choice) if answer.choice is not None else None,
        )
        for answer in request.answers
    ]


def grade_quiz_response(record: QuizGradesRecord) -> GradeQuizResponse:
    return GradeQuizResponse(
        revision=revision_name(record.workspace_id, record.artifact_id, record.revision),
        grades=[
            QuizGradeMessage(
                question=grade.question,
                correct=grade.correct,
                correct_choice=LETTERS[grade.correct_choice],  # type: ignore[arg-type]
                explanation=grade.explanation,
                source=(
                    QuizSourceMessage(label=grade.source.label, uri=grade.source.href)
                    if grade.source is not None
                    else None
                ),
            )
            for grade in record.grades
        ],
    )


# -- Filters and orderings ---------------------------------------------------------------------


def artifact_filters(workspace_id: UUID) -> FilterSchema:
    """``filter`` of ListArtifacts: ``kind``, ``space``, ``owner``, ``conversation``, ``state``."""

    def space(name: str) -> object:
        return (
            space_id_by_code(workspace_id, parse_space_name(name, workspace_id, field="filter"))
            if name
            else None
        )

    def conversation(name: str) -> object:
        return (
            conversation_id_by_code(
                workspace_id, parse_conversation_name(name, workspace_id, field="filter")
            )
            if name
            else None
        )

    def owner(name: str) -> UUID:
        return parse_member_name(name, workspace_id, field="filter")

    return FilterSchema(
        {
            "kind": enum(KIND, KINDS),
            "state": enum(ARTIFACT_STATE, STATES),
            "space": resource_name(Artifact.space_id, space),
            "displayName": string(Item.item_name),
            "owner": resource_name(Item.owner_user_id, owner),
            "conversation": resource_name(Artifact.conversation_id, conversation),
        }
    )


ARTIFACT_ORDER = OrderSchema(
    {"createTime": Item.created_at, "updateTime": Item.updated_at},
    tie_breaker=[Item.id],
    default="createTime desc",
)

register_response_message("Artifact", artifact_message)

__all__ = [
    "ARTIFACT_ORDER",
    "ArtifactMessage",
    "ArtifactRevisionMessage",
    "ArtifactTemplateMessage",
    "CommitArtifactRequest",
    "GradeQuizRequest",
    "GradeQuizResponse",
    "ListArtifactRevisionsResponse",
    "ListArtifactTemplatesResponse",
    "ListArtifactsResponse",
    "PublishArtifactRequest",
    "PublishArtifactResponse",
    "QuizPaperMessage",
    "ReviseArtifactRequest",
    "RollbackArtifactRequest",
    "SuggestArtifactEditRequest",
    "UndeleteArtifactRequest",
    "View",
    "artifact_filters",
    "artifact_message",
    "artifact_template_message",
    "artifact_update",
    "grade_quiz_response",
    "new_artifact",
    "parse_revision",
    "quiz_answers",
    "quiz_paper_message",
    "revision_message",
    "template_kind_filter",
]
