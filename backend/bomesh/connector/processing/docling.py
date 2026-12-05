"""Docling conversion at the connector boundary.

Office, HTML, Markdown and CSV go through Docling's declarative backends;
plain-text formats are built directly. A PDF is read from its own text layer
(``pdf_text``); its scanned pages, when a vision model is configured, are
transcribed by that model page by page (:mod:`.transcription`), once per
content, model and page when a :class:`TranscriptCache` keeps the
transcriptions. A run that reads images (``read_images``) also has the model
read the text inside every picture (``vision.read_pictures``). Those are the
only model calls here, and no model weights are ever loaded.

Text set in a legacy Vietnamese 8-bit font encoding (TCVN3, VNI) is
transcoded to Unicode on the way out (:mod:`.legacy_encoding`).
"""

from __future__ import annotations

import json
import logging
from io import BytesIO
from itertools import groupby
from pathlib import Path
from typing import Any
from xml.etree import ElementTree

from docling.datamodel.base_models import ConversionStatus, DocumentStream, InputFormat
from docling.document_converter import DocumentConverter
from docling_core.types.doc import (
    BoundingBox,
    DocItem,
    DocItemLabel,
    DoclingDocument,
    ImageRef,
    PictureItem,
    ProvenanceItem,
    TableItem,
    TextItem,
)
from PIL.Image import Image

from bomesh.document_structure.codec import well_formed

from . import DoclingProcessingError, TranscriptCache
from .legacy_encoding import transcode_legacy_vietnamese
from .pdf_text import pdf_pictures, read_pdf
from .spreadsheet import shape_workbook
from .transcription import PageReader, page_reader, transcribe_pages
from .vision import (
    MIN_PICTURE_PIXELS,
    PictureReader,
    VisionClient,
    VisionModel,
    picture_descriptions,
    picture_reader,
    read_pictures,
)

log = logging.getLogger(__name__)


_DEFAULT_MAX_FILE_BYTES = 20 * 1024 * 1024
_DEFAULT_MAX_TEXT_CHARACTERS = 2_000_000
_DEFAULT_MAX_PAGES = 1_000

_PLAIN_TEXT_EXTENSIONS = frozenset(
    {
        ".json",
        ".jsonl",
        ".log",
        ".rst",
        ".sql",
        ".tsv",
        ".txt",
        ".xml",
        ".yaml",
        ".yml",
    }
)
_LINE_SENSITIVE_EXTENSIONS = frozenset({".jsonl", ".log", ".sql", ".tsv"})
#: Read from the file's own text layer, never by a model.
_PDF_EXTENSIONS = frozenset({".pdf"})
_CONVERTER_EXTENSIONS = frozenset(
    {
        ".csv",
        ".docx",
        ".htm",
        ".html",
        ".markdown",
        ".md",
        ".pptx",
        ".xlsx",
    }
)


class DoclingProcessor:
    """Convert bounded inputs; only scanned PDF pages and, when asked, pictures reach a model.

    The byte bound applies to the input it is given; the text bound and "no
    text" are judged on the document it returns. Nothing is built until it is
    needed (converters, the vision client), so a fresh processor pickles.
    """

    def __init__(
        self,
        *,
        converter: Any | None = None,
        max_file_bytes: int = _DEFAULT_MAX_FILE_BYTES,
        max_text_characters: int = _DEFAULT_MAX_TEXT_CHARACTERS,
        max_num_pages: int = _DEFAULT_MAX_PAGES,
        page_range: tuple[int, int] | None = None,
        vision: VisionModel | None = None,
        page_reader: PageReader | None = None,
        picture_reader: PictureReader | None = None,
    ) -> None:
        """``page_reader`` and ``picture_reader`` stand in for ``vision`` (tests)."""

        if max_file_bytes < 1:
            raise ValueError("max_file_bytes must be positive")
        if max_text_characters < 1:
            raise ValueError("max_text_characters must be positive")
        if max_num_pages < 1:
            raise ValueError("max_num_pages must be positive")
        resolved_page_range = page_range or (1, max_num_pages)
        if (
            len(resolved_page_range) != 2
            or resolved_page_range[0] < 1
            or resolved_page_range[1] < resolved_page_range[0]
        ):
            raise ValueError("page_range must be an inclusive positive (start, end) pair")
        if resolved_page_range[1] - resolved_page_range[0] + 1 > max_num_pages:
            raise ValueError("page_range cannot contain more than max_num_pages")

        self.max_file_bytes = max_file_bytes
        self.max_text_characters = max_text_characters
        self.max_num_pages = max_num_pages
        self.page_range = resolved_page_range
        self._converter = converter
        self._vision = vision
        self._vision_client: VisionClient | None = None
        self._page_reader = page_reader
        self._picture_reader = picture_reader

    def process_path(
        self,
        path: str | Path,
        *,
        file_name: str | None = None,
        read_images: bool = False,
        transcripts: TranscriptCache | None = None,
    ) -> DoclingDocument:
        """``read_images``: the vision model reads the text inside the file's pictures.

        ``transcripts``: the stored transcriptions of this content's scanned pages.
        """
        source = Path(path)
        if not source.is_file():
            raise DoclingProcessingError(f"Document path is not a file: {source}")
        resolved_name = _file_name(file_name or source.name)
        self._validate_size(source.stat().st_size, file_name=resolved_name)
        extension = _extension(resolved_name)
        if extension in _PLAIN_TEXT_EXTENSIONS:
            return self._text(source.read_bytes(), file_name=resolved_name)
        if extension in _PDF_EXTENSIONS:
            return self._pdf(
                source, file_name=resolved_name, read_images=read_images, transcripts=transcripts
            )
        self._validate_converter_extension(resolved_name)
        if extension != _extension(source.name) or extension in {".htm", ".markdown"}:
            # Docling picks the backend by the stream's name.
            stream = DocumentStream(
                name=_converter_file_name(resolved_name), stream=BytesIO(source.read_bytes())
            )
            return self._convert(stream, file_name=resolved_name, read_images=read_images)
        return self._convert(source, file_name=resolved_name, read_images=read_images)

    def process_bytes(
        self,
        data: bytes,
        *,
        file_name: str,
        read_images: bool = False,
        transcripts: TranscriptCache | None = None,
    ) -> DoclingDocument:
        resolved_name = _file_name(file_name)
        self._validate_size(len(data), file_name=resolved_name)
        extension = _extension(resolved_name)
        if extension in _PLAIN_TEXT_EXTENSIONS:
            return self._text(data, file_name=resolved_name)
        if not data:
            raise DoclingProcessingError(f"Document is empty: {resolved_name}")
        if extension in _PDF_EXTENSIONS:
            return self._pdf(
                data, file_name=resolved_name, read_images=read_images, transcripts=transcripts
            )
        self._validate_converter_extension(resolved_name)
        stream = DocumentStream(name=_converter_file_name(resolved_name), stream=BytesIO(data))
        return self._convert(stream, file_name=resolved_name, read_images=read_images)

    def process_text(self, data: bytes, *, file_name: str) -> DoclingDocument:
        """Build a Docling document for formats without a Docling backend."""

        resolved_name = _file_name(file_name)
        self._validate_size(len(data), file_name=resolved_name)
        return self._text(data, file_name=resolved_name)

    def _text(self, data: bytes, *, file_name: str) -> DoclingDocument:
        extension = _extension(file_name)
        if extension not in _PLAIN_TEXT_EXTENSIONS:
            raise DoclingProcessingError(
                f"Text processing does not support extension {extension or '<none>'}"
            )
        if not data:
            raise DoclingProcessingError(f"Document is empty: {file_name}")
        try:
            text = _normalized_text(_decode_text(data), extension=extension)
        except (UnicodeError, json.JSONDecodeError, ElementTree.ParseError) as exc:
            raise DoclingProcessingError(
                f"Invalid {extension.removeprefix('.').upper()} document: {file_name}"
            ) from exc
        document = DoclingDocument(name=file_name)
        if extension in _LINE_SENSITIVE_EXTENSIONS:
            for line in text.splitlines():
                if line.strip():
                    document.add_text(label=DocItemLabel.TEXT, text=line)
        elif text:
            document.add_text(label=DocItemLabel.TEXT, text=text)
        return self._checked(document, file_name=file_name)

    def _pdf(
        self,
        source: Path | bytes,
        *,
        file_name: str,
        read_images: bool = False,
        transcripts: TranscriptCache | None = None,
    ) -> DoclingDocument:
        """The text layer, with every scanned page transcribed in its place.

        Without a configured vision model scanned pages contribute nothing, so
        a fully scanned PDF has no extractable content. ``read_images`` also
        places the pictures of typed pages, read by the model, in reading order.
        A page ``transcripts`` already holds for this model is not transcribed again.
        """

        # One pass over the whole range: running headers are recognized across
        # every typed page, and the scanned pages are found on the way.
        pdf = read_pdf(
            source, name=file_name, page_range=self.page_range, max_pages=self.max_num_pages
        )
        text_layer = pdf.document
        if not pdf.scans or (self._vision is None and self._page_reader is None):
            document = text_layer
        else:
            scanned = sorted(pdf.scans)
            transcription = transcribe_pages(
                source,
                file_name=file_name,
                pages=scanned,
                sizes={page_no: text_layer.pages[page_no].size for page_no in scanned},
                read=self._pages(),
                concurrency=self._vision.concurrency if self._vision is not None else 1,
                transcripts=transcripts,
                vision=self._vision,
            )
            log.info(
                "pdf transcription: %d scanned pages, %d reused, %d transcribed, %d incomplete",
                len(scanned),
                transcription.reused,
                len(scanned) - transcription.reused,
                len(transcription.incomplete),
            )
            parts: list[DoclingDocument] = []
            for is_scan, run in groupby(pdf.pages, key=pdf.scans.__contains__):
                numbers = list(run)
                if is_scan:
                    parts.extend(transcription.pages[page_no] for page_no in numbers)
                else:
                    parts.append(text_layer.filter(page_nrs=set(numbers)))
            # Every part holds its pages under the file's page numbers, so
            # concatenation (which moves a part to follow the previous one's
            # last page) keeps them.
            document = parts[0] if len(parts) == 1 else DoclingDocument.concatenate(parts)
        if read_images and self._reads_pictures():
            typed = [page for page in pdf.pages if page not in pdf.scans]
            for picture in pdf_pictures(
                source, name=file_name, pages=typed, min_side=MIN_PICTURE_PIXELS
            ):
                _place_picture(document, picture.page, picture.bbox, picture.image)
            self._read_pictures(document)
        return self._checked(document, file_name=file_name)

    def _client(self) -> VisionClient:
        if self._vision_client is None:
            assert self._vision is not None
            self._vision_client = VisionClient(self._vision)
        return self._vision_client

    def _pages(self) -> PageReader:
        if self._page_reader is None:
            self._page_reader = page_reader(self._client())
        return self._page_reader

    def _reads_pictures(self) -> bool:
        return self._picture_reader is not None or self._vision is not None

    def _read_pictures(self, document: DoclingDocument) -> None:
        if self._picture_reader is None:
            self._picture_reader = picture_reader(self._client())
        read_pictures(
            document,
            self._picture_reader,
            concurrency=self._vision.concurrency if self._vision is not None else 1,
            created_by=self._vision.model if self._vision is not None else "vision",
        )

    def _convert(self, source: Any, *, file_name: str, read_images: bool = False) -> DoclingDocument:
        if self._converter is None:
            self._converter = _configured_converter()
        try:
            result = self._converter.convert(
                source,
                raises_on_error=False,
                max_num_pages=self.max_num_pages,
                max_file_size=self.max_file_bytes,
                page_range=self.page_range,
            )
        except Exception as exc:
            raise DoclingProcessingError(
                f"Docling could not process {file_name}"
            ) from exc
        status = getattr(result, "status", None)
        if status != ConversionStatus.SUCCESS:
            detail = _conversion_error_detail(getattr(result, "errors", ()))
            status_value = getattr(status, "value", str(status or "unknown"))
            suffix = f": {detail}" if detail else ""
            raise DoclingProcessingError(
                f"Docling conversion {status_value} for {file_name}{suffix}"
            )
        document = getattr(result, "document", None)
        if not isinstance(document, DoclingDocument):
            raise DoclingProcessingError(
                f"Docling returned no document for {file_name}"
            )
        if _extension(file_name) == ".xlsx":
            shape_workbook(document, source.stream if isinstance(source, DocumentStream) else source)
        if read_images and self._reads_pictures():
            self._read_pictures(document)
        return self._checked(document, file_name=file_name)

    def _checked(self, document: DoclingDocument, *, file_name: str) -> DoclingDocument:
        """``document`` with well-formed, legacy-encoded text in Unicode, within the
        text bound, with text."""

        repaired = well_formed(document)
        if repaired:
            log.info("surrogate code points repaired: %d strings of %s", repaired, file_name)
        transcoded = transcode_legacy_vietnamese(document)
        if transcoded:
            log.info("legacy Vietnamese text transcoded: %d blocks of %s", transcoded, file_name)
        characters = text_characters(document)
        if characters > self.max_text_characters:
            raise DoclingProcessingError(
                f"Extracted text exceeds {self.max_text_characters} characters: {file_name}"
            )
        if characters == 0:
            raise DoclingProcessingError(
                f"No extractable content found in {file_name}"
            )
        return document

    def _validate_size(self, size_bytes: int, *, file_name: str) -> None:
        if size_bytes > self.max_file_bytes:
            raise DoclingProcessingError(
                f"File exceeds {self.max_file_bytes} byte limit: {file_name}"
            )

    @staticmethod
    def _validate_converter_extension(file_name: str) -> None:
        extension = _extension(file_name)
        if extension not in _CONVERTER_EXTENSIONS:
            raise DoclingProcessingError(
                f"Unsupported file extension {extension or '<none>'}"
            )


def text_characters(document: DoclingDocument) -> int:
    """Characters of text the document holds: its texts, table cells and picture text."""

    total = 0
    for item, _ in document.iterate_items(traverse_pictures=False):
        if isinstance(item, TextItem):
            total += len(item.text.strip())
        elif isinstance(item, TableItem):
            total += sum(len(cell.text.strip()) for cell in item.data.table_cells)
        elif isinstance(item, PictureItem):
            total += sum(len(text.strip()) for text in picture_descriptions(item))
    return total


def _configured_converter() -> DocumentConverter:
    """Docling's declarative backends only: no PDF pipeline, so no model."""

    return DocumentConverter(
        allowed_formats=[
            InputFormat.DOCX,
            InputFormat.PPTX,
            InputFormat.XLSX,
            InputFormat.HTML,
            InputFormat.MD,
            InputFormat.CSV,
        ]
    )


def _place_picture(document: DoclingDocument, page: int, bbox: BoundingBox, image: Image) -> None:
    """Insert a typed page's picture in reading order: after the last block that starts above it.

    Before the page's first block when none does; at the end of the document
    when the page has no block at all.
    """

    provenance = ProvenanceItem(page_no=page, bbox=bbox, charspan=(0, 0))
    picture_image = ImageRef.from_pil(image=image, dpi=72)
    blocks = [
        item
        for item, _ in document.iterate_items(traverse_pictures=False)
        if isinstance(item, DocItem) and item.prov and item.prov[0].page_no == page
    ]
    above = [item for item in blocks if item.prov[0].bbox.t >= bbox.t]
    if above:
        document.insert_picture(sibling=above[-1], image=picture_image, prov=provenance)
    elif blocks:
        document.insert_picture(
            sibling=blocks[0], image=picture_image, prov=provenance, after=False
        )
    else:
        document.add_picture(image=picture_image, prov=provenance)


def _decode_text(data: bytes) -> str:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        value = data.decode("utf-16")
    else:
        value = data.decode("utf-8-sig")
    if "\x00" in value:
        raise UnicodeError("text document contains null bytes")
    return value


def _normalized_text(value: str, *, extension: str) -> str:
    value = value.replace("\r\n", "\n").replace("\r", "\n")
    if extension == ".json":
        return json.dumps(
            json.loads(value),
            ensure_ascii=False,
            indent=2,
            sort_keys=True,
        )
    if extension == ".jsonl":
        return "\n".join(
            json.dumps(
                json.loads(line),
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            )
            for line in value.splitlines()
            if line.strip()
        )
    if extension == ".xml":
        root = ElementTree.fromstring(value)
        return "\n".join(text.strip() for text in root.itertext() if text.strip())
    return value.strip()


def _conversion_error_detail(errors: Any) -> str:
    values = []
    for error in errors or ():
        message = str(getattr(error, "error_message", "") or "").strip()
        if message:
            values.append(message)
    return "; ".join(values[:3])


def _file_name(value: str) -> str:
    normalized = value.strip()
    if not normalized or "\x00" in normalized:
        raise DoclingProcessingError("file_name must not be blank")
    return Path(normalized).name


def _extension(file_name: str) -> str:
    return Path(file_name).suffix.casefold()


def _converter_file_name(file_name: str) -> str:
    extension = _extension(file_name)
    if extension == ".markdown":
        return f"{Path(file_name).stem}.md"
    if extension == ".htm":
        return f"{Path(file_name).stem}.html"
    return file_name


__all__ = ["DoclingProcessor", "text_characters"]
