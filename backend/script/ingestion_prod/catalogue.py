"""Source records → BoMesh: the concepts a record names, the profile it states, and the
mapping of source categories to published concepts (with proposals for the rest).

Matching is exact on folded labels (no case, accents, punctuation), notations and
MOET codes against the workspace's PUBLISHED concepts; a label two concepts of a scheme
share matches neither. A course category carrying its code matches the ``course``
authority by notation (the lowercased code) only — never another course of the same
name. A Dewey number (a ``subject`` category of the library catalogue: ``621.314``)
matches the concept whose ``ddc`` closeMatch/exactMatch mapping covers it, the narrowest
first (``ddc:621.3`` = the class and everything under it, ``ddc:620-629`` = a range).
Nothing is guessed and no concept is ever created: an unresolved
``subject``/``program``/``course`` category of enough imported records becomes a
``concept_proposals`` row (``origin = source``) a curator decides.
"""

from __future__ import annotations

import csv
import json
import logging
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import ConceptProposal, ConceptProposalItem, ConceptScheme, Item
from bomesh.runtime import AppRuntime
from bomesh.services.taxonomy.authority import (
    COURSE_SCHEME,
    ORG_UNIT_SCHEME,
    PROGRAM_SCHEME,
)
from bomesh.services.taxonomy.profiles import SourceProfileInput
from bomesh.services.taxonomy.proposal_jobs import create_proposal
from bomesh.services.taxonomy.snapshot import load_published
from script.ingestion_prod.ledger import Ledger
from script.ingestion_prod.profile import ImportSettings, Profile, fold_name

log = logging.getLogger(__name__)

#: The ``concept_mappings`` system of the national (MOET) program codes.
MOET_SYSTEM = "moet-program"
#: The ``concept_mappings`` system of Dewey Decimal Classification numbers.
DDC_SYSTEM = "ddc"
_DDC_MATCHES = ("exact", "close")
_MOET = re.compile(r"(?<!\d)(7\d{6}|8\d{6}|9\d{6})(?!\d)")
_DDC = re.compile(r"\d{3}(?:\.\d+)?")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
#: Documents a proposal names as evidence at most.
MAX_EVIDENCE = 50


@dataclass(frozen=True, slots=True)
class Match:
    scheme: str
    concept_id: UUID
    label: str
    #: ``label``, ``notation``, ``moet`` or ``ddc``.
    how: str


def ddc_covers(target: str, number: str) -> float | None:
    """The width of the ``ddc`` mapping ``target`` (a class ``621.3`` or a range
    ``620-629`` / ``005.1-005.9``) when it covers the Dewey ``number``, else None.
    A class covers its own number and every number under it."""
    low, _, high = target.partition("-")
    if not _DDC.fullmatch(low) or (high and not _DDC.fullmatch(high)):
        return None
    if not high:
        return 10.0 ** -len(low.partition(".")[2]) if number.startswith(low) else None
    places = max(len(low.partition(".")[2]), len(high.partition(".")[2]))
    base, _, fraction = number.partition(".")
    value = float(f"{base}.{fraction[:places]}" if places and fraction else base)
    return float(high) - float(low) + 10.0**-places if float(low) <= value <= float(high) else None


@dataclass
class _Scheme:
    labels: dict[str, UUID] = field(default_factory=dict)
    #: Folded labels more than one concept of the scheme carries (never matched).
    shared: set[str] = field(default_factory=set)
    notations: dict[str, UUID] = field(default_factory=dict)
    moet: dict[str, UUID] = field(default_factory=dict)
    #: (ddc mapping target, concept) of closeMatch/exactMatch mappings.
    ddc: list[tuple[str, UUID]] = field(default_factory=list)
    names: dict[UUID, str] = field(default_factory=dict)


class ConceptIndex:
    """The workspace's published concepts by folded label, notation, MOET code and Dewey mapping."""

    def __init__(self, schemes: Mapping[str, _Scheme], scheme_ids: Mapping[str, UUID]) -> None:
        self._schemes = schemes
        self.scheme_ids = dict(scheme_ids)

    @classmethod
    async def load(cls, runtime: AppRuntime, workspace_id: UUID) -> ConceptIndex:
        async with transaction_scope(runtime.sessions()) as session:
            taxonomy = await load_published(session, workspace_id)
        schemes: dict[str, _Scheme] = {}
        for code, scheme in taxonomy.schemes.items():
            held = schemes.setdefault(code, _Scheme())
            for concept in scheme.concepts.values():
                if concept.state != "published":
                    continue
                name = concept.pref_labels.get("vi") or next(iter(concept.pref_labels.values()), concept.notation)
                held.names[concept.id] = name
                held.notations.setdefault(concept.notation.casefold(), concept.id)
                for text in (
                    *concept.pref_labels.values(),
                    *(label for _language, label in concept.alt_labels),
                    *(label for _language, label in concept.hidden_labels),
                ):
                    if (folded := fold_name(text)) and held.labels.setdefault(folded, concept.id) != concept.id:
                        held.shared.add(folded)
                for system, target, _label, match in concept.mappings:
                    if system == MOET_SYSTEM:
                        held.moet.setdefault(target, concept.id)
                    elif system == DDC_SYSTEM and match in _DDC_MATCHES:
                        held.ddc.append((target, concept.id))
        return cls(schemes, {code: scheme.scheme_id for code, scheme in taxonomy.schemes.items()})

    def has(self, scheme: str) -> bool:
        return scheme in self._schemes

    def name(self, scheme: str, concept_id: UUID) -> str:
        return self._schemes[scheme].names.get(concept_id, str(concept_id))

    def match(self, schemes: Iterable[str], name: str, *, code: str = "") -> Match | None:
        """The first scheme's concept with ``code`` as MOET code or notation, else ``name`` as a
        label (not one the scheme's concepts share; in ``course`` only when no code is given),
        else the narrowest ``ddc`` mapping covering ``code`` as a Dewey number."""
        folded = fold_name(name)
        for scheme in schemes:
            held = self._schemes.get(scheme)
            if held is None:
                continue
            label = "" if folded in held.shared or (scheme == COURSE_SCHEME and code) else folded
            for value, table, how in (
                (code, held.moet, "moet"),
                (code.casefold(), held.notations, "notation"),
                (name.strip().casefold(), held.notations, "notation"),
                (label, held.labels, "label"),
            ):
                if value and value in table:
                    concept_id = table[value]
                    return Match(scheme, concept_id, held.names.get(concept_id, value), how)
            if held.ddc and _DDC.fullmatch(code):
                covering = [(width, target, concept_id) for target, concept_id in held.ddc
                            if (width := ddc_covers(target, code)) is not None]
                if covering:
                    _width, _target, concept_id = min(covering, key=lambda entry: (entry[0], entry[1]))
                    return Match(scheme, concept_id, held.names.get(concept_id, code), "ddc")
        return None

    def program(self, moet_code: str, name: str = "") -> UUID | None:
        if moet_code:
            held = self._schemes.get(PROGRAM_SCHEME)
            if held is not None:
                found = held.moet.get(moet_code) or held.notations.get(f"p-{moet_code}")
                if found is not None:
                    return found
        match = self.match((PROGRAM_SCHEME,), name) if name else None
        return match.concept_id if match else None

    def unit(self, name: str) -> UUID | None:
        match = self.match((ORG_UNIT_SCHEME,), name) if name else None
        return match.concept_id if match else None


# --------------------------------------------------------------------------- one record


def _text(value: Any) -> str:
    return " ".join(str(value).split()) if isinstance(value, str | int) else ""


def _day(value: Any) -> date | None:
    """Only a full ``YYYY-MM-DD`` is a date of the profile (a year or month is not)."""
    text = _text(value)
    if not _DATE.match(text):
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def moet_code(normalized: Mapping[str, Any]) -> str:
    program = normalized.get("program") if isinstance(normalized.get("program"), Mapping) else {}
    identifiers = normalized.get("identifiers") if isinstance(normalized.get("identifiers"), Mapping) else {}
    for value in (program.get("moet_code"), identifiers.get("moet_code")):
        if (text := _text(value)) and _MOET.fullmatch(text):
            return text
    return ""


def category_code(category: Mapping[str, Any]) -> str:
    """The code a category carries: its ``moet_code``, else its ``notation`` (a MOET code on
    program categories, a course code on course categories), else a MOET code in its id or name."""
    for key in ("moet_code", "notation"):
        if value := str(category.get(key) or "").strip():
            return value
    found = _MOET.search(f"{category.get('id', '')} {category.get('name', '')}")
    return found.group(1) if found else ""


def annotate(snapshot: Mapping[str, Any], index: ConceptIndex, settings: ImportSettings) -> dict[str, Any]:
    """The snapshot with each category's matched concept (``concept``: ``scheme: label``)."""
    categories = []
    for category in snapshot.get("categories") or ():
        entry = dict(category)
        entry.pop("concept", None)
        schemes = settings.match_schemes.get(str(category.get("kind") or ""), ())
        name = str(category.get("name") or "")
        if schemes and name:
            match = index.match(schemes, name, code=category_code(category))
            if match is not None:
                entry["concept"] = f"{match.scheme}: {match.label}"
        categories.append(entry)
    return {**snapshot, "categories": categories}


def stated_profile(
    snapshot: Mapping[str, Any], index: ConceptIndex, settings: ImportSettings
) -> SourceProfileInput:
    """What the record states about the document, resolved to the workspace's concepts.

    The issuer is the record's department (else faculty) for kinds a unit issues;
    applicability is the record's program (by MOET code, else name), else its
    faculty, for kinds addressed to them. Dates are full dates only."""
    normalized = snapshot.get("normalized") or {}
    kind = _text(normalized.get("document_type"))
    identifiers = normalized.get("identifiers") if isinstance(normalized.get("identifiers"), Mapping) else {}
    faculty = index.unit(_text(normalized.get("faculty")))
    department = index.unit(_text(normalized.get("department")))
    issuer = (department or faculty) if kind in settings.issuer_kinds else None
    level, units, programs = None, (), ()
    if kind in settings.applicability_kinds:
        program = normalized.get("program") if isinstance(normalized.get("program"), Mapping) else {}
        found = index.program(moet_code(normalized), _text(program.get("name")))
        if found is not None:
            level, programs = "program", (found,)
        elif faculty is not None:
            level, units = "unit", (faculty,)
    return SourceProfileInput(
        metadata=annotate(snapshot, index, settings),
        issuer_id=issuer,
        number=_text(identifiers.get("document_number")) or None,
        issued_on=_day(normalized.get("issued")),
        effective_on=_day(normalized.get("effective_date")),
        level=level,
        unit_ids=units,
        program_ids=programs,
    )


# --------------------------------------------------------------------------- category mapping


@dataclass
class CategoryRow:
    id: str
    source: str
    kind: str
    name: str
    path: str
    parent: str | None
    #: ``category_code``: a MOET code, a course code, a Dewey number, or "".
    code: str = ""
    records: int = 0
    items: list[UUID] = field(default_factory=list)
    match: Match | None = None
    #: matched, unresolved, proposed, already proposed, below threshold, not matched (kind), no scheme
    status: str = ""


def category_rows(
    profile: Profile, ledger: Ledger, categories: Mapping[str, Mapping[str, Any]], index: ConceptIndex
) -> list[CategoryRow]:
    """Every source category with its imported records and documents and its concept match."""
    settings = profile.imports
    rows = {
        cid: CategoryRow(
            id=cid,
            source=cid.partition(":")[0],
            kind=str(category.get("kind") or ""),
            name=str(category.get("name") or ""),
            path=" › ".join(category.get("path") or [category.get("name") or cid]),
            parent=category.get("parent"),
            code=category_code(category),
        )
        for cid, category in categories.items()
    }
    items: dict[str, set[UUID]] = defaultdict(set)
    for record_id, item_id in ledger.query(
        "SELECT DISTINCT f.record_id, d.item_id FROM files f JOIN documents d ON d.sha256 = f.sha256"
        " WHERE f.record_id IS NOT NULL AND d.item_id IS NOT NULL"
    ):
        items[record_id].add(UUID(item_id))
    for record_id, raw in ledger.query(
        "SELECT id, categories FROM records WHERE verdict IN ('import', 'duplicate')"
    ):
        for cid in json.loads(raw):
            row = rows.get(cid)
            if row is None:
                continue
            row.records += 1
            row.items.extend(items.get(record_id, ()))
    for row in rows.values():
        row.items = list(dict.fromkeys(row.items))
        schemes = settings.match_schemes.get(row.kind, ())
        if not schemes:
            row.status = "not matched (kind)"
            continue
        if not any(index.has(scheme) for scheme in schemes):
            row.status = "no scheme"
            continue
        row.match = index.match(schemes, row.name, code=row.code)
        row.status = "matched" if row.match else "unresolved"
    return sorted(rows.values(), key=lambda row: (row.source, row.kind, -row.records, row.path))


async def propose(
    runtime: AppRuntime,
    workspace_id: UUID,
    rows: Sequence[CategoryRow],
    index: ConceptIndex,
    settings: ImportSettings,
    *,
    apply: bool,
) -> int:
    """``new_concept`` proposals (``origin = source``) for unresolved categories of the
    proposal kinds with at least ``proposal_min_records`` imported records; a category
    already proposed in its scheme (any state) only adds new evidence to an open one."""
    created = 0
    for row in rows:
        scheme_code = settings.proposal_schemes.get(row.kind)
        if row.status != "unresolved" or scheme_code is None:
            continue
        if row.records < settings.proposal_min_records or not row.items:
            row.status = "below threshold"
            continue
        scheme_id = index.scheme_ids.get(scheme_code)
        if scheme_id is None:
            row.status = "no scheme"
            continue
        # A course is its code: two courses of one name are two proposals.
        name = f"{row.name} ({row.code})" if scheme_code == COURSE_SCHEME and row.code else row.name
        async with transaction_scope(runtime.sessions()) as session:
            scheme = await session.get(ConceptScheme, scheme_id)
            assert scheme is not None
            existing = [
                proposal
                for proposal in await session.scalars(
                    select(ConceptProposal).where(
                        ConceptProposal.scheme_id == scheme_id, ConceptProposal.origin == "source"
                    )
                )
                # As stored: create_proposal keeps 255 characters of the name.
                if fold_name(proposal.proposal_name) == fold_name(name[:255])
            ]
            live = set(
                await session.scalars(
                    select(Item.id).where(Item.id.in_(row.items), Item.deleted_at.is_(None))
                )
            )
            evidence = [item for item in row.items if item in live][:MAX_EVIDENCE]
            if existing:
                row.status = "already proposed"
                held = existing[0]
                if apply and held.state == "open":
                    have = set(
                        await session.scalars(
                            select(ConceptProposalItem.item_id).where(ConceptProposalItem.proposal_id == held.id)
                        )
                    )
                    session.add_all(
                        ConceptProposalItem(proposal_id=held.id, item_id=item)
                        for item in evidence[: max(0, MAX_EVIDENCE - len(have))]
                        if item not in have
                    )
                continue
            if not evidence:
                row.status = "below threshold"
                continue
            row.status = "proposed" if apply else "to propose"
            if apply:
                await create_proposal(
                    session,
                    scheme,
                    kind="new_concept",
                    origin="source",
                    name=name,
                    definition=(
                        f"Danh mục nguồn {row.id} ({row.path}) của {row.records} bản ghi đã nhập; "
                        "chưa khớp khái niệm đã công bố nào."
                    ),
                    target_concept_id=None,
                    item_ids=evidence,
                )
                created += 1
    return created


def write_mapping(profile: Profile, rows: Sequence[CategoryRow], *, created: datetime) -> tuple[Path, Path]:
    """``reports/concepts-<ts>.md`` (summary by source and kind) and ``.csv`` (every category)."""
    profile.reports.mkdir(parents=True, exist_ok=True)
    stem = profile.reports / f"concepts-{created:%Y%m%d-%H%M%S}"
    with stem.with_suffix(".csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["category", "source", "kind", "path", "parent", "records", "documents", "status", "scheme", "concept", "how"])
        for row in rows:
            writer.writerow(
                [
                    row.id, row.source, row.kind, row.path, row.parent or "", row.records, len(row.items), row.status,
                    row.match.scheme if row.match else "", row.match.label if row.match else "",
                    row.match.how if row.match else "",
                ]
            )
    lines = [f"# Source categories → concepts — {profile.name} ({profile.workspace})", "", f"{created:%Y-%m-%d %H:%M}", ""]
    lines += ["| source | kind | categories | with parent | matched | unresolved | proposed | records |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |"]
    groups: dict[tuple[str, str], list[CategoryRow]] = defaultdict(list)
    for row in rows:
        groups[(row.source, row.kind)].append(row)
    for (source, kind), group in sorted(groups.items()):
        lines.append(
            f"| {source} | {kind} | {len(group)} | {sum(1 for r in group if r.parent)} "
            f"| {sum(1 for r in group if r.match)} "
            f"| {sum(1 for r in group if r.status in ('unresolved', 'below threshold'))} "
            f"| {sum(1 for r in group if r.status in ('proposed', 'to propose', 'already proposed'))} "
            f"| {sum(r.records for r in group)} |"
        )
    unresolved = [row for row in rows if row.status in ("unresolved", "below threshold", "to propose") and row.records]
    if unresolved:
        lines += ["", "## Unresolved categories with imported records (top 100)", "", "| category | kind | path | records | status |", "| --- | --- | --- | ---: | --- |"]
        for row in sorted(unresolved, key=lambda r: -r.records)[:100]:
            lines.append(f"| {row.id} | {row.kind} | {row.path} | {row.records} | {row.status} |")
    stem.with_suffix(".md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return stem.with_suffix(".md"), stem.with_suffix(".csv")


__all__ = [
    "CategoryRow",
    "ConceptIndex",
    "Match",
    "annotate",
    "category_rows",
    "moet_code",
    "propose",
    "stated_profile",
    "write_mapping",
]
