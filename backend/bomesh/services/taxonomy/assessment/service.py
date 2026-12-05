"""Recording a Document's value assessment and the publish gate's acknowledgement.

ANALYZE calls :func:`record_assessment` once per analyzed revision, in the
transaction that writes its classification: the detectors, the near-duplicate
search and the model's answer (the classification call's ``value``, ``flags``
and ``reasons``) give the flags and the :func:`~.verdict.verdict`, written to
``document_profiles``; an open contribution on the Document gets the derived
flags. PublishItem and ApproveContribution call
:func:`require_assessment_acknowledged`: a ``review``/``reject`` assessment of
the current revision blocks publishing (FAILED_PRECONDITION
``ASSESSMENT_REVIEW_REQUIRED``) unless the caller acknowledges it with a note,
which is stored for the current revision and audited (``AcknowledgeAssessment``).
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import BigInteger, cast, func, literal, select
from sqlalchemy.dialects.postgresql import BIT
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.models import Contribution, DocumentProfile, Item, ItemRevision
from bomesh.db.models.knowledge import (
    ASSESSMENT_FLAGS,
    ASSESSMENT_NOTE_LENGTH,
    OPEN_CONTRIBUTION_STATES,
)
from bomesh.errors import FailedPrecondition, InvalidArgument
from bomesh.services.taxonomy.profiles import (
    AssessmentInput,
    acknowledge_assessment,
    carry_assessment,
    write_assessment,
)

from .detectors import (
    DEFAULT_THRESHOLDS,
    DUPLICATE,
    JUNK,
    LOW_VALUE,
    PERSONAL_DATA,
    TEST_CONTENT,
    UNREADABLE,
    Thresholds,
    detect,
)
from .simhash import MAX_DISTANCE, distance, similar_length, simhash
from .verdict import needs_acknowledgement, verdict

if TYPE_CHECKING:
    from bomesh.connector.protocol import Chunk
    from bomesh.services.kernel.context import RequestContext
    from bomesh.services.taxonomy.classification import ClassificationOutcome

#: ``ErrorInfo.reason`` of a publish the assessment blocks.
ASSESSMENT_REVIEW_REQUIRED = "ASSESSMENT_REVIEW_REQUIRED"
#: The request field of the acknowledgement's note (PublishItem, ApproveContribution).
NOTE_FIELD = "assessmentNote"
#: Near duplicates kept per Document.
MAX_DUPLICATES = 5
#: Reasons kept per assessment: the model's, else the detectors'.
MAX_REASONS = 3
_DUPLICATE_REASON = "Gần trùng với tài liệu đã có trong không gian làm việc"
#: ``contributions.flags`` entries this module owns.
_CONTRIBUTION_SOURCE = "assessment"


# --------------------------------------------------------------------------- analyze


async def record_assessment(
    session: AsyncSession,
    item: Item,
    *,
    revision_number: int,
    chunks: Sequence[Chunk],
    outcome: ClassificationOutcome | None,
    thresholds: Thresholds = DEFAULT_THRESHOLDS,
) -> DocumentProfile:
    """Assess revision ``revision_number`` of ``item`` from its chunks and the classification
    ``outcome`` (``None`` without a plan; no model part without a model answer) and store it.

    Without a model answer this time, the model part (value, model flags and reasons) of an
    earlier assessment of the same revision is kept: the revision's text did not change.
    """

    ordered = sorted(chunks, key=lambda chunk: chunk.chunk_index)
    text = "\n".join(chunk.chunk_text for chunk in ordered)
    report = detect(item.item_name or item.file_name or "", text, thresholds=thresholds)
    fingerprint = simhash(text)
    duplicates = (
        await near_duplicates(session, item, fingerprint, len(text))
        if fingerprint is not None
        else ()
    )

    previous = await session.get(DocumentProfile, item.id)
    value: str | None = None
    model_flags: tuple[str, ...] = ()
    model_reasons: tuple[str, ...] = ()
    model: str | None = None
    prompt_version: str | None = None
    if outcome is not None and outcome.model_called:
        from bomesh.document_index.semantic_contextualizer import CLASSIFICATION_PROMPT_VERSION

        value, model_flags, model_reasons = outcome.value, outcome.flags, outcome.reasons
        model, prompt_version = outcome.model, CLASSIFICATION_PROMPT_VERSION
    elif (
        previous is not None
        and previous.assessment_revision == revision_number
        and (previous.assessment or {}).get("model")
    ):
        details = previous.assessment or {}
        value = previous.assessment_value
        model_flags = tuple(flag for flag in previous.assessment_flags or () if flag != DUPLICATE)
        model_reasons = tuple(str(reason) for reason in details.get("reasons") or ())
        model, prompt_version = details.get("model"), details.get("prompt_version")

    raised = set(report.flags) | {flag for flag in model_flags if flag in ASSESSMENT_FLAGS}
    detector_reasons = list(report.reasons)
    if duplicates:
        raised.add(DUPLICATE)
        detector_reasons.append(_DUPLICATE_REASON)
    reasons = list(model_reasons) or detector_reasons
    flags = tuple(flag for flag in ASSESSMENT_FLAGS if flag in raised)
    profile = await write_assessment(
        session,
        item.id,
        AssessmentInput(
            verdict=verdict(flags, value),
            value=value,
            flags=flags,
            reasons=tuple(dict.fromkeys(reason for reason in reasons if reason))[:MAX_REASONS],
            evidence=report.evidence,
            duplicates=tuple(duplicates),
            model=model,
            prompt_version=prompt_version,
            simhash=fingerprint,
        ),
        revision_number=revision_number,
    )
    await _sync_contribution_flags(session, item.id, flags, value, duplicates)
    return profile


async def near_duplicates(
    session: AsyncSession, item: Item, fingerprint: int, characters: int
) -> tuple[UUID, ...]:
    """Live knowledge Documents of the workspace already analyzed whose text is a near
    duplicate of ``item``'s (simhash distance ≤ 3, similar length); published ones
    first, then the oldest. A Document a contribution revises (either way) is not one."""

    revised = select(Contribution.replaces_item_id).where(
        Contribution.item_id == item.id, Contribution.replaces_item_id.is_not(None)
    )
    revising = select(Contribution.item_id).where(Contribution.replaces_item_id == item.id)
    probe = literal(fingerprint, BigInteger)
    rows = await session.execute(
        select(
            DocumentProfile.item_id,
            DocumentProfile.content_simhash,
            DocumentProfile.assessment["evidence"]["characters"].astext,
        )
        .join(Item, Item.id == DocumentProfile.item_id)
        .where(
            Item.tenant_id == item.tenant_id,
            Item.item_kind == "document",
            Item.purpose == "knowledge",
            Item.deleted_at.is_(None),
            Item.id != item.id,
            Item.id.not_in(revised),
            Item.id.not_in(revising),
            DocumentProfile.content_simhash.is_not(None),
            func.bit_count(cast(DocumentProfile.content_simhash.op("#")(probe), BIT(64)))
            <= MAX_DISTANCE,
        )
        .order_by(Item.is_published.desc().nulls_last(), Item.created_at, Item.id)
        .limit(MAX_DUPLICATES * 4)
    )
    found: list[UUID] = []
    for other_id, other_hash, other_characters in rows.tuples():
        if other_hash is None or distance(other_hash, fingerprint) > MAX_DISTANCE:
            continue
        try:
            length = int(other_characters) if other_characters is not None else 0
        except ValueError:
            length = 0
        if similar_length(length, characters):
            found.append(other_id)
        if len(found) >= MAX_DUPLICATES:
            break
    return tuple(found)


def contribution_flags(
    flags: Sequence[str], value: str | None, duplicates: Sequence[UUID]
) -> list[dict[str, Any]]:
    """The ``contributions.flags`` entries an assessment implies: PERSONAL_DATA, DUPLICATE
    (the first near duplicate), JUNK (junk, test content, unreadable), LOW_VALUE."""

    entries: list[dict[str, Any]] = []

    def add(kind: str, related: UUID | None = None) -> None:
        entries.append(
            {
                "flag": kind,
                "related_item_id": str(related) if related else None,
                "source": _CONTRIBUTION_SOURCE,
            }
        )

    if PERSONAL_DATA in flags:
        add(PERSONAL_DATA)
    if DUPLICATE in flags and duplicates:
        add(DUPLICATE, duplicates[0])
    if {JUNK, TEST_CONTENT, UNREADABLE} & set(flags):
        add(JUNK)
    if LOW_VALUE in flags or value in ("low", "none"):
        add(LOW_VALUE)
    return entries


async def assessment_contribution_flags(
    session: AsyncSession, item_id: UUID
) -> list[dict[str, Any]]:
    """The ``contributions.flags`` entries the candidate's stored assessment implies (a
    contribution analyzed again keeps them next to the rule analyzer's)."""

    profile = await session.get(DocumentProfile, item_id)
    if profile is None or profile.assessment_verdict is None:
        return []
    duplicates = []
    for value in (profile.assessment or {}).get("duplicates") or ():
        try:
            duplicates.append(UUID(str(value)))
        except ValueError:
            continue
    return contribution_flags(
        tuple(profile.assessment_flags or ()), profile.assessment_value, duplicates
    )


async def _sync_contribution_flags(
    session: AsyncSession,
    item_id: UUID,
    flags: Sequence[str],
    value: str | None,
    duplicates: Sequence[UUID],
) -> None:
    """Replace the assessment's flags on the Document's open contributions (the rule
    analyzer's own flags stay); a change is a new contribution etag."""

    derived = contribution_flags(flags, value, duplicates)
    for contribution in await session.scalars(
        select(Contribution).where(
            Contribution.item_id == item_id,
            Contribution.state.in_(OPEN_CONTRIBUTION_STATES),
        )
    ):
        current = list(contribution.flags or [])
        kept = [entry for entry in current if entry.get("source") != _CONTRIBUTION_SOURCE]
        if kept + derived != current:
            contribution.flags = kept + derived
            contribution.updated_at = func.now()
    await session.flush()


# --------------------------------------------------------------------------- publish


async def current_revision_number(session: AsyncSession, item: Item) -> int | None:
    """The revision number the Document shows (``items.current_revision_id``)."""

    if item.current_revision_id is None:
        return None
    return await session.scalar(
        select(ItemRevision.revision_number).where(ItemRevision.id == item.current_revision_id)
    )


def _note(acknowledge: bool, note: str | None) -> str | None:
    """The acknowledgement's note, validated (INVALID_ARGUMENT ``assessmentNote``)."""

    text = note.strip() if note is not None else ""
    if not acknowledge:
        if text:
            raise InvalidArgument.for_field(
                NOTE_FIELD, "assessmentNote is only sent with acknowledgeAssessment."
            )
        return None
    if not text:
        raise InvalidArgument.for_field(
            NOTE_FIELD, "assessmentNote is required to acknowledge the assessment."
        )
    if len(text) > ASSESSMENT_NOTE_LENGTH:
        raise InvalidArgument.for_field(
            NOTE_FIELD, f"assessmentNote is at most {ASSESSMENT_NOTE_LENGTH} characters."
        )
    return text


async def require_assessment_acknowledged(
    session: AsyncSession,
    ctx: RequestContext | None,
    item: Item,
    *,
    acknowledge: bool,
    note: str | None,
) -> None:
    """The publish gate (PublishItem, ApproveContribution, the bulk script's publish).

    A current-revision assessment of ``review``/``reject`` nobody acknowledged blocks
    publishing: FAILED_PRECONDITION ``ASSESSMENT_REVIEW_REQUIRED`` with ErrorInfo
    metadata ``verdict``, ``flags`` (comma-separated, UPPER_SNAKE) and ``revisionNumber``.
    With ``acknowledge`` (and a note) the acknowledgement is stored for the current
    revision — also before the revision is assessed — and audited. A revision not
    assessed yet is never blocked (its analysis holds it if flagged).
    """

    text = _note(acknowledge, note)
    revision = await current_revision_number(session, item)
    if text is None:
        profile = await session.get(DocumentProfile, item.id, populate_existing=True)
        if needs_acknowledgement(profile, revision):
            assert profile is not None and revision is not None
            flags = ",".join(flag.upper() for flag in profile.assessment_flags or ())
            raise FailedPrecondition(
                "The document's assessment needs review: acknowledge it "
                "(acknowledgeAssessment with an assessmentNote) to publish it.",
                reason=ASSESSMENT_REVIEW_REQUIRED,
                metadata={
                    "verdict": (profile.assessment_verdict or "").upper(),
                    "flags": flags,
                    "revisionNumber": str(revision),
                },
            )
        return
    if revision is not None:
        await record_acknowledgement(session, ctx, item, note=text, revision_number=revision)


async def record_acknowledgement(
    session: AsyncSession,
    ctx: RequestContext | None,
    item: Item,
    *,
    note: str,
    revision_number: int | None = None,
) -> DocumentProfile | None:
    """Store an acknowledgement of the current (or the given) revision's assessment and
    audit ``AcknowledgeAssessment`` {verdict, flags, note, revisionNumber}; ``ctx`` None
    for a system publish (the bulk script). ``None`` for a Document without content."""

    from bomesh.services.kernel.audit import Audit
    from bomesh.services.knowledge_items.names import item_name

    text = _note(True, note)
    assert text is not None
    revision = (
        revision_number
        if revision_number is not None
        else await current_revision_number(session, item)
    )
    if revision is None:
        return None
    profile = await acknowledge_assessment(
        session,
        item.id,
        revision_number=revision,
        user_id=ctx.user_id if ctx is not None else None,
        note=text,
    )
    assessed = profile.assessment_revision == revision
    await Audit(session).record(
        ctx,
        workspace_id=item.tenant_id,
        category="knowledge",
        action="AcknowledgeAssessment",
        target=item_name(item.tenant_id, item.id),
        details={
            "verdict": (profile.assessment_verdict or "").upper() if assessed else None,
            "flags": [flag.upper() for flag in profile.assessment_flags or ()] if assessed else [],
            "note": text,
            "revisionNumber": revision,
        },
    )
    return profile


async def carry_acknowledgement(
    session: AsyncSession, candidate_id: UUID, target_id: UUID, revision_number: int
) -> None:
    """ApproveContribution NEW_REVISION, after the candidate's content became revision
    ``revision_number`` of the target: the target takes the candidate's assessment and
    acknowledgement (same content)."""

    await carry_assessment(session, candidate_id, target_id, revision_number=revision_number)


__all__ = [
    "ASSESSMENT_REVIEW_REQUIRED",
    "MAX_DUPLICATES",
    "NOTE_FIELD",
    "assessment_contribution_flags",
    "carry_acknowledgement",
    "contribution_flags",
    "current_revision_number",
    "near_duplicates",
    "record_acknowledgement",
    "record_assessment",
    "require_assessment_acknowledged",
]
