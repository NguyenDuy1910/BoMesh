#!/usr/bin/env python3
"""Build the samples shipped with BoMesh (``bomesh/samples/README.md``).

    cd backend && uv run python -m script.build_samples

Reads ``bomesh/samples/sources`` (documents, as published) and
``bomesh/samples/results`` (answers, quizzes, reports) and writes
``bomesh/samples/built``, which is committed: serving needs no converter. Each
document gets a last page saying where it comes from and under which licence,
and is parsed like an upload; each report becomes the PDF and Word files its
owner would export (``BOMESH_GOTENBERG_URL``). Every quote is looked for in the
document's Structured Document and on its pages: one that is not there, or is
there twice, stops the build, as does a quiz question or a report the product
would not accept, and a document no quick start of its mode can use. No model is
called and no database is read. The same input builds the same files.
"""

from __future__ import annotations

import asyncio
import json
import re
import shutil
import sys
import tempfile
import unicodedata
import zipfile
from collections.abc import Mapping
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from typing import Any

import pypdfium2 as pdfium
import yaml
from docling_core.types.doc import DoclingDocument, SectionHeaderItem, TableItem, TextItem
from docling_core.types.doc.document import CURRENT_VERSION
from dotenv import load_dotenv

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from bomesh.connector.file import FileProcessor  # noqa: E402
from bomesh.connector.processing import DoclingProcessor  # noqa: E402
from bomesh.connector.processing.highlights import PdfTextLayer, fold  # noqa: E402
from bomesh.document_structure import (  # noqa: E402
    Box,
    DoclingTree,
    Highlight,
    ParseProfile,
    StructureManifest,
    block_ref,
    encode,
    node_ref,
)
from bomesh.samples import (  # noqa: E402
    BUILT,
    CATALOG,
    DOCX,
    PDF,
    Catalog,
    Sample,
    SampleCitation,
    SampleOrigin,
    SampleQuestion,
    SampleSource,
)
from bomesh.services import PARSER_VERSION  # noqa: E402
from bomesh.services.artifacts.quiz import (  # noqa: E402
    QuizSource,
    answer_stands_out,
    arrange,
    read_quiz,
    render_quiz,
    review_questions,
)
from bomesh.services.artifacts.report import checks, parse, sections  # noqa: E402
from bomesh.services.artifacts.word import docx_to_pdf, markdown_docx  # noqa: E402
from bomesh.services.artifacts.word.report import export_report  # noqa: E402
from bomesh.services.previews.gotenberg import GotenbergClient  # noqa: E402
from config.env_config import AppConfig  # noqa: E402

SAMPLES = BUILT.parent
#: Names of ``sources.yaml`` that the model writes otherwise.
_FIELDS = {"licenseUri": "license_uri"}
_CREDIT_TITLE = "Nguồn và giấy phép của tài liệu"
_COVER_WIDTH = 480
_MARKER = re.compile(r"\[(\d+)\]")
#: What LibreOffice writes anew into every PDF: its times and its file identifiers.
_PDF_TIME = re.compile(rb"\(D:\d{14}[^)]*\)")
_PDF_ID = re.compile(rb"<[0-9A-F]{32}>")
_PDF_CHECKSUM = re.compile(rb"(/DocChecksum /)[0-9A-F]{32}")
_ZIP_TIME = (2026, 1, 1, 0, 0, 0)
#: Times in the XML properties of both formats.
_ISO_TIME = re.compile(rb"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z")
_STILL_TIME = b"2026-01-01T00:00:00Z"


class BuildError(Exception):
    """The samples as written cannot be shipped."""


# -- Documents ----------------------------------------------------------------------------------


class Document:
    """A built source: finds a quote in its Structured Document and on its pages."""

    def __init__(self, source: SampleSource, parsed: DoclingDocument, pdf: Path) -> None:
        self.source = source
        self._layer = PdfTextLayer(pdf)
        #: The Structured Document's folded text, with the block and the heading of every character.
        self._text = ""
        self._refs: list[str] = []
        self._sections: list[str] = []
        tree = DoclingTree(parsed)
        section = ""
        for item, _ in parsed.iterate_items(traverse_pictures=False):
            if not isinstance(item, TextItem) or isinstance(item, TableItem):
                continue
            if isinstance(item, SectionHeaderItem):
                section = _line(item.text)
            folded = fold(item.text)
            self._text += folded
            self._refs += [block_ref(tree, node_ref(item.self_ref))] * len(folded)
            self._sections += [section] * len(folded)

    def cite(self, number: int, quote: str) -> SampleCitation:
        words = _line(quote)
        key = fold(words)
        found = self._text.count(key)
        if found != 1:
            raise BuildError(f"{self.source.id}: the quote is {found} times in the document: {quote}")
        start = self._text.find(key)
        return SampleCitation(
            number=number,
            quote=words,
            section=self._sections[start],
            refs=tuple(dict.fromkeys(self._refs[start : start + len(key)])),
            highlights=self._highlights(key, quote),
        )

    def _highlights(self, key: str, quote: str) -> tuple[Highlight, ...]:
        """The lines of the quote, one box a page."""
        boxes: dict[int, Box] = {}
        for start, end in self._spans(key):
            boxes.update(self._layer.boxes(self._layer.stream, start, end))
        if not boxes:
            raise BuildError(f"{self.source.id}: the quote is not on the pages: {quote}")
        return tuple(Highlight(page=page, boxes=(box,)) for page, box in sorted(boxes.items()))

    def _spans(self, key: str) -> list[tuple[int, int]]:
        """Where ``key`` is in the text of the pages: whole, or cut in two by the number at the
        foot of the page it starts on."""
        pages = self._layer.stream.joined
        start = pages.find(key)
        if start >= 0:
            return [(start, start + len(key))]
        for number in map(str, range(1, self.source.page_count)):
            for cut in range(1, len(key)):
                start = pages.find(key[:cut] + number + key[cut:])
                if start >= 0:
                    foot = start + cut
                    return [(start, foot), (foot + len(number), start + len(key) + len(number))]
        return []


async def build_document(
    source_id: str,
    entry: Mapping[str, Any],
    *,
    converter: GotenbergClient,
    processor: FileProcessor,
    out: Path,
) -> Document:
    origin = SampleOrigin(**{_FIELDS.get(key, key): value for key, value in entry["origin"].items()})
    original = (SAMPLES / "sources" / f"{source_id}.pdf").read_bytes()
    credit = await docx_to_pdf(converter, markdown_docx(_CREDIT_TITLE, _credit(origin)))
    pdf = _still_pdf(_joined(original, credit))
    path = out / "sources" / f"{source_id}.pdf"
    path.write_bytes(pdf)
    (out / "sources" / f"{source_id}.webp").write_bytes(_cover(pdf, entry.get("coverPage", 1)))
    parsed = await asyncio.to_thread(processor.parse_path, path, file_name=path.name)
    if any(picture.image is not None for picture in parsed.pictures):
        raise BuildError(f"{source_id}: a parse with picture bytes needs them stored beside its structure")
    structure = encode(parsed)
    (out / "sources" / f"{source_id}.json.gz").write_bytes(structure)
    source = SampleSource(
        id=source_id,
        display_name=entry["displayName"],
        subject=entry["subject"],
        language=entry["language"],
        origin=origin,
        file_name=f"{entry['displayName']}.pdf",
        page_count=_page_count(pdf),
        sha256=sha256(pdf).hexdigest(),
        structure=StructureManifest(
            # The build's own profile: no vision model, whatever this machine is configured with.
            fingerprint=ParseProfile(
                parser_version=PARSER_VERSION, docling_schema=CURRENT_VERSION
            ).fingerprint(),
            docling_schema=parsed.version,
            size_bytes=len(structure),
            nodes=len(parsed.texts) + len(parsed.tables) + len(parsed.pictures) + len(parsed.groups),
            pictures=0,
            pages=len(parsed.pages),
        ),
    )
    return Document(source, parsed, path)


def _credit(origin: SampleOrigin) -> str:
    """The last page of a document: whose work it is, its licence and what was changed."""
    lines = [
        ("Tác phẩm", origin.title),
        ("Tác giả", origin.authors),
        ("Nơi công bố", origin.publisher),
        ("Địa chỉ", origin.uri),
        ("Giấy phép", f"{origin.license} ({origin.license_uri})"),
        ("Phần sử dụng", origin.changes),
    ]
    return "\n\n".join(f"**{label}:** {value}" for label, value in lines if value) + (
        "\n\nBoMesh dùng tài liệu này làm tài liệu mẫu. Tác giả và nơi công bố không bảo trợ BoMesh."
    )


def _joined(original: bytes, credit: bytes) -> bytes:
    document, last = pdfium.PdfDocument(original), pdfium.PdfDocument(credit)
    try:
        document.import_pages(last)
        output = BytesIO()
        document.save(output)
        return output.getvalue()
    finally:
        last.close()
        document.close()


def _cover(pdf: bytes, number: int) -> bytes:
    """The page that shows the document, as the covers of uploads are made: a WebP 480 px wide."""
    document = pdfium.PdfDocument(pdf)
    try:
        page = document[number - 1]
        image = page.render(scale=_COVER_WIDTH / page.get_width()).to_pil().convert("RGB")
        output = BytesIO()
        image.save(output, "WEBP", quality=80, method=6)
        return output.getvalue()
    finally:
        document.close()


# -- Results ------------------------------------------------------------------------------------


async def build_sample(
    sample_id: str, spec: Mapping[str, Any], document: Document, *, converter: GotenbergClient, out: Path
) -> Sample:
    kind = spec["kind"]
    common: dict[str, Any] = {
        "id": sample_id,
        "display_name": spec["displayName"],
        "description": spec["description"],
        "kind": kind,
        "mode": spec["mode"],
        "template": spec.get("template"),
        "prompt": spec["prompt"],
        "starts": spec.get("starts", ()),
        "featured": spec["featured"],
        "source": document.source,
    }
    if kind == "QUIZ":
        return Sample(
            **common,
            questions=build_questions(sample_id, spec["questions"], document),
            difficulty=spec["difficulty"],
            time_limit_minutes=spec.get("timeLimitMinutes"),
        )
    citations = tuple(document.cite(number, quote) for number, quote in enumerate(spec["citations"], start=1))
    if kind == "ANSWER":
        answer = spec["answer"].strip()
        if [int(number) for number in _MARKER.findall(answer)] != [c.number for c in citations]:
            raise BuildError(f"{sample_id}: the markers of the answer are not its citations in order")
        return Sample(**common, answer=answer, citations=citations)
    text = (SAMPLES / "results" / f"{sample_id}.md").read_text(encoding="utf-8")
    report = parse(text)
    if missing := checks(report):
        raise BuildError(f"{sample_id}: the report is not finished: {missing[0]}")
    pdf = _still_pdf(await export_report(text, PDF, converter=converter))
    (out / "reports" / f"{sample_id}.pdf").write_bytes(pdf)
    (out / "reports" / f"{sample_id}.docx").write_bytes(
        _still_docx(await export_report(text, DOCX, converter=converter))
    )
    return Sample(
        **common,
        report=text,
        citations=citations,
        chapters=tuple(
            section.title for section in sections(report) if section.level == 1 and section.number and not section.appendix
        ),
        report_page_count=_page_count(pdf),
    )


def build_questions(
    sample_id: str, entries: list[Mapping[str, Any]], document: Document
) -> tuple[SampleQuestion, ...]:
    """The questions checked by the product's own rules and with their options in its order."""
    citations = [document.cite(1, entry["quote"]) for entry in entries]
    reviewed = review_questions(
        json.dumps(
            {
                "questions": [
                    {
                        "topic": entry["topic"],
                        "question": entry["question"],
                        "options": entry["options"],
                        # Written first in the results; `arrange` gives it its place.
                        "answer": 0,
                        "explanation": entry["explanation"],
                        "passage": number,
                    }
                    for number, entry in enumerate(entries, start=1)
                ]
            }
        ),
        [QuizSource(label=str(number), href=f"/doc/{number}") for number in range(1, len(entries) + 1)],
    )
    broken = [(entry["question"], result.rule) for entry, result in zip(entries, reviewed, strict=True) if result.rule]
    if broken:
        raise BuildError(f"{sample_id}: questions break a rule: {broken}")
    questions = [arrange(result.question) for result in reviewed if result.question is not None]
    if loud := [question.text for question in questions if answer_stands_out(question)]:
        raise BuildError(f"{sample_id}: the length of the right option gives it away: {loud}")
    if read_quiz(render_quiz(questions)) != questions:
        raise BuildError(f"{sample_id}: questions of one topic must stand together")
    return tuple(
        SampleQuestion(
            topic=question.topic,
            text=question.text,
            options=question.options,
            answer=question.answer,
            explanation=question.explanation,
            citation=citation,
        )
        for question, citation in zip(questions, citations, strict=True)
    )


# -- Files --------------------------------------------------------------------------------------


def _line(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).split())


def _page_count(pdf: bytes) -> int:
    document = pdfium.PdfDocument(pdf)
    try:
        return len(document)
    finally:
        document.close()


def _still_pdf(pdf: bytes) -> bytes:
    """``pdf`` without the times and identifiers of this run; every replacement keeps its length,
    so the offsets of the file stay right."""

    def still(match: re.Match[bytes]) -> bytes:
        return b"(D:20260101000000" + b"Z".ljust(len(match.group(0)) - 18, b" ") + b")"

    pdf = _ISO_TIME.sub(_STILL_TIME, _PDF_TIME.sub(still, pdf))
    pdf = _PDF_CHECKSUM.sub(lambda match: match.group(1) + b"0" * 32, pdf)
    trailer = pdf.rfind(b"trailer")
    return pdf[:trailer] + _PDF_ID.sub(b"<" + b"0" * 32 + b">", pdf[trailer:]) if trailer >= 0 else pdf


def _still_docx(docx: bytes) -> bytes:
    """``docx`` with fixed times on its parts and in its properties."""
    output = BytesIO()
    with zipfile.ZipFile(BytesIO(docx)) as given, zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as still:
        for name in given.namelist():
            data = given.read(name)
            if name == "docProps/core.xml":
                data = _ISO_TIME.sub(_STILL_TIME, data)
            info = zipfile.ZipInfo(name, date_time=_ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            still.writestr(info, data)
    return output.getvalue()


async def build(out: Path) -> Catalog:
    (out / "sources").mkdir(parents=True)
    (out / "reports").mkdir()
    entries = yaml.safe_load((SAMPLES / "sources.yaml").read_text(encoding="utf-8"))
    specs = {
        path.stem: yaml.safe_load(path.read_text(encoding="utf-8"))
        for path in sorted((SAMPLES / "results").glob("*.yaml"))
    }
    config = AppConfig()
    converter = GotenbergClient(config.preview.gotenberg_url)
    limit = config.upload.processing_max_bytes
    # As the API parses an upload, without a vision model.
    processor = FileProcessor(max_file_bytes=limit, docling=DoclingProcessor(max_file_bytes=limit))
    try:
        documents = {
            source_id: await build_document(source_id, entry, converter=converter, processor=processor, out=out)
            for source_id, entry in entries.items()
        }
        ordered = sorted(specs.items(), key=lambda entry: (not entry[1]["featured"], entry[1]["order"]))
        catalog = Catalog(
            samples=tuple(
                [
                    await build_sample(sample_id, spec, documents[spec["source"]], converter=converter, out=out)
                    for sample_id, spec in ordered
                ]
            )
        )
    finally:
        await converter.aclose()
    (out / CATALOG).write_text(
        json.dumps(catalog.model_dump(mode="json", exclude_defaults=True), ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    return catalog


def main() -> None:
    load_dotenv(BACKEND_ROOT.parent / ".env")
    with tempfile.TemporaryDirectory(prefix="bomesh-samples-") as directory:
        out = Path(directory) / "built"
        try:
            catalog = asyncio.run(build(out))
        except BuildError as error:
            raise SystemExit(f"error: {error}") from None
        # Replaced only when everything was built.
        shutil.rmtree(BUILT, ignore_errors=True)
        shutil.copytree(out, BUILT)
    size = sum(path.stat().st_size for path in BUILT.rglob("*") if path.is_file())
    for entry in catalog.samples:
        letters = "".join("ABCD"[question.answer] for question in entry.questions)
        print(f"{entry.id}: {entry.source.page_count} source pages {entry.report_page_count or ''} {letters}")
    print(f"built {len(catalog.samples)} samples, {size / 1024:.0f} KiB")


if __name__ == "__main__":
    main()
