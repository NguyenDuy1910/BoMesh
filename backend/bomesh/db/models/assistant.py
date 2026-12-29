"""Conversations, messages and their citations, artifacts and sandbox sessions."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    CHAR,
    BigInteger,
    CheckConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, TEXT
from sqlalchemy.orm import Mapped, mapped_column

from bomesh.db.models.base import (
    Base,
    CreatedAtMixin,
    JsonObject,
    TimestampMixin,
    UUIDPrimaryKeyMixin,
    choice,
    flag,
    json_array,
    json_object,
    one_of,
    timestamp,
    updated_now,
    uuid_array,
    uuid_fk,
)

SANDBOX_STATUSES = ("active", "expired", "closed")
GENERATION_STATES = ("completed", "interrupted", "failed")
FEEDBACK_RATINGS = ("helpful", "unhelpful")
MESSAGE_ITEM_RELATIONS = ("attachment", "artifact", "read")
ARTIFACT_KINDS = ("file", "draft", "evidence_review", "study_guide", "quiz")
ARTIFACT_AUDIENCES = ("private", "space")
EVIDENCE_CELL_STATES = ("generating", "supported", "partial", "not_found", "failed")
#: A conversation's mode is a key of the mode files (``agent/modes``), not a fixed vocabulary.
CONVERSATION_MODE_PATTERN = "^[a-z][a-z0-9-]{0,62}$"


class Conversation(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """An owner-private conversation in one workspace."""

    __tablename__ = "conversations"
    __table_args__ = (
        UniqueConstraint("tenant_id", "code"),
        Index(None, "tenant_id", "owner_user_id", "last_message_at"),
        Index(None, "tenant_id", "owner_user_id", "updated_at"),
        CheckConstraint(f"mode ~ '{CONVERSATION_MODE_PATTERN}'", name="conversation_mode_is_a_key"),
    )

    tenant_id: Mapped[UUID] = uuid_fk("tenants.id", nullable=False)
    code: Mapped[str] = mapped_column(String(64), nullable=False)
    owner_user_id: Mapped[UUID] = uuid_fk("users.id", nullable=False)
    created_by_session_id: Mapped[UUID] = uuid_fk("access_sessions.id", nullable=False)
    conversation_name: Mapped[str | None] = mapped_column(String(512))
    pinned: Mapped[bool] = flag(False)
    #: ``Conversation.mode``: the assistant mode's key (a mode file), fixed at creation.
    mode: Mapped[str] = choice("ask", 63)
    scope_collection_ids: Mapped[list[UUID]] = uuid_array()
    scope_space_ids: Mapped[list[UUID]] = uuid_array()
    scope_document_ids: Mapped[list[UUID]] = uuid_array()
    summary: Mapped[str | None] = mapped_column(Text)
    summary_updated_at: Mapped[datetime | None] = timestamp()
    #: Agent working state; never exposed.
    state: Mapped[JsonObject] = json_object()
    last_message_at: Mapped[datetime | None] = timestamp()
    deleted_at: Mapped[datetime | None] = timestamp()


class SandboxSession(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Durable recovery metadata for a conversation's sandbox container.

    ``provider_state`` binds the container and its materialized files; Item
    identities stay in the provider-neutral ``manifest``. Neither contains
    workspace output bytes.
    """

    __tablename__ = "sandbox_sessions"
    __table_args__ = (
        Index(None, "tenant_id", "conversation_id", "status"),
        Index(None, "conversation_id", "provider", "status"),
        CheckConstraint(
            one_of("status", SANDBOX_STATUSES), name="sandbox_session_status_is_valid"
        ),
        CheckConstraint("jsonb_typeof(manifest) = 'object'", name="sandbox_manifest_is_object"),
        CheckConstraint(
            "jsonb_typeof(provider_state) = 'object'",
            name="sandbox_provider_state_is_object",
        ),
    )

    tenant_id: Mapped[UUID] = uuid_fk("tenants.id", nullable=False)
    conversation_id: Mapped[UUID] = uuid_fk("conversations.id", nullable=False)
    user_id: Mapped[UUID] = uuid_fk("users.id", nullable=False)
    provider: Mapped[str] = mapped_column(String(64), nullable=False)
    manifest: Mapped[JsonObject] = json_object()
    provider_state: Mapped[JsonObject] = json_object()
    status: Mapped[str] = choice("active")
    last_used_at: Mapped[datetime | None] = timestamp()
    deleted_at: Mapped[datetime | None] = timestamp()


class Message(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Server-owned conversation history.

    A message is active while ``superseded_at`` is null: a retry or edit
    supersedes the replaced turn and everything after it; superseded messages
    are kept for lineage but never reach model context.
    """

    __tablename__ = "messages"
    __table_args__ = (
        UniqueConstraint("conversation_id", "sequence_number"),
        Index(
            None,
            "feedback_rating",
            "feedback_at",
            postgresql_where=text("feedback_rating IS NOT NULL"),
        ),
        CheckConstraint(
            one_of("generation_state", GENERATION_STATES),
            name="message_generation_state_is_valid",
        ),
        CheckConstraint(
            one_of("feedback_rating", FEEDBACK_RATINGS, nullable=True),
            name="message_feedback_rating_is_valid",
        ),
        CheckConstraint(
            "feedback_rating IS NULL OR role = 'assistant'",
            name="feedback_is_on_assistant_messages",
        ),
        CheckConstraint(
            "feedback_rating IS NOT NULL OR (feedback_reason IS NULL "
            "AND feedback_comment IS NULL AND feedback_at IS NULL)",
            name="feedback_is_complete",
        ),
    )

    conversation_id: Mapped[UUID] = uuid_fk("conversations.id", nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    sequence_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
    generation_state: Mapped[str] = choice("completed")
    feedback_rating: Mapped[str | None] = mapped_column(String(16))
    feedback_reason: Mapped[str | None] = mapped_column(String(64))
    feedback_comment: Mapped[str | None] = mapped_column(Text)
    feedback_at: Mapped[datetime | None] = timestamp()
    superseded_at: Mapped[datetime | None] = timestamp()


class MessageItem(CreatedAtMixin, Base):
    """An Item attached to, produced by or read for one message.

    ``read`` names a document (or Work artifact) whose content the assistant opened
    for an answer, cited or not: what a link to the conversation may show depends
    on it (``sharing/content.py``). It never makes the item a resource of later turns.
    """

    __tablename__ = "message_items"
    __table_args__ = (
        Index(None, "message_id", "deleted_at"),
        Index(None, "item_id"),
        CheckConstraint(
            one_of("relation_type", MESSAGE_ITEM_RELATIONS),
            name="message_item_relation_is_valid",
        ),
    )

    message_id: Mapped[UUID] = uuid_fk("messages.id", primary_key=True)
    item_id: Mapped[UUID] = uuid_fk("items.id", primary_key=True)
    relation_type: Mapped[str] = mapped_column(String(16), primary_key=True)
    position: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    deleted_at: Mapped[datetime | None] = timestamp()


class MessageCitation(Base):
    """``Message.citations``: one cited ``CitationTarget`` of an assistant answer, in citation order.

    The target names blocks (``refs``) of one revision's Structured Document;
    ``quote``, ``location`` and ``highlights`` (``Highlight.to_json`` forms) were
    read from those blocks; ``quote`` is the part of them that states the claim.
    ``markers`` are the character offsets (code points) in ``messages.content``
    of the ``[n]`` markers the citation is attached to.
    """

    __tablename__ = "message_citations"
    __table_args__ = (Index(None, "item_id"),)

    message_id: Mapped[UUID] = uuid_fk("messages.id", primary_key=True)
    position: Mapped[int] = mapped_column(Integer, primary_key=True)
    item_id: Mapped[UUID] = uuid_fk("items.id", nullable=False)
    revision_number: Mapped[int] = mapped_column(Integer, nullable=False)
    structure_version: Mapped[str] = mapped_column(CHAR(16), nullable=False)
    refs: Mapped[list[str]] = mapped_column(ARRAY(TEXT), nullable=False)
    quote: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    location: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    highlights: Mapped[list[Any]] = json_array()
    markers: Mapped[list[int]] = mapped_column(
        ARRAY(Integer), nullable=False, default=list, server_default="{}"
    )


class Artifact(Base):
    """Typed Artifact facet of a Document Item in the conversation_artifacts Collection.

    Owner, times and etag are the Item's (``items.owner_user_id``,
    ``created_at``, ``updated_at``); a change to this row bumps the Item's
    ``updated_at``.
    """

    __tablename__ = "artifacts"
    __table_args__ = (
        Index(None, "space_id", "audience"),
        Index(None, "conversation_id"),
        CheckConstraint(one_of("kind", ARTIFACT_KINDS), name="artifact_kind_is_valid"),
        CheckConstraint(
            one_of("audience", ARTIFACT_AUDIENCES), name="artifact_audience_is_valid"
        ),
        CheckConstraint(
            "(kind = 'evidence_review') = (evidence_review IS NOT NULL)",
            name="evidence_review_matches_kind",
        ),
        CheckConstraint(
            "quiz_draft IS NULL OR kind = 'quiz'", name="quiz_draft_matches_kind"
        ),
        CheckConstraint(
            "audience <> 'space' OR space_id IS NOT NULL",
            name="space_artifact_names_space",
        ),
    )

    item_id: Mapped[UUID] = uuid_fk("items.id", primary_key=True)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    conversation_id: Mapped[UUID | None] = uuid_fk("conversations.id")
    space_id: Mapped[UUID | None] = uuid_fk("spaces.id")
    audience: Mapped[str] = choice("private")
    evidence_review: Mapped[JsonObject | None] = mapped_column(JSONB(none_as_null=True))
    #: A QUIZ's questions while they are written (``QuizDraft``); NULL once every one is stored.
    quiz_draft: Mapped[JsonObject | None] = mapped_column(JSONB(none_as_null=True))


class ArtifactSourceItem(Base):
    """``Artifact.sourceItems``, fixed at creation."""

    __tablename__ = "artifact_source_items"
    __table_args__ = (
        Index(None, "item_id"),
        CheckConstraint("position >= 0", name="artifact_source_position_is_valid"),
    )

    artifact_item_id: Mapped[UUID] = uuid_fk("artifacts.item_id", primary_key=True)
    item_id: Mapped[UUID] = uuid_fk("items.id", primary_key=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)


class EvidenceReviewCell(Base):
    """One option x criterion cell of an EVIDENCE_REVIEW matrix."""

    __tablename__ = "evidence_review_cells"
    __table_args__ = (
        CheckConstraint(
            one_of("state", EVIDENCE_CELL_STATES), name="evidence_cell_state_is_valid"
        ),
        CheckConstraint("jsonb_typeof(citations) = 'array'", name="citations_is_array"),
    )

    artifact_item_id: Mapped[UUID] = uuid_fk("artifacts.item_id", primary_key=True)
    option_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    criterion_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    state: Mapped[str] = choice("generating")
    summary: Mapped[str | None] = mapped_column(Text)
    citations: Mapped[list[Any]] = json_array()
    updated_at: Mapped[datetime] = updated_now()
