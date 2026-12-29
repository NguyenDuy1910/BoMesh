"""Scanned PDF pages transcribed by the vision model, one request per page.

Each scanned page is rendered (:func:`.pdf_text.page_images`) and sent with
:data:`TRANSCRIPTION_PROMPT` through the processor's one
:class:`~.vision.VisionClient`. The Markdown answer becomes that page's part of
the Structured Document through Docling's Markdown backend (headings, lists,
tables); every block is on the file's page number and boxed by the whole page,
since the model gives no positions.

Pages are read ``concurrency`` at a time; the process's vision gate bounds the
requests of every document together. Each finished page is stored at once
under its own key (:func:`transcript_key`), so a document that fails half-way —
an outage, a timeout — pays only for its missing pages when processed again.

A page the model did not finish (its output limit, or content withheld) keeps
the text it got and the document goes on; the page is named, with the reason,
in a warning and counted in :attr:`Transcription.incomplete`. (Not in the
document itself: Docling serializes item meta into chunk and Markdown text.)
A failed request is never a page: it raises, and nothing is stored for it.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import Future, ThreadPoolExecutor, as_completed
from contextvars import copy_context
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path

from docling.backend.md_backend import MarkdownDocumentBackend
from docling.datamodel.base_models import InputFormat
from docling.datamodel.document import InputDocument
from docling_core.types.doc import (
    BoundingBox,
    ContentLayer,
    CoordOrigin,
    DocItem,
    DoclingDocument,
    ProvenanceItem,
    Size,
)
from PIL.Image import Image

from bomesh.provider_gate import ProviderUnavailableError

from . import TranscriptCache
from .pdf_text import page_images
from .vision import VisionClient, VisionModel, VisionReply

log = logging.getLogger(__name__)

#: Docling parses the page's Markdown natively (headings, lists, tables). A
#: grounded format with per-block boxes keeps only the first line of a block,
#: and vision models write a block's lines on separate lines.
TRANSCRIPTION_PROMPT = (
    "Convert this page to Markdown. Transcribe every visible text exactly, in "
    "reading order and in its original language; use Markdown headings, lists "
    "and tables. Do not summarize, translate, omit or invent anything. Output "
    "only the Markdown."
)
#: Pages are rendered at 144 dpi: small print stays legible to the model.
PAGE_SCALE = 2.0
#: Bumped when a stored transcription no longer means the same page (a Docling
#: document schema or assembly change); old ones are then not reused.
TRANSCRIPT_FORMAT_VERSION = 2

#: A page's PNG → the model's reply.
PageReader = Callable[[bytes], VisionReply]

_CODE_FENCE = re.compile(r"^```(?:\w*\n)?(.*?)```\n*$", re.DOTALL)


def page_reader(client: VisionClient) -> PageReader:
    """Transcribe one page image through ``client``."""

    return lambda png: client.read(png, TRANSCRIPTION_PROMPT)


def transcript_key(vision: VisionModel, page_no: int) -> str:
    """The key of one page's transcription: what made it, and which page.

    What made it is the model, the prompt, the output bound, the rendering and
    the stored format: a change to any is a different transcription, never a
    reuse. Endpoint and credentials are not part of it.
    """

    made_by = json.dumps(
        [vision.model, TRANSCRIPTION_PROMPT, vision.max_tokens, PAGE_SCALE, TRANSCRIPT_FORMAT_VERSION]
    )
    fingerprint = hashlib.sha256(made_by.encode("utf-8")).hexdigest()[:16]
    return f"{fingerprint}-p{page_no:05d}"


@dataclass(frozen=True, slots=True)
class Transcription:
    """The scanned pages of one document, by page number."""

    pages: dict[int, DoclingDocument]
    #: Pages read from the store instead of the model.
    reused: int
    #: Pages the model did not finish (kept, flagged).
    incomplete: tuple[int, ...]


def transcribe_pages(
    source: Path | bytes,
    *,
    file_name: str,
    pages: Sequence[int],
    sizes: Mapping[int, Size],
    read: PageReader,
    concurrency: int,
    transcripts: TranscriptCache | None = None,
    vision: VisionModel | None = None,
) -> Transcription:
    """Every page of ``pages`` transcribed, from ``transcripts`` when it holds them.

    Only a configured ``vision`` model names what a transcription was made by,
    so without one ``transcripts`` is never read or written. A failing page
    stops the pages not started yet; the finished ones are already stored.
    A provider that is unavailable wins over any other failure, so the
    document is retried rather than failed.
    """

    keys = (
        {page_no: transcript_key(vision, page_no) for page_no in pages}
        if transcripts is not None and vision is not None
        else {}
    )
    done: dict[int, DoclingDocument] = {}
    for page_no, key in keys.items():
        stored = _stored(transcripts, key)  # type: ignore[arg-type]
        if stored is not None:
            done[page_no] = stored
    reused = len(done)
    missing = [page_no for page_no in pages if page_no not in done]
    incomplete: list[int] = []
    if missing:
        stop = threading.Event()
        with page_images(source, name=file_name, scale=PAGE_SCALE) as render:

            def transcribe(page_no: int) -> tuple[DoclingDocument, VisionReply] | None:
                if stop.is_set():  # another page failed: the document fails anyway
                    return None
                try:
                    reply = read(_png(render(page_no)))
                except BaseException:
                    stop.set()
                    raise
                document = page_document(
                    reply, page_no=page_no, size=sizes[page_no], file_name=file_name
                )
                if page_no in keys:
                    _store(transcripts, keys[page_no], document)  # type: ignore[arg-type]
                return document, reply

            pool = ThreadPoolExecutor(max_workers=min(concurrency, len(missing)))
            futures: dict[Future[tuple[DoclingDocument, VisionReply] | None], int] = {}
            try:
                # Each page in a copy of this context: its AI use counts for the same document.
                futures = {
                    pool.submit(copy_context().run, transcribe, page_no): page_no
                    for page_no in missing
                }
                for future in as_completed(futures):
                    if future.exception() is not None:
                        break
                    result = future.result()
                    if result is None:
                        continue
                    document, reply = result
                    page_no = futures[future]
                    done[page_no] = document
                    if not reply.complete:
                        incomplete.append(page_no)
                        log.warning(
                            "pdf transcription: page %d of %s is incomplete (%s); its text is kept",
                            page_no,
                            file_name,
                            reply.finish_reason,
                        )
            finally:
                pool.shutdown(wait=True, cancel_futures=True)
            _raise_first_failure(futures)
    return Transcription(pages=done, reused=reused, incomplete=tuple(sorted(incomplete)))


def page_document(
    reply: VisionReply, *, page_no: int, size: Size, file_name: str
) -> DoclingDocument:
    """One page's transcription as a Docling document on that page, boxed by the whole page."""

    text = reply.text
    fenced = _CODE_FENCE.search(text)
    if fenced:
        text = fenced.group(1)
    name = Path(file_name).stem or file_name
    if text.strip():
        stream = BytesIO(f"{text}\n\n".encode())
        source = InputDocument(
            path_or_stream=stream,
            format=InputFormat.MD,
            backend=MarkdownDocumentBackend,
            filename=f"{name}.md",
        )
        document = MarkdownDocumentBackend(in_doc=source, path_or_stream=stream).convert()
    else:
        document = DoclingDocument(name=name)
    document.name = name
    whole_page = BoundingBox(
        l=0, t=size.height, r=size.width, b=0, coord_origin=CoordOrigin.BOTTOMLEFT
    )
    for item, _ in document.iterate_items(
        with_groups=True, traverse_pictures=True, included_content_layers=set(ContentLayer)
    ):
        if isinstance(item, DocItem):
            item.prov = [ProvenanceItem(page_no=page_no, bbox=whole_page, charspan=(0, 0))]
    document.add_page(page_no=page_no, size=size)
    return document


def _png(image: Image) -> bytes:
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def _raise_first_failure(futures: Mapping[Future[object], int]) -> None:
    failures = [
        future.exception()
        for future in futures
        if future.done() and not future.cancelled() and future.exception() is not None
    ]
    for failure in failures:
        if isinstance(failure, ProviderUnavailableError):
            raise failure
    if failures:
        raise failures[0]  # type: ignore[misc]


def _stored(transcripts: TranscriptCache, key: str) -> DoclingDocument | None:
    """The stored transcription under ``key``; an unreadable store or entry is none."""

    try:
        stored = transcripts.get(key)
    except Exception as exc:  # noqa: BLE001 - an unreadable store is a miss
        log.warning("stored pdf transcription could not be read: %s", type(exc).__name__)
        return None
    if stored is None:
        return None
    try:
        return DoclingDocument.model_validate_json(stored)
    except ValueError:
        log.warning("stored pdf transcription is not a document; transcribing again")
        return None


def _store(transcripts: TranscriptCache, key: str, document: DoclingDocument) -> None:
    try:
        transcripts.put(key, document.model_dump_json())
    except Exception as exc:  # noqa: BLE001 - storing is best effort
        log.warning("pdf transcription could not be stored: %s", type(exc).__name__)


__all__ = [
    "PAGE_SCALE",
    "TRANSCRIPTION_PROMPT",
    "TRANSCRIPT_FORMAT_VERSION",
    "PageReader",
    "Transcription",
    "page_document",
    "page_reader",
    "transcribe_pages",
    "transcript_key",
]
