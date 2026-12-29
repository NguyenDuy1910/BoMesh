"""Long-running operations, requestId idempotency and platform health history."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    SmallInteger,
    String,
    Text,
    select,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, column_property, mapped_column

from bomesh.db.models.base import (
    Base,
    CreatedAtMixin,
    JsonObject,
    UUIDPrimaryKeyMixin,
    one_of,
    timestamp,
    updated_now,
    uuid_column,
    uuid_fk,
)
from bomesh.db.models.workspaces import Tenant

OPERATION_VERBS = (
    "createWorkspace",
    "exportAuditEvents",
    "exportUsage",
    "createArtifact",
    "reviseArtifact",
    "publishConceptScheme",
)
#: Who served a call (``AiProvider`` ID).
AI_PROVIDERS = ("openai", "openrouter", "opencode")
#: What a call was for; :data:`AI_COUNTED_PURPOSES` count toward the monthly limits.
AI_USAGE_PURPOSES = ("chat", "quiz", "report", "search", "document_processing", "other")
AI_COUNTED_PURPOSES = ("chat", "quiz", "report", "search")
HEALTH_STATUSES = ("healthy", "degraded", "unhealthy", "not_configured")


class RequestIdempotency(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """One successful idempotent write (AIP-155 ``requestId``)."""

    __tablename__ = "request_idempotency"
    __table_args__ = (
        Index(
            "uq_request_idempotency_user_request",
            "user_id",
            "request_id",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
        Index(None, "expires_at"),
    )

    user_id: Mapped[UUID | None] = uuid_fk("users.id")
    request_id: Mapped[UUID] = uuid_column(nullable=False)
    method: Mapped[str] = mapped_column(String(64), nullable=False)
    parent: Mapped[str] = mapped_column(Text, nullable=False)
    request_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    result_name: Mapped[str] = mapped_column(Text, nullable=False)
    expires_at: Mapped[datetime] = timestamp(nullable=False)


class Operation(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """A google.longrunning.Operation; reads are own-only."""

    __tablename__ = "operations"
    __table_args__ = (
        Index(None, "user_id", "created_at"),
        Index(None, "user_id", "verb", "created_at"),
        Index(None, "user_id", "target"),
        Index(None, "expires_at"),
        CheckConstraint(one_of("verb", OPERATION_VERBS), name="operation_verb_is_valid"),
        CheckConstraint(
            "progress_percent BETWEEN 0 AND 100", name="operation_progress_is_valid"
        ),
        CheckConstraint(
            "result_name IS NULL OR result_expires_at IS NULL",
            name="operation_result_is_one_kind",
        ),
    )

    user_id: Mapped[UUID] = uuid_fk("users.id", nullable=False)
    tenant_id: Mapped[UUID | None] = uuid_fk("tenants.id")
    verb: Mapped[str] = mapped_column(String(64), nullable=False)
    target: Mapped[str] = mapped_column(Text, nullable=False)
    progress_percent: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, default=0, server_default="0"
    )
    cancel_requested_at: Mapped[datetime | None] = timestamp()
    finished_at: Mapped[datetime | None] = timestamp()
    error: Mapped[JsonObject | None] = mapped_column(JSONB(none_as_null=True))
    #: The response resource; null for exports.
    result_name: Mapped[str | None] = mapped_column(Text)
    #: Exports only: the CSV is
    #: ``bomesh.storage.keys.export_key(workspace_code, id)`` and is deleted after this time.
    result_expires_at: Mapped[datetime | None] = timestamp()
    expires_at: Mapped[datetime] = timestamp(nullable=False)

    if TYPE_CHECKING:
        workspace_code: Mapped[str | None]


#: The owning workspace's immutable ``code`` (``None`` for a platform
#: operation): the scope of an export's object key.
Operation.workspace_code = column_property(  # type: ignore[misc]
    select(Tenant.__table__.c.code)
    .where(Tenant.__table__.c.id == Operation.__table__.c.tenant_id)
    .correlate_except(Tenant)
    .scalar_subquery(),
    expire_on_flush=False,
)


class PlatformHealthCheck(UUIDPrimaryKeyMixin, Base):
    """One periodic probe of one service; components and incidents derive from it."""

    __tablename__ = "platform_health_checks"
    __table_args__ = (
        Index(None, "service", "checked_at"),
        CheckConstraint(one_of("status", HEALTH_STATUSES), name="health_status_is_valid"),
    )

    checked_at: Mapped[datetime] = timestamp(nullable=False)
    service: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    error_category: Mapped[str | None] = mapped_column(String(64))
    latency_ms: Mapped[int | None] = mapped_column(Integer)

class AiUsageDay(UUIDPrimaryKeyMixin, Base):
    """AI use of one day, summed from the usage each provider response reports.

    One counter per day, workspace, person, model and purpose: a call adds to it, so the
    table grows with days and people, never with calls."""

    __tablename__ = "ai_usage_days"
    __table_args__ = (
        Index(
            "uq_ai_usage_days_key",
            "tenant_id",
            "usage_date",
            "user_id",
            "provider",
            "model",
            "purpose",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
        Index(None, "usage_date"),
        CheckConstraint(one_of("provider", AI_PROVIDERS), name="provider_is_valid"),
        CheckConstraint(one_of("purpose", AI_USAGE_PURPOSES), name="purpose_is_valid"),
    )

    usage_date: Mapped[date] = mapped_column(Date, nullable=False)
    tenant_id: Mapped[UUID | None] = uuid_fk("tenants.id")
    user_id: Mapped[UUID | None] = uuid_fk("users.id")
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    model: Mapped[str] = mapped_column(String(255), nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    request_count: Mapped[int] = mapped_column(BigInteger, nullable=False, server_default="0")
    input_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, server_default="0")
    cached_input_tokens: Mapped[int] = mapped_column(
        BigInteger, nullable=False, server_default="0"
    )
    output_tokens: Mapped[int] = mapped_column(BigInteger, nullable=False, server_default="0")
    cost_usd: Mapped[Decimal | None] = mapped_column(Numeric(14, 6))
    updated_at: Mapped[datetime] = updated_now()
