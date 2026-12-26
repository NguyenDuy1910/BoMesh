"""A report's sections, the numbers its export prints and the fixed words around them.

Numbers are never stored: they follow from the order of the body. Chapters
count the numbered level-1 headings; a section is ``c.s`` and ``c.s.t`` under
numbered headings only, so a heading under an unnumbered one (an introduction,
an appendix) has no number. Figures and tables count per kind within the last
numbered chapter (``Hình 2.1``); before the first numbered chapter they count
on their own (``Hình 1``). Sources are numbered in the order they are first
cited. Pure: no I/O.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from bomesh.services.artifacts.report.body import APPENDIX_WORDS, CAPTION_WORDS, Block, parse_blocks
from bomesh.services.artifacts.report.header import Header, ReportError
from bomesh.services.artifacts.report.inline import marks
from bomesh.services.artifacts.report.text import ReportText


@dataclass(frozen=True, slots=True)
class Section:
    """A heading and its own text: the blocks up to the next heading of any level."""

    #: 1-based position of the heading among all headings of the body.
    index: int
    level: int
    title: str
    #: The heading asks for a number (no ``{-}``, not an appendix chapter).
    numbered: bool
    #: The section is an appendix chapter or lies in one.
    appendix: bool
    #: ``""``, ``"1"``, ``"1.2"`` or ``"1.2.3"``; empty when unnumbered or under an unnumbered heading.
    number: str
    heading: Block
    blocks: tuple[Block, ...]
    #: No own block and no deeper heading directly under it.
    empty: bool
    #: A gap marker in the heading or in the own text.
    has_gap: bool


@dataclass(frozen=True, slots=True)
class Numbering:
    #: Label of every named figure and table (``"Hình 2.1"``); the first holder of a name keeps it.
    captions: dict[str, str]
    #: Keys of ``references`` in the order they are first cited: the n-th prints as ``[n]``.
    citations: tuple[str, ...]
    #: ``(block start, label)`` of every figure and every captioned table, named or not.
    caption_labels: tuple[tuple[int, str], ...]


def sections(report: ReportText) -> tuple[Section, ...]:
    """The report's sections, one per heading, in order."""
    return sections_of(parse_blocks(report.body))


def numbering(report: ReportText) -> Numbering:
    """Caption labels and the order of citations."""
    return numbering_of(parse_blocks(report.body), report.header)


def sections_of(blocks: Sequence[Block]) -> tuple[Section, ...]:
    headings = [index for index, block in enumerate(blocks) if block.kind == "heading"]
    found: list[Section] = []
    counters = _Counters()
    for position, at in enumerate(headings):
        heading = blocks[at]
        following = headings[position + 1] if position + 1 < len(headings) else len(blocks)
        own = tuple(blocks[at + 1 : following])
        deeper = following < len(blocks) and _level(blocks[following]) > _level(heading)
        found.append(
            Section(
                index=position + 1,
                level=_level(heading),
                title=heading.title or "",
                numbered=bool(heading.numbered),
                appendix=counters.enter(heading),
                number=counters.number,
                heading=heading,
                blocks=own,
                empty=not own and not deeper,
                has_gap=any(_has_gap(block) for block in (heading, *own)),
            )
        )
    return tuple(found)


def numbering_of(blocks: Sequence[Block], header: Header) -> Numbering:
    words = labels(header.language)
    chapter = 0
    counts = {"figure": 0, "table": 0}
    captions: dict[str, str] = {}
    caption_labels: list[tuple[int, str]] = []
    citations: list[str] = []
    for block in blocks:
        if block.kind == "heading" and block.level == 1 and block.numbered:
            chapter += 1
            counts = dict.fromkeys(counts, 0)
        elif block.kind == "figure" or (block.kind == "table" and block.caption is not None):
            counts[block.kind] += 1
            number = f"{chapter}.{counts[block.kind]}" if chapter else str(counts[block.kind])
            label = f"{words[block.kind]} {number}"
            caption_labels.append((block.start, label))
            if block.name is not None:
                captions.setdefault(block.name, label)
        if block.kind != "code":
            for mark in marks(block.text):
                if mark.kind == "citation" and mark.value in header.references and mark.value not in citations:
                    citations.append(mark.value)
    return Numbering(captions, tuple(citations), tuple(caption_labels))


class _Counters:
    """Where the outline stands while its headings are read in order."""

    def __init__(self) -> None:
        self.number = ""
        self._chapter = 0
        #: Numbered level-2 and level-3 headings counted under the current parents; ``None``: no numbered parent.
        self._below: list[int | None] = [None, None]
        self._appendix = False

    def enter(self, heading: Block) -> bool:
        """Moves to ``heading``, sets its ``number`` and says whether it lies in an appendix."""
        level = _level(heading)
        numbered = bool(heading.numbered)
        if level == 1:
            self._appendix = bool(heading.appendix)
            self._chapter += numbered
            self._below = [0 if numbered else None, None]
            self.number = str(self._chapter) if numbered else ""
            return self._appendix
        count = self._below[level - 2]
        if level == 2:
            self._below[1] = None
        if not numbered or count is None:
            self.number = ""
            return self._appendix
        self._below[level - 2] = count + 1
        if level == 2:
            self._below[1] = 0
        self.number = ".".join(str(part) for part in (self._chapter, *self._below[: level - 1]))
        return self._appendix


def _level(block: Block) -> int:
    return block.level or 0


def _has_gap(block: Block) -> bool:
    return block.kind != "code" and any(mark.kind == "gap" for mark in marks(block.text))


_LABELS: dict[str, dict[str, Any]] = {
    "vi": {
        "chapter": "CHƯƠNG",
        "figure": "Hình",
        "table": "Bảng",
        "front": {
            "declaration": "Lời cam đoan",
            "acknowledgements": "Lời cảm ơn",
            "summary": "Tóm tắt",
            "contents": "Mục lục",
            "figures": "Danh mục hình",
            "tables": "Danh mục bảng",
            "abbreviations": "Danh mục chữ viết tắt",
            "assignments": "Bảng phân công nhiệm vụ",
            "supervisor_comments": "Nhận xét của giảng viên",
        },
        "references": "Tài liệu tham khảo",
        "appendix": "Phụ lục",
        "gap": "CẦN BỔ SUNG",
        "cover": {
            "supervisor": "Giảng viên hướng dẫn",
            "class_code": "Lớp học phần",
            "students": "Sinh viên thực hiện",
            "course": "Học phần",
            "title": "Đề tài",
        },
        "ai_statement": "Khai báo sử dụng AI",
        "abbreviation_columns": ("Chữ viết tắt", "Ý nghĩa"),
        "assignment_columns": ("STT", "Họ và tên", "MSSV", "Nhiệm vụ", "Tỷ lệ"),
    },
    "en": {
        "chapter": "CHAPTER",
        "figure": "Figure",
        "table": "Table",
        "front": {
            "declaration": "Declaration",
            "acknowledgements": "Acknowledgements",
            "summary": "Abstract",
            "contents": "Table of contents",
            "figures": "List of figures",
            "tables": "List of tables",
            "abbreviations": "List of abbreviations",
            "assignments": "Task assignment",
            "supervisor_comments": "Supervisor's comments",
        },
        "references": "References",
        "appendix": "Appendix",
        "gap": "TO ADD",
        "cover": {
            "supervisor": "Supervisor",
            "class_code": "Class",
            "students": "Students",
            "course": "Course",
            "title": "Topic",
        },
        "ai_statement": "Statement on AI use",
        "abbreviation_columns": ("Abbreviation", "Meaning"),
        "assignment_columns": ("No.", "Full name", "Student ID", "Tasks", "Share"),
    },
}


def labels(language: str) -> dict[str, Any]:
    """The fixed words of a report in ``language`` (``vi`` or ``en``): one table for the export and the clients.

    ``chapter``, ``figure``, ``table``, ``references``, ``appendix``, ``gap``
    and ``ai_statement`` are words; ``front`` maps each front part to its title
    and ``cover`` each labelled cover key to its row label;
    ``abbreviation_columns`` and ``assignment_columns`` are the headers of the
    two front tables; ``caption_words`` and ``appendix_words`` are what is read
    in the body whatever the language.
    """
    words = _LABELS.get(language)
    if words is None:
        raise ReportError("language: must be vi or en")
    return {
        **words,
        "front": dict(words["front"]),
        "cover": dict(words["cover"]),
        "caption_words": CAPTION_WORDS,
        "appendix_words": APPENDIX_WORDS,
    }
