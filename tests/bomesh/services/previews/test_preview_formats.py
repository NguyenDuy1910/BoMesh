"""The format registry is the table of ``document_viewer.md`` "Format registry", row for row."""

from __future__ import annotations

import pytest

from bomesh.services.knowledge_items.file_types import file_class, processed_as_pdf
from bomesh.services.previews.formats import FILE_CLASSES, FORMATS, Producer, classify, format_key

_OFFICE = "doc docx docm dot dotx dotm odt ott rtf wpd ppt pptx pptm pps ppsx pot potx odp otp ods ots vsd vsdx odg pub"
_SLIDES = set("ppt pptx pptm pps ppsx pot potx odp otp".split())
_CODE = (
    "py js mjs ts tsx jsx java kt go rs c h cc cpp hpp cs rb php swift scala sh bash zsh "
    "ps1 bat r lua pl dart vue svelte css scss less dockerfile makefile"
)
_PLAIN = "txt log json jsonl yaml yml xml toml ini cfg conf env sql graphql proto rst"

#: (representation, names, producer, text format, media type) — the design's table.
TABLE: list[tuple[str, str, Producer, str | None, str | None]] = [
    ("PDF", "pdf", Producer.AS_IS, None, None),
    ("PDF", _OFFICE, Producer.LIBREOFFICE, None, None),
    ("PDF", "html htm xhtml mht eml", Producer.CHROMIUM, None, None),
    ("IMAGE", "png jpg jpeg gif webp avif svg", Producer.AS_IS, None, None),
    ("IMAGE", "bmp tif tiff ico", Producer.PILLOW, None, None),
    ("TABLE", "csv tsv xlsx xlsm xls", Producer.TABLE, None, None),
    ("TEXT", "md markdown", Producer.TEXT, "MARKDOWN", None),
    ("TEXT", f"{_PLAIN} {_CODE}", Producer.TEXT, "PLAIN", None),
    ("MEDIA", "mp4 m4v webm ogv", Producer.AS_IS, None, "VIDEO"),
    ("MEDIA", "mp3 m4a aac wav oga ogg opus flac", Producer.AS_IS, None, "AUDIO"),
    ("ARCHIVE", "zip rar 7z", Producer.ARCHIVE, None, None),
]
ROWS = [
    (name, kind, producer, text_format, media_type)
    for kind, names, producer, text_format, media_type in TABLE
    for name in names.split()
]


def test_the_registry_has_exactly_the_designed_rows() -> None:
    assert sorted(FORMATS) == sorted(name for name, *_ in ROWS)


@pytest.mark.parametrize(("name", "kind", "producer", "text_format", "media_type"), ROWS)
def test_each_extension_maps_to_its_representation(
    name: str, kind: str, producer: Producer, text_format: str | None, media_type: str | None
) -> None:
    file_name = name.capitalize() if name in ("dockerfile", "makefile") else f"Report.{name.upper()}"
    row = classify(file_name, "application/octet-stream")
    assert row is not None
    assert (row.kind, row.producer, row.text_format, row.media_type) == (
        kind,
        producer,
        text_format,
        media_type,
    )
    assert row.slides == (name in _SLIDES)
    if producer is Producer.AS_IS:
        assert row.mime_type  # the representation's MIME type is the registry's


@pytest.mark.parametrize(
    ("mime_type", "name"),
    [
        ("application/pdf", "pdf"),
        ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
        ("application/vnd.ms-excel", "xls"),
        ("text/html; charset=utf-8", "html"),
        ("message/rfc822", "eml"),
        ("image/tiff", "tiff"),
        ("text/csv", "csv"),
        ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
        ("text/markdown", "md"),
        ("application/json", "json"),
        ("video/mp4", "mp4"),
        ("audio/mpeg", "mp3"),
        ("application/zip", "zip"),
        ("application/vnd.rar", "rar"),
        ("application/x-rar-compressed", "rar"),
        ("application/x-7z-compressed", "7z"),
    ],
)
def test_an_unknown_extension_falls_back_to_the_mime_type(mime_type: str, name: str) -> None:
    assert classify("upload", mime_type) is FORMATS[name]


def test_the_extension_wins_over_the_mime_type() -> None:
    assert classify("notes.md", "application/octet-stream") is FORMATS["md"]
    assert classify("data.csv", "text/plain") is FORMATS["csv"]


def test_any_other_text_type_is_plain_text_but_html_is_a_page() -> None:
    plain = classify("README", "text/x-rst")
    assert plain is not None and (plain.kind, plain.text_format) == ("TEXT", "PLAIN")
    page = classify("index", "text/html")
    assert page is not None and (page.kind, page.producer) == ("PDF", Producer.CHROMIUM)


def test_unsupported_files_have_no_row() -> None:
    assert classify("archive.tar.xz", "application/x-xz") is None
    assert classify("data.bin", "application/octet-stream") is None
    assert classify("noext", None) is None


def test_format_keys_of_special_names() -> None:
    assert format_key("Dockerfile") == "dockerfile"
    assert format_key("service.dockerfile") == "dockerfile"
    assert format_key(".env") == "env"
    assert format_key("dir\\Report.PDF") == "pdf"


@pytest.mark.parametrize(
    ("mime_type", "file_name", "expected"),
    [
        ("application/pdf", "report", "pdf"),
        (None, "Report.DOCX", "word"),
        ("application/msword", "legacy", "word"),
        (None, "deck.pptx", "presentation"),
        (None, "budget.xls", "spreadsheet"),
        ("text/csv", "export", "spreadsheet"),
        (None, "notes.md", "markdown"),
        ("text/x-rst", "README", "markdown"),
        ("text/html; charset=utf-8", "page", "html"),
        ("text/plain", "server.log", "plain_text"),
        ("text/x-unknown", "note", "plain_text"),
        (None, "query.sql", "plain_text"),
        (None, "data.jsonl", "data"),
        ("application/yaml", "config", "data"),
        ("image/heic", "photo.heic", "image"),
        ("audio/x-unknown", "voice", "audio"),
        ("video/quicktime", "clip.mov", "video"),
        ("application/zip", "bundle", "archive"),
        (None, "bundle.rar", "archive"),
        (None, "bundle.7z", "archive"),
        ("application/octet-stream", "blob.bin", "other"),
        (None, "drawing.vsdx", "other"),
    ],
)
def test_every_file_has_one_file_class(
    mime_type: str | None, file_name: str, expected: str
) -> None:
    assert file_class(mime_type, file_name) == expected


def test_every_registry_row_names_a_file_class() -> None:
    assert {row.file_class for row in FORMATS.values()} <= set(FILE_CLASSES)


@pytest.mark.parametrize(
    ("file_name", "mime_type", "expected"),
    [
        # No parser of their own: processing reads the PDF Gotenberg made for the viewer.
        ("legacy.doc", None, True),
        ("deck.ppt", None, True),
        ("notes.odt", None, True),
        ("memo.rtf", None, True),
        ("legacy", "application/msword", True),
        # Parsed as they are.
        ("report.docx", None, False),
        ("sheet.xlsx", None, False),
        # Rewritten as .xlsx and parsed as a workbook.
        ("budget.XLS", None, False),
        ("deck.pptx", None, False),
        ("scan.pdf", None, False),
        ("page.html", None, False),
        # Never processed through a PDF.
        ("bundle.zip", None, False),
        ("photo.png", None, False),
        ("blob.bin", "application/octet-stream", False),
    ],
)
def test_formats_without_a_parser_are_processed_through_their_pdf(
    file_name: str, mime_type: str | None, expected: bool
) -> None:
    assert processed_as_pdf(file_name, mime_type) is expected
