"""A report's text: a header between two ``---`` lines, then the body.

A draft is a report when its text opens with ``---``, a later line is ``---``
and a line between them is ``report: 1``; nothing else makes it one. The two
halves are kept as written, so reading a text and writing it back changes no
byte: the header is only written anew when it is replaced
(:func:`with_header`), the body never. Pure: no I/O.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace

from bomesh.services.artifacts.report.body import MAX_LEVEL, heading_line, parse_blocks
from bomesh.services.artifacts.report.header import (
    HEADER_BYTES,
    Header,
    ReportError,
    dump_header,
    read_header,
    validated,
)

_FENCE = "---"
_OPENING = re.compile(r"---[ \t\r]*\n")
_CLOSING = re.compile(r"^---[ \t\r]*(?:\n|\Z)", re.MULTILINE)
#: The line that makes a draft a report.
_REPORT_LINE = re.compile(r"^report:[ \t]+1[ \t\r]*(?:#[^\n]*)?$", re.MULTILINE)


@dataclass(frozen=True, slots=True)
class ReportText:
    """A report read from its text.

    ``header_source`` is the header exactly as written, its two ``---`` lines
    included; ``body`` is everything after it. Change either through
    :func:`with_header` / :func:`with_body` so the two stay one text.
    """

    header: Header
    header_source: str
    body: str


def is_report(text: object) -> bool:
    """Whether ``text`` is a report. Cheap and never raises: any other draft is an ordinary draft."""
    return isinstance(text, str) and _header_span(text) is not None


def parse(text: str) -> ReportText:
    """The report ``text`` holds; :class:`ReportError` when it is not a report or its header is not valid."""
    span = _header_span(text) if isinstance(text, str) else None
    if span is None:
        raise ReportError("not a report: the text does not open with a header holding report: 1")
    yaml_start, yaml_end, end = span
    _within_limit(text[:end])
    # The YAML starts on the text's second line: messages count lines as the author sees them.
    return ReportText(read_header(text[yaml_start:yaml_end], first_line=2), text[:end], text[end:])


def serialize(report: ReportText) -> str:
    """The report as text: what :func:`parse` read, byte for byte, unless a part was replaced."""
    return report.header_source + report.body


def with_header(report: ReportText, header: Header) -> ReportText:
    """``report`` with another header, written in the fixed key order; the body is untouched."""
    header = validated(header)
    source = f"{_FENCE}\n{dump_header(header)}{_FENCE}\n"
    _within_limit(source)
    return ReportText(header, source, report.body)


def with_body(report: ReportText, body: str) -> ReportText:
    """``report`` with another body; the header keeps every byte."""
    return replace(report, body=body)


def new_report(header: Header, outline: Sequence[tuple[int, str, bool]]) -> ReportText:
    """A report of empty sections: one heading per ``(level, title, numbered)`` of ``outline``."""
    lines = [_outline_line(index, *entry) for index, entry in enumerate(outline)]
    return with_header(ReportText(header, "", "".join(f"\n{line}\n" for line in lines)), header)


def _outline_line(index: int, level: int, title: str, numbered: bool) -> str:
    title = title.strip(" \t")
    if not 1 <= level <= MAX_LEVEL:
        raise ReportError(f"outline[{index}]: a heading level is 1 to {MAX_LEVEL}")
    if not title:
        raise ReportError(f"outline[{index}]: a title is required")
    line = heading_line(level, title, numbered)
    read = parse_blocks(line)
    heading = read[0] if len(read) == 1 and read[0].kind == "heading" else None
    # A title holding a line break or ending in "{-}" would come back as something else.
    if heading is None or heading.title != title or heading.numbered != (numbered and not heading.appendix):
        raise ReportError(f"outline[{index}]: the title cannot be written as a heading")
    return line


def _header_span(text: str) -> tuple[int, int, int] | None:
    """Where the header's YAML starts and ends and where the body starts; ``None`` when ``text`` is not a report."""
    opening = _OPENING.match(text)
    if not opening:
        return None
    closing = _CLOSING.search(text, opening.end())
    if not closing or not _REPORT_LINE.search(text, opening.end(), closing.start()):
        return None
    return opening.end(), closing.start(), closing.end()


def _within_limit(source: str) -> None:
    if len(source.encode("utf-8", "surrogatepass")) > HEADER_BYTES:
        raise ReportError(f"header: is larger than {HEADER_BYTES // 1024} KiB")
