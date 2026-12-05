"""Authority schemes: the org-unit, program and course Concepts that metadata, member
affiliations and queries reference (never classification targets).

Applicability (``document.applicability``) and ``Member.affiliation`` split their
Concepts into units and programs by scheme code. A program names its faculty with a
``concept_mappings`` row (``target_system = org-unit``, ``target_code`` = the unit's
notation), since ``broader`` never crosses schemes; a course names its programs the
same way (``target_system = program``).

A course is never applicability: its notation is its code lowercased
(``INPR130285`` → ``inpr130285``), and many courses share a generic name ("Khóa luận
tốt nghiệp", "Toán 1"), so a course is recognized by its code or by a name of
:data:`COURSE_NAME_MIN_WORDS` or more words that only one course carries.
"""

from __future__ import annotations

import re
from uuid import UUID

from bomesh.services.taxonomy.normalize import normalize_label
from bomesh.services.taxonomy.snapshot import TaxonomySnapshot

ORG_UNIT_SCHEME = "org-unit"
PROGRAM_SCHEME = "program"
COURSE_SCHEME = "course"
#: The applicability authorities: their labels take part in query label matching.
#: Courses are matched separately (:func:`course_codes`, :func:`course_names`).
AUTHORITY_SCHEMES = (ORG_UNIT_SCHEME, PROGRAM_SCHEME)
#: An extracted applicability at or above this confidence is explicit
#: (``conversation_loop.md`` "Knowledge retrieval"): ranking may exclude another unit's document. A human-entered or source-stated one always is.
APPLICABILITY_AUTO_THRESHOLD = 0.9
#: A course name names one course only with at least this many words.
COURSE_NAME_MIN_WORDS = 2
#: A course code as printed: 2–6 letters, 6 digits, an optional letter suffix
#: ("INPR130285", "MATH 132401"); case and the space are not significant.
_COURSE_CODE = re.compile(r"\b([A-Za-z]{2,6})[ \t]?(\d{6}[A-Za-z]?)\b")


def program_faculties(taxonomy: TaxonomySnapshot, program_id: UUID) -> frozenset[UUID]:
    """The org-unit Concepts a program names as its faculty (``org-unit`` mappings)."""

    programs = taxonomy.schemes.get(PROGRAM_SCHEME)
    units = taxonomy.schemes.get(ORG_UNIT_SCHEME)
    if programs is None or units is None or program_id not in programs.concepts:
        return frozenset()
    by_notation = {concept.notation: concept.id for concept in units.concepts.values()}
    return frozenset(
        by_notation[code]
        for system, code, _label, _match in programs.concepts[program_id].mappings
        if system == ORG_UNIT_SCHEME and code in by_notation
    )


def program_units(taxonomy: TaxonomySnapshot, program_id: UUID) -> frozenset[UUID]:
    """A program's faculty units with their ancestors."""

    units = taxonomy.schemes.get(ORG_UNIT_SCHEME)
    found: set[UUID] = set()
    for unit in program_faculties(taxonomy, program_id):
        found.add(unit)
        if units is not None:
            found.update(units.ancestors(unit))
    return frozenset(found)


def course_programs(taxonomy: TaxonomySnapshot, course_id: UUID) -> frozenset[UUID]:
    """The program Concepts a course belongs to (``program`` mappings)."""

    courses = taxonomy.schemes.get(COURSE_SCHEME)
    programs = taxonomy.schemes.get(PROGRAM_SCHEME)
    if courses is None or programs is None or course_id not in courses.concepts:
        return frozenset()
    by_notation = {concept.notation: concept.id for concept in programs.concepts.values()}
    return frozenset(
        by_notation[code]
        for system, code, _label, _match in courses.concepts[course_id].mappings
        if system == PROGRAM_SCHEME and code in by_notation
    )


def course_codes(text: str) -> list[str]:
    """The course notations of the course codes printed in ``text``, in text order."""

    return [f"{letters}{digits}".lower() for letters, digits in _COURSE_CODE.findall(text)]


def course_notations(taxonomy: TaxonomySnapshot) -> dict[str, UUID]:
    """Notation → published course Concept."""

    courses = taxonomy.schemes.get(COURSE_SCHEME)
    if courses is None:
        return {}
    return {
        concept.notation: concept.id
        for concept in courses.concepts.values()
        if concept.state == "published"
    }


def course_names(taxonomy: TaxonomySnapshot) -> dict[str, UUID]:
    """Normalized label → the one published course Concept carrying it, for labels of
    at least :data:`COURSE_NAME_MIN_WORDS` words no other course carries."""

    courses = taxonomy.schemes.get(COURSE_SCHEME)
    if courses is None:
        return {}
    carriers: dict[str, set[UUID]] = {}
    for concept in courses.concepts.values():
        if concept.state != "published":
            continue
        for text in (
            *concept.pref_labels.values(),
            *(text for _language, text in concept.alt_labels),
            *(text for _language, text in concept.hidden_labels),
        ):
            label = normalize_label(text)
            if len(label.split()) >= COURSE_NAME_MIN_WORDS:
                carriers.setdefault(label, set()).add(concept.id)
    return {label: next(iter(ids)) for label, ids in carriers.items() if len(ids) == 1}


__all__ = [
    "APPLICABILITY_AUTO_THRESHOLD",
    "AUTHORITY_SCHEMES",
    "COURSE_NAME_MIN_WORDS",
    "COURSE_SCHEME",
    "ORG_UNIT_SCHEME",
    "PROGRAM_SCHEME",
    "course_codes",
    "course_names",
    "course_notations",
    "course_programs",
    "program_faculties",
    "program_units",
]
