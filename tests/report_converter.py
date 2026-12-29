"""A stand-in for the document converter that really reads the Word file it is sent.

The export of a report reads its page numbers from a converted PDF, so a
test needs a PDF that follows from the file: this one breaks the Word file
into pages by simple rules and writes them as a real PDF, links included.

- every paragraph and every table row that shows something is one line; a
  page holds ``lines_per_page`` of them;
- a paragraph starts a page when it (or its style) says so, and a section
  ends its page;
- a line prints a fingerprint of its text, then the text under each link of
  the paragraph (ASCII; anything else as ``?``); each link is a PDF link
  annotation to the page its bookmark landed on.

:func:`paginate` gives the same answer as data, for a test to compare the
numbers a file prints with where its headings are.
"""

from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass, field
from typing import Any

from docx import Document
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph

_PAGE = (595, 842)
_FONT_SIZE = 9
_LINE_HEIGHT = 14
_TOP = 800
_LEFT = 40
#: Where the first link of a line is printed and how far apart links stand (points).
_LINK_LEFT = 200
_LINK_STEP = 90
_LABEL_CHARACTERS = 12
_CHARACTER_WIDTH = 5.6


@dataclass(slots=True)
class Line:
    #: Fingerprint of what the paragraph or row shows.
    text: str
    #: ``(text under the link, bookmark it leads to)``.
    links: list[tuple[str, str]] = field(default_factory=list)


@dataclass(slots=True)
class Pages:
    """A Word file broken into pages (indexes from 0)."""

    pages: list[list[Line]] = field(default_factory=lambda: [[]])
    #: The page each bookmark landed on.
    bookmarks: dict[str, int] = field(default_factory=dict)
    #: The first page of each section.
    sections: list[int] = field(default_factory=lambda: [0])

    def printed(self, bookmark: str) -> str:
        """The page number a reader sees at ``bookmark``: counted from the first page of its section."""
        page = self.bookmarks[bookmark]
        return str(page - max(start for start in self.sections if start <= page) + 1)


def paginate(docx: bytes, *, lines_per_page: int = 40) -> Pages:
    """``docx`` broken into pages by the rules above."""
    document = Document(io.BytesIO(docx))
    layout = Pages()
    for child in document.element.body:
        if child.tag == qn("w:p"):
            _paragraph(document, layout, child, lines_per_page)
        elif child.tag == qn("w:tbl"):
            for row in child.iter(qn("w:tr")):
                _line(layout, Line(_fingerprint(row)), row, lines_per_page)
    return layout


def converted_pdf(docx: bytes, *, lines_per_page: int = 40) -> bytes:
    """The PDF this converter makes of ``docx``."""
    return _pdf(paginate(docx, lines_per_page=lines_per_page))


def _paragraph(document: Any, layout: Pages, paragraph: Any, lines_per_page: int) -> None:
    if _starts_page(document, paragraph) and layout.pages[-1]:
        layout.pages.append([])
    line = Line(_fingerprint(paragraph))
    for link in paragraph.iter(qn("w:hyperlink")):
        anchor = link.get(qn("w:anchor"))
        if anchor:
            line.links.append((_shown(link), anchor))
    if _shown(paragraph) or line.links:
        _line(layout, line, paragraph, lines_per_page)
    else:
        _mark(layout, paragraph)
    properties = paragraph.find(qn("w:pPr"))
    if properties is not None and properties.find(qn("w:sectPr")) is not None:
        layout.pages.append([])
        layout.sections.append(len(layout.pages) - 1)


def _line(layout: Pages, line: Line, element: Any, lines_per_page: int) -> None:
    if len(layout.pages[-1]) >= lines_per_page:
        layout.pages.append([])
    layout.pages[-1].append(line)
    _mark(layout, element)


def _mark(layout: Pages, element: Any) -> None:
    for bookmark in element.iter(qn("w:bookmarkStart")):
        layout.bookmarks[bookmark.get(qn("w:name"))] = len(layout.pages) - 1


def _starts_page(document: Any, paragraph: Any) -> bool:
    """Whether the paragraph asks for a new page itself or, when it says nothing, through its style."""
    read = Paragraph(paragraph, document)
    stated = read.paragraph_format.page_break_before
    style = read.style
    while stated is None and style is not None:
        stated = style.paragraph_format.page_break_before
        style = style.base_style
    return bool(stated)


def _shown(element: Any) -> str:
    return "".join(node.text or "" for node in element.iter(qn("w:t"), qn("m:t")))


def _fingerprint(element: Any) -> str:
    return hashlib.sha1(_shown(element).encode()).hexdigest()[:16]


# -- PDF ----------------------------------------------------------------------------------------


def _pdf(layout: Pages) -> bytes:
    """One PDF page per page of ``layout``: its lines as text, its links as link annotations."""
    count = len(layout.pages)
    # Objects: 1 catalog, 2 page tree, 3 font, then a page and its content stream per page, then annotations.
    page_ids = [4 + 2 * index for index in range(count)]
    objects: dict[int, bytes] = {
        1: b"<< /Type /Catalog /Pages 2 0 R >>",
        2: f"<< /Type /Pages /Count {count} /Kids [{' '.join(f'{i} 0 R' for i in page_ids)}] >>".encode(),
        3: b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    }
    next_id = 4 + 2 * count
    for index, lines in enumerate(layout.pages):
        content: list[str] = []
        annotations: list[int] = []
        for row, line in enumerate(lines):
            y = _TOP - row * _LINE_HEIGHT
            content.append(_text(_LEFT, y, line.text))
            for position, (label, bookmark) in enumerate(line.links):
                x = _LINK_LEFT + position * _LINK_STEP
                label = _ascii(label)[:_LABEL_CHARACTERS]
                content.append(_text(x, y, label))
                target = layout.bookmarks.get(bookmark)
                if target is None:
                    continue
                rect = f"{x - 1} {y - 3} {x + _CHARACTER_WIDTH * len(label) + 1:.1f} {y + _FONT_SIZE}"
                objects[next_id] = (
                    f"<< /Type /Annot /Subtype /Link /Rect [{rect}] /Border [0 0 0] "
                    f"/Dest [{page_ids[target]} 0 R /XYZ 0 {_PAGE[1]} 0] >>"
                ).encode()
                annotations.append(next_id)
                next_id += 1
        stream = "\n".join(content).encode("latin-1")
        objects[page_ids[index]] = (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {_PAGE[0]} {_PAGE[1]}] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {page_ids[index] + 1} 0 R "
            f"/Annots [{' '.join(f'{i} 0 R' for i in annotations)}] >>"
        ).encode()
        objects[page_ids[index] + 1] = b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream)
    return _file(objects)


def _file(objects: dict[int, bytes]) -> bytes:
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets: dict[int, int] = {}
    for number in sorted(objects):
        offsets[number] = out.tell()
        out.write(b"%d 0 obj\n%s\nendobj\n" % (number, objects[number]))
    start = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1))
    for number in sorted(objects):
        out.write(b"%010d 00000 n \n" % offsets[number])
    out.write(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, start))
    return out.getvalue()


def _text(x: float, y: float, text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    return f"BT /F1 {_FONT_SIZE} Tf {x} {y} Td ({escaped}) Tj ET"


def _ascii(text: str) -> str:
    return "".join(character if " " <= character <= "~" else "?" for character in text)


__all__ = ["Line", "Pages", "converted_pdf", "paginate"]
