"""What a report's Word file is made of, worked out before a paragraph is written.

The contents and the lists of figures and tables stand before the text they
list, and a sentence may point to a figure further down. So the order of the
whole document is fixed first, from the report text alone
(:mod:`bomesh.services.artifacts.report`): every heading with the number the
heading list will print, every caption with its label, where the statement on
AI use and the references go (before the first appendix, else at the end),
and the bookmark each of them gets. Pure: no Word, no I/O.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal

from bomesh.services.artifacts.report import Block, ReportText, blocks, labels, numbering, sections

MarkKind = Literal["heading", "figure", "table"]
#: Front parts that list marks, and the kind each lists.
LISTS: Mapping[str, MarkKind] = {"contents": "heading", "figures": "figure", "tables": "table"}

#: Word hides bookmarks that start with an underscore from its own list, as it does its own.
_ENTRY_BOOKMARK = "_Toc{:06d}"
_LABEL_BOOKMARK = "_Ref{:06d}"
_SOURCE_BOOKMARK = "_Bib{:06d}"
_FIRST_BOOKMARK = 900000


@dataclass(frozen=True, slots=True)
class Mark:
    """A place the lists point to: a heading or a caption, as its entry reads, and its bookmark."""

    kind: MarkKind
    #: Heading: 1 to 3. Caption: 0.
    level: int
    #: The entry as written: the number or label, then the title or caption (Markdown inline).
    text: str
    bookmark: str


@dataclass(frozen=True, slots=True)
class Heading:
    level: int
    #: What the heading list prints before the title, with its space (``"CHƯƠNG 1. "``, ``"1.2. "``); empty: no number.
    prefix: str
    #: Markdown inline.
    title: str
    bookmark: str

    @property
    def numbered(self) -> bool:
        return bool(self.prefix)


@dataclass(frozen=True, slots=True)
class Caption:
    kind: Literal["figure", "table"]
    #: ``Hình`` / ``Bảng`` / ``Figure`` / ``Table``: also the name of the sequence its number counts in.
    word: str
    #: The chapter part of the number; empty before the first numbered chapter.
    chapter: str
    #: Its count within the chapter.
    count: str
    #: Directly in a numbered chapter: Word's own fields arrive at the same number.
    in_chapter: bool
    #: Markdown inline; may be empty.
    text: str
    #: Around the whole caption: what a list's entry points to.
    bookmark: str
    #: Around the label only: what a cross-reference repeats.
    label_bookmark: str

    @property
    def label(self) -> str:
        return f"{self.word} {self.chapter}.{self.count}" if self.chapter else f"{self.word} {self.count}"


@dataclass(frozen=True, slots=True)
class Outline:
    """The body in the order it is printed, with everything the front parts and the sentences refer to."""

    blocks: tuple[Block, ...]
    #: By the start of the heading's block.
    headings: Mapping[int, Heading]
    #: By the start of the figure's or table's block; a table without a caption line has none.
    captions: Mapping[int, Caption]
    #: By the name ``[#name]`` points to.
    names: Mapping[str, Caption]
    #: Index into ``blocks`` the statement and the references are printed before; ``len(blocks)``: after everything.
    back_at: int
    statement: Heading | None
    references: Heading | None
    #: Keys of the references in printed order (cited ones as first cited, then the others), each with its bookmark.
    sources: Mapping[str, str]
    #: Every heading and caption in printed order.
    marks: tuple[Mark, ...]

    def source_number(self, key: str) -> int | None:
        """The ``[n]`` a reference prints as."""
        for number, known in enumerate(self.sources, 1):
            if known == key:
                return number
        return None

    def listed(self, part: str) -> tuple[Mark, ...]:
        """The marks a front part lists (``contents``, ``figures``, ``tables``)."""
        return tuple(mark for mark in self.marks if mark.kind == LISTS[part])

    def front_parts(self, front: Sequence[str]) -> tuple[str, ...]:
        """The front parts that are printed: a list of figures or tables with nothing to list is left out."""
        return tuple(part for part in front if part not in ("figures", "tables") or self.listed(part))


def outline_of(report: ReportText) -> Outline:
    """The printed order of ``report`` and the bookmarks of everything a list or a sentence points to."""
    header = report.header
    words = labels(header.language)
    body = blocks(report)
    numbers = {section.heading.start: section.number for section in sections(report)}
    counted = numbering(report)
    caption_labels = dict(counted.caption_labels)
    back_at = next(
        (index for index, block in enumerate(body) if block.kind == "heading" and block.appendix), len(body)
    )
    bookmarks = _Bookmarks()
    headings: dict[int, Heading] = {}
    captions: dict[int, Caption] = {}
    names: dict[str, Caption] = {}
    marks: list[Mark] = []
    statement = references = None
    in_chapter = False
    for index, block in enumerate((*body, None)):
        if index == back_at:
            if (header.ai_statement or "").strip():
                statement = _heading(2, "", words["ai_statement"], bookmarks, marks)
            if header.references:
                references = _heading(1, "", words["references"], bookmarks, marks)
        if block is None:
            break
        if block.kind == "heading":
            level = block.level or 1
            if level == 1:
                in_chapter = bool(block.numbered)
            prefix = _prefix(level, numbers.get(block.start, ""), words)
            headings[block.start] = _heading(level, prefix, block.title or "", bookmarks, marks)
        elif block.start in caption_labels and block.kind in ("figure", "table"):
            caption = _caption(block, caption_labels[block.start], in_chapter, bookmarks)
            captions[block.start] = caption
            marks.append(Mark(caption.kind, 0, _entry(caption.label, caption.text), caption.bookmark))
            if block.name is not None:
                names.setdefault(block.name, caption)
    cited = [key for key in counted.citations if key in header.references]
    keys = [*cited, *(key for key in header.references if key not in cited)]
    return Outline(
        blocks=body,
        headings=headings,
        captions=captions,
        names=names,
        back_at=back_at,
        statement=statement,
        references=references,
        sources={key: _SOURCE_BOOKMARK.format(number) for number, key in enumerate(keys, 1)},
        marks=tuple(marks),
    )


class _Bookmarks:
    """Hands out the bookmark names of entries and labels, numbered in printed order."""

    def __init__(self) -> None:
        self._count = 0

    def take(self, pattern: str) -> str:
        self._count += 1
        return pattern.format(_FIRST_BOOKMARK + self._count)


def _prefix(level: int, number: str, words: Mapping[str, Any]) -> str:
    if not number:
        return ""
    return f"{words['chapter']} {number}. " if level == 1 else f"{number}. "


def _heading(level: int, prefix: str, title: str, bookmarks: _Bookmarks, marks: list[Mark]) -> Heading:
    heading = Heading(level, prefix, title, bookmarks.take(_ENTRY_BOOKMARK))
    marks.append(Mark("heading", level, prefix + title, heading.bookmark))
    return heading


def _caption(block: Block, label: str, in_chapter: bool, bookmarks: _Bookmarks) -> Caption:
    word, _, number = label.rpartition(" ")
    chapter, _, count = number.rpartition(".")
    assert block.kind in ("figure", "table")
    return Caption(
        kind=block.kind,
        word=word,
        chapter=chapter,
        count=count,
        in_chapter=in_chapter and bool(chapter),
        text=block.caption or "",
        bookmark=bookmarks.take(_ENTRY_BOOKMARK),
        label_bookmark=bookmarks.take(_LABEL_BOOKMARK),
    )


def _entry(label: str, text: str) -> str:
    return f"{label}. {text}" if text else label


__all__ = ["LISTS", "Caption", "Heading", "Mark", "MarkKind", "Outline", "outline_of"]
