"""Ordinary Markdown text as a Word document: a draft, a study guide, an evidence review.

Headings, paragraphs, bullet and numbered lists (one nested level; deeper
ones are set at the second), tables, fenced code and block quotes, each as a
paragraph of its style (:mod:`.base`); inline text through :mod:`.inline`.
Horizontal rules are layout of the screen and are left out.

:func:`write_markdown` writes into a document another renderer owns (the
body of a report section); :func:`markdown_docx` is the whole file.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from docx.document import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Cm, Pt
from docx.text.paragraph import Paragraph
from markdown_it.token import Token

from bomesh.services.artifacts.word.base import (
    BODY,
    CODE,
    HEADINGS,
    LIST_BULLET,
    LIST_INDENTS,
    LIST_NUMBER,
    QUOTE,
    TITLE,
    PageLook,
    add_page_number,
    add_table,
    add_text,
    column_widths,
    document_bytes,
    list_id,
    new_document,
    restart_list,
    set_list,
    set_title,
    text_width,
)
from bomesh.services.artifacts.word.inline import InlineWriter

_ALIGNMENTS = {
    "text-align:left": WD_ALIGN_PARAGRAPH.LEFT,
    "text-align:center": WD_ALIGN_PARAGRAPH.CENTER,
    "text-align:right": WD_ALIGN_PARAGRAPH.RIGHT,
}
#: Space above the paragraph that follows a table or a block of code (points).
_AFTER_BLOCK = 8


def markdown_docx(title: str, markdown: str) -> bytes:
    """``markdown`` as a Word file.

    ``title`` heads the document only when the text does not open with a
    level-1 heading of its own (it would say the same thing twice).
    """
    document = new_document(PageLook())
    add_page_number(document.sections[0])
    set_title(document, title)
    inline = InlineWriter()
    tokens = inline.parser.parse(markdown)
    opens_with_title = bool(tokens) and tokens[0].type == "heading_open" and tokens[0].tag == "h1"
    if title.strip() and not opens_with_title:
        add_text(document.add_paragraph(style=TITLE), title.strip())
    _Blocks(document, inline, HEADINGS).write(tokens)
    return document_bytes(document)


def write_markdown(
    document: Document,
    markdown: str,
    inline: InlineWriter,
    *,
    headings: Sequence[str] = HEADINGS,
) -> None:
    """Append the blocks of ``markdown`` to ``document``.

    ``headings`` are the styles of heading levels 1, 2, 3 … (deeper levels
    take the last).
    """
    _Blocks(document, inline, headings).write(inline.parser.parse(markdown))


@dataclass(slots=True)
class _List:
    """An open list: the number id its items are on, and whether its next paragraph opens an item."""

    style: str
    number_id: int
    level: int
    opens_item: bool = False


class _Blocks:
    """Walks the block tokens of one Markdown text and writes each as paragraphs or a table."""

    def __init__(self, document: Document, inline: InlineWriter, headings: Sequence[str]) -> None:
        self._document = document
        self._inline = inline
        self._headings = headings
        self._lists: list[_List] = []
        self._quotes = 0
        self._after_block = False

    def write(self, tokens: Sequence[Token]) -> None:
        position = 0
        while position < len(tokens):
            token = tokens[position]
            kind = token.type
            if kind == "heading_open":
                level = min(int(token.tag[1:]), len(self._headings))
                self._inline_paragraph(self._headings[level - 1], tokens[position + 1])
                position += 2
            elif kind == "paragraph_open":
                self._paragraph(tokens[position + 1])
                position += 2
            elif kind in ("bullet_list_open", "ordered_list_open"):
                self._open_list(token)
            elif kind in ("bullet_list_close", "ordered_list_close"):
                self._lists.pop()
            elif kind == "list_item_open":
                self._lists[-1].opens_item = True
            elif kind == "blockquote_open":
                self._quotes += 1
            elif kind == "blockquote_close":
                self._quotes -= 1
            elif kind in ("fence", "code_block"):
                self._code(token.content)
            elif kind == "table_open":
                position = self._table(tokens, position)
            position += 1

    # -- Blocks -------------------------------------------------------------

    def _new_paragraph(self, style: str) -> Paragraph:
        paragraph = self._document.add_paragraph(style=style)
        if self._after_block:
            paragraph.paragraph_format.space_before = Pt(_AFTER_BLOCK)
            self._after_block = False
        return paragraph

    def _inline_paragraph(self, style: str, inline: Token) -> Paragraph:
        paragraph = self._new_paragraph(style)
        self._inline.write_tokens(paragraph, inline.children or [])
        return paragraph

    def _paragraph(self, inline: Token) -> None:
        if not self._lists:
            self._inline_paragraph(QUOTE if self._quotes else BODY, inline)
            return
        current = self._lists[-1]
        paragraph = self._inline_paragraph(current.style, inline)
        indent, hanging = LIST_INDENTS[current.level]
        if current.opens_item:
            current.opens_item = False
            set_list(paragraph, current.number_id, current.level)
            if current.level:
                # Stated on the paragraph: a style's indent would win over the list level's.
                paragraph.paragraph_format.left_indent = Cm(indent)
                paragraph.paragraph_format.first_line_indent = Cm(-hanging)
        else:
            # A further paragraph of the same item: under its text, without a marker.
            set_list(paragraph, 0)
            paragraph.paragraph_format.left_indent = Cm(indent)
            paragraph.paragraph_format.first_line_indent = Cm(0)

    def _open_list(self, token: Token) -> None:
        level = min(len(self._lists), len(LIST_INDENTS) - 1)
        if token.type == "bullet_list_open":
            self._lists.append(_List(LIST_BULLET, list_id(self._document, LIST_BULLET), level))
            return
        start = token.attrGet("start")
        number_id = restart_list(
            self._document,
            list_id(self._document, LIST_NUMBER),
            start=int(start) if start is not None else 1,
            level=level,
        )
        self._lists.append(_List(LIST_NUMBER, number_id, level))

    def _code(self, content: str) -> None:
        """One paragraph per line, so a long listing breaks across pages between lines."""
        for line in content.rstrip("\n").split("\n"):
            add_text(self._new_paragraph(CODE), line)
        self._after_block = True

    def _table(self, tokens: Sequence[Token], opened: int) -> int:
        """Write the table that opens at ``opened``; returns the position of its closing token."""
        rows: list[list[str]] = []
        aligns: list[WD_ALIGN_PARAGRAPH | None] = []
        position = opened + 1
        while tokens[position].type != "table_close":
            token = tokens[position]
            if token.type == "tr_open":
                rows.append([])
            elif token.type in ("th_open", "td_open"):
                if len(rows) == 1:
                    style = str(token.attrGet("style") or "").replace(" ", "")
                    aligns.append(_ALIGNMENTS.get(style))
            elif token.type == "inline" and rows:
                rows[-1].append(token.content)
            position += 1
        if rows and any(rows):
            widths = column_widths(rows, text_width(self._document))
            add_table(self._document, rows, widths, header=True, write=self._inline.write, aligns=aligns)
            self._after_block = True
        return position


__all__ = ["markdown_docx", "write_markdown"]
