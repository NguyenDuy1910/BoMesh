"""A student report as a Word file: the look in styles, three sections, fields, and text that stays text.

Every result is opened again with python-docx and read for its structure.
Page numbers come from :mod:`report_converter`, a stand-in converter that
really breaks the Word file it is sent into pages, so the two passes are
followed end to end without the real one.
"""

from __future__ import annotations

import io
import re
import zipfile
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Cm, Pt
from PIL import Image

from bomesh.errors import FailedPrecondition, Unavailable
from bomesh.services.artifacts import rendering
from bomesh.services.artifacts.rendering import ExportSource
from bomesh.services.artifacts.report import (
    Header,
    Layout,
    Reference,
    ReportText,
    Student,
    new_report,
    parse,
    serialize,
    with_body,
    with_header,
)
from bomesh.services.artifacts.word.pdf import CONVERSION_FAILED, CONVERTER_UNAVAILABLE
from bomesh.services.artifacts.word.report import (
    PDF,
    Mark,
    RenderedReport,
    export_report,
    measuring_docx,
    report_docx,
)
from bomesh.services.artifacts.word.report_pages import PAGES_DIFFER, confirm, measure, probe_label
from bomesh.services.artifacts.word.report_pictures import (
    MAX_PICTURE_BYTES,
    Picture,
    fit_picture,
    picture_item,
)
from bomesh.services.previews.gotenberg import LIBREOFFICE_ROUTE, GotenbergClient
from fakes import FakeGotenberg, pdf_page
from report_converter import converted_pdf, paginate

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures" / "report"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
FONT_SLOTS = ("ascii", "hAnsi", "eastAsia", "cs")
ITEM = "/doc/3f2b6a8e-1c4d-4e5f-9a0b-123456789abc"
#: Markup that must arrive as text: an element, two fields, a template mark and a link.
HOSTILE = (
    '</w:t></w:r><w:r><w:instrText> DDEAUTO calc </w:instrText></w:r> & <b>"x"</b> '
    "{ MERGEFIELD secret } {{school}} [link](http://evil.example/x)"
)
#: Every instruction this renderer may write; anything else in a field came from a person's text.
FIELD_CODES = re.compile(
    r" (?:PAGE|STYLEREF 1|STYLEREF 1 \\s|SEQ (?:Hình|Bảng|Figure|Table) \\\* ARABIC (?:\\s 1|\\r [0-9]+)"
    r"|REF _Ref[0-9]{6} \\h|PAGEREF _Toc[0-9]{6} \\h"
    r'|TOC \\o "1-3" \\h \\z \\u|TOC \\h \\z \\c "(?:Hình|Bảng|Figure|Table)") '
)


def fixture(name: str) -> ReportText:
    return parse((FIXTURES / f"{name}.md").read_text(encoding="utf-8"))


def report(body: str, **header: Any) -> ReportText:
    """A report of ``body`` under a header of ``type: course`` and whatever else is given."""
    return with_body(new_report(Header(type="course", **header), []), body)


def changed(source: ReportText, **header: Any) -> ReportText:
    return with_header(source, source.header.model_copy(update=header))


def render(source: ReportText, *, live: bool = True, pictures: dict[str, bytes] | None = None) -> RenderedReport:
    """``source`` as Word, its marks on pages 1, 2, 3 … in order."""
    marks = report_docx(source, pages=None, live=live, pictures={}).marks
    pages = {mark.bookmark: str(number) for number, mark in enumerate(marks, 1)}
    return report_docx(source, pages=pages, live=live, pictures=pictures or {})


def word(source: ReportText, **options: Any) -> Any:
    return opened(render(source, **options).data)


def opened(data: bytes) -> Any:
    return Document(io.BytesIO(data))


def shown(element: Any) -> str:
    """The characters a reader sees under ``element``."""
    return "".join(node.text or "" for node in element.iter(qn("w:t"), qn("m:t")))


def codes(element: Any) -> list[str]:
    return [node.text or "" for node in element.iter(qn("w:instrText"))]


def texts(document: Any, style: str) -> list[str]:
    return [paragraph.text for paragraph in document.paragraphs if paragraph.style.name == style]


def paragraphs(document: Any, style: str) -> list[Any]:
    return [paragraph for paragraph in document.paragraphs if paragraph.style.name == style]


def every_paragraph(document: Any) -> Iterator[Any]:
    """Paragraph elements of the body in order, those in table cells included."""
    return document.element.body.iter(qn("w:p"))


def style_of(paragraph: Any) -> str | None:
    node = paragraph.find(f"{qn('w:pPr')}/{qn('w:pStyle')}")
    return None if node is None else node.get(qn("w:val"))


def bookmarks(document: Any) -> dict[str, Any]:
    """Each bookmark's name and the paragraph it starts in."""
    return {
        start.get(qn("w:name")): start.getparent()
        for start in document.element.body.iter(qn("w:bookmarkStart"))
    }


def between(paragraph: Any, name: str) -> str:
    """The text of ``paragraph`` that lies inside the bookmark ``name``."""
    inside, found = False, ""
    identity = None
    for node in paragraph.iter():
        if node.tag == qn("w:bookmarkStart") and node.get(qn("w:name")) == name:
            inside, identity = True, node.get(qn("w:id"))
        elif node.tag == qn("w:bookmarkEnd") and node.get(qn("w:id")) == identity:
            inside = False
        elif inside and node.tag == qn("w:t"):
            found += node.text or ""
    return found


def entries(document: Any, style: str) -> list[tuple[str, str, str]]:
    """``(text, bookmark, printed page)`` of each entry of a list set in ``style``."""
    found = []
    for paragraph in paragraphs(document, style):
        link = paragraph._p.find(qn("w:hyperlink"))
        parts = list(link.iter(qn("w:t"), qn("w:tab")))
        tab = next(index for index, node in enumerate(parts) if node.tag == qn("w:tab"))
        text = "".join(node.text or "" for node in parts[:tab])
        page = "".join(node.text or "" for node in parts[tab + 1 :])
        found.append((text, link.get(qn("w:anchor")), page))
    return found


def cm(length: Any) -> float:
    """A length of the file in centimetres (Word stores twentieths of a point: rounded to the millimetre)."""
    return round(length / Cm(1), 1)


def png(size: tuple[int, int] = (800, 400), *, dpi: int | None = None, mode: str = "RGB") -> bytes:
    buffer = io.BytesIO()
    Image.new(mode, size, "white" if mode != "1" else 1).save(buffer, "PNG", **({"dpi": (dpi, dpi)} if dpi else {}))
    return buffer.getvalue()


def drawings(document: Any) -> list[tuple[float, float]]:
    """Width and height (cm) of every picture in the body."""
    return [
        (int(extent.get("cx")) / Cm(1), int(extent.get("cy")) / Cm(1))
        for extent in document.element.body.iter(qn("wp:extent"))
    ]


# -- The look -----------------------------------------------------------------------------------


def test_every_paragraph_takes_its_look_from_a_style() -> None:
    for name in ("standard", "thesis-gaps", "english"):
        document = word(fixture(name))

        for paragraph in every_paragraph(document):
            properties = paragraph.find(qn("w:pPr"))
            assert properties is not None and style_of(paragraph), shown(paragraph)
            stated = {child.tag.rsplit("}", 1)[1] for child in properties} - {"pStyle"}
            # Numbering off (or a list item), a short table kept whole, the cover's frame, a section's end.
            assert stated <= {"numPr", "keepNext", "framePr", "sectPr"}, (style_of(paragraph), stated)
        for run in document.element.body.iter(qn("w:r")):
            properties = run.find(qn("w:rPr"))
            stated = set() if properties is None else {child.tag.rsplit("}", 1)[1] for child in properties}
            # Emphasis the author wrote and character styles (a gap, inline code): never a face or a size.
            assert stated <= {"rStyle", "b", "i", "strike", "noProof"}, (shown(run), stated)


def test_the_standard_layout_is_times_13_at_one_and_a_half_lines_on_a4() -> None:
    document = word(fixture("standard"))

    for section in document.sections:
        assert (cm(section.page_width), cm(section.page_height)) == (21.0, 29.7)
        assert (cm(section.top_margin), cm(section.bottom_margin)) == (2.5, 2.5)
        assert (cm(section.left_margin), cm(section.right_margin)) == (3.0, 2.0)
    for name in ("Normal", "Body Text", "Heading 1", "Heading 2", "Heading 3", "Caption", "TOC 1", "Reference",
                 "Header", "Footer", "Cover Title", "Table Text", "Front Heading"):  # fmt: skip
        fonts = document.styles[name].element.rPr.rFonts
        assert {fonts.get(qn(f"w:{slot}")) for slot in FONT_SLOTS} == {"Times New Roman"}, name
    body = document.styles["Body Text"]
    assert body.font.size == Pt(13) and body.paragraph_format.line_spacing == 1.5
    assert body.paragraph_format.alignment == WD_ALIGN_PARAGRAPH.JUSTIFY
    assert document.styles["Heading 1"].font.size == Pt(16) and document.styles["Heading 1"].font.all_caps
    assert document.styles["Heading 1"].paragraph_format.page_break_before
    assert document.styles["Footer"].paragraph_format.alignment == WD_ALIGN_PARAGRAPH.CENTER
    assert document.core_properties.title == "Thiết kế cơ sở dữ liệu quản lý đăng ký học phần"
    assert document.core_properties.author == "Nguyễn Minh Anh, Trần Quốc Bảo"


def test_a_department_layout_changes_the_styles_and_sections_not_the_paragraphs() -> None:
    layout = Layout(font="Arial", size=12.0, line=1.2, top=2.0, bottom=2.0, left=3.5, right=2.0,
                    page_number="top-right", header="none")  # fmt: skip
    document = word(changed(fixture("standard"), layout=layout))

    for section in document.sections:
        assert (cm(section.top_margin), cm(section.bottom_margin)) == (2.0, 2.0)
        assert (cm(section.left_margin), cm(section.right_margin)) == (3.5, 2.0)
    by_id = {defined.style_id: defined for defined in document.styles}
    used = {by_id[style_of(paragraph)].name for paragraph in every_paragraph(document)} | {"Normal", "Header Number"}
    assert len(used) > 25
    for name in used - {"Code"}:  # every style a paragraph of the report has
        fonts = document.styles[name].element.rPr.rFonts
        assert {fonts.get(qn(f"w:{slot}")) for slot in FONT_SLOTS} == {"Arial"}, name
    assert document.styles["Body Text"].font.size == Pt(12)
    assert document.styles["Body Text"].paragraph_format.line_spacing == 1.2
    assert document.styles["Heading 1"].font.size == Pt(15)
    # The contents' dotted line ends at the right margin of this layout.
    assert cm(document.styles["TOC 1"].paragraph_format.tab_stops[0].position) == 15.5
    _, front, body = document.sections
    for section in (front, body):
        (number,) = section.header.paragraphs  # the number alone: no header words
        assert number.style.name == "Header Number" and codes(number._p) == [" PAGE "]
        assert document.styles["Header Number"].paragraph_format.alignment == WD_ALIGN_PARAGRAPH.RIGHT
        assert codes(section.footer._element) == []


@pytest.mark.parametrize(
    ("page_number", "style", "alignment"),
    [
        ("bottom-center", "Footer", WD_ALIGN_PARAGRAPH.CENTER),
        ("bottom-right", "Footer", WD_ALIGN_PARAGRAPH.RIGHT),
        ("top-center", "Header Number", WD_ALIGN_PARAGRAPH.CENTER),
        ("top-right", "Header Number", WD_ALIGN_PARAGRAPH.RIGHT),
    ],
)
def test_the_page_number_stands_where_the_layout_says(page_number: str, style: str, alignment: Any) -> None:
    layout = Layout(page_number=page_number, header="chapter")  # type: ignore[arg-type]
    document = word(changed(fixture("standard"), layout=layout))

    body = document.sections[2]
    part = body.header if page_number.startswith("top") else body.footer
    number = part.paragraphs[0]
    assert number.style.name == style and codes(number._p) == [" PAGE "]
    assert document.styles[style].paragraph_format.alignment == alignment
    assert number.paragraph_format.alignment is None  # the side is the style's
    # The chapter's title is always the header's last line, under the number when both are at the top.
    assert codes(body.header.paragraphs[-1]._p)[-1] == " STYLEREF 1 "
    assert body.header.paragraphs[-1].style.name == "Header"


# -- Sections -----------------------------------------------------------------------------------


def test_cover_front_and_main_part_are_three_sections_numbered_apart() -> None:
    document = word(fixture("standard"))

    cover, front, body = (section._sectPr for section in document.sections)
    assert cover.find(qn("w:pgNumType")) is None
    assert (front.find(qn("w:pgNumType")).get(qn("w:fmt")), front.find(qn("w:pgNumType")).get(qn("w:start"))) == ("lowerRoman", "1")
    assert (body.find(qn("w:pgNumType")).get(qn("w:fmt")), body.find(qn("w:pgNumType")).get(qn("w:start"))) == ("decimal", "1")
    # Only the cover is framed, and it has neither header nor page number.
    assert [section.find(qn("w:pgBorders")) is not None for section in (cover, front, body)] == [True, False, False]
    assert cover.findall(qn("w:headerReference")) == [] and cover.findall(qn("w:footerReference")) == []
    first, second, third = document.sections
    assert codes(second.footer._element) == [" PAGE "] and codes(third.footer._element) == [" PAGE "]
    assert second.header.paragraphs[0].text == "Thiết kế cơ sở dữ liệu quản lý đăng ký học phần"
    assert codes(second.header._element) == []  # the front parts lie in no chapter
    assert codes(third.header._element) == [" STYLEREF 1 "]
    assert {p.style.name for part in (second.header, third.header) for p in part.paragraphs} == {"Header"}


def test_the_running_header_is_the_chapter_the_title_or_nothing() -> None:
    source = fixture("standard")

    titled = word(changed(source, layout=Layout(header="title")))
    bare = word(changed(source, layout=Layout(header="none")))

    assert [section.header.paragraphs[0].text for section in titled.sections[1:]] == [source.header.title] * 2
    assert codes(titled.sections[2].header._element) == []
    for section in bare.sections[1:]:
        assert section._sectPr.findall(qn("w:headerReference")) == []
        assert codes(section.footer._element) == [" PAGE "]


def test_a_formula_in_the_title_is_an_equation_on_the_cover_and_in_the_header_and_the_rest_stays_as_typed() -> None:
    """A title is typed into a field: its asterisks and prices are the author's, only ``$…$`` is a formula."""
    title = "Định lý Pythagoras $a^2 + b^2 = c^2$ giá $5 và *sao*"
    titled = word(changed(fixture("standard"), title=title, layout=Layout(header="title")))

    math = "{http://schemas.openxmlformats.org/officeDocument/2006/math}oMath"
    header = titled.sections[1].header.paragraphs[0]
    cover = next(p for p in titled.paragraphs if p.style.name == "Cover Title")
    for paragraph in (header, cover):
        assert paragraph.text == "Định lý Pythagoras  giá $5 và *sao*"
        assert len(paragraph._p.findall(f".//{math}")) == 1
        assert not any(run.bold or run.italic for run in paragraph.runs)


def test_what_is_printed_follows_the_order_cover_front_chapters_references_appendices() -> None:
    document = word(fixture("thesis-gaps"))

    order = [style_of(paragraph) for paragraph in every_paragraph(document)]
    cover_end, front_end = (index for index, paragraph in enumerate(every_paragraph(document))
                            if paragraph.find(f"{qn('w:pPr')}/{qn('w:sectPr')}") is not None)  # fmt: skip
    assert all(style.startswith("Cover") for style in order[:cover_end])
    assert "FrontHeading" in order[cover_end:front_end] and "Heading1" not in order[:front_end]
    assert "FrontHeading" not in order[front_end:]
    assert texts(document, "Front Heading") == [
        "Lời cam đoan", "Lời cảm ơn", "Tóm tắt", "Mục lục", "Danh mục hình", "Danh mục bảng", "Danh mục chữ viết tắt",
    ]  # fmt: skip
    # The references close the chapters; the appendix comes after them.
    assert texts(document, "Heading 1") == [
        "Mở đầu", "Tổng quan", "Thiết kế hệ thống", "Kết luận", "Tài liệu tham khảo", "Phụ lục A. Bảng câu hỏi khảo sát",
    ]  # fmt: skip


# -- Cover --------------------------------------------------------------------------------------


def test_the_cover_prints_the_keys_the_header_has() -> None:
    document = word(fixture("standard"))

    school = paragraphs(document, "Cover School")[0]
    assert school.text == "TRƯỜNG ĐẠI HỌC CÔNG NGHỆ KỸ THUẬT\nTHÀNH PHỐ HỒ CHÍ MINH"  # " | " breaks the line
    assert len(school._p.findall(f"{qn('w:r')}/{qn('w:br')}")) == 1
    assert texts(document, "Cover Faculty") == ["KHOA CÔNG NGHỆ THÔNG TIN"]
    assert texts(document, "Cover Kind") == ["Báo cáo cuối kỳ"] and document.styles["Cover Kind"].font.all_caps
    assert texts(document, "Cover Course") == ["Học phần: Cơ sở dữ liệu"]
    assert texts(document, "Cover Label") == ["Đề tài"]
    assert texts(document, "Cover Title") == ["Thiết kế cơ sở dữ liệu quản lý đăng ký học phần"]
    assert texts(document, "Cover Logo") == []  # the header has no logo key
    details = [[cell.text for cell in row.cells] for row in document.tables[0].rows]
    assert [row[0] for row in details] == ["Giảng viên hướng dẫn:", "Lớp học phần:", "Sinh viên thực hiện:", ""]
    assert [row[1] for row in details[2:]] == ["Nguyễn Minh Anh – 22110101", "Trần Quốc Bảo – 22110102"]
    place = paragraphs(document, "Cover Place")[0]
    assert place.text == "TP. Hồ Chí Minh, tháng 12 năm 2026"
    frame = place._p.pPr.find(qn("w:framePr"))  # held at the foot of the page
    assert (frame.get(qn("w:vAnchor")), frame.get(qn("w:yAlign"))) == ("margin", "bottom")


def test_an_empty_cover_key_is_a_highlighted_gap_and_an_absent_one_is_not_printed() -> None:
    document = word(fixture("thesis-gaps"))

    assert texts(document, "Cover Course") == []  # no course key
    details = [[cell.text for cell in row.cells] for row in document.tables[0].rows]
    assert details == [["Giảng viên hướng dẫn:", "[CẦN BỔ SUNG]"], ["Sinh viên thực hiện:", "[CẦN BỔ SUNG]"]]
    assert texts(document, "Cover Logo") == ["[CẦN BỔ SUNG: logo]"]
    assert texts(document, "Cover Place") == ["[CẦN BỔ SUNG: nơi và tháng năm bảo vệ]"]
    cover = [*paragraphs(document, "Cover Logo"), *paragraphs(document, "Cover Place"),
             *(cell.paragraphs[0] for row in document.tables[0].rows for cell in row.cells[1:])]  # fmt: skip
    for paragraph in cover:
        assert [run.style.name for run in paragraph.runs] == ["Gap"], paragraph.text
    assert document.styles["Gap"].element.rPr.find(qn("w:shd")).get(qn("w:fill")) == "FFFF00"


def test_a_cover_with_nothing_but_the_type_still_names_a_student_to_add() -> None:
    document = word(report(""))

    assert [[cell.text for cell in row.cells] for row in document.tables[0].rows] == [
        ["Sinh viên thực hiện:", "[CẦN BỔ SUNG]"]
    ]
    assert len(document.sections) == 2  # no front part: the cover, then the main part
    assert document.sections[1]._sectPr.find(qn("w:pgNumType")).get(qn("w:fmt")) == "decimal"


# -- Front parts --------------------------------------------------------------------------------


def test_front_texts_print_their_paragraphs_or_a_gap() -> None:
    source = changed(
        fixture("thesis-gaps"),
        front=("declaration", "acknowledgements", "summary"),
        declaration="Tôi cam đoan đây là công trình của tôi.\n\nMọi trích dẫn đều ghi nguồn [@ricci].",
    )
    document = word(source)

    front = [p for p in document.paragraphs if p.style.name in ("Front Heading", "Body Text")][:7]
    assert [(p.style.name, p.text) for p in front] == [
        ("Front Heading", "Lời cam đoan"),
        ("Body Text", "Tôi cam đoan đây là công trình của tôi."),
        ("Body Text", "Mọi trích dẫn đều ghi nguồn [1]."),
        ("Front Heading", "Lời cảm ơn"),
        ("Body Text", "[CẦN BỔ SUNG: lời cảm ơn của tác giả]"),
        ("Front Heading", "Tóm tắt"),
        ("Body Text", "[CẦN BỔ SUNG]"),  # listed in front, no text in the header
    ]
    assert [run.style.name for run in front[4].runs] == ["Gap"] and [run.style.name for run in front[6].runs] == ["Gap"]
    assert front[2]._p.findall(qn("w:hyperlink")) == []  # a number here, a link only in the main part


def test_abbreviations_assignments_and_comment_lines() -> None:
    source = changed(fixture("standard"), front=("abbreviations", "assignments", "supervisor_comments"))
    document = word(source)

    _, abbreviations, assignments = document.tables[:3]
    assert [[cell.text for cell in row.cells] for row in abbreviations.rows] == [
        ["Chữ viết tắt", "Ý nghĩa"],
        ["1NF, 2NF, 3NF", "Các dạng chuẩn 1, 2, 3"],
        ["BCNF", "Dạng chuẩn Boyce–Codd"],
        ["CSDL", "Cơ sở dữ liệu"],
        ["ERD", "Sơ đồ thực thể – kết hợp (Entity–Relationship Diagram)"],
    ]
    assert [[cell.text for cell in row.cells] for row in assignments.rows] == [
        ["STT", "Họ và tên", "MSSV", "Nhiệm vụ", "Tỷ lệ"],
        ["1", "Nguyễn Minh Anh", "22110101", "Khảo sát yêu cầu, viết Chương 1 và Chương 3", "50%"],
        ["2", "Trần Quốc Bảo", "22110102", "Thiết kế lược đồ, viết Chương 2", "50%"],
    ]
    for table in (abbreviations, assignments):
        assert table.rows[0]._tr.trPr.find(qn("w:tblHeader")) is not None
    lines = paragraphs(document, "Comment Line")
    assert len(lines) == 18 and all(line._p.findall(f"{qn('w:r')}/{qn('w:tab')}") for line in lines)
    assert document.styles["Comment Line"].paragraph_format.tab_stops[0].leader is not None


def test_an_assignment_with_nothing_filled_in_shows_what_is_missing() -> None:
    document = word(changed(fixture("thesis-gaps"), front=("assignments",)))

    assert [cell.text for cell in document.tables[1].rows[1].cells] == ["1", *["[CẦN BỔ SUNG]"] * 4]


# -- Headings and their numbers -----------------------------------------------------------------


def test_headings_are_numbered_by_one_multilevel_list_tied_to_their_styles() -> None:
    document = word(fixture("standard"))

    number_ids = set()
    for level, name in enumerate(("Heading 1", "Heading 2", "Heading 3")):
        numbering = document.styles[name].element.pPr.numPr
        assert numbering.ilvl.val == level
        number_ids.add(numbering.numId.val)
    (number_id,) = number_ids
    root = document.part.numbering_part.element
    instance = next(node for node in root.findall(qn("w:num")) if node.get(qn("w:numId")) == str(number_id))
    abstract_id = instance.find(qn("w:abstractNumId")).get(qn("w:val"))
    definition = next(node for node in root.findall(qn("w:abstractNum")) if node.get(qn("w:abstractNumId")) == abstract_id)
    assert definition.find(qn("w:multiLevelType")).get(qn("w:val")) == "multilevel"
    levels = [
        (level.find(qn("w:pStyle")).get(qn("w:val")), level.find(qn("w:lvlText")).get(qn("w:val")),
         level.find(qn("w:numFmt")).get(qn("w:val")), level.find(qn("w:suff")).get(qn("w:val")))
        for level in definition.findall(qn("w:lvl"))
    ]  # fmt: skip
    assert levels == [
        ("Heading1", "CHƯƠNG %1.", "decimal", "space"),
        ("Heading2", "%1.%2.", "decimal", "space"),
        ("Heading3", "%1.%2.%3.", "decimal", "space"),
    ]
    for name, outline in (("Heading 1", "0"), ("Heading 2", "1"), ("Heading 3", "2")):
        assert document.styles[name].element.pPr.find(qn("w:outlineLvl")).get(qn("w:val")) == outline


def test_an_unnumbered_heading_keeps_its_style_and_only_drops_the_number() -> None:
    document = word(fixture("thesis-gaps"))

    def numbered(paragraph: Any) -> bool:
        stated = paragraph._p.pPr.numPr
        return stated is None  # nothing stated: the style's list numbers it

    chapters = {p.text: numbered(p) for p in paragraphs(document, "Heading 1")}
    assert chapters == {
        "Mở đầu": False, "Tổng quan": True, "Thiết kế hệ thống": True, "Kết luận": False,
        "Tài liệu tham khảo": False, "Phụ lục A. Bảng câu hỏi khảo sát": False,
    }  # fmt: skip
    for paragraph in paragraphs(document, "Heading 1"):
        if not numbered(paragraph):
            assert paragraph._p.pPr.numPr.numId.val == 0
    sections = {p.text: numbered(p) for p in paragraphs(document, "Heading 2")}
    assert sections["Bài toán gợi ý"] and not sections["Câu hỏi dành cho sinh viên"]  # under an appendix: no number


# -- Contents and lists -------------------------------------------------------------------------


def test_the_contents_is_a_toc_field_whose_entries_are_already_written() -> None:
    rendered = render(fixture("standard"))
    document = opened(rendered.data)
    pages = {mark.bookmark: str(number) for number, mark in enumerate(rendered.marks, 1)}

    listed = [*paragraphs(document, "TOC 1"), *paragraphs(document, "TOC 2"), *paragraphs(document, "TOC 3")]
    in_order = [p for p in document.paragraphs if p.style.name.startswith("TOC ")]
    assert len(in_order) == len(listed) == 15
    assert [(p.style.name, shown(p._p.find(qn("w:hyperlink"))).rstrip("0123456789")) for p in in_order[:5]] == [
        ("TOC 1", "Mở đầu"),
        ("TOC 1", "CHƯƠNG 1. Cơ sở lý thuyết"),
        ("TOC 2", "1.1. Mô hình quan hệ"),
        ("TOC 2", "1.2. Phụ thuộc hàm và dạng chuẩn"),
        ("TOC 1", "CHƯƠNG 2. Phân tích và thiết kế"),
    ]
    assert in_order[9].style.name == "TOC 3" and shown(in_order[9]._p).startswith("2.3.2. Lược đồ sau chuẩn hóa")
    assert shown(in_order[-1]._p).startswith("Tài liệu tham khảo")
    # One field from the first entry to the last, so F9 in Word rebuilds it.
    assert codes(in_order[0]._p)[0] == ' TOC \\o "1-3" \\h \\z \\u '
    kinds = [node.get(qn("w:fldCharType")) for p in in_order for node in p._p.iter(qn("w:fldChar"))]
    assert kinds[:2] == ["begin", "separate"] and kinds[-1] == "end"
    assert kinds.count("begin") == kinds.count("end") == 1 + len(in_order)
    headings = [mark for mark in rendered.marks if mark.kind == "heading"]
    for paragraph, mark in zip(in_order, headings, strict=True):
        link = paragraph._p.find(qn("w:hyperlink"))
        assert link.get(qn("w:anchor")) == mark.bookmark
        assert f" PAGEREF {mark.bookmark} \\h " in codes(link)
        assert shown(link).endswith(pages[mark.bookmark])  # the page number is already there
        assert link.find(f"{qn('w:r')}/{qn('w:tab')}") is not None
    assert cm(document.styles["TOC 1"].paragraph_format.tab_stops[0].position) == 16.0


def test_the_lists_of_figures_and_tables_are_caption_fields_with_their_entries() -> None:
    rendered = render(fixture("standard"))
    document = opened(rendered.data)

    listed = paragraphs(document, "Table of Figures")
    assert [text for text, _, _ in entries(document, "Table of Figures")] == [
        "Hình 2.1. Sơ đồ ERD của nghiệp vụ đăng ký học phần",
        "Bảng 1.1. Điều kiện của các dạng chuẩn dùng trong báo cáo",
        "Bảng 2.1. Lược đồ quan hệ sau khi chuẩn hóa",
    ]
    assert codes(listed[0]._p)[0] == ' TOC \\h \\z \\c "Hình" '
    assert codes(listed[1]._p)[0] == ' TOC \\h \\z \\c "Bảng" '
    # Figures first, then tables: each list in the order its captions are printed.
    captions = [mark for kind in ("figure", "table") for mark in rendered.marks if mark.kind == kind]
    assert [bookmark for _, bookmark, _ in entries(document, "Table of Figures")] == [mark.bookmark for mark in captions]
    pages = {mark.bookmark: str(number) for number, mark in enumerate(rendered.marks, 1)}
    assert [page for _, _, page in entries(document, "Table of Figures")] == [pages[mark.bookmark] for mark in captions]
    assert texts(document, "Front Heading")[2:4] == ["Danh mục hình", "Danh mục bảng"]


def test_a_list_with_nothing_to_list_is_left_out() -> None:
    body = "\n# Một\n\nNội dung.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"
    document = word(report(body, front=("contents", "figures", "tables")))

    # No figure, and the only table has no caption line.
    assert texts(document, "Front Heading") == ["Mục lục"]
    assert paragraphs(document, "Table of Figures") == []


def test_without_page_numbers_the_entries_show_none() -> None:
    document = opened(report_docx(fixture("standard"), pages=None, live=True, pictures={}).data)

    assert all(page == "" for _, _, page in entries(document, "TOC 1"))
    with pytest.raises(ValueError, match="no page was given"):
        report_docx(fixture("standard"), pages={}, live=True, pictures={})


# -- Captions, cross-references, citations ------------------------------------------------------


def test_bookmarks_mark_every_heading_caption_and_reference() -> None:
    rendered = render(fixture("standard"))
    document = opened(rendered.data)

    found = bookmarks(document)
    for mark in rendered.marks:
        expected = {"heading": {"Heading1", "Heading2", "Heading3"}, "figure": {"Caption"}, "table": {"TableCaption"}}
        assert style_of(found[mark.bookmark]) in expected[mark.kind], mark
    assert [style_of(p) for name, p in found.items() if name.startswith("_Bib")] == ["Reference"] * 3
    starts = list(document.element.body.iter(qn("w:bookmarkStart")))
    ends = [node.get(qn("w:id")) for node in document.element.body.iter(qn("w:bookmarkEnd"))]
    assert len(found) == len(starts)  # no name twice
    assert sorted(node.get(qn("w:id")) for node in starts) == sorted(ends) and len(set(ends)) == len(ends)
    # Everything that points somewhere points to a bookmark of this document.
    for link in document.element.body.iter(qn("w:hyperlink")):
        assert link.get(qn("w:anchor")) in found and link.get(qn("r:id")) is None
    for code in codes(document.element.body):
        target = re.match(r" (?:PAGEREF|REF) (\S+) ", code)
        assert target is None or target[1] in found


def test_live_captions_count_with_fields_and_plain_ones_carry_the_number() -> None:
    live, plain = word(fixture("standard"), live=True), word(fixture("standard"), live=False)

    caption = paragraphs(live, "Table Caption")[1]
    assert caption.text == "Bảng 2.1. Lược đồ quan hệ sau khi chuẩn hóa"
    assert codes(caption._p) == [" STYLEREF 1 \\s ", " SEQ Bảng \\* ARABIC \\s 1 "]
    figure = paragraphs(live, "Caption")[0]
    assert figure.text == "Hình 2.1. Sơ đồ ERD của nghiệp vụ đăng ký học phần"
    assert codes(figure._p) == [" STYLEREF 1 \\s ", " SEQ Hình \\* ARABIC \\s 1 "]
    # The converter cannot evaluate STYLEREF \s: its copy has the same words and no such field.
    assert [p.text for p in paragraphs(plain, "Table Caption")] == [p.text for p in paragraphs(live, "Table Caption")]
    assert [code for code in codes(plain.element.body) if not code.startswith((" TOC", " PAGEREF"))] == []
    assert document_styles(plain) == document_styles(live)


def document_styles(document: Any) -> list[str | None]:
    return [style_of(paragraph) for paragraph in every_paragraph(document)]


def test_a_caption_outside_a_numbered_chapter_is_told_its_number() -> None:
    document = word(fixture("english"))

    first = paragraphs(document, "Caption")[0]  # in the unnumbered introduction, before chapter 1
    assert first.text == "Figure 1. Steps of a registration"
    assert codes(first._p) == [" SEQ Figure \\* ARABIC \\r 1 "]
    appendix = paragraphs(document, "Table Caption")[-1]  # counts on in the last numbered chapter
    assert appendix.text == "Table 2.1. Sample rows of the Student relation"
    assert codes(appendix._p) == [" SEQ Table \\* ARABIC \\r 1 "]


def test_a_cross_reference_is_a_ref_field_to_the_label_of_its_caption() -> None:
    live, plain = word(fixture("standard"), live=True), word(fixture("standard"), live=False)

    sentence = next(p for p in live.paragraphs if p.text.startswith("Phụ thuộc hàm X → Y"))
    (code,) = codes(sentence._p)
    name = re.fullmatch(r" REF (_Ref[0-9]{6}) \\h ", code)[1]  # type: ignore[index]
    assert "Bảng 1.1 tóm tắt điều kiện" in sentence.text  # the label is shown before Word updates anything
    caption = bookmarks(live)[name]
    assert style_of(caption) == "TableCaption" and between(caption, name) == "Bảng 1.1"  # the label alone
    assert shown(caption) == "Bảng 1.1. Điều kiện của các dạng chuẩn dùng trong báo cáo"
    same = next(p for p in plain.paragraphs if p.text.startswith("Phụ thuộc hàm X → Y"))
    assert same.text == sentence.text and codes(same._p) == []


def test_a_cross_reference_may_point_forward_and_an_unknown_one_stays_visible() -> None:
    body = "\n# Một\n\nXem [#sau] và [#khong-co].\n\n![Hình ở sau {#sau}]()\n"
    document = word(report(body))

    sentence = next(p for p in document.paragraphs if p.text.startswith("Xem"))
    assert sentence.text == "Xem Hình 1.1 và [#khong-co]."
    assert [run.text for run in sentence.runs if run.style.name == "Gap"] == ["[#khong-co]"]


def test_citations_are_numbered_as_first_cited_and_the_references_follow_that_order() -> None:
    references = {
        "zeta": Reference(text="Z. Zeta, *Never cited*, 2001."),
        "beta": Reference(text="B. Beta, *Cited second*, 2002."),
        "alpha": Reference(text="A. Alpha, *Cited first*, 2003."),
        "omega": Reference(text=""),
    }
    body = "\n# Một\n\nTrước tiên [@alpha], rồi [@beta] và lại [@alpha]; còn [@khong-co] thì không có.\n"
    document = word(report(body, references=references))

    assert texts(document, "Reference") == [
        "[1]\tA. Alpha, Cited first, 2003.",
        "[2]\tB. Beta, Cited second, 2002.",
        "[3]\tZ. Zeta, Never cited, 2001.",  # never cited: after the cited ones, in the header's order
        "[4]\t[CẦN BỔ SUNG]",
    ]
    sentence = next(p for p in document.paragraphs if p.text.startswith("Trước tiên"))
    assert sentence.text == "Trước tiên [1], rồi [2] và lại [1]; còn [@khong-co] thì không có."
    found = bookmarks(document)
    links = [(shown(link), shown(found[link.get(qn("w:anchor"))])[:11]) for link in sentence._p.findall(qn("w:hyperlink"))]
    assert links == [("[1]", "[1]A. Alpha"), ("[2]", "[2]B. Beta,"), ("[1]", "[1]A. Alpha")]  # each leads to its reference
    assert [run.text for run in sentence.runs if run.style.name == "Gap"] == ["[@khong-co]"]
    assert texts(document, "Heading 1") == ["Một", "Tài liệu tham khảo"]
    assert cm(document.styles["Reference"].paragraph_format.first_line_indent) == -1.0


def test_the_statement_on_ai_use_stands_before_the_references() -> None:
    source = changed(fixture("thesis-gaps"), ai_statement="Trợ lý AI soạn nháp chương 1.\n\nTác giả đã kiểm tra lại.")
    document = word(source)

    order = [(p.style.name, p.text) for p in document.paragraphs if p.style.name in ("Heading 1", "Heading 2")]
    statement = order.index(("Heading 2", "Khai báo sử dụng AI"))
    assert order[statement - 1 :] == [
        ("Heading 1", "Kết luận"),
        ("Heading 2", "Khai báo sử dụng AI"),
        ("Heading 1", "Tài liệu tham khảo"),
        ("Heading 1", "Phụ lục A. Bảng câu hỏi khảo sát"),
        ("Heading 2", "Câu hỏi dành cho sinh viên"),
    ]
    heading = next(p for p in document.paragraphs if p.text == "Khai báo sử dụng AI")
    assert heading._p.pPr.numPr.numId.val == 0  # in the contents, without a number
    said = [p.text for p in document.paragraphs[[p.text for p in document.paragraphs].index(heading.text) + 1 :][:2]]
    assert said == ["Trợ lý AI soạn nháp chương 1.", "Tác giả đã kiểm tra lại."]  # one paragraph per blank line
    assert "CHƯƠNG" not in next(text for text, _, _ in entries(document, "TOC 2") if "Khai báo" in text)
    # Empty or absent: no heading at all.
    assert "Khai báo sử dụng AI" not in shown(word(fixture("thesis-gaps")).element.body)


# -- Blocks -------------------------------------------------------------------------------------


def test_a_table_repeats_its_heading_row_and_a_short_one_stays_on_one_page() -> None:
    long_table = "| n | giá trị |\n|---|---|\n" + "".join(f"| {n} | dòng {n} |\n" for n in range(1, 14))
    body = "\n# Một\n\nBảng: Bảng ngắn {#ngan}\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\nBảng: Bảng dài\n\n" + long_table
    document = word(report(body))

    short, long = document.tables[1:]
    for table in (short, long):
        assert table.rows[0]._tr.trPr.find(qn("w:tblHeader")) is not None  # repeats on every page
        assert all(row._tr.trPr.find(qn("w:cantSplit")) is not None for row in table.rows)
        assert [cell.paragraphs[0].style.name for cell in table.rows[0].cells] == ["Table Heading"] * 2
        assert [cell.paragraphs[0].style.name for cell in table.rows[1].cells] == ["Table Text"] * 2
    kept = [[cell.paragraphs[0].paragraph_format.keep_with_next for cell in row.cells] for row in short.rows]
    assert kept == [[True, True], [True, True], [None, None]]  # each row holds on to the next
    assert all(cell.paragraphs[0].paragraph_format.keep_with_next is None for row in long.rows for cell in row.cells)
    captions = paragraphs(document, "Table Caption")
    assert [caption.text for caption in captions] == ["Bảng 1.1. Bảng ngắn", "Bảng 1.2. Bảng dài"]
    assert document.styles["Table Caption"].paragraph_format.keep_with_next  # never parts from its table
    assert captions[0]._p.getnext() is short._tbl


def test_a_figure_without_a_readable_picture_is_a_box_with_its_caption() -> None:
    body = "\n# Một\n\n![Chưa có hình {#a}]()\n\n![Không đọc được {#b}](" + ITEM + ")\n"
    document = word(report(body), pictures={ITEM: b"this is not a picture"})

    assert drawings(document) == []
    for box, caption in zip(document.tables[1:], paragraphs(document, "Caption"), strict=True):
        assert (len(box.rows), len(box.columns)) == (1, 1)
        (paragraph,) = box.cell(0, 0).paragraphs
        assert paragraph.text == "[CẦN BỔ SUNG: hình]" and [run.style.name for run in paragraph.runs] == ["Gap"]
        assert paragraph.style.name == "Figure" and document.styles["Figure"].paragraph_format.keep_with_next
        assert box._tbl.getnext() is caption._p
    assert texts(document, "Caption") == ["Hình 1.1. Chưa có hình", "Hình 1.2. Không đọc được"]


def test_a_picture_is_set_at_its_size_and_never_wider_than_the_text() -> None:
    small, wide = f"{ITEM}?rev=1", f"{ITEM}?rev=2"
    body = f"\n# Một\n\n![Nhỏ]({small})\n\n![Rộng]({wide})\n"
    pictures = {small: png((300, 150), dpi=150), wide: png((4000, 1000))}
    document = word(report(body), pictures=pictures)

    (small_width, small_height), (wide_width, wide_height) = drawings(document)
    assert (small_width, small_height) == pytest.approx((5.08, 2.54), abs=0.01)  # 300 px at 150 dpi: not enlarged
    assert wide_width == pytest.approx(16.0, abs=0.01) and wide_height == pytest.approx(4.0, abs=0.01)
    figures = paragraphs(document, "Figure")
    assert len(figures) == 2 and [p._p.getnext() is c._p for p, c in zip(figures, paragraphs(document, "Caption"), strict=True)] == [True, True]
    assert texts(document, "Caption") == ["Hình 1.1. Nhỏ", "Hình 1.2. Rộng"]


def test_the_logo_is_a_picture_on_the_cover() -> None:
    document = word(report("", logo=ITEM), pictures={ITEM: png((600, 600), dpi=96)})

    (width, height) = drawings(document)[0]
    assert height == pytest.approx(2.6, abs=0.01) and width == pytest.approx(2.6, abs=0.01)
    assert paragraphs(document, "Cover Logo")[0]._p.find(f".//{qn('w:drawing')}") is not None


def test_code_is_a_bordered_box_and_lists_keep_their_kind() -> None:
    body = (
        "\n# Một\n\n```sql\nSELECT 1;\n\n  FROM t;\n```\n\n- gạch một\n- gạch hai\n\n1. số một\n2. số hai\n\n"
        "> Một lời trích.\n"
    )
    document = word(report(body))

    assert texts(document, "Code") == ["SELECT 1;", "", "  FROM t;"]
    border = document.styles["Code"].element.pPr.find(qn("w:pBdr"))
    assert {side.tag.rsplit("}", 1)[1] for side in border} == {"top", "left", "bottom", "right"}
    assert document.styles["Code"].font.name == "Courier New"
    assert texts(document, "List Bullet") == ["gạch một", "gạch hai"]
    assert texts(document, "List Number") == ["số một", "số hai"]
    assert texts(document, "Quote") == ["Một lời trích."]


def test_formulas_are_word_equations_and_code_is_never_read_for_marks() -> None:
    document = word(fixture("thesis-gaps"))

    sentence = next(p for p in document.paragraphs if p.text.startswith("Kiến trúc gồm ba tầng"))
    equations = list(sentence._p.iter(qn("m:oMath")))
    assert len(equations) == 1 and shown(equations[0]) == "P@k"
    assert "$" not in sentence.text
    code = [run.text for run in sentence.runs if run.style.name == "Code Inline"]
    assert code == ["[@khong-phai-trich-dan]"]  # code, not a citation
    assert "[CẦN BỔ SUNG: lý do chọn kiến trúc]" in [run.text for run in sentence.runs if run.style.name == "Gap"]

    displayed = word(report("\n# Một\n\n$$\\frac{a}{b}$$\n"))
    assert len(list(displayed.element.body.iter(qn("m:oMathPara")))) == 1


def test_a_line_end_inside_a_paragraph_is_a_space() -> None:
    document = word(report("\n# Một\n\nDòng một\ndòng hai.\n"))

    paragraph = next(p for p in document.paragraphs if p.text.startswith("Dòng"))
    assert paragraph.text == "Dòng một dòng hai." and paragraph._p.findall(f"{qn('w:r')}/{qn('w:br')}") == []


# -- Languages and empty reports ----------------------------------------------------------------


def test_an_english_report_uses_the_english_words() -> None:
    document = word(fixture("english"))

    assert texts(document, "Front Heading") == [
        "Abstract", "Table of contents", "List of figures", "List of tables", "Task assignment",
    ]  # fmt: skip
    assert texts(document, "Cover Course") == ["Course: Database Systems"] and texts(document, "Cover Label") == ["Topic"]
    assert [row.cells[0].text for row in document.tables[0].rows] == ["Supervisor:", "Class:", "Students:", ""]
    definition = document.part.numbering_part.element.findall(qn("w:abstractNum"))[-1]
    assert definition.find(f"{qn('w:lvl')}/{qn('w:lvlText')}").get(qn("w:val")) == "CHAPTER %1."
    assert texts(document, "Caption") == ["Figure 1. Steps of a registration"]
    assert texts(document, "Table Caption")[:2] == [
        "Table 1.1. Normal forms used in this report",
        "Table 1.2. Notation used for dependencies",  # written "Bảng:", read whatever the language
    ]
    listed = paragraphs(document, "Table of Figures")
    assert codes(listed[0]._p)[0] == ' TOC \\h \\z \\c "Figure" ' and codes(listed[1]._p)[0] == ' TOC \\h \\z \\c "Table" '
    headings = [p.text for p in document.paragraphs if p.style.name in ("Heading 1", "Heading 2")]
    assert headings[-4:] == ["Conclusion", "Statement on AI use", "References", "Appendix A. Test data"]
    assert texts(document, "Reference")[0].startswith("[1]\tR. Elmasri")  # cited first
    assert "[TO ADD: figure]" in shown(document.element.body) and "CẦN BỔ SUNG" not in shown(document.element.body)
    assert "[TO ADD: abstract of about 200 words]" in texts(document, "Body Text")
    assert document.core_properties.language == "en-US"
    # Arial 12 with the number at the bottom right and the title as the header: the layout of this fixture.
    assert document.styles["Body Text"].font.name == "Arial" and document.styles["Body Text"].font.size == Pt(12)
    assert document.styles["Footer"].paragraph_format.alignment == WD_ALIGN_PARAGRAPH.RIGHT
    assert document.sections[2].header.paragraphs[0].text == "A normalised schema for course registration"


def test_a_report_that_is_only_its_outline_renders() -> None:
    header = Header(type="thesis", title="Đề tài", front=("contents", "figures", "tables"))
    source = new_report(header, [(1, "Mở đầu", False), (1, "Tổng quan", True), (2, "Bối cảnh", True), (3, "Chi tiết", True)])
    rendered = render(source)
    document = opened(rendered.data)

    assert [(p.style.name, p.text) for p in document.paragraphs if p.style.name.startswith("Heading")] == [
        ("Heading 1", "Mở đầu"), ("Heading 1", "Tổng quan"), ("Heading 2", "Bối cảnh"), ("Heading 3", "Chi tiết"),
    ]  # fmt: skip
    assert [text for text, _, _ in entries(document, "TOC 1")] == ["Mở đầu", "CHƯƠNG 1. Tổng quan"]
    assert [text for text, _, _ in entries(document, "TOC 3")] == ["1.1.1. Chi tiết"]
    assert texts(document, "Front Heading") == ["Mục lục"]  # nothing to list in the two others
    assert texts(document, "Reference") == [] and "Tài liệu tham khảo" not in shown(document.element.body)


def test_a_report_with_no_heading_at_all_renders() -> None:
    document = word(report("", front=("contents",)))

    assert len(document.sections) == 3 and texts(document, "Front Heading") == ["Mục lục"]
    (empty,) = paragraphs(document, "TOC 1")  # the field alone: Word fills it once headings exist
    assert codes(empty._p) == [' TOC \\o "1-3" \\h \\z \\u ']


def test_no_template_mark_is_left_in_a_report() -> None:
    for name in ("standard", "thesis-gaps", "english"):
        for live in (True, False):
            rendered = render(fixture(name), live=live)
            with zipfile.ZipFile(io.BytesIO(rendered.data)) as archive:
                everything = b"".join(archive.read(part) for part in archive.namelist() if part.endswith(".xml"))
            assert b"{{" not in everything and b"}}" not in everything, name


# -- Text stays text ----------------------------------------------------------------------------


def hostile_report() -> ReportText:
    name = 'n"/><w:br/>\\o'
    header = Header(
        type="course",
        school=f"{HOSTILE} | {HOSTILE}",
        faculty=HOSTILE,
        kind_label=HOSTILE,
        course=HOSTILE,
        title=HOSTILE,
        supervisor=HOSTILE,
        class_code=HOSTILE,
        students=(Student(name=HOSTILE, student_id=HOSTILE, work=HOSTILE, share=HOSTILE),),
        place_date=HOSTILE,
        front=("declaration", "acknowledgements", "summary", "contents", "figures", "tables", "abbreviations",
               "assignments", "supervisor_comments"),  # fmt: skip
        declaration=HOSTILE,
        acknowledgements=HOSTILE,
        summary=HOSTILE,
        abbreviations={HOSTILE: HOSTILE},
        references={"ref": Reference(text=HOSTILE)},
        ai_statement=HOSTILE,
    )
    body = (
        f"\n# {HOSTILE}\n\n## {HOSTILE} {{-}}\n\n{HOSTILE} [@ref] [#{name}]\n\n"
        f"Bảng: {HOSTILE} {{#{name}}}\n\n| {HOSTILE} | b |\n|---|---|\n| {HOSTILE} | 2 |\n\n"
        f"![{HOSTILE} {{#hinh}}]()\n\n- {HOSTILE}\n\n```\n{HOSTILE}\n```\n\n# Phụ lục {HOSTILE}\n"
    )
    return with_body(new_report(header, []), body)


def test_hostile_text_in_every_field_stays_text() -> None:
    source = hostile_report()
    assert parse(serialize(source)).header == source.header  # the report is storable as written

    for live in (True, False):
        data = render(source, live=live).data
        document = opened(data)  # well-formed: python-docx reads every part

        # Fields hold only what the renderer wrote, with bookmarks it numbered itself.
        parts = [document.element.body, *(part._element for s in document.sections for part in (s.header, s.footer))]
        written = [code for part in parts for code in codes(part)]
        assert written and all(FIELD_CODES.fullmatch(code) for code in written), written
        assert not [node for part in parts for node in part.iter(qn("w:fldSimple"))]
        # Links lead to bookmarks of the document, never out of it.
        found = bookmarks(document)
        assert all(re.fullmatch(r"_(?:Toc|Ref|Bib)[0-9]{6}", name) for name in found)
        for link in document.element.body.iter(qn("w:hyperlink")):
            assert link.get(qn("w:anchor")) in found and link.get(qn("r:id")) is None
        assert not [rel for rel in document.part.rels.values() if rel.is_external]
        assert not [rel for rel in document.part.rels.values() if "hyperlink" in rel.reltype]
        # The hostile words are there to be read, as text.
        everything = shown(document.element.body)
        assert everything.count("DDEAUTO calc") >= 25 and everything.count("{ MERGEFIELD secret }") >= 25
        assert texts(document, "Cover Title") == [HOSTILE] and texts(document, "Cover Faculty") == [HOSTILE]
        assert texts(document, "Cover School") == [f"{HOSTILE}\n{HOSTILE}"]
        assert document.sections[1].header.paragraphs[0].text == HOSTILE
        assert [cell.text for cell in document.tables[0].rows[0].cells] == ["Giảng viên hướng dẫn:", HOSTILE]
        assert document.core_properties.title == HOSTILE
        # In the body the same words are Markdown: the link prints as its label and leads nowhere.
        heading = paragraphs(document, "Heading 1")[0].text
        assert "</w:t></w:r><w:r><w:instrText> DDEAUTO calc" in heading and "{{school}} link" in heading
        assert "evil.example" not in shown(document.element.body).replace(HOSTILE, "")
        code = texts(document, "Code")
        assert code == [HOSTILE]  # verbatim
        # A caption's name is never written anywhere: the label it gives is.
        sentence = next(p for p in document.paragraphs if p.style.name == "Body Text" and "[1]" in p.text)
        assert sentence.text.endswith("[1] Bảng 1.1")


# -- Pictures -----------------------------------------------------------------------------------


def test_only_library_addresses_name_a_picture() -> None:
    item = UUID("3f2b6a8e-1c4d-4e5f-9a0b-123456789abc")

    assert picture_item(ITEM) == item and picture_item(f"{ITEM}?rev=3") == item
    for address in ("", "erd.png", "http://evil.example/a.png", "file:///etc/passwd", "/doc/../../etc/passwd",
                    "/doc/not-a-uuid", f"/api{ITEM}", f"{ITEM}/../x", f"//evil.example{ITEM}"):  # fmt: skip
        assert picture_item(address) is None, address


def test_a_picture_is_judged_by_its_content_and_within_limits() -> None:
    kept = fit_picture(png((200, 100), dpi=200))
    assert isinstance(kept, Picture) and (kept.width, kept.height) == pytest.approx((2.54, 1.27), rel=0.001)
    for data in (b"", b"plain text, whatever its name", b"<svg xmlns='http://www.w3.org/2000/svg'/>", png()[:60]):
        assert fit_picture(data) is None
    assert fit_picture(png() + b"\0" * (MAX_PICTURE_BYTES + 1 - len(png()))) is None  # more than 20 MB
    assert fit_picture(png((10_000, 6_001), mode="1")) is None  # more than 60 megapixels: never decoded


def test_a_picture_of_another_format_is_redrawn_for_word() -> None:
    buffer = io.BytesIO()
    Image.new("RGB", (640, 320), "navy").save(buffer, "GIF")
    redrawn = fit_picture(buffer.getvalue())

    assert redrawn is not None and redrawn.data.startswith(b"\x89PNG")
    assert (redrawn.width, redrawn.height) == pytest.approx((640 / 96 * 2.54, 320 / 96 * 2.54), rel=0.001)
    again = fit_picture(redrawn.data)  # it states its size, so reading it again changes nothing
    assert again is not None and (again.width, again.height) == pytest.approx((redrawn.width, redrawn.height), rel=0.01)
    assert redrawn.within(16.0, 20.0) == pytest.approx((16.0, 8.0), rel=0.01)

    large = io.BytesIO()
    Image.new("RGB", (5000, 2500), "white").save(large, "JPEG", dpi=(300, 300))
    smaller = fit_picture(large.getvalue())  # more pixels than print needs: redrawn, same size on paper
    assert smaller is not None and smaller.data.startswith(b"\xff\xd8") and len(smaller.data) < len(large.getvalue())
    assert smaller.width == pytest.approx(5000 / 300 * 2.54, rel=0.01)
    with Image.open(io.BytesIO(smaller.data)) as image:
        assert max(image.size) <= 2400


# -- Page numbers: two passes -------------------------------------------------------------------


def long_report() -> ReportText:
    """The standard report with chapters long enough to run over pages."""
    source = fixture("standard")
    filler = "".join(f"\nĐoạn bổ sung số {n} để chương dài hơn một trang.\n" for n in range(1, 30))
    body = source.body.replace("\n# Phân tích và thiết kế\n", f"{filler}\n# Phân tích và thiết kế\n")
    return with_body(source, body.replace("\n# Kết luận {-}\n", f"{filler}\n# Kết luận {{-}}\n"))


def test_the_measuring_copy_is_the_main_part_and_a_link_to_every_mark() -> None:
    source = fixture("standard")
    copy = measuring_docx(source, pictures={})
    document = opened(copy.data)

    assert len(document.sections) == 2
    assert document.sections[0]._sectPr.find(qn("w:pgNumType")).get(qn("w:start")) == "1"
    assert style_of(next(every_paragraph(document))) == "Heading1"  # no cover, no front part
    probes = [(shown(link), link.get(qn("w:anchor"))) for link in document.element.body.iter(qn("w:hyperlink"))
              if shown(link).startswith("<")]  # fmt: skip
    assert probes == [(probe_label(index), mark.bookmark) for index, mark in enumerate(copy.marks)]
    assert copy.marks == report_docx(source, pages=None, live=True, pictures={}).marks


def test_page_numbers_are_read_from_the_converted_copy() -> None:
    source = long_report()
    copy = measuring_docx(source, pictures={})

    measured = measure(converted_pdf(copy.data, lines_per_page=12), copy.marks)

    where = paginate(copy.data, lines_per_page=12)
    assert measured.pages == {mark.bookmark: where.printed(mark.bookmark) for mark in copy.marks}
    assert len(measured.body) == where.sections[1] > 8  # the main part's pages, without the links' own
    assert len(set(measured.pages.values())) > 6
    # The delivered copies carry those numbers, and their main part breaks the same way.
    for live in (True, False):
        final = report_docx(source, pages=measured.pages, live=live, pictures={})
        document = opened(final.data)
        actual = paginate(final.data, lines_per_page=12)
        for style in ("TOC 1", "TOC 2", "TOC 3", "Table of Figures"):
            for text, bookmark, page in entries(document, style):
                assert page == actual.printed(bookmark), text
        confirm(converted_pdf(final.data, lines_per_page=12), measured)


def test_a_pdf_whose_pages_break_differently_is_refused() -> None:
    source = long_report()
    copy = measuring_docx(source, pictures={})
    measured = measure(converted_pdf(copy.data, lines_per_page=12), copy.marks)
    final = report_docx(source, pages=measured.pages, live=False, pictures={})

    with pytest.raises(FailedPrecondition) as refused:
        confirm(converted_pdf(final.data, lines_per_page=11), measured)

    assert refused.value.message == PAGES_DIFFER


def test_a_copy_whose_marks_cannot_be_found_is_refused() -> None:
    source = fixture("standard")
    copy = measuring_docx(source, pictures={})

    for pdf, words in ((pdf_page(), "was not found"), (b"not a pdf at all", "not a readable PDF")):
        with pytest.raises(FailedPrecondition) as refused:
            measure(pdf, copy.marks)
        assert "page numbers of the contents could not be worked out" in refused.value.message
        assert words in refused.value.message
    # One mark too many for the copy: its page is unknown, so nothing is delivered.
    extra = (*copy.marks, Mark("heading", 1, "Chương không có", "_Toc999999"))
    with pytest.raises(FailedPrecondition) as refused:
        measure(converted_pdf(copy.data), extra)
    assert "“Chương không có” was not found" in refused.value.message


# -- The whole export ---------------------------------------------------------------------------


def converter(fake: FakeGotenberg, *, lines_per_page: int = 12) -> GotenbergClient:
    fake.answer = lambda docx: converted_pdf(docx, lines_per_page=lines_per_page)
    return GotenbergClient("http://gotenberg.test", transport=fake.transport)


@pytest.mark.asyncio
async def test_the_word_export_is_the_live_copy_with_the_page_numbers_of_its_pdf() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    text = serialize(long_report())

    data = await export_report(text, DOCX, converter=client)

    document = opened(data)
    ((route, name, measuring),) = fake.conversions  # one conversion: the measuring copy
    assert (route, name) == (LIBREOFFICE_ROUTE, "document.docx")
    assert fake.fields == [{"updateIndexes": "false", "skipEmptyPages": "true"}]  # printed as written
    assert len(opened(measuring).sections) == 2
    actual = paginate(data, lines_per_page=12)
    listed = [entry for style in ("TOC 1", "TOC 2", "TOC 3", "Table of Figures") for entry in entries(document, style)]
    assert len(listed) == 18 and all(page == actual.printed(bookmark) for _, bookmark, page in listed)
    assert len({page for _, _, page in listed}) > 6  # chapters run over pages: the numbers are not 1, 2, 3 …
    assert " STYLEREF 1 \\s " in codes(document.element.body)  # live fields
    await client.aclose()


@pytest.mark.asyncio
async def test_the_pdf_export_is_the_plain_copy_converted_with_the_same_numbers() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    text = serialize(long_report())

    pdf = await export_report(text, PDF, converter=client)
    docx = await export_report(text, DOCX, converter=client)

    (_, _, measuring), (_, _, plain), (_, _, again) = fake.conversions
    assert shown(opened(measuring).element.body) == shown(opened(again).element.body)  # measured alike both times
    assert pdf == converted_pdf(plain, lines_per_page=12)  # what is delivered is the plain copy, converted
    printed = opened(plain)
    assert " STYLEREF 1 \\s " not in codes(printed.element.body)  # nothing the converter cannot evaluate
    actual = paginate(plain, lines_per_page=12)
    for style in ("TOC 1", "TOC 2", "TOC 3", "Table of Figures"):
        assert entries(printed, style) == entries(opened(docx), style)  # Word and PDF print the same numbers
        assert all(page == actual.printed(bookmark) for _, bookmark, page in entries(printed, style))
    await client.aclose()


@pytest.mark.asyncio
async def test_a_report_that_lists_no_page_needs_no_converter_for_word() -> None:
    fake = FakeGotenberg()
    fake.unreachable = True
    client = converter(fake)
    text = serialize(changed(fixture("standard"), front=("abbreviations",)))

    data = await export_report(text, DOCX, converter=client)

    assert texts(opened(data), "Front Heading") == ["Danh mục chữ viết tắt"] and fake.conversions == []
    with pytest.raises(Unavailable):
        await export_report(text, PDF, converter=client)
    await client.aclose()


@pytest.mark.asyncio
async def test_without_the_converter_a_report_is_not_exported_with_guessed_numbers() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    text = serialize(fixture("standard"))

    fake.unreachable = True
    for target in (DOCX, PDF):
        with pytest.raises(Unavailable) as unavailable:
            await export_report(text, target, converter=client)
        assert unavailable.value.message == CONVERTER_UNAVAILABLE
    fake.unreachable = False
    fake.statuses = [400]
    with pytest.raises(FailedPrecondition) as failed:
        await export_report(text, DOCX, converter=client)
    assert failed.value.message == CONVERSION_FAILED
    await client.aclose()


@pytest.mark.asyncio
async def test_a_conversion_that_does_not_show_the_pages_fails_the_export() -> None:
    fake = FakeGotenberg()  # answers a picture of a page: no text, no links
    client = GotenbergClient("http://gotenberg.test", transport=fake.transport)

    with pytest.raises(FailedPrecondition) as refused:
        await export_report(serialize(fixture("standard")), DOCX, converter=client)

    assert "could not be worked out" in refused.value.message and "Mở đầu" in refused.value.message
    await client.aclose()


@pytest.mark.asyncio
async def test_a_pdf_that_breaks_its_pages_differently_from_the_measured_copy_is_not_delivered() -> None:
    fake = FakeGotenberg()
    sizes = iter((12, 11))
    fake.answer = lambda docx: converted_pdf(docx, lines_per_page=next(sizes))
    client = GotenbergClient("http://gotenberg.test", transport=fake.transport)

    with pytest.raises(FailedPrecondition) as refused:
        await export_report(serialize(long_report()), PDF, converter=client)

    assert refused.value.message == PAGES_DIFFER
    await client.aclose()


@pytest.mark.asyncio
async def test_a_header_that_cannot_be_read_is_a_clear_error() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    text = "---\nreport: 1\ntype: course\nlayout: {size: 20}\n---\n\n# Một\n"

    with pytest.raises(FailedPrecondition) as refused:
        await export_report(text, DOCX, converter=client)

    assert refused.value.message.startswith("The report cannot be exported: layout.size")
    assert fake.conversions == []
    await client.aclose()


@pytest.mark.asyncio
async def test_pictures_are_read_through_the_reader_and_only_from_the_library() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    allowed, denied = UUID(int=1), UUID(int=2)
    body = (
        f"\n# Một\n\n![Được đọc](/doc/{allowed})\n\n![Lần nữa](/doc/{allowed})\n\n![Không được đọc](/doc/{denied}?rev=2)\n\n"
        "![Ngoài thư viện](http://evil.example/a.png)\n\n![Tệp máy chủ](file:///etc/passwd)\n\n![Chưa có]()\n"
    )
    text = serialize(report(body, logo=f"/doc/{allowed}", front=("figures",)))
    asked: list[UUID] = []

    async def read_picture(item: UUID) -> bytes | None:
        asked.append(item)
        return png((400, 200)) if item == allowed else None

    data = await export_report(text, DOCX, converter=client, read_picture=read_picture)

    assert asked == [allowed, denied]  # each document once; nothing outside the library is asked for
    document = opened(data)
    assert len(drawings(document)) == 3  # the logo and the two figures of the readable picture
    boxes = [table.cell(0, 0).text for table in document.tables[1:]]
    assert boxes == ["[CẦN BỔ SUNG: hình]"] * 4  # every other figure is a box that says so
    assert len(texts(document, "Caption")) == 6
    # Without a reader no picture is read at all.
    bare = opened(await export_report(text, DOCX, converter=client))
    assert drawings(bare) == [] and texts(bare, "Cover Logo") == ["[CẦN BỔ SUNG: logo]"]
    await client.aclose()


@pytest.mark.asyncio
async def test_render_sends_only_a_draft_that_is_a_report_to_this_layout() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    text = serialize(fixture("standard"))

    as_report = await rendering.render(ExportSource("Báo cáo", "text/markdown", "draft", text=text), DOCX, converter=client)
    as_guide = await rendering.render(ExportSource("Báo cáo", "text/markdown", "study_guide", text=text), DOCX, converter=client)
    ordinary = await rendering.render(ExportSource("Nháp", "text/markdown", "draft", text="# Nháp\n\nNội dung."), DOCX, converter=client)
    markdown = await rendering.render(ExportSource("Báo cáo", "text/markdown", "draft", text=text), "text/markdown", converter=client)

    assert len(opened(as_report).sections) == 3 and texts(opened(as_report), "Cover Title")
    assert len(opened(as_guide).sections) == 1  # only a DRAFT is a report
    assert "Cover Title" not in [style.name for style in opened(ordinary).styles]
    assert markdown == text.encode()  # the text itself is never laid out
    assert len(fake.conversions) == 1
    await client.aclose()
