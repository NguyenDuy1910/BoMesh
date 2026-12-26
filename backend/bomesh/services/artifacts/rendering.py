"""ExportArtifact formats: Markdown, CSV, DOCX and PDF, rendered for one reader.

Markdown is the text itself and CSV the stored table or a review's matrix.
DOCX is a real Word document laid out by what the artifact is
(:mod:`bomesh.services.artifacts.word`): a quiz is an exam paper with its
answer key, any other text and an evidence review a plain document. PDF is
that Word file converted, so both show the same pages; without the converter
the export fails with a clear error instead of answering another file.
Content the reader may not open arrives here already replaced by
placeholders.
"""

from __future__ import annotations

import asyncio
import csv
import io
import logging
from dataclasses import dataclass
from pathlib import PurePosixPath
from uuid import UUID

from bomesh.errors import InvalidArgument, NotFound, PermissionDenied
from bomesh.iam import WorkspaceAccess
from bomesh.services import DocumentServiceError
from bomesh.services.artifacts.artifact_store import ArtifactService
from bomesh.services.artifacts.quiz import read_quiz
from bomesh.services.artifacts.records import (
    CellRecord,
    EvidenceReviewRecord,
    ReviewEntry,
)
from bomesh.services.artifacts.report import is_report
from bomesh.services.artifacts.support import UNAVAILABLE_TEXT
from bomesh.services.artifacts.word import docx_to_pdf, markdown_docx, quiz_docx
from bomesh.services.artifacts.word.report import PictureReader, export_report
from bomesh.services.previews.gotenberg import GotenbergClient
from bomesh.storage import ObjectStorageError

log = logging.getLogger(__name__)

MARKDOWN = "text/markdown"
CSV = "text/csv"
PDF = "application/pdf"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
EXTENSIONS = {MARKDOWN: ".md", CSV: ".csv", PDF: ".pdf", DOCX: ".docx"}


@dataclass(frozen=True, slots=True)
class ExportSource:
    """One revision as the reader may see it.

    ``kind`` is the artifact's kind in lower case (``draft``, ``quiz`` …): it
    decides how the Word document is laid out. ``text`` is set for text
    revisions (the placeholder when withheld), ``review`` for an evidence
    review; otherwise ``data`` holds the stored bytes.
    """

    title: str
    mime_type: str
    kind: str
    text: str | None = None
    review: EvidenceReviewRecord | None = None
    data: bytes | None = None


async def render(
    source: ExportSource,
    target: str,
    *,
    converter: GotenbergClient,
    read_picture: PictureReader | None = None,
) -> bytes:
    """``source`` in the ``target`` format; INVALID_ARGUMENT when the kind cannot be.

    ``converter`` turns the Word file into the PDF: UNAVAILABLE when it does
    not answer, FAILED_PRECONDITION when it refuses the file. ``read_picture``
    reads a library picture a report shows, with the reader's access.
    """
    if source.review is not None:
        if target == CSV:
            return _review_csv(source.review)
        markdown = review_markdown(source.title, source.review)
        return await _from_markdown(source, markdown, target, converter)
    if source.text is not None:
        if target == CSV:
            if source.mime_type != CSV:
                raise _unsupported(target)
            return source.text.encode()
        if source.kind == "draft" and target in (DOCX, PDF) and is_report(source.text):
            # A student report has a layout of its own; a withheld text is the placeholder, never a report.
            return await export_report(source.text, target, converter=converter, read_picture=read_picture)
        return await _from_markdown(source, source.text, target, converter)
    if source.data is not None and source.mime_type == target:
        return source.data
    raise _unsupported(target)


def library_pictures(engine: ArtifactService, access: WorkspaceAccess) -> PictureReader:
    """Reads a picture of the library as ``access`` may read it at this moment.

    ``None`` for a document the reader may not open, that is gone, is no
    document or is beyond the read limit: the export then shows a box in the
    picture's place instead of content the reader has no right to.
    """

    async def read(item_id: UUID) -> bytes | None:
        try:
            return (await engine.source_file(access, item_id)).data
        except (PermissionDenied, NotFound, DocumentServiceError):
            return None
        except ObjectStorageError as error:
            log.warning("export_picture_unreadable item=%s detail=%s", item_id, error)
            return None

    return read


def review_markdown(title: str, review: EvidenceReviewRecord) -> str:
    labels = {entry.key: _label(entry) for entry in (*review.options, *review.criteria)}
    lines = [f"# {title}", ""]
    by_option: dict[str, list[CellRecord]] = {}
    for cell in review.cells or ():
        by_option.setdefault(cell.option, []).append(cell)
    for option in review.options:
        lines += [f"## {labels[option.key]}", ""]
        for cell in by_option.get(option.key, []):
            lines.append(f"- **{labels.get(cell.criterion, cell.criterion)}**: {_cell_text(cell)}")
        lines.append("")
    lines += ["## Synthesis", ""]
    if review.synthesis_available is False:
        lines.append(UNAVAILABLE_TEXT)
    elif review.synthesis:
        lines.append(review.synthesis)
    return "\n".join(lines).rstrip() + "\n"


def export_file_name(stored_name: str, target: str) -> str:
    return f"{PurePosixPath(stored_name).stem or 'artifact'}{EXTENSIONS[target]}"


def _label(entry: ReviewEntry) -> str:
    return entry.display_name or entry.key


def _cell_text(cell: CellRecord) -> str:
    if not cell.available:
        return UNAVAILABLE_TEXT
    sources = "; ".join(
        ", ".join(
            part
            for part in (
                citation.display_name,
                citation.location,
                f"p. {citation.page}" if citation.page is not None else None,
            )
            if part
        )
        for citation in cell.citations
        if citation.display_name
    )
    text = f"{cell.state}" + (f" — {cell.summary}" if cell.summary else "")
    return text + (f" ({sources})" if sources else "")


def _review_csv(review: EvidenceReviewRecord) -> bytes:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["option", "criterion", "state", "summary", "sources"])
    for cell in review.cells or ():
        if not cell.available:
            writer.writerow([cell.option, cell.criterion, "UNAVAILABLE", UNAVAILABLE_TEXT, ""])
            continue
        writer.writerow(
            [
                cell.option,
                cell.criterion,
                cell.state,
                cell.summary or "",
                "; ".join(citation.item or "" for citation in cell.citations),
            ]
        )
    return buffer.getvalue().encode()


async def _from_markdown(
    source: ExportSource, markdown: str, target: str, converter: GotenbergClient
) -> bytes:
    if target == MARKDOWN:
        return markdown.encode()
    if target not in (DOCX, PDF):
        raise _unsupported(target)
    # Building a document is CPU work: it must not hold the event loop.
    document = await asyncio.to_thread(_word, source, markdown)
    return document if target == DOCX else await docx_to_pdf(converter, document)


def _word(source: ExportSource, markdown: str) -> bytes:
    """The Word file of a text, laid out by what the artifact is.

    A quiz whose text reads as one is an exam paper; a quiz a person rewrote
    into something else, and every other text, is a plain document.
    """
    if source.kind == "quiz" and (questions := read_quiz(markdown)) is not None:
        return quiz_docx(source.title, questions)
    return markdown_docx(source.title, markdown)


def _unsupported(target: str) -> InvalidArgument:
    return InvalidArgument.for_field(
        "mimeType", f"This artifact cannot be exported as {target}."
    )


__all__ = [
    "CSV",
    "DOCX",
    "MARKDOWN",
    "PDF",
    "ExportSource",
    "export_file_name",
    "library_pictures",
    "render",
    "review_markdown",
]
