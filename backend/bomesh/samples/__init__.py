"""The samples shipped with BoMesh: finished answers, quizzes and reports, read from files.

A sample is made from a real document that may be shared (``sources/``) and is public:
it belongs to no workspace, so nothing here knows a database, a user or a
converter. What is served was resolved once by ``script/build_samples.py``
into ``built/``: ``catalog.json`` (every sample with its citations located on
the source's pages), the source and report files, and each source's
Structured Document. This module reads those files once and hands out frozen
values; ``README.md`` says how to change or add a sample.
"""

from __future__ import annotations

from functools import cache
from hashlib import sha256
from pathlib import Path
from typing import Literal, NamedTuple

from pydantic import BaseModel, ConfigDict, Field

from bomesh.document_structure import Highlight, StructureManifest

BUILT = Path(__file__).parent / "built"
CATALOG = "catalog.json"
PDF = "application/pdf"
WEBP = "image/webp"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

SampleKind = Literal["ANSWER", "QUIZ", "REPORT"]
Difficulty = Literal["EASY", "BALANCED", "HARD"]


class _Frozen(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class SampleCitation(_Frozen):
    """A passage of the source: its words, its section and where it is on the pages."""

    number: int = Field(ge=1)
    quote: str
    section: str
    #: Blocks of the source's Structured Document (what a copy's citation names).
    refs: tuple[str, ...] = Field(min_length=1)
    highlights: tuple[Highlight, ...] = Field(min_length=1)

    @property
    def location(self) -> str:
        """Page and section, as the sample's reader sees them."""
        page = f"Trang {self.highlights[0].page}"
        return f"{page} · {self.section}" if self.section else page


class SampleQuestion(_Frozen):
    topic: str
    text: str
    options: tuple[str, str, str, str]
    answer: int = Field(ge=0, le=3)
    explanation: str
    citation: SampleCitation


class SampleOrigin(_Frozen):
    """The work a document is, or is taken from, and what allows it to be shared."""

    title: str
    authors: str
    publisher: str | None = None
    uri: str
    license: str
    license_uri: str
    #: What was taken and changed, as open licences ask to say.
    changes: str


class SampleSource(_Frozen):
    """The document a sample is made from."""

    id: str
    display_name: str
    #: The course or matter it belongs to, by language.
    subject: dict[Literal["vi", "en"], str]
    language: Literal["vi", "en"]
    origin: SampleOrigin
    file_name: str
    page_count: int = Field(ge=1)
    #: The digest of the PDF: which version of the document a copy holds.
    sha256: str
    structure: StructureManifest

    def pdf(self) -> bytes:
        return _read(f"sources/{self.id}.pdf")

    def structured_document(self) -> bytes:
        """The Structured Document of the PDF, encoded as the store keeps it."""
        return _read(f"sources/{self.id}.json.gz")


class SampleStart(_Frozen):
    """Another template the source fits, and the request that makes it from the source."""

    template: str
    prompt: str


class SampleFile(NamedTuple):
    data: bytes
    mime_type: str
    file_name: str
    #: A digest of the bytes.
    version: str


class Sample(_Frozen):
    id: str
    display_name: str
    description: str
    kind: SampleKind
    mode: str
    template: str | None = None
    prompt: str
    starts: tuple[SampleStart, ...] = ()
    featured: bool
    source: SampleSource
    #: ANSWER: Markdown whose ``[n]`` markers name ``citations``.
    answer: str | None = None
    #: ANSWER and REPORT; a quiz's are its questions'.
    citations: tuple[SampleCitation, ...] = ()
    #: QUIZ.
    questions: tuple[SampleQuestion, ...] = ()
    difficulty: Difficulty | None = None
    time_limit_minutes: int | None = None
    #: REPORT: the text of a DRAFT artifact, its numbered chapters and the pages of its PDF.
    report: str | None = None
    chapters: tuple[str, ...] = ()
    report_page_count: int | None = None

    def file(self, which: Literal["SOURCE", "SOURCE_COVER", "REPORT_PDF", "REPORT_DOCX"]) -> SampleFile | None:
        """The bytes of a file of the sample; ``None`` when it has no report."""
        if which == "SOURCE":
            data, mime_type, name = self.source.pdf(), PDF, self.source.file_name
        elif which == "SOURCE_COVER":
            data, mime_type, name = _read(f"sources/{self.source.id}.webp"), WEBP, f"{self.source.id}.webp"
        elif self.report is None:
            return None
        elif which == "REPORT_PDF":
            data, mime_type, name = _read(f"reports/{self.id}.pdf"), PDF, f"{self.display_name}.pdf"
        else:
            data, mime_type, name = _read(f"reports/{self.id}.docx"), DOCX, f"{self.display_name}.docx"
        return SampleFile(data, mime_type, name, _digest(data))


class Catalog(_Frozen):
    #: Featured ones first, then in the order of the results.
    samples: tuple[Sample, ...]


@cache
def samples() -> tuple[Sample, ...]:
    """Every sample, in the order a list shows them."""
    return Catalog.model_validate_json(_read(CATALOG)).samples


def sample(sample_id: str) -> Sample | None:
    return next((entry for entry in samples() if entry.id == sample_id), None)


@cache
def _read(path: str) -> bytes:
    return (BUILT / path).read_bytes()


@cache
def _digest(data: bytes) -> str:
    return sha256(data).hexdigest()


__all__ = [
    "BUILT",
    "CATALOG",
    "DOCX",
    "PDF",
    "WEBP",
    "Catalog",
    "Difficulty",
    "Sample",
    "SampleCitation",
    "SampleFile",
    "SampleKind",
    "SampleOrigin",
    "SampleQuestion",
    "SampleSource",
    "sample",
    "samples",
]
