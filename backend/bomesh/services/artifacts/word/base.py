"""The look of every exported Word document, defined once.

Every rule of the look lives in the document's **styles**, its list
definitions and its section, never on single paragraphs: a person who opens
the file changes "Body Text" once and the whole document follows. A renderer
(the plain text one, the exam paper, the student report) starts from
:func:`new_document` and only says which style a paragraph has; a document
type with its own rules restyles with :func:`style` and adds list definitions
with :func:`add_list`.

Fonts are written to all four script slots (``ascii``, ``hAnsi``,
``eastAsia``, ``cs``): Word picks the slot by character, and a slot left to
the theme is where Vietnamese letters fall back to another face.

Text always enters through :func:`add_text` (python-docx text APIs, lxml
``.text`` and attributes): a title, a cell or a label is data, so it can
neither open an element nor start a field. Field codes are written only by
:func:`field`, from a code its caller builds.
"""

from __future__ import annotations

import io
import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from docx import Document as open_document
from docx.document import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.section import Section
from docx.shared import Cm, Pt, RGBColor
from docx.styles.style import BaseStyle
from docx.table import Table, _Cell
from docx.text.paragraph import Paragraph
from docx.text.run import Run

#: A4, in centimetres.
PAGE_WIDTH = 21.0
PAGE_HEIGHT = 29.7
#: The face of code (Liberation Mono is its metric twin where it is not installed).
MONOSPACE = "Courier New"
#: The four script slots a font is written to.
FONT_SLOTS = ("ascii", "hAnsi", "eastAsia", "cs")
LANGUAGE = "vi-VN"
#: Paragraph style names of the look (:func:`new_document` defines every one).
TITLE = "Title"
BODY = "Body Text"
HEADINGS = ("Heading 1", "Heading 2", "Heading 3")
LIST_BULLET = "List Bullet"
LIST_NUMBER = "List Number"
TABLE_TEXT = "Table Text"
TABLE_HEADING = "Table Heading"
CAPTION = "Caption"
CODE = "Code"
QUOTE = "Quote"
FOOTER = "Footer"
#: Character styles: inline code, and a gap the author still has to fill.
CODE_INLINE = "Code Inline"
GAP = "Gap"
#: Where the text of a list paragraph starts and how far its marker hangs left, per level (cm).
LIST_INDENTS = ((1.4, 0.7), (2.1, 0.7))
#: Core properties hold at most this many characters (python-docx refuses more).
_PROPERTY_CHARACTERS = 255
#: What XML 1.0 cannot carry: control characters, lone surrogates, the two non-characters.
_NOT_XML = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")
#: Table columns: the room of one character and of a cell's padding (cm), and the
#: line length beyond which a column asks for no more room.
_CHARACTER_WIDTH = 0.24
_CELL_PADDING = 0.45
_LINE_CHARACTERS = 48
#: The compatibility mode of the files: Word 2013 and later, the current file format.
_WORD_VERSION = "15"

#: Writes the Markdown source of a table cell into its paragraph.
CellWriter = Callable[[Paragraph, str], None]


@dataclass(frozen=True, slots=True)
class PageLook:
    """What documents differ on: the face, its size, the line spacing and the margins (cm)."""

    font: str = "Times New Roman"
    size: float = 13
    line: float = 1.3
    top: float = 2.5
    bottom: float = 2.5
    left: float = 3.0
    right: float = 2.0

    @property
    def width(self) -> float:
        """The width of the text area (cm)."""
        return PAGE_WIDTH - self.left - self.right


@dataclass(frozen=True, slots=True)
class ListLevel:
    """One level of a list definition: its marker and where its text starts.

    ``format`` is a Word number format (``bullet``, ``decimal``,
    ``lowerLetter``, ``upperRoman`` …); ``text`` the marker (``•``, ``%1.``,
    ``%1.%2.``); ``style`` ties the level to a paragraph style (numbered
    headings); ``suffix`` is what follows the marker (``tab``, ``space``,
    ``nothing``).
    """

    format: str
    text: str
    left: float = 0.0
    hanging: float = 0.0
    style: str | None = None
    suffix: str = "tab"


# -- XML ----------------------------------------------------------------------------------------


def clean(text: str) -> str:
    """``text`` without the characters XML cannot carry (they would fail the whole export)."""
    return _NOT_XML.sub("", text)


def el(tag: str, **attrs: Any) -> Any:
    """A ``w:`` element with ``w:`` attributes; values are attribute data, never markup."""
    node = OxmlElement(tag)
    for key, value in attrs.items():
        node.set(qn(f"w:{key}"), clean(str(value)))
    return node


def set_fonts(r_pr: Any, font: str) -> None:
    """``font`` on every script slot of a run-properties element, theme fonts removed."""
    fonts = r_pr.get_or_add_rFonts()
    for name in list(fonts.attrib):
        del fonts.attrib[name]
    for slot in FONT_SLOTS:
        fonts.set(qn(f"w:{slot}"), font)


# -- Text ---------------------------------------------------------------------------------------


def add_text(
    paragraph: Paragraph,
    text: str,
    *,
    bold: bool | None = None,
    italic: bool | None = None,
    style: str | None = None,
) -> Run:
    """A run of plain text; ``style`` is a character style. Tabs and line ends stay themselves."""
    run = paragraph.add_run(clean(text))
    if bold is not None:
        run.bold = bold
    if italic is not None:
        run.italic = italic
    if style is not None:
        run.style = style
    return run


def field(paragraph: Paragraph, code: str, shown: str = "") -> None:
    """A complex field with its cached result, so it reads right before Word updates it.

    ``code`` is an instruction (``PAGE``, ``TOC \\o "1-3"``, ``REF name \\h``):
    the caller builds it from names it has checked. ``shown`` is plain text.
    """
    for kind in ("begin", "code", "separate", "text", "end"):
        run = paragraph.add_run(clean(shown) if kind == "text" else "")
        if kind == "code":
            instruction = el("w:instrText")
            instruction.set(qn("xml:space"), "preserve")
            instruction.text = f" {clean(code)} "
            run._r.append(instruction)
        elif kind != "text":
            run._r.append(el("w:fldChar", fldCharType=kind))


def page_break(paragraph: Paragraph) -> None:
    """``paragraph`` starts a new page.

    A property of the paragraph rather than a break of its own: an empty
    paragraph that only carries a break can land alone on a page.
    """
    paragraph.paragraph_format.page_break_before = True


# -- Styles -------------------------------------------------------------------------------------


def style(
    document: Document,
    look: PageLook,
    name: str,
    *,
    base: str | None = "Normal",
    font: str | None = None,
    size: float | None = None,
    bold: bool = False,
    italic: bool = False,
    caps: bool = False,
    align: WD_ALIGN_PARAGRAPH | None = None,
    before: float = 0,
    after: float = 0,
    line: float | None = None,
    first: float = 0.0,
    left: float = 0.0,
    keep_next: bool = False,
    keep_lines: bool = False,
    page_break_before: bool = False,
    next_style: str | None = None,
    outline: int | None = None,
) -> BaseStyle:
    """Define (or redefine) a paragraph style completely; returns it.

    Every property is written, so nothing of the template's own look (theme
    fonts, blue headings, a rule under the title) survives. Sizes and
    spacing are points, indents centimetres, ``line`` a multiple.
    """
    try:
        defined = document.styles[name]
    except KeyError:
        defined = document.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
    if name != "Normal":
        defined.base_style = document.styles[base] if base else None
    _set_run_look(defined, font or look.font, size or look.size, bold=bold, italic=italic, caps=caps)
    properties = defined.element.get_or_add_pPr()
    for border in properties.findall(qn("w:pBdr")):
        properties.remove(border)
    paragraph = defined.paragraph_format
    paragraph.space_before, paragraph.space_after = Pt(before), Pt(after)
    paragraph.line_spacing = line or look.line
    paragraph.first_line_indent, paragraph.left_indent = Cm(first), Cm(left)
    paragraph.keep_with_next, paragraph.keep_together = keep_next, keep_lines
    paragraph.page_break_before, paragraph.widow_control = page_break_before, True
    paragraph.alignment = align
    if next_style:
        defined.next_paragraph_style = document.styles[next_style]
    defined.quick_style, defined.hidden = True, False
    if outline is not None:
        for old in properties.findall(qn("w:outlineLvl")):
            properties.remove(old)
        properties.insert_element_before(
            el("w:outlineLvl", val=outline), "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange"
        )
    return defined


def character_style(
    document: Document,
    name: str,
    *,
    font: str | None = None,
    size: float | None = None,
    shade: str | None = None,
) -> BaseStyle:
    """Define a character style: a face and size of its own, or a background (``RRGGBB``).

    The background is shading, not Word's highlighter: LibreOffice, which
    makes the PDF, does not apply a highlight that comes from a style.
    """
    try:
        defined = document.styles[name]
    except KeyError:
        defined = document.styles.add_style(name, WD_STYLE_TYPE.CHARACTER)
    properties = defined.element.get_or_add_rPr()
    if font is not None:
        set_fonts(properties, font)
    if size is not None:
        defined.font.size = Pt(size)
    if shade is not None:
        for old in properties.findall(qn("w:shd")):
            properties.remove(old)
        properties.insert_element_before(
            el("w:shd", val="clear", color="auto", fill=shade),
            "w:fitText", "w:vertAlign", "w:rtl", "w:cs", "w:em", "w:lang", "w:eastAsianLayout",
            "w:specVanish", "w:oMath",
        )  # fmt: skip
    return defined


def _set_run_look(
    defined: BaseStyle, font: str, size: float, *, bold: bool, italic: bool, caps: bool
) -> None:
    run = defined.font
    run.name, run.size, run.bold, run.italic, run.all_caps = font, Pt(size), bold, italic, caps
    properties = defined.element.get_or_add_rPr()
    set_fonts(properties, font)
    # A theme colour wins over the value beside it: the old element goes entirely.
    for colour in properties.findall(qn("w:color")):
        properties.remove(colour)
    run.color.rgb = RGBColor(0, 0, 0)


def _define_styles(document: Document, look: PageLook) -> None:
    justify, centre, left = WD_ALIGN_PARAGRAPH.JUSTIFY, WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.LEFT
    style(document, look, "Normal")
    style(document, look, BODY, align=justify, after=6)
    style(document, look, TITLE, size=look.size + 3, bold=True, align=centre, after=12, line=1.2,
          keep_next=True, next_style=BODY)  # fmt: skip
    style(document, look, HEADINGS[0], size=look.size + 3, bold=True, align=left, before=14, after=8,
          line=1.2, keep_next=True, keep_lines=True, next_style=BODY, outline=0)  # fmt: skip
    style(document, look, HEADINGS[1], size=look.size + 1, bold=True, align=left, before=12, after=6,
          line=1.2, keep_next=True, keep_lines=True, next_style=BODY, outline=1)  # fmt: skip
    style(document, look, HEADINGS[2], bold=True, italic=True, align=left, before=8, after=4,
          line=1.2, keep_next=True, keep_lines=True, next_style=BODY, outline=2)  # fmt: skip
    for name in (LIST_BULLET, LIST_NUMBER):
        indent, hanging = LIST_INDENTS[0]
        style(document, look, name, align=justify, after=3, left=indent, first=-hanging)
    style(document, look, TABLE_TEXT, size=look.size - 1, align=left, before=2, after=2, line=1.15)
    style(document, look, TABLE_HEADING, base=TABLE_TEXT, size=look.size - 1, bold=True, align=left,
          before=2, after=2, line=1.15)  # fmt: skip
    style(document, look, CAPTION, size=look.size - 1, italic=True, align=centre, before=6, after=6,
          line=1.2)  # fmt: skip
    code = style(document, look, CODE, font=MONOSPACE, size=look.size - 3, align=left, line=1.0)
    code.element.get_or_add_pPr().insert_element_before(
        el("w:shd", val="clear", color="auto", fill="F2F2F2"),
        "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap", "w:overflowPunct",
        "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN", "w:bidi", "w:adjustRightInd",
        "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing", "w:mirrorIndents",
        "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment", "w:textboxTightWrap",
        "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange",
    )  # fmt: skip
    style(document, look, QUOTE, italic=True, align=justify, after=6, left=1.0)
    footer = style(document, look, FOOTER, size=look.size - 1, align=centre, line=1.0)
    for tabs in footer.element.get_or_add_pPr().findall(qn("w:tabs")):
        footer.element.pPr.remove(tabs)
    character_style(document, CODE_INLINE, font=MONOSPACE, size=look.size - 2)
    character_style(document, GAP, shade="FFFF00")


def _set_defaults(document: Document, look: PageLook) -> None:
    """The document defaults: the face and language of any run no style reaches."""
    defaults = document.styles.element.find(qn("w:docDefaults"))
    properties = defaults.find(f"{qn('w:rPrDefault')}/{qn('w:rPr')}") if defaults is not None else None
    if properties is None:
        return
    set_fonts(properties, look.font)
    language = properties.find(qn("w:lang"))
    if language is None:
        language = el("w:lang")
        properties.append(language)
    language.set(qn("w:val"), LANGUAGE)
    language.set(qn("w:eastAsia"), LANGUAGE)


# -- Lists --------------------------------------------------------------------------------------


def add_list(document: Document, levels: Sequence[ListLevel], *, look: PageLook) -> int:
    """A new list definition; returns the number id paragraphs and styles refer to."""
    root = document.part.numbering_part.element
    numbers = root.findall(qn("w:num"))
    definitions = root.findall(qn("w:abstractNum"))
    abstract_id = 1 + max((int(node.get(qn("w:abstractNumId"))) for node in definitions), default=0)
    definition = el("w:abstractNum", abstractNumId=abstract_id)
    definition.append(el("w:multiLevelType", val="multilevel" if len(levels) > 1 else "singleLevel"))
    for position, level in enumerate(levels):
        definition.append(_level(document, position, level, look))
    if numbers:
        numbers[0].addprevious(definition)  # the schema wants every definition before the instances
    else:
        root.append(definition)
    return _add_instance(root, abstract_id)


def restart_list(document: Document, number_id: int, *, start: int = 1, level: int = 0) -> int:
    """A list that counts again from ``start`` at ``level``, defined like ``number_id``."""
    root = document.part.numbering_part.element
    for number in root.findall(qn("w:num")):
        if number.get(qn("w:numId")) == str(number_id):
            abstract_id = int(number.find(qn("w:abstractNumId")).get(qn("w:val")))
            break
    else:
        raise ValueError(f"no list has the number id {number_id}")
    restarted = _add_instance(root, abstract_id)
    override = el("w:lvlOverride", ilvl=level)
    override.append(el("w:startOverride", val=max(0, start)))
    root.findall(qn("w:num"))[-1].append(override)
    return restarted


def set_list(target: Paragraph | BaseStyle, number_id: int, level: int = 0) -> None:
    """Put a paragraph (or every paragraph of a style) on a list; ``number_id`` 0 takes it off."""
    element = target._p if isinstance(target, Paragraph) else target.element
    properties = element.get_or_add_pPr()
    for old in properties.findall(qn("w:numPr")):
        properties.remove(old)
    numbering = el("w:numPr")
    numbering.append(el("w:ilvl", val=level))
    numbering.append(el("w:numId", val=number_id))
    properties._insert_numPr(numbering)


def _level(document: Document, position: int, level: ListLevel, look: PageLook) -> Any:
    node = el("w:lvl", ilvl=position)
    node.append(el("w:start", val=1))
    node.append(el("w:numFmt", val=level.format))
    if level.style is not None:
        node.append(el("w:pStyle", val=document.styles[level.style].style_id))
    node.append(el("w:suff", val=level.suffix))
    node.append(el("w:lvlText", val=level.text))
    node.append(el("w:lvlJc", val="left"))
    paragraph = el("w:pPr")
    paragraph.append(el("w:ind", left=Cm(level.left).twips, hanging=Cm(level.hanging).twips))
    node.append(paragraph)
    if level.format == "bullet":
        # The marker is a character of the text face (never Symbol, which other systems lack).
        run = OxmlElement("w:rPr")
        fonts = el("w:rFonts", hint="default")
        for slot in FONT_SLOTS:
            fonts.set(qn(f"w:{slot}"), look.font)
        run.append(fonts)
        node.append(run)
    return node


def _add_instance(root: Any, abstract_id: int) -> int:
    numbers = root.findall(qn("w:num"))
    number_id = 1 + max((int(node.get(qn("w:numId"))) for node in numbers), default=0)
    number = el("w:num", numId=number_id)
    number.append(el("w:abstractNumId", val=abstract_id))
    if numbers:
        numbers[-1].addnext(number)
    else:
        root.append(number)
    return number_id


def _define_lists(document: Document, look: PageLook) -> None:
    """The bullet and the numbered list, two levels each, tied to their styles.

    The template's own definitions go; so does the numbering of the styles
    that pointed at them.
    """
    root = document.part.numbering_part.element
    for child in list(root):
        root.remove(child)
    for defined in list(document.styles.element.iter(qn("w:numPr"))):
        defined.getparent().remove(defined)
    (first, first_hanging), (second, second_hanging) = LIST_INDENTS
    bullets = add_list(
        document,
        [ListLevel("bullet", "•", first, first_hanging), ListLevel("bullet", "–", second, second_hanging)],
        look=look,
    )
    numbers = add_list(
        document,
        [
            ListLevel("decimal", "%1.", first, first_hanging),
            ListLevel("lowerLetter", "%2)", second, second_hanging),
        ],
        look=look,
    )
    set_list(document.styles[LIST_BULLET], bullets)
    set_list(document.styles[LIST_NUMBER], numbers)


def list_id(document: Document, style_name: str) -> int:
    """The number id a list style is tied to (``List Bullet``, ``List Number``)."""
    node = document.styles[style_name].element.find(f"{qn('w:pPr')}/{qn('w:numPr')}/{qn('w:numId')}")
    if node is None:
        raise ValueError(f"the style {style_name!r} is not a list style")
    return int(node.get(qn("w:val")))


# -- Page ---------------------------------------------------------------------------------------


def page_setup(section: Section, look: PageLook) -> None:
    """A4 upright with the look's margins."""
    section.page_width, section.page_height = Cm(PAGE_WIDTH), Cm(PAGE_HEIGHT)
    section.top_margin, section.bottom_margin = Cm(look.top), Cm(look.bottom)
    section.left_margin, section.right_margin = Cm(look.left), Cm(look.right)
    section.header_distance = section.footer_distance = Cm(1.25)


def add_page_number(
    section: Section, align: WD_ALIGN_PARAGRAPH = WD_ALIGN_PARAGRAPH.CENTER
) -> None:
    """The page number in the section's footer, as a field."""
    section.footer.is_linked_to_previous = False
    paragraph = section.footer.paragraphs[0]
    paragraph.style = FOOTER
    paragraph.alignment = align
    field(paragraph, "PAGE", "1")


def text_width(document: Document) -> float:
    """The width of the text area of the last section (cm)."""
    section = document.sections[-1]
    return (section.page_width - section.left_margin - section.right_margin) / Cm(1)


def _set_view(document: Document) -> None:
    """Open at 100 % and as a document of the current Word, not in "Compatibility Mode"."""
    settings = document.settings.element
    zoom = settings.find(qn("w:zoom"))
    if zoom is not None:
        zoom.set(qn("w:percent"), "100")
    for setting in settings.iter(qn("w:compatSetting")):
        if setting.get(qn("w:name")) == "compatibilityMode":
            setting.set(qn("w:val"), _WORD_VERSION)


def new_document(look: PageLook | None = None) -> Document:
    """An empty A4 document carrying the whole look: styles, lists, margins, language."""
    look = look or PageLook()
    document = open_document()
    for paragraph in list(document.paragraphs):
        paragraph._p.getparent().remove(paragraph._p)
    _set_defaults(document, look)
    _define_styles(document, look)
    _define_lists(document, look)
    page_setup(document.sections[0], look)
    _set_view(document)
    properties = document.core_properties
    now = datetime.now(UTC).replace(microsecond=0, tzinfo=None)
    properties.author = properties.comments = properties.last_modified_by = ""
    properties.created = properties.modified = now
    properties.language = LANGUAGE
    return document


def set_title(document: Document, title: str) -> None:
    """The title in the file's properties (what a viewer shows in its window title)."""
    document.core_properties.title = " ".join(clean(title).split())[:_PROPERTY_CHARACTERS]


def document_bytes(document: Document) -> bytes:
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


# -- Tables -------------------------------------------------------------------------------------


def column_widths(rows: Sequence[Sequence[str]], total: float) -> list[float]:
    """Column widths (cm) filling ``total``.

    Each column first gets the room of its longest word, so a short heading
    is never broken in two (at most an equal share: a formula or an address
    is one very long word); what is left is shared by how much text the
    columns hold beyond that.
    """
    columns = max((len(row) for row in rows), default=0)
    if columns == 0:
        return []
    cells = [[row[column] for row in rows if column < len(row)] for column in range(columns)]
    floors = [
        min(_CELL_PADDING + _CHARACTER_WIDTH * _longest(word for cell in column for word in cell.split()),
            total / columns)
        for column in cells
    ]  # fmt: skip
    wishes = [
        max(_CELL_PADDING + _CHARACTER_WIDTH * min(_longest(column), _LINE_CHARACTERS) - floor, 0.0)
        for column, floor in zip(cells, floors, strict=True)
    ]
    spare = total - sum(floors)
    if not sum(wishes):
        return [floor + spare / columns for floor in floors]
    return [floor + spare * wish / sum(wishes) for floor, wish in zip(floors, wishes, strict=True)]


def _longest(texts: Iterable[str]) -> int:
    return max((len(text) for text in texts), default=0)


def add_table(
    document: Document,
    rows: Sequence[Sequence[str]],
    widths: Sequence[float] | None = None,
    *,
    header: bool = True,
    write: CellWriter | None = None,
    aligns: Sequence[WD_ALIGN_PARAGRAPH | None] | None = None,
) -> Table:
    """A ruled table over the text width; short rows are padded with empty cells.

    ``widths`` are centimetres per column (equal shares when omitted). With
    ``header`` the first row is set as a heading and repeats on every page
    the table reaches; no row is ever split across pages. ``write`` puts a
    cell's source into its paragraph (plain text when omitted); ``aligns``
    aligns the columns.
    """
    columns = max((len(row) for row in rows), default=0)
    if columns == 0:
        raise ValueError("a table needs at least one cell")
    shares = list(widths) if widths is not None else [text_width(document) / columns] * columns
    if len(shares) != columns:
        raise ValueError(f"{columns} columns need {columns} widths, not {len(shares)}")
    table = document.add_table(rows=len(rows), cols=columns)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    for column, width in zip(table.columns, shares, strict=True):
        column.width = Cm(width)
    for position, (row, texts) in enumerate(zip(table.rows, rows, strict=True)):
        heading = header and position == 0
        properties = row._tr.get_or_add_trPr()
        properties.append(el("w:cantSplit"))
        if heading:
            properties.append(el("w:tblHeader"))
        for column, cell_element in enumerate(row._tr.tc_lst):
            cell = _Cell(cell_element, table)
            cell.width = Cm(shares[column])
            paragraph = cell.paragraphs[0]
            paragraph.style = TABLE_HEADING if heading else TABLE_TEXT
            if aligns is not None and column < len(aligns) and aligns[column] is not None:
                paragraph.alignment = aligns[column]
            text = texts[column] if column < len(texts) else ""
            if write is not None:
                write(paragraph, text)
            else:
                add_text(paragraph, text)
    return table


__all__ = [
    "BODY",
    "CAPTION",
    "CODE",
    "CODE_INLINE",
    "FONT_SLOTS",
    "FOOTER",
    "GAP",
    "HEADINGS",
    "LANGUAGE",
    "LIST_BULLET",
    "LIST_INDENTS",
    "LIST_NUMBER",
    "MONOSPACE",
    "PAGE_HEIGHT",
    "PAGE_WIDTH",
    "QUOTE",
    "TABLE_HEADING",
    "TABLE_TEXT",
    "TITLE",
    "CellWriter",
    "ListLevel",
    "PageLook",
    "add_list",
    "add_page_number",
    "add_table",
    "add_text",
    "character_style",
    "clean",
    "column_widths",
    "document_bytes",
    "el",
    "field",
    "list_id",
    "new_document",
    "page_break",
    "page_setup",
    "restart_list",
    "set_fonts",
    "set_list",
    "set_title",
    "style",
    "text_width",
]
