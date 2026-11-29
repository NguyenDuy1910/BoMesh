"""PDF knowledge from the file's own text layer: no model, no page images.

A PDF that was typed (exported from Word, a browser, LaTeX, ...) already
carries its text and where every character sits. PDFium reads that in about
a millisecond per page, deterministically, and cannot invent anything. Its
lines are grouped into paragraphs and headings with their page and box,
which is what chunking and citation highlighting need. Headings are told by
font size against the size most of the text is set in, and nested by size.
Ruled tables (the borders a Word table draws) are read as tables, cell by
cell (:mod:`.pdf_tables`): a table continued on the next page with the same
columns keeps its header; the first row of a table of three or more columns
is its header.

What it does not read: scans, text inside pictures or screenshots, and tables
without rules (their rows arrive as lines of text). The same pass over the
file names the scanned pages (:attr:`PdfText.scans`) so the caller can have
them transcribed instead (rendered by :func:`page_images`), and
``pdf_pictures`` hands over the pictures of typed pages for a run that reads
images.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from statistics import median

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
from docling_core.types.doc import (
    BoundingBox,
    CoordOrigin,
    DocItemLabel,
    DoclingDocument,
    ProvenanceItem,
    Size,
    TableCell,
    TableData,
)
from PIL.Image import Image

from . import DoclingProcessingError
from .pdf_tables import PdfTable, page_tables
from .pdfium_lock import PDFIUM_LOCK

#: A page with an image and fewer non-space characters than this is a scan: a
#: printed page number or stamp on a scanned page is not its content.
_SCAN_TEXT_CHARACTERS = 20

#: Top and bottom bands of a page where running headers and footers sit.
_MARGIN_BAND = 0.1
#: A line in those bands repeated on this share of pages is page furniture.
_FURNITURE_SHARE = 0.5
#: A line set this much larger than body text is a heading.
_HEADING_RATIO = 1.25
_MAX_HEADING_CHARACTERS = 200
#: Lines further apart than this many line heights start a new paragraph.
_PARAGRAPH_GAP = 1.0
_LIST_MARKER = re.compile(r"^(?:[•●▪◦‣∙·\-–*]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])\s")


@dataclass(slots=True)
class _Line:
    """One line of a page, boxed in PDF points with a bottom-left origin."""

    page: int
    text: str
    left: float
    bottom: float
    right: float
    top: float
    #: The font size its characters are set in (points); 0 when PDFium cannot tell.
    size: float = 0.0

    @property
    def height(self) -> float:
        return max(self.top - self.bottom, 0.0)


@dataclass(slots=True)
class _Block:
    heading: bool
    #: The size of its first line, in the document's measure (:func:`_measure`).
    size: float
    lines: list[_Line] = field(default_factory=list)

    @property
    def page(self) -> int:
        return self.lines[0].page

    def text(self) -> str:
        joined = ""
        for line in self.lines:
            if not joined:
                joined = line.text
            elif joined.endswith("-") and joined[-2:-1].isalpha() and line.text[:1].islower():
                joined = joined[:-1] + line.text  # a word hyphenated across lines
            else:
                joined = f"{joined} {line.text}"
        return joined

    def bbox(self) -> BoundingBox:
        return BoundingBox(
            l=min(line.left for line in self.lines),
            t=max(line.top for line in self.lines),
            r=max(line.right for line in self.lines),
            b=min(line.bottom for line in self.lines),
            coord_origin=CoordOrigin.BOTTOMLEFT,
        )


@dataclass(frozen=True, slots=True)
class PdfText:
    """What one pass over a PDF's page range found."""

    #: Paragraphs, headings and ruled tables of the text layer, and every page's size.
    document: DoclingDocument
    #: The 1-based pages of the range that the file has.
    pages: range
    #: Which of them are scans: an image and (almost) no text layer. A blank
    #: page is not a scan: there is nothing on it to transcribe.
    scans: frozenset[int]


def read_pdf(
    source: Path | bytes,
    *,
    name: str,
    page_range: tuple[int, int],
    max_pages: int,
) -> PdfText:
    """The text layer of a PDF's ``page_range``, with page and box provenance, and its scans.

    Raises ``DoclingProcessingError`` when the file cannot be read or has more
    than ``max_pages`` pages. A range without a text layer (a scan, images
    only) yields its pages and no items; the caller decides whether that is
    an error.
    """

    with PDFIUM_LOCK:
        try:
            pdf = pdfium.PdfDocument(source if isinstance(source, bytes) else str(source))
        except pdfium.PdfiumError as exc:
            raise DoclingProcessingError(f"Docling could not read {name}") from exc
        try:
            if len(pdf) > max_pages:
                raise DoclingProcessingError(f"{name} has more than {max_pages} pages")
            sizes, lines, tables, scans = _read_lines(pdf, page_range)
        except pdfium.PdfiumError as exc:
            raise DoclingProcessingError(f"Docling could not read {name}") from exc
        finally:
            pdf.close()

    measure = _measure(lines)
    lines = _without_furniture(lines, sizes, measure)
    document = DoclingDocument(name=Path(name).stem or name)
    for page_no, size in sizes.items():
        document.add_page(page_no=page_no, size=size)
    blocks = _blocks(lines, measure)
    levels = _heading_levels(blocks)
    previous: PdfTable | None = None
    header: list[list[str]] = []
    pending = sorted(tables, key=lambda table: (table.page, -table.top))

    def emit_table(table: PdfTable) -> None:
        nonlocal previous, header
        if previous is not None and _continues_table(previous, table):
            _add_table(document, table, header_rows=0, repeated=header)
        else:
            rows = _header_rows(table)
            header = _row_texts(table, rows)
            _add_table(document, table, header_rows=rows, repeated=[])
        previous = table

    for block in blocks:
        top = max(line.top for line in block.lines)
        while pending and (pending[0].page, -pending[0].top) <= (block.page, -top):
            emit_table(pending.pop(0))
        text = block.text()
        provenance = ProvenanceItem(page_no=block.page, bbox=block.bbox(), charspan=(0, len(text)))
        if block.heading:
            document.add_heading(text=text, level=levels[_size_key(block.size)], prov=provenance)
        else:
            document.add_text(label=DocItemLabel.TEXT, text=text, prov=provenance)
        previous = None
    for table in pending:
        emit_table(table)
    pages = range(page_range[0], page_range[0] + len(sizes))
    return PdfText(document=document, pages=pages, scans=frozenset(scans))


@contextmanager
def page_images(source: Path | bytes, *, name: str, scale: float) -> Iterator[Callable[[int], Image]]:
    """Render pages of the file at ``scale`` (1 = 72 dpi), one call per 1-based page.

    The file is opened once for every render; each render holds the PDFium
    lock only while drawing, so callers on other threads can use the image
    (encode it, send it) meanwhile.
    """

    with PDFIUM_LOCK:
        try:
            pdf = pdfium.PdfDocument(source if isinstance(source, bytes) else str(source))
        except pdfium.PdfiumError as exc:
            raise DoclingProcessingError(f"Docling could not read {name}") from exc

    def render(page_no: int) -> Image:
        with PDFIUM_LOCK:
            try:
                page = pdf[page_no - 1]
                try:
                    bitmap = page.render(scale=scale)
                    try:
                        # A copy owns its pixels: the bitmap is freed here, under the lock.
                        return bitmap.to_pil().convert("RGB")
                    finally:
                        bitmap.close()
                finally:
                    page.close()
            except pdfium.PdfiumError as exc:
                raise DoclingProcessingError(f"Docling could not render page {page_no} of {name}") from exc

    try:
        yield render
    finally:
        with PDFIUM_LOCK:
            pdf.close()


@dataclass(frozen=True, slots=True)
class PdfPicture:
    """One picture of a typed page: where it sits (PDF points, bottom-left origin) and its pixels."""

    page: int
    bbox: BoundingBox
    image: Image


def pdf_pictures(
    source: Path | bytes, *, name: str, pages: Iterable[int], min_side: float
) -> list[PdfPicture]:
    """The pictures of ``pages``, as drawn (masks and transforms applied).

    A picture narrower or shorter than ``min_side`` points on the page is an
    icon or a rule, never text to read.
    """

    pictures: list[PdfPicture] = []
    with PDFIUM_LOCK:
        try:
            pdf = pdfium.PdfDocument(source if isinstance(source, bytes) else str(source))
        except pdfium.PdfiumError as exc:
            raise DoclingProcessingError(f"Docling could not read {name}") from exc
        try:
            for page_no in pages:
                page = pdf[page_no - 1]
                try:
                    for picture in page.get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_IMAGE]):
                        left, bottom, right, top = picture.get_bounds()
                        if right - left < min_side or top - bottom < min_side:
                            continue
                        pictures.append(
                            PdfPicture(
                                page=page_no,
                                bbox=BoundingBox(
                                    l=left, t=top, r=right, b=bottom,
                                    coord_origin=CoordOrigin.BOTTOMLEFT,
                                ),
                                image=picture.get_bitmap(render=True).to_pil(),
                            )
                        )
                finally:
                    page.close()
        except pdfium.PdfiumError as exc:
            raise DoclingProcessingError(f"Docling could not read {name}") from exc
        finally:
            pdf.close()
    return pictures


def _read_lines(
    pdf: pdfium.PdfDocument, page_range: tuple[int, int]
) -> tuple[dict[int, Size], list[_Line], list[PdfTable], list[int]]:
    """Every page's size, its lines outside its ruled tables, the tables, and the scanned pages."""

    first, last = page_range
    sizes: dict[int, Size] = {}
    lines: list[_Line] = []
    tables: list[PdfTable] = []
    scans: list[int] = []
    for index in range(first - 1, min(last, len(pdf))):
        page = pdf[index]
        try:
            width, height = page.get_size()
            sizes[index + 1] = Size(width=width, height=height)
            text_page = page.get_textpage()
            try:
                text = text_page.get_text_range(0, text_page.count_chars())
                if _is_scan(page, text):
                    scans.append(index + 1)
                found = page_tables(page, text_page, index + 1)
                tables += found
                lines.extend(
                    line
                    for line in _page_lines(text_page, text, index + 1)
                    if not any(
                        table.holds((line.left + line.right) / 2, (line.bottom + line.top) / 2)
                        for table in found
                    )
                )
            finally:
                text_page.close()
        finally:
            page.close()
    return sizes, _joined_fragments(lines), tables, scans


def _is_scan(page: pdfium.PdfPage, text: str) -> bool:
    if sum(1 for character in text if not character.isspace()) >= _SCAN_TEXT_CHARACTERS:
        return False
    images = page.get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_IMAGE])
    return next(images, None) is not None


#: Column lines of a table's two parts further apart than this (points) are different tables.
_SAME_COLUMNS = 3.0


def _continues_table(previous: PdfTable, table: PdfTable) -> bool:
    """Whether ``table`` goes on ``previous`` (nothing between them but a page break): same columns."""

    return (
        table.page == previous.page + 1
        and len(table.xs) == len(previous.xs)
        and all(abs(a - b) <= _SAME_COLUMNS for a, b in zip(table.xs, previous.xs, strict=True))
    )


def _header_rows(table: PdfTable) -> int:
    """The header band: the first row (and the rows its cells span) of a table of three or more columns.

    A two-column table is a form (a label beside its value) more often than a
    list with headed columns.
    """

    if table.columns < 3:
        return 0
    return max((cell.row_span for cell in table.cells if cell.row == 0), default=1)


def _row_texts(table: PdfTable, rows: int) -> list[list[str]]:
    """The first ``rows`` rows as a grid of texts (a spanned cell in its every position)."""

    grid = [["" for _ in range(table.columns)] for _ in range(rows)]
    for cell in table.cells:
        for row in range(cell.row, min(cell.row + cell.row_span, rows)):
            for column in range(cell.column, cell.column + cell.column_span):
                grid[row][column] = cell.text
    return grid


def _add_table(document: DoclingDocument, table: PdfTable, *, header_rows: int, repeated: list[list[str]]) -> None:
    """Add ``table`` as a Docling table; ``repeated`` header rows (a continued table's) lead it, unboxed.

    A continuation whose first rows already repeat the header (Word's repeated
    header rows) gets them marked as the header instead.
    """

    if repeated and _row_texts(table, len(repeated)) == repeated:
        header_rows, repeated = len(repeated), []
    offset = len(repeated)
    cells: list[TableCell] = [
        TableCell(
            text=text,
            start_row_offset_idx=row,
            end_row_offset_idx=row + 1,
            start_col_offset_idx=column,
            end_col_offset_idx=column + 1,
            column_header=True,
        )
        for row, texts in enumerate(repeated)
        for column, text in enumerate(texts)
    ]
    for cell in table.cells:
        cells.append(
            TableCell(
                text=cell.text,
                bbox=BoundingBox(
                    l=cell.left, t=cell.top, r=cell.right, b=cell.bottom, coord_origin=CoordOrigin.BOTTOMLEFT
                ),
                row_span=cell.row_span,
                col_span=cell.column_span,
                start_row_offset_idx=offset + cell.row,
                end_row_offset_idx=offset + cell.row + cell.row_span,
                start_col_offset_idx=cell.column,
                end_col_offset_idx=cell.column + cell.column_span,
                column_header=cell.row < header_rows,
            )
        )
    document.add_table(
        data=TableData(num_rows=offset + table.rows, num_cols=table.columns, table_cells=cells),
        prov=ProvenanceItem(
            page_no=table.page,
            bbox=BoundingBox(
                l=table.left, t=table.top, r=table.right, b=table.bottom, coord_origin=CoordOrigin.BOTTOMLEFT
            ),
            charspan=(0, 0),
        ),
    )


def _page_lines(text_page: pdfium.PdfTextPage, text: str, page_no: int) -> list[_Line]:
    """PDFium's own lines (it breaks the text stream with CR/LF), boxed by their characters.

    Character boxes are PDF points with a bottom-left origin, aligned with
    ``text`` (the page's whole text) one character per index. PDFium marks a
    word hyphenated at a line end with U+FFFE and no line break; that is a
    line end whose hyphen is kept, so the paragraph rejoins the word.
    """

    count = len(text)
    lines: list[_Line] = []
    start = 0
    for end, character in enumerate(f"{text}\n"):
        if character not in "\r\n\ufffe":
            continue
        content = " ".join(text[start:end].split())
        if content and character == "\ufffe":
            content = f"{content}-"
        if content:
            indexes = [index for index in range(start, min(end, count)) if not text[index].isspace()]
            boxes = [
                box
                for box in (text_page.get_charbox(index) for index in indexes)
                if box[2] > box[0] or box[3] > box[1]
            ]
            if boxes:
                lines.append(
                    _Line(
                        page_no,
                        content,
                        min(box[0] for box in boxes),
                        min(box[1] for box in boxes),
                        max(box[2] for box in boxes),
                        max(box[3] for box in boxes),
                        median(
                            pdfium_c.FPDFText_GetFontSize(text_page.raw, index)
                            for index in indexes
                        ),
                    )
                )
        start = end + 1
    return lines


def _joined_fragments(lines: list[_Line]) -> list[_Line]:
    """Rejoin a line PDFium split mid-baseline (at a superscript or a style change)."""

    joined: list[_Line] = []
    for line in lines:
        previous = joined[-1] if joined else None
        if previous is not None and previous.page == line.page and _same_baseline(previous, line):
            joined[-1] = _Line(
                line.page,
                f"{previous.text} {line.text}",
                previous.left,
                min(previous.bottom, line.bottom),
                max(previous.right, line.right),
                max(previous.top, line.top),
                # A superscript or footnote mark is smaller than the line it sits on.
                max(previous.size, line.size),
            )
        else:
            joined.append(line)
    return joined


def _same_baseline(previous: _Line, line: _Line) -> bool:
    overlap = min(previous.top, line.top) - max(previous.bottom, line.bottom)
    shorter = max(min(previous.height, line.height), 1.0)
    gap = line.left - previous.right
    return overlap >= shorter * 0.5 and -2.0 <= gap <= max(previous.height, line.height) * 3


def _measure(lines: list[_Line]) -> Callable[[_Line], float]:
    """How large a line's text is: its font size, else (some line has none) its glyph height.

    Glyph height varies with the letters (Vietnamese marks make a line taller);
    the font size does not, so it is used whenever every line has one.
    """

    if all(line.size > 0 for line in lines):
        return lambda line: line.size
    return lambda line: line.height


def _body_size(lines: list[_Line], measure: Callable[[_Line], float]) -> float:
    """The size most of the text is set in: the median weighted by characters.

    Weighting by characters keeps a short document's headings, a few lines
    each as many as its paragraphs, from passing for body text.
    """

    weighted = sorted((measure(line), len(line.text)) for line in lines)
    half = sum(count for _, count in weighted) / 2
    seen = 0
    for size, count in weighted:
        seen += count
        if seen >= half:
            return size or 1.0
    return 1.0


def _size_key(size: float) -> float:
    """Sizes within half a point are one size."""

    return round(size * 2) / 2


def _without_furniture(
    lines: list[_Line], sizes: dict[int, Size], measure: Callable[[_Line], float]
) -> list[_Line]:
    """Drop running headers, footers and page numbers: same text, same band, most pages.

    A heading is never furniture, even one repeated at the top of every page.
    """

    if len(sizes) < 3 or not lines:
        return lines
    body_size = _body_size(lines, measure)
    pages_by_key: dict[str, set[int]] = {}
    keys: list[str | None] = []
    for line in lines:
        height = sizes[line.page].height
        in_band = line.top > height * (1 - _MARGIN_BAND) or line.bottom < height * _MARGIN_BAND
        small = measure(line) < body_size * _HEADING_RATIO
        key = re.sub(r"\d+", "#", line.text.casefold()) if in_band and small else None
        keys.append(key)
        if key is not None:
            pages_by_key.setdefault(key, set()).add(line.page)
    threshold = max(3, len(sizes) * _FURNITURE_SHARE)
    furniture = {key for key, pages in pages_by_key.items() if len(pages) >= threshold}
    return [line for line, key in zip(lines, keys) if key not in furniture]


def _blocks(lines: list[_Line], measure: Callable[[_Line], float]) -> list[_Block]:
    if not lines:
        return []
    body_size = _body_size(lines, measure)
    blocks: list[_Block] = []
    for line in lines:
        size = measure(line)
        heading = size >= body_size * _HEADING_RATIO and len(line.text) <= _MAX_HEADING_CHARACTERS
        current = blocks[-1] if blocks else None
        if (
            current is not None
            and current.heading == heading
            # A heading continues only in its own size: a title is not its first section.
            and (not heading or _size_key(size) == _size_key(current.size))
            and _continues(current.lines[-1], line)
        ):
            current.lines.append(line)
        else:
            blocks.append(_Block(heading=heading, size=size, lines=[line]))
    return blocks


def _heading_levels(blocks: list[_Block]) -> dict[float, int]:
    """Heading level by size: the largest heading size is level 1, the next 2, …"""

    sizes = sorted({_size_key(block.size) for block in blocks if block.heading}, reverse=True)
    return {size: level for level, size in enumerate(sizes, start=1)}


def _continues(previous: _Line, line: _Line) -> bool:
    """Whether ``line`` is the next line of ``previous``'s paragraph."""

    if line.page != previous.page or _LIST_MARKER.match(line.text):
        return False
    tallest = max(previous.height, line.height, 1.0)
    if abs(previous.height - line.height) > tallest * 0.25:
        return False
    gap = previous.bottom - line.top
    return -tallest * 0.5 <= gap <= tallest * _PARAGRAPH_GAP


__all__ = ["PdfPicture", "PdfText", "page_images", "pdf_pictures", "read_pdf"]
