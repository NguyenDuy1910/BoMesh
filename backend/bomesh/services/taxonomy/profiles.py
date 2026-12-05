"""Typed issuance and applicability metadata of Documents (``document_profiles``).

The one writer of ``document_profiles``, ``document_applicability`` and
``document_supersessions``. Processing writes what it extracted
(:func:`write_extracted_profile`) and the value assessment
(:func:`write_assessment`, from ``services.taxonomy.assessment``); the batch
import writes what a source catalogue states (:func:`write_source_profile`);
people set issuance and applicability (UpdateItem ``document.issuance`` /
``document.applicability``) and acknowledge an assessment at publish
(:func:`acknowledge_assessment`).
``field_sources`` marks each field ``extracted``, ``source`` or ``human``:
extraction never overwrites a ``source`` or ``human`` field, and a source
never overwrites a ``human`` one (``document_contract.md`` "Processing").

Superseded documents are resolved by ``document_number`` among the tenant's
live documents (exact, then by ``document_number_key``: ignoring case and
whitespace); the key of a number not found yet stays in
``unresolved_supersedes`` and is resolved when a document with that key gets
its profile. Both lookups are indexed, and resolving locks only the profiles
waiting for that key.
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import Uuid, delete, func, literal, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.models import (
    Concept,
    ConceptScheme,
    DocumentApplicability,
    DocumentProfile,
    DocumentSupersession,
    Item,
)
from bomesh.db.models.knowledge import APPLICABILITY_LEVELS
from bomesh.errors import InvalidArgument
from bomesh.services.taxonomy.authority import ORG_UNIT_SCHEME, PROGRAM_SCHEME

if TYPE_CHECKING:
    from bomesh.services.taxonomy.classification import ExtractedMetadata

ISSUANCE_FIELD = "document.issuance"
APPLICABILITY_FIELD = "document.applicability"
#: ``field_sources`` keys of :class:`IssuanceInput`.
ISSUANCE_SOURCES = (
    "issuer",
    "campus",
    "number",
    "issue_date",
    "effective_date",
    "supersedes",
)
#: ``field_sources`` values extraction leaves alone.
_STATED = ("human", "source")
_NUMBER_LENGTH = 128
_SPACES = re.compile(r"\s+")


@dataclass(frozen=True, slots=True)
class IssuanceInput:
    """``document.issuance`` as a person sets it; ``supersedes`` are Document ids."""

    issuer_id: UUID | None = None
    campus_id: UUID | None = None
    number: str | None = None
    issued_on: date | None = None
    effective_on: date | None = None
    supersedes: tuple[UUID, ...] = ()


@dataclass(frozen=True, slots=True)
class ApplicabilityInput:
    """``document.applicability`` as a person sets it."""

    #: institution | unit | program | cohort; ``None`` = unknown.
    level: str | None = None
    unit_ids: tuple[UUID, ...] = ()
    program_ids: tuple[UUID, ...] = ()
    cohorts: tuple[int, ...] = ()


@dataclass(frozen=True, slots=True)
class ProfileRecord:
    """A Document's issuance and applicability as reads show them."""

    issuer_id: UUID | None
    campus_id: UUID | None
    number: str | None
    issued_on: date | None
    effective_on: date | None
    #: Live superseded Documents.
    supersedes: tuple[UUID, ...]
    level: str | None
    unit_ids: tuple[UUID, ...]
    program_ids: tuple[UUID, ...]
    cohorts: tuple[int, ...]
    applicability_confidence: float | None
    field_sources: Mapping[str, str] = field(default_factory=dict)
    #: The value assessment (None until a revision was assessed).
    assessment: AssessmentRecord | None = None


@dataclass(frozen=True, slots=True)
class AssessmentInput:
    """One revision's value assessment as ``services.taxonomy.assessment`` decided it."""

    #: ok | review | reject
    verdict: str
    #: high | medium | low | none; None without a model answer.
    value: str | None
    flags: tuple[str, ...]
    reasons: tuple[str, ...]
    #: Detector → count.
    evidence: Mapping[str, int]
    #: Near-duplicate Documents of the workspace.
    duplicates: tuple[UUID, ...]
    model: str | None
    prompt_version: str | None
    simhash: int | None


@dataclass(frozen=True, slots=True)
class AssessmentRecord:
    """``document.assessment`` as stored; ``acknowledged_*`` set when someone acknowledged
    revision ``acknowledged_revision`` (reads show it only for the current revision)."""

    verdict: str
    value: str | None
    flags: tuple[str, ...]
    reasons: tuple[str, ...]
    duplicates: tuple[UUID, ...]
    revision_number: int
    acknowledged_revision: int | None = None
    acknowledged_by: UUID | None = None
    acknowledged_at: datetime | None = None
    note: str | None = None


@dataclass(frozen=True, slots=True)
class SourceProfileInput:
    """What a source catalogue record states about a Document (batch import).

    ``None``/empty fields are not stated; ``metadata`` is the record snapshot
    stored whole in ``source_metadata``. Issuer and unit ids name org-unit
    concepts, program ids program concepts of the tenant.
    """

    metadata: Mapping[str, object]
    issuer_id: UUID | None = None
    number: str | None = None
    issued_on: date | None = None
    effective_on: date | None = None
    #: institution | unit | program | cohort; set with ``unit_ids``/``program_ids``.
    level: str | None = None
    unit_ids: tuple[UUID, ...] = ()
    program_ids: tuple[UUID, ...] = ()


# ---- Processing ----------------------------------------------------------------


async def write_extracted_profile(
    session: AsyncSession,
    item_id: UUID,
    tenant_id: UUID,
    metadata: ExtractedMetadata,
    *,
    revision_number: int | None,
) -> None:
    """Write what classification extracted; source and human fields stay, others take the new values.

    A field the revision no longer yields is cleared (it described an older revision).
    """

    profile = await _profile(session, item_id)
    sources = dict(profile.field_sources or {})

    def writable(name: str, present: bool) -> bool:
        if sources.get(name) in _STATED:
            return False
        if present:
            sources[name] = "extracted"
        else:
            sources.pop(name, None)
        return True

    if writable("issuer", metadata.issuer_concept_id is not None):
        profile.issuer_concept_id = metadata.issuer_concept_id
    if writable("campus", metadata.campus_concept_id is not None):
        profile.campus_concept_id = metadata.campus_concept_id
    previous_key = profile.document_number_key
    if writable("number", metadata.number is not None):
        _set_number(
            profile,
            metadata.number[:_NUMBER_LENGTH] if metadata.number is not None else None,
        )
    if writable("issue_date", metadata.issued_on is not None):
        profile.issued_on = metadata.issued_on
    if writable("effective_date", metadata.effective_on is not None):
        profile.effective_on = metadata.effective_on
    applies = bool(
        metadata.level or metadata.unit_ids or metadata.program_ids or metadata.cohorts
    )
    if writable("applicability", applies):
        profile.applicability_level = metadata.level
        profile.applicability_cohorts = sorted(set(metadata.cohorts))
        profile.applicability_confidence = (
            metadata.applicability_confidence if applies else None
        )
        await _replace_applicability(
            session, item_id, (*metadata.unit_ids, *metadata.program_ids)
        )
    if writable("supersedes", bool(metadata.supersedes)):
        await session.execute(
            delete(DocumentSupersession).where(
                DocumentSupersession.item_id == item_id,
                DocumentSupersession.source == "extracted",
            )
        )
        resolved, unresolved = await _resolve_numbers(
            session, tenant_id, item_id, metadata.supersedes
        )
        await _add_supersessions(
            session, ((item_id, target) for target in resolved), source="extracted"
        )
        profile.unresolved_supersedes = unresolved
    profile.field_sources = sources
    profile.revision_number = revision_number
    await session.flush()
    if profile.document_number_key and profile.document_number_key != previous_key:
        await _resolve_pending(session, tenant_id, item_id, profile.document_number_key)


async def write_assessment(
    session: AsyncSession, item_id: UUID, assessment: AssessmentInput, *, revision_number: int
) -> DocumentProfile:
    """Store revision ``revision_number``'s value assessment (replacing an older one).

    The acknowledgement stays as it is: it names the revision it covers, so one
    given for this revision (at publish, before the analysis) still covers it,
    and one for an older revision no longer does.
    """

    profile = await _profile(session, item_id)
    profile.assessment_verdict = assessment.verdict
    profile.assessment_value = assessment.value
    profile.assessment_flags = list(assessment.flags)
    profile.assessment = {
        "reasons": list(assessment.reasons),
        "evidence": dict(assessment.evidence),
        "duplicates": [str(item) for item in assessment.duplicates],
        "model": assessment.model,
        "prompt_version": assessment.prompt_version,
    }
    profile.assessment_revision = revision_number
    profile.content_simhash = assessment.simhash
    await session.flush()
    return profile


async def acknowledge_assessment(
    session: AsyncSession,
    item_id: UUID,
    *,
    revision_number: int,
    user_id: UUID | None,
    note: str,
) -> DocumentProfile:
    """A publisher acknowledged revision ``revision_number``'s assessment (whatever it says,
    or will say once the revision is analyzed); ``user_id`` None for a system publish."""

    profile = await _profile(session, item_id)
    profile.assessment_acknowledged_revision = revision_number
    profile.assessment_acknowledged_by_user_id = user_id
    profile.assessment_acknowledged_at = await session.scalar(select(func.now()))
    profile.assessment_note = note
    await session.flush()
    return profile


async def carry_assessment(
    session: AsyncSession, source_id: UUID, target_id: UUID, *, revision_number: int
) -> None:
    """ApproveContribution NEW_REVISION: the target's new revision has the candidate's
    content, so it takes the candidate's assessment and acknowledgement (if any)."""

    source = await session.get(DocumentProfile, source_id)
    if source is None or (
        source.assessment_verdict is None and source.assessment_acknowledged_at is None
    ):
        return
    target = await _profile(session, target_id)
    if source.assessment_verdict is not None:
        target.assessment_verdict = source.assessment_verdict
        target.assessment_value = source.assessment_value
        target.assessment_flags = list(source.assessment_flags or ())
        target.assessment = dict(source.assessment or {})
        target.assessment_revision = revision_number
        target.content_simhash = source.content_simhash
    # The candidate's acknowledgement covers the content assessed (or, unassessed, its content).
    if source.assessment_acknowledged_at is not None and source.assessment_revision in (
        None,
        source.assessment_acknowledged_revision,
    ):
        target.assessment_acknowledged_revision = revision_number
        target.assessment_acknowledged_by_user_id = source.assessment_acknowledged_by_user_id
        target.assessment_acknowledged_at = source.assessment_acknowledged_at
        target.assessment_note = source.assessment_note
    await session.flush()


def assessment_record(profile: DocumentProfile) -> AssessmentRecord | None:
    """The stored assessment of ``profile``; ``None`` until a revision was assessed."""

    if profile.assessment_verdict is None or profile.assessment_revision is None:
        return None
    details = profile.assessment or {}
    duplicates: list[UUID] = []
    for value in details.get("duplicates") or ():
        try:
            duplicates.append(UUID(str(value)))
        except ValueError:
            continue
    return AssessmentRecord(
        verdict=profile.assessment_verdict,
        value=profile.assessment_value,
        flags=tuple(profile.assessment_flags or ()),
        reasons=tuple(str(reason) for reason in details.get("reasons") or ()),
        duplicates=tuple(duplicates),
        revision_number=profile.assessment_revision,
        acknowledged_revision=profile.assessment_acknowledged_revision,
        acknowledged_by=profile.assessment_acknowledged_by_user_id,
        acknowledged_at=profile.assessment_acknowledged_at,
        note=profile.assessment_note,
    )


# ---- Batch import ----------------------------------------------------------------


async def write_source_profile(
    session: AsyncSession, item_id: UUID, tenant_id: UUID, stated: SourceProfileInput
) -> None:
    """Store the source record and the fields it states (``field_sources`` ``source``).

    A field a person set stays theirs. A field an earlier version of the record
    stated and this one no longer does is cleared (extraction fills it again);
    fields extraction found and the record is silent on stay. Concepts outside
    the tenant's published authority schemes are dropped.
    """

    issuer = stated.issuer_id
    if issuer is not None and not await _authority(session, tenant_id, ORG_UNIT_SCHEME, (issuer,)):
        issuer = None
    units = await _authority(session, tenant_id, ORG_UNIT_SCHEME, stated.unit_ids) if stated.unit_ids else set()
    programs = (
        await _authority(session, tenant_id, PROGRAM_SCHEME, stated.program_ids)
        if stated.program_ids
        else set()
    )
    level = stated.level if stated.level in APPLICABILITY_LEVELS else None
    profile = await _profile(session, item_id)
    sources = dict(profile.field_sources or {})
    profile.source_metadata = dict(stated.metadata)

    def writable(name: str, present: bool) -> bool:
        held = sources.get(name)
        if held == "human" or (not present and held != "source"):
            return False
        if present:
            sources[name] = "source"
        else:
            sources.pop(name, None)
        return True

    if writable("issuer", issuer is not None):
        profile.issuer_concept_id = issuer
    previous_key = profile.document_number_key
    number = stated.number.strip()[:_NUMBER_LENGTH] if stated.number and stated.number.strip() else None
    if writable("number", number is not None):
        _set_number(profile, number)
    if writable("issue_date", stated.issued_on is not None):
        profile.issued_on = stated.issued_on
    if writable("effective_date", stated.effective_on is not None):
        profile.effective_on = stated.effective_on
    applies = bool(level and (units or programs))
    if writable("applicability", applies):
        profile.applicability_level = level if applies else None
        profile.applicability_cohorts = []
        profile.applicability_confidence = 1.0 if applies else None
        await _replace_applicability(
            session,
            item_id,
            [*(u for u in stated.unit_ids if u in units), *(p for p in stated.program_ids if p in programs)],
        )
    profile.field_sources = sources
    await session.flush()
    if profile.document_number_key and profile.document_number_key != previous_key:
        await _resolve_pending(session, tenant_id, item_id, profile.document_number_key)


#: The longest source abstract CLASSIFYING reads (the document part's metadata is bounded).
_HINT_ABSTRACT = 1500
#: Source categories and keywords CLASSIFYING reads at most.
_HINT_ITEMS = 12


def classification_hints(source_metadata: Mapping[str, Any] | None) -> dict[str, str | list[str]]:
    """What CLASSIFYING reads of a Document's source record, as envelope metadata:
    ``source_title``, ``source_abstract``, ``source_keywords`` and
    ``source_categories`` (``Root › … › Name (kind)``, with ``= concept`` when
    the import matched one). Empty without a source record."""

    if not source_metadata:
        return {}
    normalized = source_metadata.get("normalized")
    normalized = normalized if isinstance(normalized, Mapping) else {}
    hints: dict[str, str | list[str]] = {}
    title = normalized.get("title")
    if isinstance(title, str) and title.strip():
        hints["source_title"] = title.strip()
    abstract = normalized.get("abstract")
    if isinstance(abstract, str) and abstract.strip():
        hints["source_abstract"] = " ".join(abstract.split())[:_HINT_ABSTRACT]
    keywords = normalized.get("keywords")
    if isinstance(keywords, list):
        words = [str(word).strip() for word in keywords if str(word).strip()]
        if words:
            hints["source_keywords"] = list(dict.fromkeys(words))[:_HINT_ITEMS]
    categories = source_metadata.get("categories")
    lines: list[str] = []
    for category in categories if isinstance(categories, list) else ():
        if not isinstance(category, Mapping) or category.get("kind") == "navigation":
            continue
        path = category.get("path")
        names = [str(part) for part in path if str(part).strip()] if isinstance(path, list) else []
        line = " › ".join(names or [str(category.get("name") or "")]).strip()
        if not line:
            continue
        if category.get("kind"):
            line += f" ({category['kind']})"
        if category.get("concept"):
            line += f" = {category['concept']}"
        lines.append(line)
    if lines:
        hints["source_categories"] = list(dict.fromkeys(lines))[:_HINT_ITEMS]
    return hints


# ---- People ---------------------------------------------------------------------


async def set_issuance(
    session: AsyncSession, item_id: UUID, tenant_id: UUID, issuance: IssuanceInput
) -> None:
    """UpdateItem ``document.issuance``: every issuance field becomes the person's.

    INVALID_ARGUMENT (``document.issuance.*``) on an issuer or campus outside
    the tenant's org-unit scheme, a number too long, or a superseded Document
    that is not a live document of the tenant (or the Document itself).
    """

    for name, concept_id in (
        ("issuer", issuance.issuer_id),
        ("campus", issuance.campus_id),
    ):
        if concept_id is not None and not await _authority(
            session, tenant_id, ORG_UNIT_SCHEME, (concept_id,)
        ):
            raise InvalidArgument.for_field(
                f"{ISSUANCE_FIELD}.{name}",
                f"The {name} must be a published org-unit concept.",
            )
    if issuance.number is not None and len(issuance.number) > _NUMBER_LENGTH:
        raise InvalidArgument.for_field(
            f"{ISSUANCE_FIELD}.number",
            f"The number is at most {_NUMBER_LENGTH} characters.",
        )
    superseded = tuple(dict.fromkeys(issuance.supersedes))
    if superseded:
        live = set(
            await session.scalars(
                select(Item.id).where(
                    Item.id.in_(superseded),
                    Item.tenant_id == tenant_id,
                    Item.item_kind == "document",
                    Item.deleted_at.is_(None),
                )
            )
        )
        if item_id in superseded or live != set(superseded):
            raise InvalidArgument.for_field(
                f"{ISSUANCE_FIELD}.supersedes",
                "Each superseded item must be another document of the workspace.",
            )
    profile = await _profile(session, item_id)
    previous_key = profile.document_number_key
    profile.issuer_concept_id = issuance.issuer_id
    profile.campus_concept_id = issuance.campus_id
    _set_number(profile, issuance.number.strip() if issuance.number else None)
    profile.issued_on = issuance.issued_on
    profile.effective_on = issuance.effective_on
    profile.unresolved_supersedes = []
    profile.field_sources = {
        **(profile.field_sources or {}),
        **{name: "human" for name in ISSUANCE_SOURCES},
    }
    await session.execute(
        delete(DocumentSupersession).where(DocumentSupersession.item_id == item_id)
    )
    await _add_supersessions(
        session, ((item_id, target) for target in superseded), source="human"
    )
    await session.flush()
    if profile.document_number_key and profile.document_number_key != previous_key:
        await _resolve_pending(session, tenant_id, item_id, profile.document_number_key)


async def set_applicability(
    session: AsyncSession,
    item_id: UUID,
    tenant_id: UUID,
    applicability: ApplicabilityInput,
) -> None:
    """UpdateItem ``document.applicability``: the person's applicability (confidence 1)."""

    if (
        applicability.level is not None
        and applicability.level not in APPLICABILITY_LEVELS
    ):
        raise InvalidArgument.for_field(
            f"{APPLICABILITY_FIELD}.level",
            "The level is not a known applicability level.",
        )
    for name, scheme, ids in (
        ("units", ORG_UNIT_SCHEME, applicability.unit_ids),
        ("programs", PROGRAM_SCHEME, applicability.program_ids),
    ):
        wanted = set(ids)
        if wanted and await _authority(session, tenant_id, scheme, wanted) != wanted:
            raise InvalidArgument.for_field(
                f"{APPLICABILITY_FIELD}.{name}",
                f"Each of {name} must be a published {scheme} concept.",
            )
    if any(not 1900 <= cohort <= 2999 for cohort in applicability.cohorts):
        raise InvalidArgument.for_field(
            f"{APPLICABILITY_FIELD}.cohorts", "A cohort is an entry year such as 2022."
        )
    profile = await _profile(session, item_id)
    profile.applicability_level = applicability.level
    profile.applicability_cohorts = sorted(set(applicability.cohorts))
    profile.applicability_confidence = 1.0
    profile.field_sources = {**(profile.field_sources or {}), "applicability": "human"}
    await _replace_applicability(
        session, item_id, (*applicability.unit_ids, *applicability.program_ids)
    )
    await session.flush()


# ---- Reads and merges ---------------------------------------------------------------


async def profile_records(
    session: AsyncSession, item_ids: Iterable[UUID]
) -> dict[UUID, ProfileRecord]:
    """Issuance and applicability of each Document that has a profile."""

    ids = list(dict.fromkeys(item_ids))
    if not ids:
        return {}
    profiles = list(
        await session.scalars(
            select(DocumentProfile).where(DocumentProfile.item_id.in_(ids))
        )
    )
    if not profiles:
        return {}
    applies: dict[UUID, dict[str, list[UUID]]] = defaultdict(lambda: defaultdict(list))
    for item_id, concept_id, code in (
        await session.execute(
            select(
                DocumentApplicability.item_id,
                DocumentApplicability.concept_id,
                ConceptScheme.code,
            )
            .join(Concept, Concept.id == DocumentApplicability.concept_id)
            .join(ConceptScheme, ConceptScheme.id == Concept.scheme_id)
            .where(DocumentApplicability.item_id.in_(ids))
            .order_by(DocumentApplicability.item_id, Concept.notation)
        )
    ).all():
        applies[item_id][code].append(concept_id)
    superseded: dict[UUID, list[UUID]] = defaultdict(list)
    for item_id, target in (
        await session.execute(
            select(
                DocumentSupersession.item_id, DocumentSupersession.superseded_item_id
            )
            .join(Item, Item.id == DocumentSupersession.superseded_item_id)
            .where(DocumentSupersession.item_id.in_(ids), Item.deleted_at.is_(None))
            .order_by(DocumentSupersession.item_id, DocumentSupersession.created_at)
        )
    ).all():
        superseded[item_id].append(target)
    return {
        profile.item_id: ProfileRecord(
            issuer_id=profile.issuer_concept_id,
            campus_id=profile.campus_concept_id,
            number=profile.document_number,
            issued_on=profile.issued_on,
            effective_on=profile.effective_on,
            supersedes=tuple(superseded.get(profile.item_id, ())),
            level=profile.applicability_level,
            unit_ids=tuple(applies[profile.item_id][ORG_UNIT_SCHEME]),
            program_ids=tuple(applies[profile.item_id][PROGRAM_SCHEME]),
            cohorts=tuple(profile.applicability_cohorts or ()),
            applicability_confidence=profile.applicability_confidence,
            field_sources=dict(profile.field_sources or {}),
            assessment=assessment_record(profile),
        )
        for profile in profiles
    }


async def merge_profiles(
    session: AsyncSession, duplicate_id: UUID, survivor_id: UUID
) -> None:
    """MergeItem: the survivor keeps its profile (else takes the duplicate's), and
    supersessions naming the duplicate name the survivor."""

    duplicate = await session.get(DocumentProfile, duplicate_id, with_for_update=True)
    survivor = await session.get(DocumentProfile, survivor_id, with_for_update=True)
    if duplicate is not None and survivor is None:
        session.add(
            DocumentProfile(
                item_id=survivor_id,
                issuer_concept_id=duplicate.issuer_concept_id,
                campus_concept_id=duplicate.campus_concept_id,
                document_number=duplicate.document_number,
                document_number_key=duplicate.document_number_key,
                issued_on=duplicate.issued_on,
                effective_on=duplicate.effective_on,
                applicability_level=duplicate.applicability_level,
                applicability_cohorts=list(duplicate.applicability_cohorts or ()),
                applicability_confidence=duplicate.applicability_confidence,
                field_sources=dict(duplicate.field_sources or {}),
                unresolved_supersedes=list(duplicate.unresolved_supersedes or ()),
                revision_number=duplicate.revision_number,
                source_metadata=duplicate.source_metadata,
            )
        )
        await session.flush()
        await session.execute(
            pg_insert(DocumentApplicability)
            .from_select(
                ["item_id", "concept_id"],
                select(
                    literal(survivor_id, Uuid), DocumentApplicability.concept_id
                ).where(DocumentApplicability.item_id == duplicate_id),
            )
            .on_conflict_do_nothing()
        )
    for column, other in (
        (DocumentSupersession.item_id, DocumentSupersession.superseded_item_id),
        (DocumentSupersession.superseded_item_id, DocumentSupersession.item_id),
    ):
        moved = select(
            literal(survivor_id, Uuid).label("survivor"),
            other,
            DocumentSupersession.source,
        ).where(column == duplicate_id, other != survivor_id)
        names = (
            ["item_id", "superseded_item_id", "source"]
            if column is DocumentSupersession.item_id
            else ["superseded_item_id", "item_id", "source"]
        )
        await session.execute(
            pg_insert(DocumentSupersession)
            .from_select(names, moved)
            .on_conflict_do_nothing()
        )
    await session.execute(
        delete(DocumentSupersession).where(
            (DocumentSupersession.item_id == duplicate_id)
            | (DocumentSupersession.superseded_item_id == duplicate_id)
        )
    )
    await session.execute(
        delete(DocumentApplicability).where(
            DocumentApplicability.item_id == duplicate_id
        )
    )
    if duplicate is not None:
        await session.delete(duplicate)
    await session.flush()


# ---- Internals ---------------------------------------------------------------------


async def _profile(session: AsyncSession, item_id: UUID) -> DocumentProfile:
    """The Document's profile row, created empty when missing, locked for update."""

    await session.execute(
        pg_insert(DocumentProfile).values(item_id=item_id).on_conflict_do_nothing()
    )
    profile = await session.get(
        DocumentProfile, item_id, with_for_update=True, populate_existing=True
    )
    assert profile is not None
    return profile


async def _replace_applicability(
    session: AsyncSession, item_id: UUID, concept_ids: Sequence[UUID]
) -> None:
    await session.execute(
        delete(DocumentApplicability).where(DocumentApplicability.item_id == item_id)
    )
    for concept_id in dict.fromkeys(concept_ids):
        session.add(DocumentApplicability(item_id=item_id, concept_id=concept_id))
    await session.flush()


async def _add_supersessions(
    session: AsyncSession,
    pairs: Iterable[tuple[UUID, UUID]],
    *,
    source: str,
) -> None:
    """Insert (superseding, superseded) Document pairs in one statement."""

    rows = [
        {"item_id": item_id, "superseded_item_id": target, "source": source}
        for item_id, target in dict.fromkeys(pairs)
        if item_id != target
    ]
    if rows:
        await session.execute(
            pg_insert(DocumentSupersession).values(rows).on_conflict_do_nothing()
        )


async def _authority(
    session: AsyncSession, tenant_id: UUID, scheme_code: str, ids: Iterable[UUID]
) -> set[UUID]:
    """Those of ``ids`` that are published concepts of the tenant's authority scheme."""

    return set(
        await session.scalars(
            select(Concept.id)
            .join(ConceptScheme, ConceptScheme.id == Concept.scheme_id)
            .where(
                Concept.id.in_(list(ids)),
                Concept.tenant_id == tenant_id,
                Concept.state == "published",
                Concept.deleted_at.is_(None),
                ConceptScheme.code == scheme_code,
                ConceptScheme.deleted_at.is_(None),
            )
        )
    )


def _number_key(number: str) -> str:
    """The ``document_number_key`` of a printed number: no whitespace, lower case."""

    return _SPACES.sub("", number).lower()


def _set_number(profile: DocumentProfile, number: str | None) -> None:
    """Set the printed number and its key together (a blank number is none)."""

    key = _number_key(number) if number else ""
    profile.document_number = number if key else None
    profile.document_number_key = key or None


async def _resolve_numbers(
    session: AsyncSession, tenant_id: UUID, item_id: UUID, numbers: Sequence[str]
) -> tuple[list[UUID], list[str]]:
    """Documents with the printed numbers (exact, else the same key), in one query;
    and the keys of the numbers no live document of the tenant has."""

    keys = {number: _number_key(number) for number in dict.fromkeys(numbers)}
    keys = {number: key for number, key in keys.items() if key}
    if not keys:
        return [], []
    candidates = (
        await session.execute(
            select(
                DocumentProfile.item_id,
                DocumentProfile.document_number,
                DocumentProfile.document_number_key,
            )
            .join(Item, Item.id == DocumentProfile.item_id)
            .where(
                DocumentProfile.document_number_key.in_(set(keys.values())),
                Item.tenant_id == tenant_id,
                Item.item_kind == "document",
                Item.deleted_at.is_(None),
                Item.id != item_id,
            )
        )
    ).tuples().all()
    resolved: list[UUID] = []
    unresolved: list[str] = []
    for number, key in keys.items():
        same_key = [(found, printed) for found, printed, other in candidates if other == key]
        exact = [found for found, printed in same_key if printed == number]
        matched = exact or [found for found, _ in same_key]
        if matched:
            resolved.extend(matched)
        else:
            unresolved.append(key)
    return resolved, list(dict.fromkeys(unresolved))


async def _resolve_pending(
    session: AsyncSession, tenant_id: UUID, item_id: UUID, key: str
) -> None:
    """Other documents' unresolved references to ``key`` now name this Document.

    One UPDATE over the profiles whose ``unresolved_supersedes`` holds the key
    (GIN ``@>``): only those rows are locked, not every profile still waiting
    for some number.
    """

    waiting = (
        select(DocumentProfile.item_id)
        .join(Item, Item.id == DocumentProfile.item_id)
        .where(
            DocumentProfile.unresolved_supersedes.contains([key]),
            Item.tenant_id == tenant_id,
            Item.deleted_at.is_(None),
            Item.id != item_id,
        )
    )
    resolved = list(
        await session.scalars(
            update(DocumentProfile)
            .where(DocumentProfile.item_id.in_(waiting))
            .values(
                unresolved_supersedes=func.array_remove(
                    DocumentProfile.unresolved_supersedes, key
                )
            )
            .returning(DocumentProfile.item_id)
            .execution_options(synchronize_session="fetch")
        )
    )
    await _add_supersessions(
        session, ((waiting_id, item_id) for waiting_id in resolved), source="extracted"
    )
    await session.flush()


__all__ = [
    "APPLICABILITY_FIELD",
    "ISSUANCE_FIELD",
    "ApplicabilityInput",
    "AssessmentInput",
    "AssessmentRecord",
    "IssuanceInput",
    "ProfileRecord",
    "SourceProfileInput",
    "acknowledge_assessment",
    "assessment_record",
    "carry_assessment",
    "classification_hints",
    "merge_profiles",
    "profile_records",
    "set_applicability",
    "set_issuance",
    "write_assessment",
    "write_extracted_profile",
    "write_source_profile",
]
