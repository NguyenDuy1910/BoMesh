"""ExportArtifact of a student report: a Word file laid out to standard, and its PDF.

A report is a DRAFT whose text opens with the report header; it is stored
here by CommitArtifact, as the web client stores every edit. The converter is
the harness's fake answering through :mod:`report_converter`, which really
breaks the Word file it is sent into pages: the page numbers an export prints
can be compared with where its headings are.
"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from typing import Any

import pytest
from docx import Document
from docx.oxml.ns import qn
from PIL import Image
from sqlalchemy import update

from artifacts_support import Scene, create, draft, script
from bomesh.db.models import Item, ItemRevision
from bomesh.runtime import AppRuntime
from bomesh.storage.keys import content_key
from harness import ApiClient, Fakes, Sessions, World
from report_converter import converted_pdf, paginate

pytestmark = pytest.mark.asyncio

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF = "application/pdf"
LIBREOFFICE = "/forms/libreoffice/convert"
PLACEHOLDER = "[Unavailable: this part cites sources you cannot open now.]"
#: Lines the fake converter puts on a page: few enough for chapters to run over pages.
LINES = 12
LISTS = ("TOC 1", "TOC 2", "TOC 3", "Table of Figures")
STANDARD = (Path(__file__).resolve().parents[2] / "fixtures" / "report" / "standard.md").read_text(encoding="utf-8")
FILLER = "".join(f"\nĐoạn bổ sung số {n} để chương dài hơn một trang.\n" for n in range(1, 30))
#: The standard report with two chapters long enough to run over pages.
REPORT = STANDARD.replace("\n# Phân tích và thiết kế\n", f"{FILLER}\n# Phân tích và thiết kế\n").replace(
    "\n# Kết luận {-}\n", f"{FILLER}\n# Kết luận {{-}}\n"
)


async def export(api: ApiClient, name: str, mime_type: str, **params: str) -> Any:
    return await api.get(f"/api/v1/{name}:export", params={"mimeType": mime_type, **params})


async def report(scene: Scene, runtime: AppRuntime, text: str = REPORT, **fields: Any) -> dict[str, Any]:
    """An ACTIVE DRAFT of the owner whose current text is the report ``text``."""
    artifact = await draft(scene, runtime, "# Nháp\n\nBản đầu.", displayName="Báo cáo cuối kỳ", **fields)
    committed = await scene.as_owner.post(f"/api/v1/{artifact['name']}:commit", json={"text": text})
    assert committed.status_code == 200, committed.text
    return artifact


def converting(fakes: Fakes, lines_per_page: int = LINES) -> None:
    """The converter answers the PDF of the very file it is sent."""
    fakes.gotenberg.answer = lambda docx: converted_pdf(docx, lines_per_page=lines_per_page)


def word(data: bytes) -> Any:
    return Document(io.BytesIO(data))


def texts(document: Any, style: str | None = None) -> list[str]:
    return [p.text for p in document.paragraphs if style is None or p.style.name == style]


def codes(document: Any) -> list[str]:
    return [node.text or "" for node in document.element.body.iter(qn("w:instrText"))]


def entries(document: Any) -> list[tuple[str, str, str]]:
    """``(text, bookmark, printed page)`` of every entry of the contents and the lists."""
    found = []
    for paragraph in document.paragraphs:
        if paragraph.style.name not in LISTS:
            continue
        link = paragraph._p.find(qn("w:hyperlink"))
        parts = list(link.iter(qn("w:t"), qn("w:tab")))
        tab = next(index for index, node in enumerate(parts) if node.tag == qn("w:tab"))
        found.append(
            (
                "".join(node.text or "" for node in parts[:tab]),
                link.get(qn("w:anchor")),
                "".join(node.text or "" for node in parts[tab + 1 :]),
            )
        )
    return found


def media(data: bytes) -> list[bytes]:
    """The pictures a Word file carries."""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return [archive.read(name) for name in archive.namelist() if name.startswith("word/media/")]


def png(color: str, size: tuple[int, int] = (400, 200)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", size, color).save(buffer, "PNG")
    return buffer.getvalue()


async def picture(world: World, sessions: Sessions, fakes: Fakes, parent: Item, name: str, data: bytes) -> Item:
    """A picture in the library whose bytes are stored."""
    document = await world.make_document(parent, item_name=name, mime_type="image/png")
    revision = document.current_revision
    assert revision is not None
    async with sessions.begin() as session:
        await session.execute(
            update(ItemRevision).where(ItemRevision.id == revision.id).values(size_bytes=len(data))
        )
    fakes.storage.put_bytes(data, content_key(document.workspace_code, revision.content_id))
    return document


# -- Word and PDF -------------------------------------------------------------------------------


async def test_a_report_exports_as_a_word_document_whose_contents_know_their_pages(
    scene: Scene, runtime: AppRuntime, fakes: Fakes
) -> None:
    artifact = await report(scene, runtime)
    converting(fakes)

    response = await export(scene.as_owner, artifact["name"], DOCX)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == DOCX and ".docx" in response.headers["content-disposition"]
    document = word(response.content)
    assert len(document.sections) == 3  # cover, front parts, main part
    assert texts(document, "Cover Title") == ["Thiết kế cơ sở dữ liệu quản lý đăng ký học phần"]
    assert texts(document, "Front Heading") == [
        "Bảng phân công nhiệm vụ", "Mục lục", "Danh mục hình", "Danh mục bảng", "Danh mục chữ viết tắt",
    ]  # fmt: skip
    assert texts(document, "Heading 1")[-2:] == ["Kết luận", "Tài liệu tham khảo"]
    assert " STYLEREF 1 \\s " in codes(document) and ' TOC \\o "1-3" \\h \\z \\u ' in codes(document)
    # The page numbers were read from one conversion of the main part and are those of this file.
    ((route, name, _),) = fakes.gotenberg.conversions
    assert (route, name) == (LIBREOFFICE, "document.docx")
    pages = paginate(response.content, lines_per_page=LINES)
    listed = entries(document)
    assert len(listed) == 18 and all(page == pages.printed(bookmark) for _, bookmark, page in listed)
    assert listed[0][::2] == ("Mở đầu", "1") and len({page for _, _, page in listed}) > 6
    assert "report: 1" not in "\n".join(texts(document))  # the header is the cover, never printed as text


async def test_the_pdf_of_a_report_is_its_word_file_converted_with_the_same_page_numbers(
    scene: Scene, runtime: AppRuntime, fakes: Fakes
) -> None:
    artifact = await report(scene, runtime)
    converting(fakes)

    pdf = await export(scene.as_owner, artifact["name"], PDF)
    docx = await export(scene.as_owner, artifact["name"], DOCX)

    assert pdf.status_code == 200, pdf.text
    assert pdf.headers["content-type"] == PDF and ".pdf" in pdf.headers["content-disposition"]
    measured, (route, name, printed), again = fakes.gotenberg.conversions
    assert (route, name) == (LIBREOFFICE, "document.docx") and measured[:2] == again[:2] == (route, name)
    # Converted as written: the converter must not rebuild the lists or add blank pages.
    assert fakes.gotenberg.fields == [{"updateIndexes": "false", "skipEmptyPages": "true"}] * 3
    assert pdf.content == converted_pdf(printed, lines_per_page=LINES)
    plain = word(printed)
    assert " STYLEREF 1 \\s " not in codes(plain)  # the copy that is printed holds nothing the converter cannot evaluate
    pages = paginate(printed, lines_per_page=LINES)
    assert all(page == pages.printed(bookmark) for _, bookmark, page in entries(plain))
    assert entries(plain) == entries(word(docx.content))  # Word and PDF print the same numbers
    assert texts(plain, "Caption") == texts(word(docx.content), "Caption") == [
        "Hình 2.1. Sơ đồ ERD của nghiệp vụ đăng ký học phần"
    ]


async def test_an_older_revision_exports_as_what_it_was(scene: Scene, runtime: AppRuntime, fakes: Fakes) -> None:
    artifact = await report(scene, runtime)
    converting(fakes)

    old = await export(scene.as_owner, artifact["name"], DOCX, revision=f"{artifact['name']}/revisions/1")
    markdown = await export(scene.as_owner, artifact["name"], "text/markdown")

    assert old.status_code == 200 and len(word(old.content).sections) == 1  # revision 1 was an ordinary draft
    assert texts(word(old.content), "Body Text") == ["Bản đầu."]
    assert markdown.status_code == 200 and markdown.text == REPORT  # the text itself is never laid out
    assert fakes.gotenberg.conversions == []


# -- When the pages cannot be known --------------------------------------------------------------


async def test_without_the_converter_a_report_is_not_exported_and_says_why(
    scene: Scene, runtime: AppRuntime, fakes: Fakes
) -> None:
    artifact = await report(scene, runtime)
    converting(fakes)
    fakes.gotenberg.unreachable = True

    for mime_type in (DOCX, PDF):  # the Word file needs the page numbers of its contents too
        response = await export(scene.as_owner, artifact["name"], mime_type)
        assert response.status_code == 503, response.text
        error = response.json()["error"]
        assert error["status"] == "UNAVAILABLE"
        assert error["message"] == "The document converter is not available; try again later."
    fakes.gotenberg.unreachable = False
    assert (await export(scene.as_owner, artifact["name"], DOCX)).status_code == 200  # nothing was remembered


async def test_a_conversion_that_fails_or_shows_no_pages_is_a_clear_error_never_a_wrong_file(
    scene: Scene, runtime: AppRuntime, fakes: Fakes
) -> None:
    artifact = await report(scene, runtime)

    fakes.gotenberg.statuses = [400]
    refused = await export(scene.as_owner, artifact["name"], DOCX)
    unread = await export(scene.as_owner, artifact["name"], DOCX)  # the fake's picture of a page: no links to follow
    sizes = iter((LINES, LINES - 1))
    fakes.gotenberg.answer = lambda docx: converted_pdf(docx, lines_per_page=next(sizes))
    moved = await export(scene.as_owner, artifact["name"], PDF)  # the PDF breaks its pages differently

    messages = []
    for response in (refused, unread, moved):
        assert response.status_code == 400, response.text
        assert response.json()["error"]["status"] == "FAILED_PRECONDITION"
        assert not response.content.startswith((b"%PDF", b"PK"))
        messages.append(response.json()["error"]["message"])
    assert messages[0] == "The document could not be converted to PDF; export it as Word instead."
    assert messages[1].startswith("The page numbers of the contents could not be worked out")
    assert messages[2].startswith("The page numbers of the contents do not match the pages of the PDF")


async def test_a_report_whose_header_cannot_be_read_says_which_key(
    scene: Scene, runtime: AppRuntime, fakes: Fakes
) -> None:
    broken = "---\nreport: 1\ntype: course\nlayout: {size: 20}\n---\n\n# Một\n"
    artifact = await report(scene, runtime, broken)
    converting(fakes)

    response = await export(scene.as_owner, artifact["name"], DOCX)
    markdown = await export(scene.as_owner, artifact["name"], "text/markdown")

    assert response.status_code == 400 and response.json()["error"]["status"] == "FAILED_PRECONDITION"
    assert response.json()["error"]["message"].startswith("The report cannot be exported: layout.size")
    assert markdown.status_code == 200 and markdown.text == broken  # the text is still there to be repaired
    assert fakes.gotenberg.conversions == []


# -- Pictures -----------------------------------------------------------------------------------


async def test_a_picture_is_exported_only_to_a_reader_who_may_open_it(
    scene: Scene, runtime: AppRuntime, fakes: Fakes, sessions: Sessions, world: World
) -> None:
    diagram, chart = png("navy"), png("crimson", (300, 300))
    shared = await picture(world, sessions, fakes, scene.handbook, "so-do.png", diagram)
    private = await picture(world, sessions, fakes, scene.board, "bieu-do-mat.png", chart)
    text = (
        f"---\nreport: 1\ntype: course\ntitle: Báo cáo có hình\nlogo: /doc/{shared.id}\nfront: [figures]\n---\n\n"
        f"# Một\n\n![Sơ đồ chung {{#chung}}](/doc/{shared.id}?rev=1)\n\n![Biểu đồ riêng {{#rieng}}](/doc/{private.id})\n\n"
        f"![Không phải tài liệu](/doc/{scene.handbook.id})\n\n![Ngoài thư viện](http://evil.example/a.png)\n"
    )
    artifact = await report(scene, runtime, text, space=scene.space_name, audience="SPACE")
    converting(fakes)

    for_owner = await export(scene.as_owner, artifact["name"], DOCX)
    for_reader = await export(scene.as_reader, artifact["name"], DOCX)

    assert for_owner.status_code == 200 and for_reader.status_code == 200, for_reader.text
    assert sorted(media(for_owner.content)) == sorted([diagram, chart])  # the logo and the first figure share a file
    assert media(for_reader.content) == [diagram]
    assert chart not in for_reader.content and b"evil.example" not in for_reader.content
    owner, reader = word(for_owner.content), word(for_reader.content)
    box = "[CẦN BỔ SUNG: hình]"
    assert [table.cell(0, 0).text for table in owner.tables[1:]] == [box, box]  # a collection, an outside address
    assert [table.cell(0, 0).text for table in reader.tables[1:]] == [box, box, box]  # and the picture they cannot open
    # The report itself is the same for both: every caption is there, numbered alike.
    assert texts(reader, "Caption") == texts(owner, "Caption") == [
        "Hình 1.1. Sơ đồ chung", "Hình 1.2. Biểu đồ riêng", "Hình 1.3. Không phải tài liệu", "Hình 1.4. Ngoài thư viện",
    ]  # fmt: skip
    # The PDF is made from the same pictures: the reader's converter never receives the private one.
    fakes.gotenberg.conversions.clear()
    assert (await export(scene.as_reader, artifact["name"], PDF)).status_code == 200
    assert all(chart not in media(sent) and diagram in media(sent) for _, _, sent in fakes.gotenberg.conversions)


# -- What stays as it was -----------------------------------------------------------------------


async def test_a_withheld_report_exports_its_placeholder_like_any_text(
    scene: Scene, runtime: AppRuntime, fakes: Fakes, world: World
) -> None:
    artifact = await report(
        scene, runtime, sourceItems=[scene.item(scene.policy)], space=scene.space_name, audience="SPACE"
    )
    converting(fakes)
    readable = await export(scene.as_reader, artifact["name"], DOCX)
    await world.revoke(scene.reader, on=scene.handbook)
    fakes.gotenberg.conversions.clear()

    docx = await export(scene.as_reader, artifact["name"], DOCX)
    pdf = await export(scene.as_reader, artifact["name"], PDF)
    markdown = await export(scene.as_reader, artifact["name"], "text/markdown")

    assert len(word(readable.content).sections) == 3  # while its sources were readable: the report
    assert docx.status_code == 200 and pdf.status_code == 200
    ((_, _, converted),) = fakes.gotenberg.conversions  # the PDF alone, in one pass: nothing to measure
    for document in (word(docx.content), word(converted)):
        assert [p.style.name for p in document.paragraphs] == ["Title", "Body Text"]
        assert texts(document) == ["Báo cáo cuối kỳ", PLACEHOLDER]
        assert "đăng ký học phần" not in document.element.xml
    assert markdown.text == PLACEHOLDER


async def test_other_texts_export_as_before(scene: Scene, runtime: AppRuntime, fakes: Fakes) -> None:
    ordinary = await draft(scene, runtime, "# Kế hoạch\n\nÔn tập chương một.", displayName="Kế hoạch")
    script(runtime, STANDARD)
    guide = (await create(scene, {"kind": "STUDY_GUIDE", "displayName": "Hướng dẫn", "generationInstructions": "x"}))["response"]
    converting(fakes)

    plain = await export(scene.as_owner, ordinary["name"], DOCX)
    guide_docx = await export(scene.as_owner, guide["name"], DOCX)
    pdf = await export(scene.as_owner, ordinary["name"], PDF)

    assert plain.status_code == 200 and guide_docx.status_code == 200 and pdf.status_code == 200
    document = word(plain.content)
    assert [p.style.name for p in document.paragraphs] == ["Heading 1", "Body Text"]
    assert len(document.sections) == 1 and "Cover Title" not in [style.name for style in document.styles]
    # Only a DRAFT is a report: the same text in a study guide is an ordinary document.
    assert len(word(guide_docx.content).sections) == 1
    assert len(fakes.gotenberg.conversions) == 1  # one pass, for the PDF alone
