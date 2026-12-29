"""Resource shares: every URL the platform hands out (``database_architecture.md``
"Resource shares").

A ``share`` of an item or a space grants nothing. A ``share`` of a conversation
or an artifact is a link: ``public`` (anyone) or ``invited`` (accounts with one
of ``invited_emails``) read what it took at ``content_at``, the messages
``message_ids`` or the revision ``artifact_revision`` (``item_id`` is the
artifact's Item); its URL is the row's ID encrypted, so nothing secret is
stored. An ``invite`` carries the role it grants at the workspace, a space or a
Collection; only the SHA-256 of its secret token is stored.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import ARRAY, CheckConstraint, Index, Integer, String, text
from sqlalchemy.orm import Mapped, mapped_column

from bomesh.db.models.base import (
    Base,
    TimestampMixin,
    UUIDPrimaryKeyMixin,
    one_of,
    timestamp,
    uuid_array,
    uuid_fk,
)

SHARE_KINDS = ("share", "invite")
SHARE_AUDIENCES = ("workspace", "people", "anyone", "public", "invited")
_TARGETS = "item_id, space_id, conversation_id"


class ResourceShare(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A share or invite URL; DeleteShare sets ``revoked_at`` (never undone)."""

    __tablename__ = "resource_shares"
    __table_args__ = (
        Index(None, "tenant_id", "created_by_user_id", "created_at"),
        Index(None, "item_id", postgresql_where=text("item_id IS NOT NULL")),
        Index(None, "space_id", postgresql_where=text("space_id IS NOT NULL")),
        Index(None, "conversation_id", postgresql_where=text("conversation_id IS NOT NULL")),
        Index(None, "recipient_user_ids", postgresql_using="gin"),
        Index(
            "uq_resource_shares_token_hash",
            "token_hash",
            unique=True,
            postgresql_where=text("token_hash IS NOT NULL"),
        ),
        CheckConstraint(one_of("kind", SHARE_KINDS), name="resource_share_kind_is_valid"),
        CheckConstraint(
            one_of("audience", SHARE_AUDIENCES), name="resource_share_audience_is_valid"
        ),
        CheckConstraint(
            f"num_nonnulls({_TARGETS}) <= 1", name="resource_share_has_one_target"
        ),
        CheckConstraint(
            f"kind = 'invite' OR num_nonnulls({_TARGETS}) = 1",
            name="share_names_its_target",
        ),
        CheckConstraint(
            "kind = 'share' OR conversation_id IS NULL",
            name="invite_never_targets_a_conversation",
        ),
        CheckConstraint(
            "(kind = 'invite') = (role_id IS NOT NULL)"
            " AND (kind = 'invite') = (token_hash IS NOT NULL)",
            name="invite_carries_role_and_token",
        ),
        CheckConstraint(
            "(kind = 'invite') = (audience = 'anyone')", name="invite_audience_is_anyone"
        ),
        CheckConstraint(
            "(audience = 'people') = (cardinality(recipient_user_ids) > 0)",
            name="people_audience_names_recipients",
        ),
        CheckConstraint(
            "(audience = 'invited') = (cardinality(invited_emails) > 0)",
            name="invited_audience_names_emails",
        ),
        CheckConstraint(
            "(audience IN ('public', 'invited'))"
            " = (conversation_id IS NOT NULL OR artifact_revision IS NOT NULL)"
            " AND (audience IN ('public', 'invited')) = (content_at IS NOT NULL)",
            name="link_audience_takes_content",
        ),
        CheckConstraint(
            "(conversation_id IS NOT NULL) = (cardinality(message_ids) > 0)",
            name="conversation_link_names_messages",
        ),
        CheckConstraint(
            "artifact_revision IS NULL OR (artifact_revision >= 1 AND item_id IS NOT NULL AND kind = 'share')",
            name="artifact_link_pins_a_revision",
        ),
        CheckConstraint(
            "max_uses IS NULL OR (kind = 'invite' AND max_uses >= 1)",
            name="max_uses_bounds_invites",
        ),
        CheckConstraint(
            "use_count >= 0 AND (max_uses IS NULL OR use_count <= max_uses)",
            name="use_count_within_max_uses",
        ),
    )

    tenant_id: Mapped[UUID] = uuid_fk("tenants.id", nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    item_id: Mapped[UUID | None] = uuid_fk("items.id")
    space_id: Mapped[UUID | None] = uuid_fk("spaces.id")
    conversation_id: Mapped[UUID | None] = uuid_fk("conversations.id")
    role_id: Mapped[UUID | None] = uuid_fk("roles.id")
    audience: Mapped[str] = mapped_column(String(16), nullable=False)
    recipient_user_ids: Mapped[list[UUID]] = uuid_array()
    invited_emails: Mapped[list[str]] = mapped_column(
        ARRAY(String(255)), nullable=False, default=list, server_default=text("'{}'")
    )
    message_ids: Mapped[list[UUID]] = uuid_array()
    artifact_revision: Mapped[int | None] = mapped_column(Integer)
    content_at: Mapped[datetime | None] = timestamp()
    token_hash: Mapped[str | None] = mapped_column(String(64))
    expires_at: Mapped[datetime | None] = timestamp()
    max_uses: Mapped[int | None] = mapped_column(Integer)
    use_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    created_by_user_id: Mapped[UUID] = uuid_fk("users.id", nullable=False)
    last_used_at: Mapped[datetime | None] = timestamp()
    revoked_at: Mapped[datetime | None] = timestamp()


__all__ = ["SHARE_AUDIENCES", "SHARE_KINDS", "ResourceShare"]
