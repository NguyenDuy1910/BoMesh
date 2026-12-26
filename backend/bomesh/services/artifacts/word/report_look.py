"""The look of a student report, built once from its ``Layout``.

A department's rules (the face, its size, the line spacing, the four margins,
where the page number stands, what the running header says) become paragraph
styles, one multilevel list and section properties; the renderer
(:mod:`.report`) only names the style of each paragraph. Whoever opens the
file changes "Body Text" or "Heading 1" once and the whole report follows.

Sizes follow the body size: a heading is that many points larger whatever the
department chose. Styles that only exist to place something (the cover's
lines, the paragraph that ends a section) are styles too, so no paragraph
carries spacing of its own.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from docx.document import Document
from docx.enum.section import WD_SECTION
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.oxml.ns import qn
from docx.section import Section
from docx.shared import Cm, Pt
from docx.text.paragraph import Paragraph

from bomesh.services.artifacts.report import Layout
from bomesh.services.artifacts.word.base import (
    BODY,
    CAPTION,
    CODE,
    TABLE_HEADING,
    TABLE_TEXT,
    FOOTER,
    HEADINGS,
    LANGUAGE,
    ListLevel,
    PageLook,
    add_list,
    el,
    field,
    new_document,
    page_setup,
    set_list,
    style,
)

#: Paragraph styles a report adds to the shared look (:mod:`.base`).
FRONT_HEADING = "Front Heading"
TABLE_CAPTION = "Table Caption"
FIGURE = "Figure"
REFERENCE = "Reference"
TOC = ("TOC 1", "TOC 2", "TOC 3")
TABLE_OF_FIGURES = "Table of Figures"
HEADER = "Header"
HEADER_NUMBER = "Header Number"
COMMENT_LINE = "Comment Line"
SPACER = "Spacer"
SECTION_END = "Section End"
COVER_SCHOOL = "Cover School"
COVER_FACULTY = "Cover Faculty"
COVER_LOGO = "Cover Logo"
COVER_KIND = "Cover Kind"
COVER_COURSE = "Cover Course"
COVER_LABEL = "Cover Label"
COVER_TITLE = "Cover Title"
COVER_DETAIL_LABEL = "Cover Detail Label"
COVER_DETAIL = "Cover Detail"
COVER_PLACE = "Cover Place"

#: Hanging indent of a reference, where its text starts after ``[n]`` (cm).
REFERENCE_INDENT = 1.0
#: Width of the cover's details table: its label column and the whole (cm).
COVER_LABEL_WIDTH = 5.6
COVER_DETAILS_WIDTH = 13.0
_LANGUAGES = {"vi": LANGUAGE, "en": "en-US"}
_RULE = "808080"

#: The order the schema wants the children of ``w:pPr`` in.
_PARAGRAPH_PROPERTIES = (
    "w:pStyle", "w:keepNext", "w:keepLines", "w:pageBreakBefore", "w:framePr", "w:widowControl",
    "w:numPr", "w:suppressLineNumbers", "w:pBdr", "w:shd", "w:tabs", "w:suppressAutoHyphens",
    "w:kinsoku", "w:wordWrap", "w:overflowPunct", "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN",
    "w:bidi", "w:adjustRightInd", "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing",
    "w:mirrorIndents", "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment",
    "w:textboxTightWrap", "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange",
)  # fmt: skip
#: What may follow ``w:pgBorders`` and ``w:pgNumType`` in ``w:sectPr``.
_AFTER_PAGE_BORDERS = (
    "w:lnNumType", "w:pgNumType", "w:cols", "w:formProt", "w:vAlign", "w:noEndnote", "w:titlePg",
    "w:textDirection", "w:bidi", "w:rtlGutter", "w:docGrid", "w:printerSettings", "w:sectPrChange",
)  # fmt: skip
_AFTER_PAGE_NUMBERS = _AFTER_PAGE_BORDERS[2:]

#: Writes the words of a running header into its paragraph.
HeaderWords = Callable[[Paragraph], None]


def page_look(layout: Layout) -> PageLook:
    """The shared look's measures of this layout."""
    return PageLook(
        font=layout.font,
        size=layout.size,
        line=layout.line,
        top=layout.top,
        bottom=layout.bottom,
        left=layout.left,
        right=layout.right,
    )


def report_document(layout: Layout, language: str, chapter_word: str) -> Document:
    """An empty document carrying a report's whole look; its one section is set up as a page."""
    look = page_look(layout)
    document = new_document(look)
    _define_text_styles(document, look)
    _define_list_styles(document, look)
    _define_running_styles(document, look, layout)
    _define_cover_styles(document, look)
    _number_headings(document, look, chapter_word)
    _set_language(document, _LANGUAGES.get(language, LANGUAGE))
    return document


# -- Styles -------------------------------------------------------------------------------------


def _define_text_styles(document: Document, look: PageLook) -> None:
    justify, centre, left = WD_ALIGN_PARAGRAPH.JUSTIFY, WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.LEFT
    size = look.size
    style(document, look, BODY, align=justify, first=1.0, after=6)
    for name, outline in ((HEADINGS[0], 0), (FRONT_HEADING, None)):
        # A chapter and a front part open a page; only the chapter is an entry of the contents.
        style(document, look, name, size=size + 3, bold=True, caps=True, align=centre, after=18, line=1.3,
              keep_next=True, keep_lines=True, page_break_before=True, next_style=BODY, outline=outline)  # fmt: skip
    style(document, look, HEADINGS[1], size=size + 1, bold=True, align=left, before=12, after=6, line=1.3,
          keep_next=True, keep_lines=True, next_style=BODY, outline=1)  # fmt: skip
    style(document, look, HEADINGS[2], bold=True, italic=True, align=left, before=8, after=4, line=1.3,
          keep_next=True, keep_lines=True, next_style=BODY, outline=2)  # fmt: skip
    # A table's caption stands above it and never parts from it; a figure's stands below.
    style(document, look, TABLE_CAPTION, base=CAPTION, size=size - 1, italic=True, align=centre, before=6,
          after=6, line=1.2, keep_next=True)  # fmt: skip
    style(document, look, FIGURE, align=centre, before=8, line=1.0, keep_next=True)
    reference = style(document, look, REFERENCE, align=justify, after=6, line=1.3,
                      first=-REFERENCE_INDENT, left=REFERENCE_INDENT)  # fmt: skip
    reference.paragraph_format.tab_stops.add_tab_stop(Cm(REFERENCE_INDENT))
    code = document.styles[CODE]
    code.paragraph_format.left_indent = code.paragraph_format.right_indent = Cm(0.2)
    # Lines that follow each other with the same border print as one box.
    _set(code.element.get_or_add_pPr(), _border(*("top", "left", "bottom", "right")))
    # A table's heading row reads across its column.
    style(document, look, TABLE_HEADING, base=TABLE_TEXT, size=size - 1, bold=True, align=centre, before=2,
          after=2, line=1.15)  # fmt: skip
    spacer = style(document, look, SPACER, size=4, line=1.0)
    spacer.paragraph_format.line_spacing = Pt(10)
    end = style(document, look, SECTION_END, size=1, line=1.0)
    end.paragraph_format.line_spacing = Pt(1)


def _define_list_styles(document: Document, look: PageLook) -> None:
    """The lists of contents, figures and tables, and the lines a supervisor writes on."""
    leader = (Cm(look.width), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
    for level, (name, left) in enumerate(zip(TOC, (0.0, 0.6, 1.2), strict=True)):
        entry = style(document, look, name, bold=level == 0, caps=level == 0, left=left, after=3, line=1.3)
        entry.paragraph_format.tab_stops.add_tab_stop(*leader)
    figures = style(document, look, TABLE_OF_FIGURES, after=3, line=1.3)
    figures.paragraph_format.tab_stops.add_tab_stop(*leader)
    line = style(document, look, COMMENT_LINE, after=6)
    line.paragraph_format.tab_stops.add_tab_stop(*leader)


def _define_running_styles(document: Document, look: PageLook, layout: Layout) -> None:
    """Header words, and the page number where the layout puts it (its side is the style's alignment)."""
    side = WD_ALIGN_PARAGRAPH.CENTER if layout.page_number.endswith("center") else WD_ALIGN_PARAGRAPH.RIGHT
    header = style(document, look, HEADER, size=look.size - 2, italic=True, align=WD_ALIGN_PARAGRAPH.RIGHT, line=1.0)
    properties = header.element.get_or_add_pPr()
    _set(properties, _border("bottom"))
    for name in (FOOTER, HEADER_NUMBER):
        style(document, look, name, size=look.size - 1, align=side, line=1.0)
    for name in (HEADER, FOOTER):
        # The template's centre and right tab stops belong to no layout of ours.
        tabs = document.styles[name].element.get_or_add_pPr()
        for old in tabs.findall(qn("w:tabs")):
            tabs.remove(old)


def _define_cover_styles(document: Document, look: PageLook) -> None:
    centre, left = WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.LEFT
    size = look.size + 1
    style(document, look, COVER_SCHOOL, size=size, bold=True, align=centre, line=1.3)
    style(document, look, COVER_FACULTY, size=size, bold=True, align=centre, after=24, line=1.3)
    style(document, look, COVER_LOGO, size=size, align=centre, after=40, line=1.0)
    style(document, look, COVER_KIND, size=size + 4, bold=True, caps=True, align=centre, after=4, line=1.3)
    style(document, look, COVER_COURSE, size=size, align=centre, line=1.3)
    # The room above the title belongs to its label: it is there with or without a course line.
    style(document, look, COVER_LABEL, size=size, bold=True, align=centre, before=40, after=2, line=1.3)
    style(document, look, COVER_TITLE, size=size + 6, bold=True, caps=True, align=centre, after=54, line=1.3)
    style(document, look, COVER_DETAIL_LABEL, size=size, bold=True, align=left, before=2, after=2, line=1.2)
    style(document, look, COVER_DETAIL, size=size, align=left, before=2, after=2, line=1.2)
    style(document, look, COVER_PLACE, size=size, bold=True, align=centre, line=1.3)


def place_at_foot(paragraph: Paragraph, look: PageLook) -> None:
    """Hold ``paragraph`` at the foot of its page however much stands above (the cover's place and date).

    A frame, stated on the paragraph itself: the converter that prints the
    PDF does not read a frame from a style.
    """
    frame = el("w:framePr", w=Cm(look.width).twips, hSpace=0, wrap="notBeside", vAnchor="margin",
               hAnchor="margin", xAlign="center", yAlign="bottom")  # fmt: skip
    _set(paragraph._p.get_or_add_pPr(), frame)


def _number_headings(document: Document, look: PageLook, chapter_word: str) -> None:
    """``CHƯƠNG 1.`` / ``1.1.`` / ``1.1.1.``: one multilevel list the three heading styles are on."""
    levels = (f"{chapter_word} %1.", "%1.%2.", "%1.%2.%3.")
    number_id = add_list(
        document,
        [ListLevel("decimal", text, style=name, suffix="space") for text, name in zip(levels, HEADINGS, strict=True)],
        look=look,
    )
    for level, name in enumerate(HEADINGS):
        set_list(document.styles[name], number_id, level)


def _set_language(document: Document, language: str) -> None:
    """The proofing language of every run (an English report is not checked as Vietnamese)."""
    for node in document.styles.element.iter(qn("w:lang")):
        node.set(qn("w:val"), language)
        node.set(qn("w:eastAsia"), language)
    document.core_properties.language = language


def _border(*sides: str) -> Any:
    border = el("w:pBdr")
    for side in sides:
        border.append(el(f"w:{side}", val="single", sz=4, space=4, color=_RULE))
    return border


def _set(properties: Any, node: Any) -> None:
    """Put ``node`` among the paragraph properties where the schema wants it, in place of an old one."""
    for old in properties.findall(node.tag):
        properties.remove(old)
    name = f"w:{node.tag.rsplit('}', 1)[1]}"
    properties.insert_element_before(node, *_PARAGRAPH_PROPERTIES[_PARAGRAPH_PROPERTIES.index(name) + 1 :])


# -- Sections -----------------------------------------------------------------------------------


def new_section(document: Document, look: PageLook) -> Section:
    """Close the section written so far and open the next on a new page."""
    section = document.add_section(WD_SECTION.NEW_PAGE)
    # The paragraph that carries the closed section's properties takes no room of its own.
    document.paragraphs[-1].style = SECTION_END
    page_setup(section, look)
    for inherited in ("w:pgBorders", "w:pgNumType"):
        for old in section._sectPr.findall(qn(inherited)):
            section._sectPr.remove(old)
    return section


def frame_page(section: Section) -> None:
    """A double rule around the page: the cover."""
    borders = el("w:pgBorders", offsetFrom="text")
    for side in ("top", "left", "bottom", "right"):
        borders.append(el(f"w:{side}", val="double", sz=6, space=12, color="000000"))
    section._sectPr.insert_element_before(borders, *_AFTER_PAGE_BORDERS)


def number_pages(section: Section, number_format: str) -> None:
    """Pages of ``section`` count from 1 in ``number_format`` (``lowerRoman``, ``decimal``)."""
    numbers = el("w:pgNumType", fmt=number_format, start=1)
    section._sectPr.insert_element_before(numbers, *_AFTER_PAGE_NUMBERS)


def add_running(section: Section, layout: Layout, words: HeaderWords | None) -> None:
    """The page number where the layout puts it and, under a rule, the header's words.

    A number at the top stands on its own line above the words. A section
    that gets neither a header nor a footer here keeps the one before it —
    which is empty too, since every section of a report follows one layout
    and the cover has none.
    """
    at_top = layout.page_number.startswith("top")
    line: Paragraph | None = None
    if at_top or words is not None:
        section.header.is_linked_to_previous = False
        first = section.header.paragraphs[0]
        if at_top:
            first.style = HEADER_NUMBER
            field(first, "PAGE", "1")
            line = section.header.add_paragraph(style=HEADER) if words is not None else None
        else:
            first.style = HEADER
            line = first
    if not at_top:
        section.footer.is_linked_to_previous = False
        number = section.footer.paragraphs[0]
        number.style = FOOTER
        field(number, "PAGE", "1")
    if line is not None and words is not None:
        words(line)


__all__ = [
    "COMMENT_LINE",
    "COVER_COURSE",
    "COVER_DETAILS_WIDTH",
    "COVER_DETAIL",
    "COVER_DETAIL_LABEL",
    "COVER_FACULTY",
    "COVER_KIND",
    "COVER_LABEL",
    "COVER_LABEL_WIDTH",
    "COVER_LOGO",
    "COVER_PLACE",
    "COVER_SCHOOL",
    "COVER_TITLE",
    "FIGURE",
    "FRONT_HEADING",
    "HEADER",
    "HEADER_NUMBER",
    "REFERENCE",
    "REFERENCE_INDENT",
    "SECTION_END",
    "SPACER",
    "TABLE_CAPTION",
    "TABLE_OF_FIGURES",
    "TOC",
    "HeaderWords",
    "add_running",
    "frame_page",
    "new_section",
    "place_at_foot",
    "number_pages",
    "page_look",
    "report_document",
]
