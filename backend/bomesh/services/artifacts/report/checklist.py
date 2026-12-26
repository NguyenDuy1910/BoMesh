"""What a report still needs from its author, computed from the text and never written by a model.

Each check says where it is: a header key, or a section (1-based among the
headings) and a block (1-based in the section's own text; ``None`` for the
heading itself). Text before the first heading belongs to no section. Order:
the cover, the front parts, the body as written, then the reference list.

``detail`` by code: the gap marker for ``cover_gap`` / ``front_gap`` /
``section_gap`` / ``reference_incomplete`` (empty when the text is simply
empty); the caption's label (``Hình 2.1``) for ``caption_unmentioned`` /
``figure_missing_file`` / ``name_duplicate``; empty otherwise. Pure: no I/O.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Literal

from bomesh.services.artifacts.report.body import Block, parse_blocks
from bomesh.services.artifacts.report.header import COVER_KEYS, DOC_ADDRESS, FRONT_TEXTS, Header
from bomesh.services.artifacts.report.inline import Mark, first_gap, marks
from bomesh.services.artifacts.report.outline import numbering_of, sections_of
from bomesh.services.artifacts.report.text import ReportText

CheckCode = Literal[
    "cover_gap",
    "front_gap",
    "section_empty",
    "section_gap",
    "reference_incomplete",
    "citation_unknown",
    "crossref_unknown",
    "caption_unmentioned",
    "figure_missing_file",
    "name_duplicate",
]


@dataclass(frozen=True, slots=True)
class Check:
    code: CheckCode
    section: int | None
    block: int | None
    #: The header key, the reference key, the cited key or the figure's or table's name the check is about.
    key: str | None
    detail: str


def checks(report: ReportText) -> tuple[Check, ...]:
    """Every place of ``report`` that still needs the author."""
    header = report.header
    blocks = parse_blocks(report.body)
    outline = sections_of(blocks)
    body = _Body(header, blocks)
    found = [*_cover(header), *_front(header)]
    body_start = outline[0].heading.start if outline else len(report.body)
    unsectioned = [block for block in blocks if block.start < body_start]
    for position, block in enumerate(unsectioned, 1):
        found += body.checks(None, position, block)
    for section in outline:
        if section.empty:
            found.append(Check("section_empty", section.index, None, None, ""))
        found += body.checks(section.index, None, section.heading)
        for position, block in enumerate(section.blocks, 1):
            found += body.checks(section.index, position, block)
    found += _references(header)
    return tuple(found)


def _cover(header: Header) -> Iterator[Check]:
    """A cover key that is present must say something; a report always names an author."""
    for key in COVER_KEYS:
        if key == "students":
            if all(_incomplete(student.name) for student in header.students):
                yield Check("cover_gap", None, None, key, "")
            continue
        value = getattr(header, key)
        if value is not None and _incomplete(value):
            yield Check("cover_gap", None, None, key, first_gap(value) or "")


def _front(header: Header) -> Iterator[Check]:
    for part in header.front:
        if part in FRONT_TEXTS:
            text = getattr(header, part) or ""
            if _incomplete(text):
                yield Check("front_gap", None, None, part, first_gap(text) or "")


def _references(header: Header) -> Iterator[Check]:
    for key, reference in header.references.items():
        if _incomplete(reference.text):
            yield Check("reference_incomplete", None, None, key, first_gap(reference.text) or "")


def _incomplete(text: str) -> bool:
    return not text.strip() or first_gap(text) is not None


class _Body:
    """What the checks of one block need from the whole body."""

    def __init__(self, header: Header, blocks: tuple[Block, ...]) -> None:
        self._references = header.references
        numbers = numbering_of(blocks, header)
        self._names = numbers.captions
        self._labels = dict(numbers.caption_labels)
        self._marks = {block.start: marks(block.text) for block in blocks if block.kind != "code"}
        self._pointed = {mark.value for found in self._marks.values() for mark in found if mark.kind == "crossref"}
        self._named: set[str] = set()

    def checks(self, section: int | None, position: int | None, block: Block) -> Iterator[Check]:
        for mark in self._marks.get(block.start, ()):
            code = self._mark_code(mark)
            if code is not None:
                key = None if mark.kind == "gap" else mark.value
                yield Check(code, section, position, key, mark.value if mark.kind == "gap" else "")
        if block.kind not in ("figure", "table"):
            return
        label = self._labels.get(block.start, "")
        duplicate = block.name is not None and block.name in self._named
        if block.name is not None:
            self._named.add(block.name)
        if duplicate:
            yield Check("name_duplicate", section, position, block.name, label)
        if block.kind == "figure" and not DOC_ADDRESS.fullmatch(block.src or ""):
            yield Check("figure_missing_file", section, position, block.name, label)
        # A second holder of a name is reported as such: once renamed it is checked like any other.
        if not duplicate and block.name not in self._pointed:
            yield Check("caption_unmentioned", section, position, block.name, label)

    def _mark_code(self, mark: Mark) -> CheckCode | None:
        if mark.kind == "gap":
            return "section_gap"
        if mark.kind == "citation":
            return None if mark.value in self._references else "citation_unknown"
        return None if mark.value in self._names else "crossref_unknown"
