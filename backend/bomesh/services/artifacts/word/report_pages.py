"""The printed page of every heading and caption of a report, read from a converted PDF.

Text is a poor witness of where a heading stands: its words are also in the
contents, in the running header and in sentences, and a PDF may cut
Vietnamese text into pieces. A link is exact. The converter turns a link to a
bookmark into a link annotation whose destination is the page the bookmark
landed on, so:

- the **measuring copy** (:func:`.report.measuring_docx`) is the main part
  alone — its first page is page 1 — followed, on pages of their own, by one
  short link per mark, labelled :func:`probe_label`. :func:`measure` reads
  where each points, and keeps a fingerprint of the text of every page;
- the **PDF that is delivered** ends with that same main part.
  :func:`confirm` refuses the file unless its last pages read, page for
  page, like the measured ones: only then are the numbers printed in its
  contents the pages of this very file.

PDFium is not thread-safe: everything is read under the process-wide lock,
and nothing is kept open.
"""

from __future__ import annotations

import ctypes
import hashlib
import re
from collections.abc import Sequence
from dataclasses import dataclass

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_raw

from bomesh.connector.processing.pdfium_lock import PDFIUM_LOCK
from bomesh.errors import FailedPrecondition
from bomesh.services.artifacts.word.report_outline import Mark

PAGES_NOT_FOUND = (
    "The page numbers of the contents could not be worked out ({detail}); try the export again."
)
PAGES_DIFFER = (
    "The page numbers of the contents do not match the pages of the PDF; try the export again, "
    "or export the report as Word."
)
#: Both ends are part of the label: a link whose text was read short matches nothing.
_PROBE = re.compile(r"<([0-9]{1,6})>")
#: A mark's text in a message is cut to this many characters.
_SHOWN = 80


@dataclass(frozen=True, slots=True)
class Measured:
    """What the measuring copy says.

    ``pages`` is the printed page of each mark by its bookmark; ``body`` the
    fingerprint of each page of the main part, in order.
    """

    pages: dict[str, str]
    body: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class _Link:
    #: The text under the link.
    text: str
    #: The page it leads to; ``None`` for a link out of the document.
    target: int | None


@dataclass(frozen=True, slots=True)
class _Page:
    #: Fingerprint of the page's text.
    reads: str
    links: tuple[_Link, ...]


def probe_label(index: int) -> str:
    """The text of the link that points to the ``index``-th mark in the measuring copy."""
    return f"<{index}>"


def measure(pdf: bytes, marks: Sequence[Mark]) -> Measured:
    """Where each of ``marks`` landed in the measuring copy; FAILED_PRECONDITION when one cannot be told."""
    pages = _read(pdf)
    targets: dict[int, int] = {}
    probe_pages: list[int] = []
    for number, page in enumerate(pages):
        for link in page.links:
            label = _PROBE.fullmatch("".join(link.text.split()))
            if label is None or link.target is None:
                continue
            index = int(label[1])
            if targets.setdefault(index, link.target) != link.target:
                raise _not_found(f"two pages for “{_shown(marks, index)}”")
            probe_pages.append(number)
    # The links stand after the main part, on pages of their own.
    body_pages = min(probe_pages, default=0)
    found: dict[str, str] = {}
    for index, mark in enumerate(marks):
        target = targets.get(index)
        if target is None or target >= body_pages:
            raise _not_found(f"the page of “{_shown(marks, index)}” was not found")
        found[mark.bookmark] = str(target + 1)
    return Measured(found, tuple(page.reads for page in pages[:body_pages]))


def confirm(pdf: bytes, measured: Measured) -> None:
    """Refuse ``pdf`` unless its main part breaks into pages exactly as the measured one did.

    The main part closes the file, so its pages are the last ones. A page
    that reads differently means text moved to another page, and a number in
    the contents may no longer be true.
    """
    pages = _read(pdf)
    body = tuple(page.reads for page in pages[max(0, len(pages) - len(measured.body)) :])
    if body != measured.body:
        raise FailedPrecondition(PAGES_DIFFER)


def _shown(marks: Sequence[Mark], index: int) -> str:
    text = marks[index].text if 0 <= index < len(marks) else probe_label(index)
    return text if len(text) <= _SHOWN else text[: _SHOWN - 1] + "…"


def _not_found(detail: str) -> FailedPrecondition:
    return FailedPrecondition(PAGES_NOT_FOUND.format(detail=detail))


def _read(pdf: bytes) -> list[_Page]:
    """Every page of ``pdf``: what it reads as and where its links lead."""
    with PDFIUM_LOCK:
        try:
            document = pdfium.PdfDocument(pdf)
        except pdfium.PdfiumError as exc:
            raise _not_found("the converted file is not a readable PDF") from exc
        try:
            pages: list[_Page] = []
            for index in range(len(document)):
                page = document[index]
                try:
                    text = page.get_textpage()
                    try:
                        pages.append(_Page(_print(text.get_text_range()), _page_links(document, page, text)))
                    finally:
                        text.close()
                finally:
                    page.close()
            return pages
        finally:
            document.close()


def _print(text: str) -> str:
    """A fingerprint of a page's text; where a line or a word was broken for the reader does not count."""
    return hashlib.sha256("".join(text.split()).encode("utf-8", "surrogatepass")).hexdigest()


def _page_links(
    document: pdfium.PdfDocument, page: pdfium.PdfPage, text: pdfium.PdfTextPage
) -> tuple[_Link, ...]:
    found: list[_Link] = []
    position = ctypes.c_int(0)
    link = pdfium_raw.FPDF_LINK()
    while pdfium_raw.FPDFLink_Enumerate(page.raw, ctypes.byref(position), ctypes.byref(link)):
        area = pdfium_raw.FS_RECTF()
        if not pdfium_raw.FPDFLink_GetAnnotRect(link, ctypes.byref(area)):
            continue
        label = text.get_text_bounded(left=area.left, bottom=area.bottom, right=area.right, top=area.top)
        found.append(_Link(label, _target(document, link)))
    return tuple(found)


def _target(document: pdfium.PdfDocument, link: pdfium_raw.FPDF_LINK) -> int | None:
    """The page a link leads to, whether it names a destination or an action that goes to one."""
    destination = pdfium_raw.FPDFLink_GetDest(document.raw, link)
    if not destination:
        action = pdfium_raw.FPDFLink_GetAction(link)
        if not action or pdfium_raw.FPDFAction_GetType(action) != pdfium_raw.PDFACTION_GOTO:
            return None
        destination = pdfium_raw.FPDFAction_GetDest(document.raw, action)
        if not destination:
            return None
    page = pdfium_raw.FPDFDest_GetDestPageIndex(document.raw, destination)
    return page if page >= 0 else None


__all__ = ["PAGES_DIFFER", "PAGES_NOT_FOUND", "Measured", "confirm", "measure", "probe_label"]
