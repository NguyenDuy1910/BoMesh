"""A student report as a Word document laid out to its department's standard, and as PDF.

The report text (:mod:`bomesh.services.artifacts.report`) becomes three
sections: the cover (no header, no page number), the front parts in lower
Roman numbers (declaration, contents, lists, abbreviations …) and the main
part in Arabic numbers from 1 (chapters, the statement on AI use, the
references, the appendices). The look is :mod:`.report_look`'s styles; this
module only decides which style a paragraph has and what it says.

Two copies of the same report are made:

- the **live** copy is the Word download. Captions count with ``STYLEREF``
  and ``SEQ`` fields, a sentence points to a figure with a ``REF`` field, the
  contents is a ``TOC`` field: whoever edits the file presses F9 and
  everything follows;
- the **plain** copy is what the converter prints as PDF. LibreOffice cannot
  evaluate ``STYLEREF … \\s``, so this copy carries the same numbers as text.

Both hold the entries of the contents and the lists already written, with
their page numbers, so they are right the moment the file opens. The numbers
come from a first conversion of the main part alone (:mod:`.report_pages`);
the PDF that is delivered is checked against them once more.

Everything a person wrote is data: it enters as text through
:mod:`.base` and :mod:`.inline`, so a title, a caption, a reference or a cell
can neither open an element nor start a field or a link. Field codes and
link targets are built here, from bookmark names this code numbered itself.
Pictures are read only from library addresses the caller may open
(:mod:`.report_pictures`); a figure without a readable picture is a
highlighted box that says so, above its caption.
"""

from __future__ import annotations

import asyncio
import io
import re
from collections.abc import Awaitable, Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from functools import partial
from uuid import UUID

from docx.document import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.section import Section
from docx.shared import Cm
from docx.table import Table
from docx.text.paragraph import Paragraph
from markdown_it.token import Token

from bomesh.errors import FailedPrecondition
from bomesh.services.artifacts.report import GAP as GAP_MARKER
from bomesh.services.artifacts.report import Block, ReportError, ReportText, Student, blocks, labels, parse
from bomesh.services.artifacts.report.inline import CITE, CROSS
from bomesh.services.artifacts.word.base import (
    BODY,
    CAPTION,
    CODE,
    GAP,
    HEADINGS,
    PAGE_HEIGHT,
    add_table,
    add_text,
    clean,
    document_bytes,
    el,
    field,
    set_list,
    set_title,
)
from bomesh.services.artifacts.word.inline import InlineWriter, Look, TextPattern, write_plain
from bomesh.services.artifacts.word.markdown import write_markdown
from bomesh.services.artifacts.word.pdf import docx_to_pdf
from bomesh.services.artifacts.word.report_look import (
    COMMENT_LINE,
    COVER_COURSE,
    COVER_DETAIL,
    COVER_DETAIL_LABEL,
    COVER_DETAILS_WIDTH,
    COVER_FACULTY,
    COVER_KIND,
    COVER_LABEL,
    COVER_LABEL_WIDTH,
    COVER_LOGO,
    COVER_PLACE,
    COVER_SCHOOL,
    COVER_TITLE,
    FIGURE,
    FRONT_HEADING,
    REFERENCE,
    SPACER,
    TABLE_CAPTION,
    TABLE_OF_FIGURES,
    TOC,
    add_running,
    frame_page,
    new_section,
    number_pages,
    place_at_foot,
    page_look,
    report_document,
)
from bomesh.services.artifacts.word.report_outline import LISTS, Caption, Heading, Mark, Outline, outline_of
from bomesh.services.artifacts.word.report_pages import Measured, confirm, measure, probe_label
from bomesh.services.artifacts.word.report_pictures import Picture, fit_picture, picture_item
from bomesh.services.previews.gotenberg import GotenbergClient

#: The export format that is the converted file; any other target is the Word file.
PDF = "application/pdf"
#: Reads a library document's bytes with the caller's access; ``None`` when it may not be read.
PictureReader = Callable[[UUID], Awaitable[bytes | None]]
#: Pictures by their address as written in the report: raw bytes, or already judged and fitted.
Pictures = Mapping[str, bytes | Picture]

#: The line a school name breaks at on the cover.
_SCHOOL_BREAK = " | "
#: Lines a supervisor writes comments on.
_COMMENT_LINES = 18
#: A table of at most this many rows stays on one page.
_SHORT_TABLE_ROWS = 12
#: Room a figure leaves on its page for its caption and a heading above it (cm).
_FIGURE_SURROUND = 3.5
#: The box that stands for a figure still to add, and the logo on the cover (cm).
_GAP_BOX = (13.0, 5.0)
_LOGO_BOX = (6.0, 2.6)
#: How the columns of the two front tables share the text width:
#: abbreviation · meaning, and no. · name · student id · tasks · share.
_ABBREVIATION_SHARES = (4.5, 11.5)
_ASSIGNMENT_SHARES = (1.4, 4.0, 2.5, 6.2, 1.9)
#: Pictures of one export together; beyond it the export is refused rather than risk the server's memory.
_MAX_PICTURES_BYTES = 150 * 1024 * 1024
#: Core properties hold at most this many characters.
_PROPERTY_CHARACTERS = 255
_PARAGRAPH_BREAK = re.compile(r"\n[ \t\r]*\n")
_LEADING_BLANK_LINES = re.compile(r"\A(?:[ \t\r]*\n)+")
_FENCE_LINE = re.compile(r" {0,3}(`{3,}|~{3,})[ \t\r]*")
#: The instruction of each list; a list of captions names the word its captions count under.
_FIELD_CODES = {
    "contents": 'TOC \\o "1-3" \\h \\z \\u',
    "figures": 'TOC \\h \\z \\c "{word}"',
    "tables": 'TOC \\h \\z \\c "{word}"',
}
PICTURES_TOO_LARGE = "The report's pictures are too large to export together; use smaller pictures."


@dataclass(frozen=True, slots=True)
class RenderedReport:
    """A report's Word file and what its lists point to: every heading and caption with its bookmark."""

    data: bytes
    marks: tuple[Mark, ...]


def report_docx(
    report: ReportText, *, pages: Mapping[str, str] | None, live: bool, pictures: Pictures
) -> RenderedReport:
    """``report`` as a Word file.

    ``pages`` is the printed page of each mark by its bookmark: what the
    entries of the contents and the lists show. ``None`` leaves the numbers
    empty (a file that was never measured must not show a guess). ``live``
    chooses the copy with Word's own fields. ``pictures`` holds the pictures
    by their address as written in the report, as bytes (judged here) or
    already fitted; an address that is missing, or whose bytes are no
    picture, is a box that says so.
    """
    writer = _Writer(report, pages=pages, live=live, pictures=pictures)
    return RenderedReport(writer.whole(), writer.outline.marks)


def measuring_docx(report: ReportText, *, pictures: Pictures) -> RenderedReport:
    """The copy the page numbers are read from: the main part alone, then one link to each mark.

    The main part is a section that starts on a page of its own and counts
    from 1, so it breaks into pages here exactly as in the whole report.
    """
    writer = _Writer(report, pages=None, live=False, pictures=pictures)
    return RenderedReport(writer.measuring(), writer.outline.marks)


async def export_report(
    text: str, target: str, *, converter: GotenbergClient, read_picture: PictureReader | None = None
) -> bytes:
    """The report ``text`` holds, as the Word file or (``target`` = :data:`PDF`) as PDF.

    Pictures are read through ``read_picture``, which answers only what the
    caller may open now; without it every figure is a box. A report whose
    front parts list pages needs the converter for the Word file too.
    FAILED_PRECONDITION when the header cannot be read, the file cannot be
    converted or a page cannot be told; UNAVAILABLE when the converter does
    not answer. Never a file with numbers that were not read from its pages.
    """
    try:
        report = parse(text)
    except ReportError as error:
        raise FailedPrecondition(f"The report cannot be exported: {error.message}") from error
    pictures = await _read_pictures(report, read_picture)
    measured = await _measured(report, pictures, converter)
    pages = measured.pages if measured is not None else {}
    # Building a document is CPU work: it must not hold the event loop.
    rendered = await asyncio.to_thread(report_docx, report, pages=pages, live=target != PDF, pictures=pictures)
    if target != PDF:
        return rendered.data
    pdf = await docx_to_pdf(converter, rendered.data)
    if measured is not None:
        await asyncio.to_thread(confirm, pdf, measured)
    return pdf


async def _measured(report: ReportText, pictures: Pictures, converter: GotenbergClient) -> Measured | None:
    """The page of every mark, from a conversion of the measuring copy; ``None`` when no list prints a page."""
    if not await asyncio.to_thread(_lists_pages, report):
        return None
    copy = await asyncio.to_thread(measuring_docx, report, pictures=pictures)
    pdf = await docx_to_pdf(converter, copy.data)
    return await asyncio.to_thread(measure, pdf, copy.marks)


def _lists_pages(report: ReportText) -> bool:
    """Whether a front part of ``report`` prints the page of a heading or a caption."""
    outline = outline_of(report)
    return any(outline.listed(part) for part in outline.front_parts(report.header.front) if part in LISTS)


async def _read_pictures(report: ReportText, read_picture: PictureReader | None) -> dict[str, Picture]:
    """The pictures the report names, by address: only library documents, only what the reader hands over."""
    if read_picture is None:
        return {}
    figures = await asyncio.to_thread(blocks, report)
    addresses = [report.header.logo or "", *(block.src or "" for block in figures if block.kind == "figure")]
    read: dict[UUID, Picture | None] = {}
    found: dict[str, Picture] = {}
    for address in addresses:
        item = picture_item(address)
        if item is None or address in found:
            continue
        if item not in read:
            data = await read_picture(item)
            read[item] = await asyncio.to_thread(fit_picture, data) if data else None
            if sum(len(kept.data) for kept in read.values() if kept is not None) > _MAX_PICTURES_BYTES:
                raise FailedPrecondition(PICTURES_TOO_LARGE)
        fit = read[item]
        if fit is not None:
            found[address] = fit
    return found


class _Prose(InlineWriter):
    """Inline text of a report: a line end inside a paragraph is a space, as on a printed page."""

    _SPACE = Token("text", "", 0, content=" ")

    def write_tokens(self, paragraph: Paragraph, tokens: Sequence[Token], look: Look = Look()) -> None:
        super().write_tokens(
            paragraph, [self._SPACE if token.type == "softbreak" else token for token in tokens], look
        )


class _Writer:
    """Writes one copy of a report, front to back."""

    def __init__(
        self, report: ReportText, *, pages: Mapping[str, str] | None, live: bool, pictures: Pictures
    ) -> None:
        self._header = report.header
        self._layout = report.header.layout
        self._look = page_look(self._layout)
        self._words = labels(report.header.language)
        self.outline: Outline = outline_of(report)
        self._pages = pages
        self._live = live
        self._pictures = {
            address: picture
            for address, given in pictures.items()
            if (picture := given if isinstance(given, Picture) else fit_picture(given)) is not None
        }
        self._document: Document = report_document(self._layout, report.header.language, self._words["chapter"])
        self._bookmarks = 0
        #: Body text: a citation links to its reference, a cross-reference is a field in the live copy.
        self._text = _Prose(self._patterns(links=True))
        #: Text of the front parts and the reference list: the same numbers and labels, as plain text.
        self._entry = _Prose(self._patterns(links=False))

    # -- Copies -------------------------------------------------------------

    def whole(self) -> bytes:
        document, layout = self._document, self._layout
        frame_page(document.sections[0])
        self._cover()
        parts = self.outline.front_parts(self._header.front)
        if parts:
            front = new_section(document, self._look)
            number_pages(front, "lowerRoman")
            add_running(front, layout, None if layout.header == "none" else self._title_words)
            self._front(parts)
        self._open_body(new_section(document, self._look))
        self._body()
        self._properties()
        return document_bytes(document)

    def measuring(self) -> bytes:
        self._open_body(self._document.sections[0])
        self._body()
        new_section(self._document, self._look)
        for index, mark in enumerate(self.outline.marks):
            self._link(self._paragraph("Normal"), mark.bookmark, partial(add_text, text=probe_label(index)))
        return document_bytes(self._document)

    def _open_body(self, section: Section) -> None:
        number_pages(section, "decimal")
        words = {"chapter": self._chapter_words, "title": self._title_words}.get(self._layout.header)
        add_running(section, self._layout, words)

    def _title_words(self, paragraph: Paragraph) -> None:
        self._value(paragraph, self._header.title or "", empty="")

    def _chapter_words(self, paragraph: Paragraph) -> None:
        """The title of the chapter the page lies in: Word and the converter both evaluate it page by page.

        The heading level, not the style's name: Word shows that name in the language it runs in.
        """
        field(paragraph, "STYLEREF 1", "")

    def _properties(self) -> None:
        properties = self._document.core_properties
        set_title(self._document, self._header.title or "")
        properties.author = _property(", ".join(student.name for student in self._header.students if student.name))
        properties.subject = _property(self._header.course or "")

    # -- Cover --------------------------------------------------------------

    def _cover(self) -> None:
        header, cover = self._header, self._words["cover"]
        if header.place_date is not None:
            # Written first, shown last: the frame is placed by the page, wherever it stands in the
            # text, and the converter sends a frame that follows a table to a page of its own.
            place = self._paragraph(COVER_PLACE)
            place_at_foot(place, self._look)
            self._value(place, header.place_date)
        if header.school is not None:
            paragraph = self._paragraph(COVER_SCHOOL)
            for index, line in enumerate(header.school.split(_SCHOOL_BREAK)):
                if index:
                    paragraph.add_run().add_break()
                self._value(paragraph, line)
        if header.faculty is not None:
            self._value(self._paragraph(COVER_FACULTY), header.faculty)
        if header.logo is not None:
            self._logo(header.logo)
        if header.kind_label is not None:
            self._value(self._paragraph(COVER_KIND), header.kind_label)
        if header.course is not None:
            paragraph = self._paragraph(COVER_COURSE)
            add_text(paragraph, f"{cover['course']}: ")
            self._value(paragraph, header.course)
        if header.title is not None:
            add_text(self._paragraph(COVER_LABEL), cover["title"])
            self._value(self._paragraph(COVER_TITLE), header.title)
        self._details()

    def _logo(self, address: str) -> None:
        paragraph = self._paragraph(COVER_LOGO)
        picture = self._pictures.get(address)
        if picture is None:
            add_text(paragraph, self._gap("logo"), style=GAP)
        else:
            self._picture(paragraph, picture, *_LOGO_BOX)

    def _details(self) -> None:
        """Who supervised and who wrote: a row for each cover key the header has; the students always."""
        header, cover = self._header, self._words["cover"]
        rows: list[tuple[str, Student | str]] = [
            (cover[key], value) for key in ("supervisor", "class_code") if (value := getattr(header, key)) is not None
        ]
        students = header.students or (Student(),)
        rows += [(cover["students"] if index == 0 else "", student) for index, student in enumerate(students)]
        total = min(COVER_DETAILS_WIDTH, self._look.width)
        widths = (min(COVER_LABEL_WIDTH, total / 2), total - min(COVER_LABEL_WIDTH, total / 2))
        table = self._document.add_table(rows=len(rows), cols=2)
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        table.autofit = False
        for column, width in zip(table.columns, widths, strict=True):
            column.width = Cm(width)
        for row, (label, value) in zip(table.rows, rows, strict=True):
            name, shown = row.cells
            name.width, shown.width = Cm(widths[0]), Cm(widths[1])
            name.paragraphs[0].style, shown.paragraphs[0].style = COVER_DETAIL_LABEL, COVER_DETAIL
            if label:
                add_text(name.paragraphs[0], f"{label}:")
            if isinstance(value, Student):
                self._value(shown.paragraphs[0], value.name)
                if value.student_id.strip():
                    add_text(shown.paragraphs[0], f" – {value.student_id.strip()}")
            else:
                self._value(shown.paragraphs[0], value)

    # -- Front parts --------------------------------------------------------

    def _front(self, parts: Sequence[str]) -> None:
        for part in parts:
            add_text(self._paragraph(FRONT_HEADING), self._words["front"][part])
            if part in LISTS:
                self._list(part)
            elif part == "abbreviations":
                self._abbreviations()
            elif part == "assignments":
                self._assignments()
            elif part == "supervisor_comments":
                for _ in range(_COMMENT_LINES):
                    add_text(self._paragraph(COMMENT_LINE), "\t")
            else:
                self._paragraphs(getattr(self._header, part) or "", self._entry)

    def _list(self, part: str) -> None:
        """A list as a real field around entries already written, so it is right at once and updates with F9."""
        code = _FIELD_CODES[part].format(word=self._words["figure" if part == "figures" else "table"])
        marks = self.outline.listed(part)
        if not marks:
            field(self._paragraph(TOC[0]), code)
            return
        for index, mark in enumerate(marks):
            paragraph = self._paragraph(TOC[mark.level - 1] if mark.kind == "heading" else TABLE_OF_FIGURES)
            if index == 0:
                _open_field(paragraph, code)
            self._link(paragraph, mark.bookmark, partial(self._list_entry, mark=mark))
            if index == len(marks) - 1:
                paragraph.add_run()._r.append(el("w:fldChar", fldCharType="end"))

    def _list_entry(self, paragraph: Paragraph, *, mark: Mark) -> None:
        self._entry.write(paragraph, mark.text)
        add_text(paragraph, "\t")
        field(paragraph, f"PAGEREF {mark.bookmark} \\h", self._page(mark))

    def _page(self, mark: Mark) -> str:
        if self._pages is None:
            return ""
        if mark.bookmark not in self._pages:
            raise ValueError(f"no page was given for {mark.text!r}")
        return self._pages[mark.bookmark]

    def _abbreviations(self) -> None:
        known = sorted(self._header.abbreviations.items(), key=lambda entry: entry[0].casefold())
        if not known:
            add_text(self._paragraph(BODY), self._gap(), style=GAP)
            return
        rows = [list(self._words["abbreviation_columns"]), *([short, meaning] for short, meaning in known)]
        self._data_table(rows, _ABBREVIATION_SHARES)

    def _assignments(self) -> None:
        students = self._header.students or (Student(),)
        rows = [
            [str(number), student.name, student.student_id, student.work, student.share]
            for number, student in enumerate(students, 1)
        ]
        self._data_table([list(self._words["assignment_columns"]), *rows], _ASSIGNMENT_SHARES)

    def _data_table(self, rows: Sequence[Sequence[str]], shares: Sequence[float]) -> None:
        """A table of the header's own values: plain text, an empty cell a gap; ``shares`` split the text width."""
        widths = [self._look.width * share / sum(shares) for share in shares]
        add_table(self._document, rows, widths, write=self._value)
        self._paragraph(SPACER)

    # -- Main part ----------------------------------------------------------

    def _body(self) -> None:
        outline = self.outline
        for index, block in enumerate(outline.blocks):
            if index == outline.back_at:
                self._back()
            self._block(block)
        if outline.back_at >= len(outline.blocks):
            self._back()

    def _block(self, block: Block) -> None:
        if block.kind == "heading":
            self._heading(self.outline.headings[block.start])
        elif block.kind in ("paragraph", "list"):
            # Whatever Markdown the lines hold (a quotation, a displayed formula) is written as that;
            # a heading mark inside them is no section of the report and reads as text.
            write_markdown(self._document, block.text, self._text, headings=(BODY,))
        elif block.kind == "code":
            for line in _code_lines(block.text):
                add_text(self._paragraph(CODE), line)
            self._paragraph(SPACER)
        elif block.kind == "table":
            self._table(block)
        else:
            self._figure(block)

    def _back(self) -> None:
        """The statement on AI use and the references: after the last chapter, before the appendices."""
        outline, header = self.outline, self._header
        if outline.statement is not None:
            self._heading(outline.statement)
            self._paragraphs(header.ai_statement or "", self._text)
        if outline.references is None:
            return
        self._heading(outline.references)
        for number, (key, bookmark) in enumerate(outline.sources.items(), 1):
            paragraph = self._paragraph(REFERENCE)
            with self._bookmarked(paragraph, bookmark):
                add_text(paragraph, f"[{number}]\t")
                self._written(paragraph, header.references[key].text, self._entry)

    def _heading(self, heading: Heading) -> None:
        paragraph = self._paragraph(HEADINGS[heading.level - 1])
        if not heading.numbered:
            # The same style, so the contents and the running header still pick it up; only the number is off.
            set_list(paragraph, 0)
        with self._bookmarked(paragraph, heading.bookmark):
            self._text.write(paragraph, heading.title)

    def _table(self, block: Block) -> None:
        caption = self.outline.captions.get(block.start)
        if caption is not None:
            self._caption(caption)
        # With a caption the block opens with its line; the table follows, apart by blank lines at most.
        source = block.text if block.caption is None else _LEADING_BLANK_LINES.sub("", block.text.partition("\n")[2])
        written = len(self._document.tables)
        write_markdown(self._document, source, self._text, headings=(BODY,))
        for table in self._document.tables[written:]:
            _keep_together(table)
        self._paragraph(SPACER)

    def _figure(self, block: Block) -> None:
        picture = self._pictures.get(block.src or "")
        if picture is None:
            self._gap_box(self._gap(self._words["figure"].lower()))
        else:
            room = PAGE_HEIGHT - self._layout.top - self._layout.bottom - _FIGURE_SURROUND
            self._picture(self._paragraph(FIGURE), picture, self._look.width, room)
        caption = self.outline.captions.get(block.start)
        if caption is not None:
            self._caption(caption)

    def _gap_box(self, text: str) -> None:
        """A box where a picture is still to come; its paragraph keeps it with the caption below."""
        width, height = _GAP_BOX
        table = add_table(
            self._document, [[text]], [min(width, self._look.width)], header=False, write=partial(add_text, style=GAP)
        )
        table.rows[0].height = Cm(height)
        cell = table.cell(0, 0)
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        cell.paragraphs[0].style = FIGURE

    def _caption(self, caption: Caption) -> None:
        paragraph = self._paragraph(TABLE_CAPTION if caption.kind == "table" else CAPTION)
        with self._bookmarked(paragraph, caption.bookmark):
            with self._bookmarked(paragraph, caption.label_bookmark):
                self._label(paragraph, caption)
            if caption.text:
                add_text(paragraph, ". ")
                self._text.write(paragraph, caption.text)

    def _label(self, paragraph: Paragraph, caption: Caption) -> None:
        """``Hình 2.1``: as text in the plain copy, as the fields that count it in the live one.

        Directly in a numbered chapter Word counts it itself (the chapter's
        number, then a sequence that starts again at each chapter). Anywhere
        else — before the first chapter, in a conclusion or an appendix —
        Word's own count would differ from the report's, so the sequence is
        told its number.
        """
        if not self._live:
            add_text(paragraph, caption.label)
            return
        add_text(paragraph, f"{caption.word} ")
        sequence = f"SEQ {caption.word} \\* ARABIC"
        if caption.in_chapter:
            field(paragraph, "STYLEREF 1 \\s", caption.chapter)
            add_text(paragraph, ".")
            field(paragraph, f"{sequence} \\s 1", caption.count)
            return
        if caption.chapter:
            add_text(paragraph, f"{caption.chapter}.")
        field(paragraph, f"{sequence} \\r {caption.count}", caption.count)

    # -- Inline -------------------------------------------------------------

    def _patterns(self, *, links: bool) -> tuple[TextPattern, ...]:
        return (
            TextPattern("[", CITE, partial(self._cite, links)),
            TextPattern("[", CROSS, partial(self._cross, links)),
        )

    def _cite(self, links: bool, paragraph: Paragraph, match: re.Match[str], look: Look) -> None:
        """``[@key]`` as ``[n]``; a key the references do not have stays as written, highlighted."""
        number = self.outline.source_number(match[1])
        if number is None:
            add_text(paragraph, match[0], style=GAP)
            return

        def write(target: Paragraph) -> None:
            add_text(target, f"[{number}]", bold=look.bold or None, italic=look.italic or None)

        if links:
            self._link(paragraph, self.outline.sources[match[1]], write)
        else:
            write(paragraph)

    def _cross(self, links: bool, paragraph: Paragraph, match: re.Match[str], look: Look) -> None:
        """``[#name]`` as the label of that figure or table; a name nothing carries stays as written, highlighted."""
        caption = self.outline.names.get(match[1])
        if caption is None:
            add_text(paragraph, match[0], style=GAP)
        elif links and self._live:
            field(paragraph, f"REF {caption.label_bookmark} \\h", caption.label)
        else:
            add_text(paragraph, caption.label, bold=look.bold or None, italic=look.italic or None)

    # -- Pieces -------------------------------------------------------------

    def _paragraph(self, style: str) -> Paragraph:
        return self._document.add_paragraph(style=style)

    def _paragraphs(self, text: str, inline: InlineWriter) -> None:
        """A long text of the header, one paragraph per blank line; nothing at all is a gap."""
        written = [part.strip() for part in _PARAGRAPH_BREAK.split(text) if part.strip()]
        for part in written or [""]:
            self._written(self._paragraph(BODY), part, inline)

    def _written(self, paragraph: Paragraph, markdown: str, inline: InlineWriter) -> None:
        if markdown.strip():
            inline.write(paragraph, markdown)
        else:
            add_text(paragraph, self._gap(), style=GAP)

    def _value(self, paragraph: Paragraph, text: str, *, empty: str | None = None) -> None:
        """A one-line value of the header exactly as typed, its gap markers highlighted.

        Nothing at all prints as a gap (``empty`` says otherwise where an
        empty place is not the reader's business, as in the running header).
        """
        if not text.strip():
            if (shown := self._gap() if empty is None else empty):
                add_text(paragraph, shown, style=GAP)
            return
        for part in GAP_MARKER.split(text):
            if GAP_MARKER.fullmatch(part):
                add_text(paragraph, part, style=GAP)
            elif part:
                write_plain(paragraph, part)

    def _gap(self, what: str = "") -> str:
        """The marker of a place still to fill, in the report's language."""
        return f"[{self._words['gap']}: {what}]" if what else f"[{self._words['gap']}]"

    def _picture(self, paragraph: Paragraph, picture: Picture, width: float, height: float) -> None:
        shown_width, shown_height = picture.within(width, height)
        paragraph.add_run().add_picture(io.BytesIO(picture.data), width=Cm(shown_width), height=Cm(shown_height))

    def _link(self, paragraph: Paragraph, bookmark: str, write: Callable[[Paragraph], object]) -> None:
        """What ``write`` adds to ``paragraph``, as a link to a bookmark of this document."""
        link = el("w:hyperlink", anchor=bookmark, history=1)
        first = len(paragraph._p)
        write(paragraph)
        for node in list(paragraph._p)[first:]:
            link.append(node)
        paragraph._p.append(link)

    @contextmanager
    def _bookmarked(self, paragraph: Paragraph, name: str) -> Iterator[None]:
        """What is added to ``paragraph`` meanwhile lies in the bookmark ``name``."""
        self._bookmarks += 1
        identity = self._bookmarks
        paragraph._p.append(el("w:bookmarkStart", id=identity, name=name))
        try:
            yield
        finally:
            paragraph._p.append(el("w:bookmarkEnd", id=identity))


def _open_field(paragraph: Paragraph, code: str) -> None:
    """The start of a field whose result is the paragraphs that follow, up to its end mark."""
    paragraph.add_run()._r.append(el("w:fldChar", fldCharType="begin"))
    instruction = el("w:instrText")
    instruction.set(qn("xml:space"), "preserve")
    instruction.text = f" {code} "
    paragraph.add_run()._r.append(instruction)
    paragraph.add_run()._r.append(el("w:fldChar", fldCharType="separate"))


def _keep_together(table: Table) -> None:
    """A short table stays on one page: each row's paragraphs keep with the row below."""
    rows = table.rows
    if len(rows) > _SHORT_TABLE_ROWS:
        return
    for row in rows[:-1]:
        for cell in row.cells:
            for paragraph in cell.paragraphs:
                paragraph.paragraph_format.keep_with_next = True


def _code_lines(text: str) -> list[str]:
    """The lines between a code block's fences (an unclosed block runs to its end)."""
    lines = [line.rstrip("\r") for line in text.split("\n")]
    opening = _FENCE_LINE.match(lines[0])
    body = lines[1:]
    if opening and body:
        closing = _FENCE_LINE.fullmatch(body[-1])
        if closing and closing[1][0] == opening[1][0] and len(closing[1]) >= len(opening[1]):
            body = body[:-1]
    return body or [""]


def _property(text: str) -> str:
    return " ".join(clean(text).split())[:_PROPERTY_CHARACTERS]


__all__ = [
    "PDF",
    "PICTURES_TOO_LARGE",
    "Mark",
    "PictureReader",
    "RenderedReport",
    "export_report",
    "measuring_docx",
    "report_docx",
]
