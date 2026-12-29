"""The marks a report's prose carries: gaps, citations and cross-references.

A mark is only a mark in prose. Inline code (backticks) and formulas
(``$…$`` on one line, ``$$…$$``) are blanked before anything is looked for,
so ``$a_{[#y]}$`` or `` `[@x]` `` stay what the author wrote. Whitespace in
this grammar is the space, the tab and the carriage return only, and no
pattern relies on ``\\w`` or ``\\s``: a client reads the same text with the
same result. Pure: no I/O.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

_KEY = r"[^ \t\r\n\[\]{}]{1,80}"
#: A place the author still has to fill in. Group 1 is the whole marker, so ``GAP.split`` keeps the markers.
GAP = re.compile(r"(\[(?:CẦN BỔ SUNG|TO ADD)(?:[ \t]*:[^\]\n]*)?\])")
#: ``[@key]``: a citation of ``references.key``.
CITE = re.compile(rf"\[@({_KEY})\]")
#: ``[#name]``: a cross-reference to the figure or table of that name.
CROSS = re.compile(rf"\[#({_KEY})\]")
#: ``{#name}`` closing a caption.
NAMED = re.compile(rf"[ \t]*\{{#({_KEY})\}}[ \t\r]*$")

_BLANKS = " \t\r\n"
_DIGITS = "0123456789"


@dataclass(frozen=True, slots=True)
class Mark:
    """One mark in a text: ``value`` is the gap marker as written, the cited key or the name pointed to."""

    kind: Literal["gap", "citation", "crossref"]
    start: int
    value: str


def prose(text: str) -> str:
    """``text`` with inline code and formulas blanked, character for character."""
    out = list(text)
    at, size = 0, len(text)
    while at < size:
        char = text[at]
        end = at + 1
        if char == "\\":
            # An escaped "`" or "$" opens nothing.
            end = at + 2
        elif char in "`$":
            closing = span_end(text, at)
            if closing >= 0:
                end = closing
                _blank(out, at, end)
            elif char == "`":
                end = at + _run_length(text, at)
        at = end
    return "".join(out)


def span_end(text: str, at: int) -> int:
    """The end (exclusive) of the inline code or formula opening at ``at``, whose content is
    never read for marks; -1 when nothing in ``text`` closes it."""
    if text[at] == "$":
        return _formula_end(text, at)
    run = _run_length(text, at)
    closing = _closing_backticks(text, at + run, run)
    return closing + run if closing >= 0 else -1


def marks(text: str) -> tuple[Mark, ...]:
    """Every mark in ``text``, in the order written. Nothing inside a gap marker is a citation."""
    readable = prose(text)
    found = [Mark("gap", match.start(), match[1]) for match in GAP.finditer(readable)]
    readable = GAP.sub(lambda match: " " * len(match[0]), readable)
    found += [Mark("citation", match.start(), match[1]) for match in CITE.finditer(readable)]
    found += [Mark("crossref", match.start(), match[1]) for match in CROSS.finditer(readable)]
    return tuple(sorted(found, key=lambda mark: mark.start))


def first_gap(text: str) -> str | None:
    """The first gap marker of a header text (plain text: nothing is blanked)."""
    match = GAP.search(text)
    return match[1] if match else None


def _blank(out: list[str], start: int, end: int) -> None:
    for index in range(start, end):
        if out[index] != "\n":
            out[index] = " "


def _run_length(text: str, at: int) -> int:
    end = at
    while end < len(text) and text[end] == "`":
        end += 1
    return end - at


def _closing_backticks(text: str, at: int, run: int) -> int:
    """Start of the next run of exactly ``run`` backticks, or -1: a code span closes with what opened it."""
    while (at := text.find("`", at)) >= 0:
        length = _run_length(text, at)
        if length == run:
            return at
        at += length
    return -1


def _formula_end(text: str, at: int) -> int:
    """The end of the formula opening at ``at`` (exclusive), or -1 when the ``$`` is a plain dollar sign."""
    if text.startswith("$$", at):
        closing = text.find("$$", at + 2)
        return closing + 2 if closing >= 0 else -1
    if at + 1 >= len(text) or text[at + 1] in _BLANKS:
        return -1
    line_end = text.find("\n", at)
    if line_end < 0:
        line_end = len(text)
    index = at + 1
    while index < line_end:
        if text[index] == "\\":
            index += 2
            continue
        # "$5 and $6" is money: a closing "$" follows the formula directly and no digit follows it.
        digit_follows = index + 1 < len(text) and text[index + 1] in _DIGITS
        if text[index] == "$" and text[index - 1] not in _BLANKS and not digit_follows:
            return index + 1
        index += 1
    return -1
