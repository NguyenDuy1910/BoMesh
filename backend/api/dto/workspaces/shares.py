"""Share messages, filters and order (``workspaces/{w}/shares/{share}``)."""

from __future__ import annotations

from typing import Literal, get_args
from uuid import UUID

from api.aip import filtering
from api.aip.fieldmask import MutableFields
from api.aip.filtering import FilterSchema
from api.aip.messages import ProtoMessage, Timestamp
from api.aip.ordering import OrderSchema
from bomesh.db.models import ResourceShare
from bomesh.services.artifacts.quiz import QuizQuestion
from bomesh.services.sharing.content import SharedMessage
from bomesh.services.workspaces.shares import (
    OpenedShare,
    ShareDraft,
    ShareRecord,
    ShareResolution,
    share_state_column,
    share_target_column,
)
from bomesh.services.workspaces.records import parse_member_name
from sqlalchemy import func

Kind = Literal["SHARE", "INVITE"]
Audience = Literal["WORKSPACE", "PEOPLE", "ANYONE", "PUBLIC", "INVITED"]
State = Literal["ACTIVE", "EXPIRED", "EXHAUSTED", "REVOKED"]

#: What UpdateShare changes, on a link to a conversation or an artifact.
SHARE_FIELDS = MutableFields(("audience", "invitedEmails", "expireTime"))


class ShareMessage(ProtoMessage):
    name: str | None = None
    kind: Kind | None = None
    target: str | None = None
    role: str | None = None
    audience: Audience | None = None
    recipients: list[str] | None = None
    expire_time: Timestamp | None = None
    max_uses: int | None = None
    use_count: int | None = None
    state: State | None = None
    uri: str | None = None
    creator: str | None = None
    create_time: Timestamp | None = None
    last_use_time: Timestamp | None = None
    invited_emails: list[str] | None = None
    content_time: Timestamp | None = None

    def draft(self) -> ShareDraft:
        """The writable fields; output-only ones are ignored on create."""
        return ShareDraft(
            kind=self.kind,
            target=self.target,
            role=self.role,
            audience=self.audience,
            recipients=tuple(self.recipients or ()),
            invited_emails=tuple(self.invited_emails or ()),
            expire_time=self.expire_time,
            max_uses=self.max_uses,
        )


class ListSharesResponse(ProtoMessage):
    shares: list[ShareMessage]
    next_page_token: str | None = None


class ShareTokenRequest(ProtoMessage):
    token: str


class ShareResolutionMessage(ProtoMessage):
    share: str | None = None
    kind: Kind | None = None
    audience: Audience | None = None
    target: str | None = None
    target_display_name: str | None = None
    workspace_display_name: str | None = None
    role: str | None = None
    can_open: bool
    can_accept: bool
    reason: str | None = None


class SharedSourceMessage(ProtoMessage):
    number: int
    display_name: str


class SharedTurnMessage(ProtoMessage):
    role: Literal["USER", "ASSISTANT"]
    available: bool | None = None
    text: str | None = None
    sources: list[SharedSourceMessage] | None = None
    files: list[str] | None = None


class SharedConversationMessage(ProtoMessage):
    messages: list[SharedTurnMessage]


class SharedQuizQuestionMessage(ProtoMessage):
    topic: str | None = None
    question: str
    options: list[str]
    correct_option: int
    explanation: str | None = None
    source_display_name: str | None = None


class SharedQuizMessage(ProtoMessage):
    questions: list[SharedQuizQuestionMessage]
    withheld_count: int | None = None


class SharedDocumentMessage(ProtoMessage):
    available: bool


class SharedContentMessage(ProtoMessage):
    display_name: str
    shared_by: str | None = None
    content_time: Timestamp
    own: bool | None = None
    conversation: SharedConversationMessage | None = None
    quiz: SharedQuizMessage | None = None
    document: SharedDocumentMessage | None = None


def share_message(record: ShareRecord) -> ShareMessage:
    return ShareMessage(
        name=record.name,
        kind=record.kind,
        target=record.target,
        role=record.role,
        audience=record.audience,
        recipients=record.recipients or None,
        expire_time=record.expires_at,
        max_uses=record.max_uses,
        use_count=record.use_count,
        state=record.state,
        uri=record.uri,
        creator=record.creator,
        create_time=record.created_at,
        last_use_time=record.last_used_at,
        invited_emails=list(record.invited_emails) or None,
        content_time=record.content_at,
    )


def resolution_message(resolution: ShareResolution) -> ShareResolutionMessage:
    return ShareResolutionMessage(
        share=resolution.share,
        kind=resolution.kind,
        audience=resolution.audience,
        target=resolution.target,
        target_display_name=resolution.target_display_name,
        workspace_display_name=resolution.workspace_display_name,
        role=resolution.role,
        can_open=resolution.can_open,
        can_accept=resolution.can_accept,
        reason=resolution.reason,
    )


def shared_content_message(opened: OpenedShare) -> SharedContentMessage:
    content = opened.content
    return SharedContentMessage(
        display_name=opened.display_name,
        shared_by=opened.shared_by,
        content_time=opened.content_at,
        own=opened.own or None,
        conversation=SharedConversationMessage(messages=[_shared_message(m) for m in content.messages])
        if content.messages is not None
        else None,
        quiz=SharedQuizMessage(
            questions=[_shared_question(question) for question in content.quiz.questions],
            withheld_count=content.quiz.withheld_count or None,
        )
        if content.quiz is not None
        else None,
        document=SharedDocumentMessage(available=content.document_available)
        if content.document_available is not None
        else None,
    )


def _shared_message(message: SharedMessage) -> SharedTurnMessage:
    if not message.available:
        return SharedTurnMessage(role=message.role, available=False)
    return SharedTurnMessage(
        role=message.role,
        text=message.text,
        sources=[SharedSourceMessage(number=n, display_name=name) for n, name in message.sources] or None,
        files=list(message.files) or None,
    )


def _shared_question(question: QuizQuestion) -> SharedQuizQuestionMessage:
    return SharedQuizQuestionMessage(
        topic=question.topic or None,
        question=question.text,
        options=list(question.options),
        correct_option=question.answer,
        explanation=question.explanation or None,
        source_display_name=question.source.label if question.source is not None else None,
    )


def share_filters(workspace_id: UUID) -> FilterSchema:
    """ListShares: ``target``, ``kind``, ``state``, ``creator`` and ``audience``."""
    return FilterSchema(
        {
            "target": filtering.string(share_target_column()),
            "kind": filtering.enum(func.upper(ResourceShare.kind), ("SHARE", "INVITE")),
            "state": filtering.enum(
                share_state_column(), ("ACTIVE", "EXPIRED", "EXHAUSTED", "REVOKED")
            ),
            "creator": filtering.resource_name(
                ResourceShare.created_by_user_id,
                lambda name: parse_member_name(name, workspace_id, field="filter"),
            ),
            "audience": filtering.enum(func.upper(ResourceShare.audience), get_args(Audience)),
        }
    )


SHARE_ORDER = OrderSchema(
    {"createTime": ResourceShare.created_at},
    tie_breaker=[ResourceShare.id],
    default="createTime desc",
)

__all__ = [
    "SHARE_ORDER",
    "ListSharesResponse",
    "ShareMessage",
    "ShareResolutionMessage",
    "ShareTokenRequest",
    "resolution_message",
    "share_filters",
    "share_message",
]
