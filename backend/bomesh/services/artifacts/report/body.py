"""A report body as blocks: headings, paragraphs, lists, code, tables and figures.

The grammar is read line by line (lines end at a line feed; a blank line holds
only spaces, tabs or a carriage return):

- a fenced code block runs from a line of three or more backticks or tildes
  (at most three spaces before it) to the next line that holds only as many of
  them or more, or to the end of the body; nothing inside it is read;
- a heading is one line: ``#`` to ``######``, then blanks and the title (or
  nothing). A level deeper than 3 reads as 3. A title ending in ``{-}`` is
  unnumbered; a level-1 title starting with "Phụ lục" or "Appendix" opens an
  appendix (unnumbered too);
- every other run of lines up to a blank line, a heading or a fence is one
  block: a figure when it is the single line ``![caption {#name}](address)``;
  a list when its first line is an item (``- ``, ``* ``, ``+ ``, ``1. ``,
  ``1) ``); a table from the first line that is a GFM header row followed by
  its delimiter row (same number of cells) to the end of the run; otherwise a
  paragraph. Lines of the run before a table are a paragraph of their own;
- a table's caption is the line ``Bảng: text {#name}`` or ``Table: …`` (both
  read whatever the report's language) directly above the header row or apart
  from it by blank lines only. Caption and table are one block; a caption
  line with no table under it is a paragraph.

Offsets are character offsets into the body, ``end`` exclusive and before the
line feed, so ``body[start:end]`` is the block as written. Pure: no I/O.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

from bomesh.services.artifacts.report.inline import NAMED

if TYPE_CHECKING:
    from bomesh.services.artifacts.report.text import ReportText

BlockKind = Literal["heading", "paragraph", "list", "code", "table", "figure"]

#: The deepest heading level a report has; deeper ones read as this.
MAX_LEVEL = 3
#: How an appendix chapter's title starts, lowercase, in either language.
APPENDIX_WORDS = ("phụ lục", "appendix")
#: Words that open a table's caption line, whatever the report's language.
CAPTION_WORDS = ("Bảng", "Table")

_BLANK = " \t\r"
_HEADING = re.compile(r" {0,3}(#{1,6})(?:[ \t]+([^\n]*))?")
_UNNUMBERED = re.compile(r"[ \t]*\{-\}$")
_FENCE = re.compile(r" {0,3}(`{3,}|~{3,})([^\n]*)")
_LIST_ITEM = re.compile(r" {0,3}(?:[-*+]|[0-9]{1,9}[.)])[ \t]+[^ \t\r]")
_FIGURE = re.compile(r"!\[([^\n]*)\]\(([^() \t\r\n]*)\)")
_CAPTION = re.compile(rf"[ \t]*(?:{'|'.join(CAPTION_WORDS)}):[ \t]*([^\n]*)")
_DELIMITER_CELL = re.compile(r"[ \t]*:?-+:?[ \t]*")
_CELL_BREAK = re.compile(r"(?<!\\)\|")


@dataclass(frozen=True, slots=True)
class Block:
    """One block of the body. The fields after ``text`` are set for the kinds that have them."""

    kind: BlockKind
    start: int
    end: int
    #: The block as written: ``body[start:end]``.
    text: str
    #: Heading: 1 to 3.
    level: int | None = None
    #: Heading: the title without its ``#`` marks and ``{-}``.
    title: str | None = None
    #: Heading: carries a number when its place allows one (no ``{-}``, not an appendix chapter).
    numbered: bool | None = None
    #: Heading: a level-1 heading that opens an appendix.
    appendix: bool | None = None
    #: Figure: its caption. Table: its caption, ``None`` when it has no caption line.
    caption: str | None = None
    #: Figure or table: the name ``[#name]`` points to.
    name: str | None = None
    #: Figure: the picture's address; empty when the picture is still to add.
    src: str | None = None


@dataclass(frozen=True, slots=True)
class _Line:
    start: int
    end: int
    text: str

    @property
    def blank(self) -> bool:
        return not self.text.strip(_BLANK)


def blocks(report: ReportText) -> tuple[Block, ...]:
    """Every block of the report's body, in order."""
    return parse_blocks(report.body)


def parse_blocks(body: str) -> tuple[Block, ...]:
    lines = _lines(body)
    found: list[Block] = []
    at = 0
    while at < len(lines):
        line = lines[at]
        if line.blank:
            at += 1
        elif fence := _fence(line.text):
            end = _fence_end(lines, at, fence)
            found.append(_block(body, "code", lines[at], lines[end - 1]))
            at = end
        elif heading := _heading(body, line):
            found.append(heading)
            at += 1
        else:
            end = at + 1
            while end < len(lines) and _continues(lines[end]):
                end += 1
            _read_run(body, lines[at:end], found)
            at = end
    return tuple(found)


def heading_line(level: int, title: str, numbered: bool) -> str:
    """The line a heading is written as."""
    return f"{'#' * level} {title}" + ("" if numbered else " {-}")


def is_appendix_title(title: str) -> bool:
    # A title typed with combining marks is the same title.
    return unicodedata.normalize("NFC", title).lower().startswith(APPENDIX_WORDS)


def _lines(body: str) -> list[_Line]:
    lines: list[_Line] = []
    start = 0
    while start <= len(body):
        end = body.find("\n", start)
        if end < 0:
            end = len(body)
        lines.append(_Line(start, end, body[start:end]))
        start = end + 1
    return lines


def _block(
    body: str,
    kind: BlockKind,
    first: _Line,
    last: _Line,
    *,
    caption: str | None = None,
    name: str | None = None,
    src: str | None = None,
) -> Block:
    return Block(kind, first.start, last.end, body[first.start : last.end], caption=caption, name=name, src=src)


def _continues(line: _Line) -> bool:
    """Whether ``line`` goes on with the run above it: a heading or a fence starts a block without a blank line."""
    return not (line.blank or _fence(line.text) or _HEADING.fullmatch(line.text.rstrip(_BLANK)))


def _fence(text: str) -> str | None:
    """The fence a line opens, or ``None``. ``` `x` ``` on one line is inline code, not a fence."""
    match = _FENCE.fullmatch(text)
    if not match or (match[1][0] == "`" and "`" in match[2]):
        return None
    return match[1]


def _fence_end(lines: list[_Line], opened: int, fence: str) -> int:
    """Index after the code block's last line. An unclosed block takes the rest, without its trailing blank lines."""
    closing = re.compile(rf" {{0,3}}{re.escape(fence[0])}{{{len(fence)},}}[ \t\r]*")
    for index in range(opened + 1, len(lines)):
        if closing.fullmatch(lines[index].text):
            return index + 1
    end = len(lines)
    while lines[end - 1].blank:
        end -= 1
    return end


def _heading(body: str, line: _Line) -> Block | None:
    match = _HEADING.fullmatch(line.text.rstrip(_BLANK))
    if not match:
        return None
    level = min(len(match[1]), MAX_LEVEL)
    written = (match[2] or "").strip(_BLANK)
    title = _UNNUMBERED.sub("", written)
    appendix = level == 1 and is_appendix_title(title)
    return Block(
        "heading",
        line.start,
        line.end,
        body[line.start : line.end],
        level=level,
        title=title,
        numbered=title == written and not appendix,
        appendix=appendix,
    )


def _read_run(body: str, run: list[_Line], found: list[Block]) -> None:
    """Adds the block or blocks of a run of lines that holds no blank line, heading or fence."""
    first, last = run[0], run[-1]
    figure = _FIGURE.fullmatch(first.text.strip(_BLANK)) if len(run) == 1 else None
    if figure:
        caption, name = _named(figure[1])
        found.append(_block(body, "figure", first, last, caption=caption, name=name, src=figure[2]))
        return
    if _LIST_ITEM.match(first.text):
        found.append(_block(body, "list", first, last))
        return
    header = next((i for i in range(len(run) - 1) if _opens_table(run[i].text, run[i + 1].text)), None)
    if header is None:
        found.append(_block(body, "paragraph", first, last))
        return
    written = _caption_line(run[header - 1].text) if header else None
    top = header if written is None else header - 1
    if top:
        found.append(_block(body, "paragraph", first, run[top - 1]))
    start = run[top]
    if written is None and not top and found and found[-1].kind == "paragraph" and "\n" not in found[-1].text:
        # A caption set apart by blank lines: only blank lines lie between two blocks that follow each other.
        written = _caption_line(found[-1].text)
        if written is not None:
            above = found.pop()
            start = _Line(above.start, above.end, above.text)
    caption, name = (None, None) if written is None else _named(written)
    found.append(_block(body, "table", start, last, caption=caption, name=name))


def _caption_line(text: str) -> str | None:
    """What follows ``Bảng:`` / ``Table:`` on a caption line; ``None`` for any other line."""
    match = _CAPTION.fullmatch(text)
    return match[1] if match else None


def _named(caption: str) -> tuple[str, str | None]:
    """A caption's text and the name written at its end."""
    name = NAMED.search(caption)
    return (caption[: name.start()] if name else caption).strip(_BLANK), name[1] if name else None


def _opens_table(header: str, delimiter: str) -> bool:
    """A GFM table starts where a row is followed by a delimiter row with as many cells; both hold a ``|``.

    Without the ``|`` a line of dashes under a line of text is a rule or an underline, not a table.
    """
    if "|" not in header or "|" not in delimiter:
        return False
    cells = _cells(delimiter)
    return all(_DELIMITER_CELL.fullmatch(cell) for cell in cells) and len(_cells(header)) == len(cells)


def _cells(row: str) -> list[str]:
    inner = row.strip(_BLANK)
    inner = inner.removeprefix("|")
    if inner.endswith("|") and not inner.endswith("\\|"):
        inner = inner[:-1]
    return _CELL_BREAK.split(inner)
