"""Markdown inline text as the runs of a Word paragraph.

Bold, italic, inline code, line breaks, a gap the author still has to fill
(highlighted) and ``$latex$`` as a Word equation. A link or an image prints
as its label: a paper has no links, and an address of the app must never
leave it.

A document type with inline notations of its own (a citation ``[@key]``, a
cross-reference ``[#name]``) passes :class:`TextPattern` handlers: each
writes its own runs or fields where its pattern stands. Formulas, code and
patterns are read before emphasis and never inside one another, so
``$a_1 * b_2$`` is one formula and ``[@a_b]`` one citation. A ``$`` that
opens no formula (a price) is text.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from docx.oxml import OxmlElement
from docx.text.paragraph import Paragraph
from markdown_it import MarkdownIt
from markdown_it.rules_inline import StateInline
from markdown_it.token import Token

from bomesh.services.artifacts.word.base import CODE_INLINE, GAP, add_text
from bomesh.services.artifacts.word.math import latex_to_omml

#: A place the author still has to fill: ``[CẦN BỔ SUNG: …]`` or ``[TO ADD: …]``.
GAP_MARKER = re.compile(r"\[(?:CẦN BỔ SUNG|TO ADD)\b[^\]\n]*\]")
_MATH = "math_inline"
_PATTERN = "text_pattern"


@dataclass(frozen=True, slots=True)
class Look:
    """How the text around a pattern is set, for its handler to match."""

    bold: bool = False
    italic: bool = False


@dataclass(frozen=True, slots=True)
class TextPattern:
    """A notation its owner writes itself.

    ``regex`` is tried where the text has the character ``start`` (the
    pattern's first character); ``write`` receives the paragraph, the match
    and the look of the surrounding text, and adds its own runs or fields.
    """

    start: str
    regex: re.Pattern[str]
    write: Callable[[Paragraph, re.Match[str], Look], None]


def _write_gap(paragraph: Paragraph, match: re.Match[str], look: Look) -> None:
    add_text(paragraph, match.group(0), bold=look.bold or None, italic=look.italic or None, style=GAP)


_GAP_PATTERN = TextPattern("[", GAP_MARKER, _write_gap)


class InlineWriter:
    """Writes Markdown inline text into paragraphs; one instance serves a whole document.

    ``parser`` is the Markdown parser with the formula and pattern rules
    installed (tables and strikethrough on, raw HTML off): a block renderer
    parses with it and hands each inline token's children to
    :meth:`write_tokens`.
    """

    def __init__(self, patterns: Sequence[TextPattern] = ()) -> None:
        self._patterns = (*patterns, _GAP_PATTERN)
        self.parser = MarkdownIt("commonmark", {"html": False}).enable(["table", "strikethrough"])
        self.parser.inline.ruler.before("escape", _MATH, _math_rule)
        self.parser.inline.ruler.before("escape", _PATTERN, self._pattern_rule)
        for pattern in self._patterns:
            self.parser.inline.add_terminator_char(pattern.start)

    def write(self, paragraph: Paragraph, markdown: str, look: Look = Look()) -> None:
        """Append one line of Markdown inline text to ``paragraph``."""
        self.write_tokens(paragraph, self.parser.parseInline(markdown)[0].children or [], look)

    def write_tokens(self, paragraph: Paragraph, tokens: Sequence[Token], look: Look = Look()) -> None:
        """Append the children of an inline token to ``paragraph``."""
        if len(tokens) == 1 and tokens[0].type == _MATH and tokens[0].markup == "$$":
            # A formula alone on its paragraph is displayed: centred, full size.
            display = OxmlElement("m:oMathPara")
            display.append(latex_to_omml(tokens[0].content))
            paragraph._p.append(display)
            return
        bold, italic, strike = int(look.bold), int(look.italic), 0
        for token in tokens:
            kind = token.type
            if kind == "strong_open":
                bold += 1
            elif kind == "strong_close":
                bold -= 1
            elif kind == "em_open":
                italic += 1
            elif kind == "em_close":
                italic -= 1
            elif kind == "s_open":
                strike += 1
            elif kind == "s_close":
                strike -= 1
            elif kind in ("softbreak", "hardbreak"):
                paragraph.add_run().add_break()
            elif kind == _MATH:
                paragraph._p.append(latex_to_omml(token.content))
            elif kind == _PATTERN:
                token.meta["pattern"].write(paragraph, token.meta["match"], Look(bold > 0, italic > 0))
            elif kind == "image":
                self.write_tokens(paragraph, token.children or [], Look(bold > 0, italic > 0))
            elif kind in ("link_open", "link_close"):
                continue  # the label between them is written; the address is not
            elif token.content:
                run = add_text(
                    paragraph,
                    token.content,
                    bold=bold > 0 or None,
                    italic=italic > 0 or None,
                    style=CODE_INLINE if kind == "code_inline" else None,
                )
                if strike > 0:
                    run.font.strike = True

    def _pattern_rule(self, state: StateInline, silent: bool) -> bool:
        for pattern in self._patterns:
            if state.src[state.pos] != pattern.start:
                continue
            match = pattern.regex.match(state.src, state.pos, state.posMax)
            if match is None or match.end() == state.pos:
                continue
            if not silent:
                token = state.push(_PATTERN, "", 0)
                token.content = match.group(0)
                token.meta = {"pattern": pattern, "match": match}
            state.pos = match.end()
            return True
        return False


def _math_rule(state: StateInline, silent: bool) -> bool:
    """``$…$`` and ``$$…$$`` as one formula token; a ``$`` that opens none stays text."""
    source, start = state.src, state.pos
    if source[start] != "$":
        return False
    marker = 2 if source.startswith("$$", start) else 1
    opened = start + marker
    close = _formula_end(source, opened, state.posMax, marker)
    if close is None:
        return False
    if not silent:
        token = state.push(_MATH, "math", 0)
        token.content = source[opened:close].strip()
        token.markup = "$" * marker
    state.pos = close + marker
    return True


def _formula_end(source: str, opened: int, limit: int, marker: int) -> int | None:
    """Where the formula opened before ``opened`` closes, or ``None`` when it is no formula.

    A single ``$`` opens a formula only when a non-space follows it, and the
    next ``$`` closes it only when a non-space precedes it and no digit
    follows: ``$5 and $10`` are two prices. ``\\$`` is never a delimiter.
    """
    if opened >= limit or (marker == 1 and source[opened].isspace()):
        return None
    position = opened
    while position < limit:
        character = source[position]
        if character == "\\":
            position += 2
            continue
        if character == "$":
            break
        position += 1
    else:
        return None
    if position >= limit or position == opened:
        return None
    if marker == 2:
        return position if source.startswith("$$", position) else None
    if source[position - 1].isspace():
        return None
    if position + 1 < limit and source[position + 1].isdigit():
        return None
    return position


def write_plain(paragraph: Paragraph, text: str, *, style: str | None = None) -> None:
    """Append a one-line value exactly as typed — no Markdown — except that a formula
    between ``$…$`` is an equation, by the same rule as in running text.

    What a person types into a field of a form (a title, a name) is theirs to
    the letter: an asterisk or an underscore is no emphasis there.
    """
    start = position = 0
    while (opened := text.find("$", position)) >= 0:
        close = _formula_end(text, opened + 1, len(text), 1)
        if close is None:
            position = opened + 1
            continue
        if text[start:opened]:
            add_text(paragraph, text[start:opened], style=style)
        paragraph._p.append(latex_to_omml(text[opened + 1 : close].strip()))
        start = position = close + 1
    if text[start:]:
        add_text(paragraph, text[start:], style=style)


__all__ = ["GAP_MARKER", "InlineWriter", "Look", "TextPattern", "write_plain"]
