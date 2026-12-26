"""Word export: the shared look, inline Markdown, the plain document, the quiz paper and the PDF step.

Every result is opened again with python-docx and read for its structure:
which style a paragraph has, where numbering comes from, what repeats and
what breaks a page. Text of every kind must stay text.
"""

from __future__ import annotations

import io
import re
from pathlib import Path
from typing import Any

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Cm, Pt
from docx.text.paragraph import Paragraph

from bomesh.document_structure import Highlight
from bomesh.errors import FailedPrecondition, InvalidArgument, Unavailable
from bomesh.services.artifacts import rendering
from bomesh.services.artifacts.quiz import QuizQuestion, QuizSource, render_quiz
from bomesh.services.artifacts.records import CellRecord, EvidenceReviewRecord, ReviewEntry
from bomesh.services.artifacts.rendering import ExportSource, render
from bomesh.services.artifacts.word import base
from bomesh.services.artifacts.word.base import (
    FONT_SLOTS,
    ListLevel,
    PageLook,
    add_list,
    add_table,
    add_text,
    column_widths,
    document_bytes,
    field,
    list_id,
    new_document,
    page_break,
    restart_list,
    set_list,
    set_title,
    style,
)
from bomesh.services.artifacts.word.inline import InlineWriter, Look, TextPattern
from bomesh.services.artifacts.word.markdown import markdown_docx, write_markdown
from bomesh.services.artifacts.word.pdf import CONVERSION_FAILED, CONVERTER_UNAVAILABLE, docx_to_pdf
from bomesh.services.artifacts.word.quiz import LABELS, quiz_docx, quiz_language
from bomesh.services.conversations.records import CitationRecord
from bomesh.services.previews.gotenberg import LIBREOFFICE_ROUTE, GotenbergClient
from fakes import FakeGotenberg

LOOK_STYLES = (
    "Normal", "Body Text", "Title", "Heading 1", "Heading 2", "Heading 3", "List Bullet",
    "List Number", "Table Text", "Table Heading", "Caption", "Code", "Quote", "Footer",
)  # fmt: skip
#: Markup that must arrive as text: an element, a field and a formula that never closes.
HOSTILE = '</w:t></w:r><w:r><w:instrText> DDEAUTO c:\\\\calc.exe </w:instrText></w:r> & <b>"x"</b> \x00\x0b {{field}} $\\frac{'
#: HOSTILE as a reader sees it: without the two characters XML cannot carry.
HOSTILE_SHOWN = HOSTILE.replace("\x00", "").replace("\x0b", "")
SOURCE = QuizSource(label="Giáo trình [Toán], tr. 14", href="/doc/3f2b6a8e-1c4d-4e5f-9a0b-123456789abc?rev=1&ver=ab")


def opened(data: bytes) -> Any:
    return Document(io.BytesIO(data))


def roundtrip(document: Any) -> Any:
    return opened(document_bytes(document))


def styles(document: Any) -> list[str]:
    return [paragraph.style.name for paragraph in document.paragraphs]


def texts(document: Any, style_name: str | None = None) -> list[str]:
    return [
        paragraph.text
        for paragraph in document.paragraphs
        if style_name is None or paragraph.style.name == style_name
    ]


def formulas(paragraph: Paragraph) -> list[str]:
    """The text of each equation in the paragraph."""
    return [shown(equation) for equation in paragraph._p.iter(qn("m:oMath"))]


def shown(element: Any) -> str:
    """The characters under ``element``: the text of its runs and of its equations.

    (lxml's ``itertext`` would count a paragraph's text once more at every
    python-docx element that has a ``text`` property.)
    """
    return "".join(node.text or "" for node in element.iter(qn("w:t"), qn("m:t"), qn("w:instrText")))


def full_text(document: Any) -> str:
    """Every character a reader sees: paragraphs, cells and formulas."""
    return shown(document.element.body)


def numbering(paragraph: Paragraph) -> tuple[int, int] | None:
    """``(number id, level)`` set on the paragraph itself."""
    properties = paragraph._p.pPr
    node = properties.numPr if properties is not None else None
    return None if node is None else (node.numId.val, node.ilvl.val)


def question(text: str = "2 + 2 = ?", *, topic: str = "", answer: int = 1, source: QuizSource | None = SOURCE,
             options: tuple[str, str, str, str] = ("3", "4", "5", "6"), explanation: str = "Two and two.") -> QuizQuestion:  # fmt: skip
    return QuizQuestion(topic=topic, text=text, options=options, answer=answer, explanation=explanation, source=source)


def paragraph_of(markdown: str, writer: InlineWriter | None = None) -> Paragraph:
    """``markdown`` written as inline text into a fresh paragraph, read back from the file."""
    document = new_document()
    (writer or InlineWriter()).write(document.add_paragraph(style="Body Text"), markdown)
    return roundtrip(document).paragraphs[0]


# -- The look -----------------------------------------------------------------------------------


def test_every_style_of_the_look_carries_the_font_on_all_four_script_slots() -> None:
    document = roundtrip(new_document())

    for name in LOOK_STYLES:
        fonts = document.styles[name].element.rPr.rFonts
        expected = "Courier New" if name == "Code" else "Times New Roman"
        assert {slot: fonts.get(qn(f"w:{slot}")) for slot in FONT_SLOTS} == dict.fromkeys(FONT_SLOTS, expected), name
        assert not [attribute for attribute in fonts.attrib if "Theme" in attribute], name
        colour = document.styles[name].element.rPr.find(qn("w:color"))
        assert colour.get(qn("w:val")) == "000000" and colour.get(qn("w:themeColor")) is None, name


def test_the_default_look_is_times_13_on_a4_with_the_standard_margins() -> None:
    document = roundtrip(new_document())
    section = document.sections[0]
    body = document.styles["Body Text"]

    assert document.styles["Normal"].font.size == Pt(13)
    assert body.paragraph_format.line_spacing == 1.3
    assert body.paragraph_format.alignment == WD_ALIGN_PARAGRAPH.JUSTIFY
    assert (round(section.page_width.cm, 1), round(section.page_height.cm, 1)) == (21.0, 29.7)
    margins = (section.top_margin, section.bottom_margin, section.left_margin, section.right_margin)
    assert [round(margin.cm, 2) for margin in margins] == [2.5, 2.5, 3.0, 2.0]
    assert not document.paragraphs


def test_a_look_of_its_own_reaches_every_style_and_the_page() -> None:
    look = PageLook(font="Arial", size=12, line=1.5, top=2.0, bottom=2.0, left=3.5, right=1.5)
    document = roundtrip(new_document(look))

    assert document.styles["Heading 2"].element.rPr.rFonts.get(qn("w:eastAsia")) == "Arial"
    assert document.styles["Body Text"].font.size == Pt(12)
    assert document.styles["Body Text"].paragraph_format.line_spacing == 1.5
    assert round(document.sections[0].left_margin.cm, 2) == 3.5
    assert look.width == 16.0


def test_the_language_is_vietnamese_and_no_default_falls_back_to_a_theme_font() -> None:
    document = roundtrip(new_document())
    defaults = document.styles.element.find(f"{qn('w:docDefaults')}/{qn('w:rPrDefault')}/{qn('w:rPr')}")

    assert defaults.find(qn("w:lang")).get(qn("w:val")) == "vi-VN"
    assert defaults.rFonts.get(qn("w:ascii")) == defaults.rFonts.get(qn("w:cs")) == "Times New Roman"
    assert document.core_properties.language == "vi-VN"
    assert document.core_properties.author == ""


def test_the_file_opens_as_a_current_word_document_not_in_compatibility_mode() -> None:
    document = roundtrip(new_document())

    modes = {
        setting.get(qn("w:name")): setting.get(qn("w:val"))
        for setting in document.settings.element.iter(qn("w:compatSetting"))
    }
    assert modes["compatibilityMode"] == "15"
    assert document.settings.element.find(qn("w:zoom")).get(qn("w:percent")) == "100"


def test_headings_stay_with_their_text_and_keep_their_outline_level() -> None:
    document = roundtrip(new_document())

    for level, name in enumerate(("Heading 1", "Heading 2", "Heading 3")):
        heading = document.styles[name]
        assert heading.paragraph_format.keep_with_next is True and heading.font.bold is True
        assert heading.paragraph_format.page_break_before is False
        assert [node.get(qn("w:val")) for node in heading.element.pPr.findall(qn("w:outlineLvl"))] == [str(level)]
        assert heading.next_paragraph_style.name == "Body Text"
    assert document.styles["Title"].element.pPr.find(qn("w:pBdr")) is None  # the template's blue rule is gone


def test_list_styles_point_at_real_list_definitions() -> None:
    document = roundtrip(new_document())
    root = document.part.numbering_part.element

    definitions = {
        node.get(qn("w:abstractNumId")): [
            (level.find(qn("w:numFmt")).get(qn("w:val")), level.find(qn("w:lvlText")).get(qn("w:val")))
            for level in node.findall(qn("w:lvl"))
        ]
        for node in root.findall(qn("w:abstractNum"))
    }
    instances = {
        node.get(qn("w:numId")): node.find(qn("w:abstractNumId")).get(qn("w:val")) for node in root.findall(qn("w:num"))
    }
    assert definitions[instances[str(list_id(document, "List Bullet"))]] == [("bullet", "•"), ("bullet", "–")]
    assert definitions[instances[str(list_id(document, "List Number"))]] == [("decimal", "%1."), ("lowerLetter", "%2)")]
    # No style still points at a list the template defined.
    used = {node.get(qn("w:val")) for node in document.styles.element.iter(qn("w:numId"))}
    assert used <= set(instances)
    kinds = [child.tag for child in root]
    assert kinds == sorted(kinds, key=lambda tag: tag != qn("w:abstractNum"))  # definitions before instances


def test_a_list_can_be_added_and_restarted() -> None:
    document = new_document()
    style(document, PageLook(), "Heading 1", bold=True, outline=0)
    chapters = add_list(
        document, [ListLevel("decimal", "CHƯƠNG %1.", style="Heading 1", suffix="space")], look=PageLook()
    )
    set_list(document.styles["Heading 1"], chapters)
    numbers = list_id(document, "List Number")
    again = restart_list(document, numbers, start=4)
    first, second = document.add_paragraph("a", style="List Number"), document.add_paragraph("b", style="List Number")
    set_list(second, again)
    document = roundtrip(document)
    root = document.part.numbering_part.element

    assert again not in (numbers, chapters) and list_id(document, "Heading 1") == chapters
    restarted = next(node for node in root.findall(qn("w:num")) if node.get(qn("w:numId")) == str(again))
    assert restarted.find(f"{qn('w:lvlOverride')}/{qn('w:startOverride')}").get(qn("w:val")) == "4"
    chapter = [node for node in root.findall(qn("w:abstractNum")) if node.find(f"{qn('w:lvl')}/{qn('w:pStyle')}") is not None]
    assert chapter[0].find(f"{qn('w:lvl')}/{qn('w:pStyle')}").get(qn("w:val")) == "Heading1"
    assert chapter[0].find(f"{qn('w:lvl')}/{qn('w:lvlText')}").get(qn("w:val")) == "CHƯƠNG %1."
    assert numbering(document.paragraphs[0]) is None and numbering(document.paragraphs[1]) == (again, 0)
    assert first.style.name == "List Number"
    with pytest.raises(ValueError, match="no list"):
        restart_list(document, 999)


def test_a_table_repeats_its_heading_row_and_never_splits_a_row() -> None:
    document = new_document()
    add_table(document, [["Tuần", "Nội dung"], ["1", "Giới hạn"], ["2"]], [3.0, 13.0])
    table = roundtrip(document).tables[0]

    rows = [row._tr for row in table.rows]
    assert [row.trPr.find(qn("w:tblHeader")) is not None for row in rows] == [True, False, False]
    assert all(row.trPr.find(qn("w:cantSplit")) is not None for row in rows)
    assert [[cell.text for cell in row.cells] for row in table.rows] == [["Tuần", "Nội dung"], ["1", "Giới hạn"], ["2", ""]]
    assert [cell.paragraphs[0].style.name for cell in table.rows[0].cells] == ["Table Heading"] * 2
    assert [cell.paragraphs[0].style.name for cell in table.rows[1].cells] == ["Table Text"] * 2
    assert [round(cell.width.cm, 1) for cell in table.rows[1].cells] == [3.0, 13.0]
    assert table.style.name == "Table Grid" and table.autofit is False


def test_a_table_without_a_heading_row_and_with_equal_columns() -> None:
    document = new_document()
    add_table(document, [["a", "b", "c", "d"]], header=False)
    table = roundtrip(document).tables[0]

    assert table.rows[0]._tr.trPr.find(qn("w:tblHeader")) is None
    assert [round(cell.width.cm, 1) for cell in table.rows[0].cells] == [4.0] * 4
    with pytest.raises(ValueError, match="at least one cell"):
        add_table(document, [])
    with pytest.raises(ValueError, match="widths"):
        add_table(document, [["a", "b"]], [1.0])


def test_column_widths_fill_the_text_and_never_break_a_short_heading() -> None:
    rows = [["Tuần", "Nội dung", "Số giờ"], ["1", "Giới hạn và liên tục của hàm số một biến số thực " * 3, "6"]]

    widths = column_widths(rows, 16.0)

    assert round(sum(widths), 6) == 16.0
    assert widths[1] > 10 and min(widths) > 1.3  # "Tuần" in bold needs about a centimetre
    assert column_widths([], 16.0) == []
    assert column_widths([["", ""]], 16.0) == [8.0, 8.0]
    assert column_widths([["x" * 500, "y" * 500]], 16.0) == [8.0, 8.0]


def test_a_field_is_five_runs_and_its_result_is_text() -> None:
    document = new_document()
    field(document.add_paragraph(), "PAGE", HOSTILE)
    paragraph = roundtrip(document).paragraphs[0]

    kinds = [node.get(qn("w:fldCharType")) for node in paragraph._p.iter(qn("w:fldChar"))]
    assert kinds == ["begin", "separate", "end"]
    assert [node.text for node in paragraph._p.iter(qn("w:instrText"))] == [" PAGE "]
    assert paragraph.text == HOSTILE_SHOWN


def test_text_of_any_kind_stays_text() -> None:
    document = new_document()
    add_text(document.add_paragraph(), HOSTILE, bold=True)
    add_table(document, [[HOSTILE, "b"], ["c", HOSTILE]])
    set_title(document, HOSTILE * 20)
    document = roundtrip(document)

    assert document.paragraphs[0].text == HOSTILE_SHOWN and document.paragraphs[0].runs[0].bold is True
    assert document.tables[0].cell(0, 0).text == HOSTILE_SHOWN == document.tables[0].cell(1, 1).text
    assert not list(document.element.body.iter(qn("w:instrText"), qn("w:fldChar")))
    assert len(document.core_properties.title) == 255 and "\x00" not in document.core_properties.title


def test_a_page_break_is_a_property_of_the_paragraph_that_opens_the_page() -> None:
    document = new_document()
    document.add_paragraph("one")
    page_break(document.add_paragraph("two"))
    document = roundtrip(document)

    assert [paragraph.paragraph_format.page_break_before for paragraph in document.paragraphs] == [None, True]
    assert not list(document.element.body.iter(qn("w:br")))  # no empty paragraph that only breaks


# -- Inline text --------------------------------------------------------------------------------


def test_bold_italic_code_and_strikethrough_become_runs() -> None:
    paragraph = paragraph_of("plain **bold** *italic* ***both*** `x = 1` ~~gone~~")

    runs = {run.text.strip(): run for run in paragraph.runs if run.text.strip()}
    assert paragraph.text == "plain bold italic both x = 1 gone"
    assert runs["bold"].bold is True and runs["bold"].italic is None
    assert runs["italic"].italic is True and runs["italic"].bold is None
    assert runs["both"].bold is True and runs["both"].italic is True
    assert runs["x = 1"].style.name == "Code Inline" and runs["plain"].style.name != "Code Inline"
    assert runs["gone"].font.strike is True
    code_fonts = paragraph.part.document.styles["Code Inline"].element.rPr.rFonts
    assert code_fonts.get(qn("w:ascii")) == code_fonts.get(qn("w:eastAsia")) == "Courier New"


def test_a_link_prints_as_its_label_and_its_address_never_leaves_the_app() -> None:
    paragraph = paragraph_of(
        "See [Sổ tay **du lịch**, tr. 14](/doc/3f2b?rev=1&ver=ab) and ![Sơ đồ](/doc/9a0b) "
        "and <https://example.com/a> and [site](https://example.com \"t\")."
    )

    assert paragraph.text == "See Sổ tay du lịch, tr. 14 and Sơ đồ and https://example.com/a and site."
    assert "/doc/" not in paragraph._p.xml and "hyperlink" not in paragraph._p.xml
    assert next(run for run in paragraph.runs if run.text == "du lịch").bold is True


def test_line_ends_stay_line_ends() -> None:
    paragraph = paragraph_of("first\nsecond  \nthird")

    assert paragraph.text == "first\nsecond\nthird"
    assert len(list(paragraph._p.iter(qn("w:br")))) == 2


@pytest.mark.parametrize("marker", ["[CẦN BỔ SUNG: số liệu *khảo sát* năm 2024]", "[TO ADD: survey_data_2024]", "[CẦN BỔ SUNG]"])
def test_a_gap_is_one_highlighted_run(marker: str) -> None:
    paragraph = paragraph_of(f"Kết quả: {marker}. Hết.")

    gap = [run for run in paragraph.runs if run.style.name == "Gap"]
    assert [run.text for run in gap] == [marker]  # emphasis inside it is not read
    assert paragraph.text == f"Kết quả: {marker}. Hết."
    shade = paragraph.part.document.styles["Gap"].element.rPr.find(qn("w:shd"))
    assert shade.get(qn("w:fill")) == "FFFF00"


def test_other_square_brackets_are_not_gaps() -> None:
    paragraph = paragraph_of("[1] and [TO ADDRESS] and [note]")

    assert paragraph.text == "[1] and [TO ADDRESS] and [note]"
    assert not [run for run in paragraph.runs if run.style.name == "Gap"]


def test_a_formula_becomes_an_equation_and_leaves_no_dollar_behind() -> None:
    paragraph = paragraph_of(r"Nghiệm $x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}$ và $H_2SO_4$.")

    assert paragraph.text == "Nghiệm  và ."
    assert formulas(paragraph) == ["x=−b±b2−4ac2a", "H2SO4"]
    children = [child.tag for child in paragraph._p]
    assert children.index(qn("m:oMath")) > children.index(qn("w:r"))  # in reading order, between the runs
    assert "$" not in shown(paragraph._p)


def test_a_lone_dollar_is_money() -> None:
    paragraph = paragraph_of(r"It costs $5 and $10, or \$3 to \$4. Empty $$ and $ x$.")

    assert paragraph.text == "It costs $5 and $10, or $3 to $4. Empty $$ and $ x$."
    assert formulas(paragraph) == []


def test_formulas_and_code_are_never_read_for_each_other_or_for_emphasis() -> None:
    paragraph = paragraph_of(r"`a $x$ *b* [TO ADD: c]` then $a_1 * b_2 * c_3 [x](y)$ then $\text{`q`}$")

    code = [run.text for run in paragraph.runs if run.style.name == "Code Inline"]
    assert code == ["a $x$ *b* [TO ADD: c]"]
    assert formulas(paragraph) == ["a1∗b2∗c3[x](y)", "`q`"]
    assert not [run for run in paragraph.runs if run.italic or run.style.name == "Gap"]


def test_a_formula_alone_on_its_paragraph_is_displayed() -> None:
    display = paragraph_of(r"$$\sum_{i=1}^{n} i = \frac{n(n+1)}{2}$$")
    inline = paragraph_of(r"Tổng $$x^2$$ đây")

    assert [child.tag for child in display._p if child.tag != qn("w:pPr")] == [qn("m:oMathPara")]
    assert formulas(display) == ["i=1ni=n(n+1)2"]
    assert not list(inline._p.iter(qn("m:oMathPara"))) and formulas(inline) == ["x2"]


def test_a_document_type_writes_its_own_notations() -> None:
    seen: list[tuple[str, Look]] = []

    def cite(paragraph: Paragraph, match: re.Match[str], look: Look) -> None:
        seen.append((match.group(1), look))
        add_text(paragraph, "[7]", bold=look.bold or None)

    def refer(paragraph: Paragraph, match: re.Match[str], look: Look) -> None:
        seen.append((match.group(1), look))
        field(paragraph, f"REF {match.group(1)} \\h", "Bảng 2.1")

    writer = InlineWriter(
        [
            TextPattern("[", re.compile(r"\[@([A-Za-z0-9_-]{1,40})\]"), cite),
            TextPattern("[", re.compile(r"\[#([A-Za-z0-9_-]{1,40})\]"), refer),
        ]
    )
    paragraph = paragraph_of(
        r"Theo **Codd [@codd_1970]**, xem [#dang-chuan]; `[@code]` và $[@math]$ và [@không hợp lệ] [CẦN BỔ SUNG: x].",
        writer,
    )

    assert seen == [("codd_1970", Look(bold=True)), ("dang-chuan", Look())]
    assert paragraph.text == "Theo Codd [7], xem Bảng 2.1; [@code] và  và [@không hợp lệ] [CẦN BỔ SUNG: x]."
    assert [node.text for node in paragraph._p.iter(qn("w:instrText"))] == [" REF dang-chuan \\h "]
    assert formulas(paragraph) == ["[@math]"]
    assert [run.text for run in paragraph.runs if run.style.name == "Gap"] == ["[CẦN BỔ SUNG: x]"]
    assert next(run for run in paragraph.runs if run.text == "[7]").bold is True


def test_hostile_inline_text_is_text() -> None:
    paragraph = paragraph_of(HOSTILE)

    assert "DDEAUTO" in paragraph.text and "<b>" in paragraph.text
    assert not list(paragraph._p.iter(qn("w:instrText"), qn("w:fldChar")))
    assert shown(paragraph._p).count("DDEAUTO") == 1


# -- The plain document -------------------------------------------------------------------------

DRAFT = """# Kế hoạch ôn tập

Đoạn mở đầu có **chữ đậm** và công thức $E = mc^2$.

## Mục tiêu

1. Nắm vững đạo hàm.
2. Giải phương trình:
   - Trường hợp $\\Delta > 0$.
   - Trường hợp $\\Delta = 0$.

   Đoạn nối tiếp của mục hai.
3. Ôn hóa học.

Ngắt danh sách.

5. Đếm từ năm.

- Gạch đầu dòng

### Lịch

| Tuần | Nội dung | Giờ |
|:-----|:--------:|----:|
| 1 | Giới hạn $\\lim_{x \\to 0} x$ | 6 |
| 2 | **Đạo hàm** | 8 |

#### Mã

```python
def f(x):

\treturn x  # $not math$ **not bold**
```

> Học, học nữa, *học mãi*.

---

Hết.
"""


def test_blocks_take_the_styles_of_the_look() -> None:
    document = opened(markdown_docx("Kế hoạch", DRAFT))

    assert styles(document) == [
        "Heading 1", "Body Text", "Heading 2",
        "List Number", "List Number", "List Bullet", "List Bullet", "List Number", "List Number",
        "Body Text", "List Number", "List Bullet",
        "Heading 3", "Heading 3", "Code", "Code", "Code", "Quote", "Body Text",
    ]  # fmt: skip
    assert texts(document, "Heading 1") == ["Kế hoạch ôn tập"]  # the text has its own title: none is added
    assert texts(document, "Heading 3") == ["Lịch", "Mã"]  # deeper headings take the last level
    assert texts(document, "Quote") == ["Học, học nữa, học mãi."]
    assert texts(document)[-1] == "Hết."  # the rule before it is not written
    assert document.core_properties.title == "Kế hoạch"


def test_the_title_heads_the_document_only_when_the_text_has_none() -> None:
    untitled = opened(markdown_docx("Bản nháp", "Đoạn đầu.\n\n## Mục\n"))
    lower_heading = opened(markdown_docx("Bản nháp", "## Mục\n\nĐoạn.\n"))
    empty = opened(markdown_docx("Bản nháp", ""))

    assert styles(untitled) == ["Title", "Body Text", "Heading 2"] and texts(untitled)[0] == "Bản nháp"
    assert styles(lower_heading)[0] == "Title"
    assert styles(empty) == ["Title"]
    assert "Title" not in styles(opened(markdown_docx("Bản nháp", "# Của riêng nó\n")))


def test_lists_are_numbered_by_word_and_nest_one_level() -> None:
    document = opened(markdown_docx("t", DRAFT))
    items = [paragraph for paragraph in document.paragraphs if paragraph.style.name.startswith("List")]
    bullets, numbers = list_id(document, "List Bullet"), list_id(document, "List Number")

    first, second, nested_a, nested_b, continued, third, fifth, bullet = items
    assert not re.match(r"^\s*(\d+\.|-|•)", "".join(paragraph.text for paragraph in items))  # no typed markers
    first_list = numbering(first)
    assert first_list is not None and first_list[0] not in (numbers, bullets) and first_list[1] == 0
    assert numbering(second) == numbering(third) == first_list  # one list, counted by Word
    assert numbering(nested_a) == numbering(nested_b) == (bullets, 1)
    assert round(nested_a.paragraph_format.left_indent.cm, 1) == 2.1
    assert numbering(continued) == (0, 0) and continued.text == "Đoạn nối tiếp của mục hai."
    assert continued.paragraph_format.first_line_indent == 0
    fifth_list = numbering(fifth)
    assert fifth_list is not None and fifth_list[0] != first_list[0]  # a new list starts again
    root = document.part.numbering_part.element
    starts = {
        int(node.get(qn("w:numId"))): node.find(f"{qn('w:lvlOverride')}/{qn('w:startOverride')}").get(qn("w:val"))
        for node in root.findall(qn("w:num"))
        if node.find(qn("w:lvlOverride")) is not None
    }
    assert starts[first_list[0]] == "1" and starts[fifth_list[0]] == "5"
    assert numbering(bullet) == (bullets, 0)


def test_a_markdown_table_is_a_word_table_with_its_alignment_and_inline_text() -> None:
    document = opened(markdown_docx("t", DRAFT))
    table = document.tables[0]

    assert [[cell.text for cell in row.cells] for row in table.rows] == [
        ["Tuần", "Nội dung", "Giờ"], ["1", "Giới hạn ", "6"], ["2", "Đạo hàm", "8"],
    ]  # fmt: skip
    assert table.rows[0]._tr.trPr.find(qn("w:tblHeader")) is not None
    assert formulas(table.cell(1, 1).paragraphs[0]) == ["limx→0x"]
    assert table.cell(2, 1).paragraphs[0].runs[0].bold is True
    alignments = [cell.paragraphs[0].alignment for cell in table.rows[1].cells]
    assert alignments == [WD_ALIGN_PARAGRAPH.LEFT, WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.RIGHT]
    widths = [cell.width.cm for cell in table.rows[0].cells]
    assert round(sum(widths), 1) == 16.0 and widths[1] == max(widths)
    after = [p for p in document.paragraphs if p.text == "Mã"][0]
    assert after.paragraph_format.space_before == Pt(8)  # room under the table


def test_code_is_kept_as_written_one_paragraph_a_line() -> None:
    document = opened(markdown_docx("t", DRAFT))
    code = [paragraph for paragraph in document.paragraphs if paragraph.style.name == "Code"]

    assert [paragraph.text for paragraph in code] == ["def f(x):", "", "\treturn x  # $not math$ **not bold**"]
    assert not any(run.bold for paragraph in code for run in paragraph.runs)
    assert not any(formulas(paragraph) for paragraph in code)
    shade = document.styles["Code"].element.pPr.find(qn("w:shd"))
    assert shade is not None and shade.get(qn("w:fill")) == "F2F2F2"


def test_no_dollar_is_left_where_a_formula_was_and_links_print_as_labels() -> None:
    text = "Xem [Sổ tay, tr. 3](/doc/abc?rev=1) về $a^2 + b^2 = c^2$.\n\n- Mục [hai](/doc/def) có $x_1$\n"
    document = opened(markdown_docx("t", text))

    assert texts(document)[1:] == ["Xem Sổ tay, tr. 3 về .", "Mục hai có "]
    assert "$" not in full_text(document) and "/doc/" not in document.element.xml
    assert [formulas(paragraph) for paragraph in document.paragraphs[1:]] == [["a2+b2=c2"], ["x1"]]


def test_the_page_number_is_a_field_in_the_footer() -> None:
    document = opened(markdown_docx("t", "x"))
    footer = document.sections[0].footer.paragraphs[0]

    assert [node.text for node in footer._p.iter(qn("w:instrText"))] == [" PAGE "]
    assert footer.style.name == "Footer" and footer.alignment == WD_ALIGN_PARAGRAPH.CENTER


def test_hostile_markdown_and_title_stay_text() -> None:
    text = f"# {HOSTILE}\n\n{HOSTILE}\n\n- {HOSTILE}\n\n| {HOSTILE.replace('|', '')} | b |\n|---|---|\n| c | d |\n\n```\n{HOSTILE}\n```\n"
    document = opened(markdown_docx(HOSTILE, text))

    assert not list(document.element.body.iter(qn("w:instrText"), qn("w:fldChar")))
    assert full_text(document).count("DDEAUTO") == 5
    # Markdown reads a NUL as the replacement character; the vertical tab cannot be stored at all.
    assert texts(document, "Code") == [HOSTILE.replace("\x00", "\ufffd").replace("\x0b", "")]
    assert "DDEAUTO" in document.core_properties.title


def test_markdown_can_be_written_into_a_document_another_renderer_owns() -> None:
    document = new_document()
    style(document, PageLook(), "Chapter", bold=True)
    document.add_paragraph("Chương 1", style="Chapter")
    write_markdown(document, "# Mục\n\nNội dung $x$.\n\n## Con\n", InlineWriter(), headings=("Heading 2", "Heading 3"))
    document = roundtrip(document)

    assert styles(document) == ["Chapter", "Heading 2", "Body Text", "Heading 3"]
    assert formulas(document.paragraphs[2]) == ["x"]


# -- The quiz paper -----------------------------------------------------------------------------

VIETNAMESE_QUIZ = [
    question("Thủ đô của Việt Nam là gì?", options=("Huế", "Hà Nội", "Đà Nẵng", "Cần Thơ"), explanation="Hà Nội là thủ đô."),
    question(r"Nghiệm của $x^2 = 4$ là?", topic="Đại số", options=("$x = \\pm 2$", "$x = 2$", "$x = 4$", "$x = 0$"), answer=0,
             explanation=r"Vì $(\pm 2)^2 = 4$.", source=None),
    question(r"Tính $\int_0^1 x\,dx$.", topic="Đại số", options=("$1$", "$\\frac{1}{2}$", "$2$", "$0$"), explanation="Bằng **một nửa**."),
    question("H₂O là gì?", topic="Hóa học", options=("Nước", "Muối", "Đường", "Axit"), answer=0, explanation="Nước."),
]  # fmt: skip


def test_the_paper_has_a_title_a_line_to_fill_in_and_the_number_of_questions() -> None:
    document = opened(quiz_docx("Đề kiểm tra 15 phút", VIETNAMESE_QUIZ))

    assert styles(document)[:3] == ["Title", "Quiz Info", "Quiz Info"]
    assert texts(document)[0] == "Đề kiểm tra 15 phút"
    assert texts(document)[1] == "Họ và tên: \t Lớp: \t Ngày: \t"
    assert texts(document)[2] == "Số câu hỏi: 4"
    stops = document.styles["Quiz Info"].paragraph_format.tab_stops
    assert len(list(stops)) == 3 and all(stop.leader is not None for stop in stops)
    assert round(list(stops)[-1].position.cm, 1) == 16.0  # the dotted line runs to the right margin
    assert document.core_properties.title == "Đề kiểm tra 15 phút"


def test_questions_are_numbered_across_parts_named_by_their_topics() -> None:
    document = opened(quiz_docx("Đề", VIETNAMESE_QUIZ))
    key_at = styles(document).index("Heading 1")
    paper = document.paragraphs[:key_at]

    assert [p.text for p in paper if p.style.name == "Heading 2"] == ["Phần I. Đại số", "Phần II. Hóa học"]
    stems = [p.text for p in paper if p.style.name == "Quiz Question"]
    assert stems == ["Câu 1. Thủ đô của Việt Nam là gì?", "Câu 2. Nghiệm của  là?", "Câu 3. Tính .", "Câu 4. H₂O là gì?"]
    order = [p.style.name for p in paper[3:]]
    assert order == [
        *["Quiz Question", *["Quiz Option"] * 4],  # questions without a topic open the paper, unheaded
        "Heading 2", *["Quiz Question", *["Quiz Option"] * 4] * 2,
        "Heading 2", *["Quiz Question", *["Quiz Option"] * 4],
    ]  # fmt: skip
    assert next(p for p in paper if p.style.name == "Quiz Question").runs[0].bold is True


def test_options_are_an_indented_list_kept_with_their_question() -> None:
    document = opened(quiz_docx("Đề", VIETNAMESE_QUIZ))
    options = [p for p in document.paragraphs if p.style.name == "Quiz Option"]

    assert [p.text for p in options[:4]] == ["A.\tHuế", "B.\tHà Nội", "C.\tĐà Nẵng", "D.\tCần Thơ"]
    assert [p.paragraph_format.keep_with_next for p in options[:4]] == [True, True, True, False]
    stem, option = document.styles["Quiz Question"].paragraph_format, document.styles["Quiz Option"].paragraph_format
    assert stem.keep_with_next is True and stem.keep_together is True and option.keep_together is True
    assert option.left_indent > Cm(1) and option.first_line_indent < 0
    assert formulas(options[4]) == ["x=±2"] and options[4].text == "A.\t"
    assert formulas(options[9]) == ["12"]


def test_the_answer_key_starts_a_new_page_with_a_grid_then_the_explanations() -> None:
    document = opened(quiz_docx("Đề", VIETNAMESE_QUIZ))
    headings = [(p.style.name, p.text, p.paragraph_format.page_break_before) for p in document.paragraphs if p.style.name.startswith("Heading")]

    assert headings[-2:] == [("Heading 1", "Đáp án", True), ("Heading 2", "Lời giải", None)]
    assert [flag for _, _, flag in headings[:-2]] == [None, None]  # nothing else breaks a page
    grid = document.tables[0]
    assert [[cell.text for cell in row.cells] for row in grid.rows] == [["Câu", "1", "2", "3", "4"], ["Đáp án", "B", "A", "B", "A"]]
    assert grid.cell(0, 1).paragraphs[0].style.name == "Table Heading"
    assert grid.cell(1, 1).paragraphs[0].alignment == WD_ALIGN_PARAGRAPH.CENTER
    body = document.element.body
    order = [child for child in body if child.tag in (qn("w:p"), qn("w:tbl"))]
    key = next(p._p for p in document.paragraphs if p.text == "Đáp án")
    assert order.index(grid._tbl) == order.index(key) + 1  # the grid sits right under the heading


def test_each_explanation_names_its_answer_and_its_source_by_label() -> None:
    document = opened(quiz_docx("Đề", VIETNAMESE_QUIZ))
    explanations = [p for p in document.paragraphs if p.style.name == "Quiz Explanation"]

    assert [p.text for p in explanations] == [
        "Câu 1. B — Hà Nội là thủ đô.", "Câu 2. A — Vì .", "Câu 3. B — Bằng một nửa.", "Câu 4. A — Nước.",
    ]  # fmt: skip
    assert formulas(explanations[1]) == ["(±2)2=4"]
    assert explanations[0].runs[0].bold is True and explanations[0].runs[0].text == "Câu 1. B"
    assert next(run for run in explanations[2].runs if run.text == "một nửa").bold is True
    assert texts(document, "Quiz Source") == [
        "Nguồn: Giáo trình [Toán], tr. 14", "Nguồn: Kiến thức chung",
        "Nguồn: Giáo trình [Toán], tr. 14", "Nguồn: Giáo trình [Toán], tr. 14",
    ]  # fmt: skip
    assert document.styles["Quiz Explanation"].paragraph_format.keep_with_next is True
    assert "/doc/" not in document.element.xml and "$" not in full_text(document)


def test_an_english_quiz_has_english_labels() -> None:
    questions = [
        question("Which class do staff book?", topic="Flights", options=("Economy", "Business", "First", "None"), answer=0, source=None),
        question("What is the café limit?", topic="Hotels"),  # an accent alone is not Vietnamese
    ]
    document = opened(quiz_docx("Travel quiz", questions))
    everything = full_text(document)

    assert quiz_language(questions) == "en" and quiz_language(VIETNAMESE_QUIZ) == "vi"
    assert texts(document)[1:3] == ["Name: \t Class: \t Date: \t", "Questions: 2"]
    assert texts(document, "Heading 2") == ["Part I. Flights", "Part II. Hotels", "Explanations"]
    assert texts(document, "Heading 1") == ["Answer key"]
    assert texts(document, "Quiz Question")[0] == "Question 1. Which class do staff book?"
    assert texts(document, "Quiz Source") == ["Source: General knowledge", "Source: Giáo trình [Toán], tr. 14"]
    assert [cell.text for cell in document.tables[0].columns[0].cells] == ["Question", "Answer"]
    assert not any(label in everything for label in ("Câu", "Đáp án", "Lời giải", "Nguồn", "Phần"))
    assert set(LABELS) == {"vi", "en"}
    assert {field_name for labels in LABELS.values() for field_name, text in vars_of(labels).items() if not text} == set()


def vars_of(labels: Any) -> dict[str, str]:
    return {name: getattr(labels, name) for name in labels.__slots__}


def test_a_long_quiz_wraps_its_grid_ten_to_a_row() -> None:
    questions = [question(f"Câu hỏi {n}?", answer=n % 4) for n in range(1, 24)]
    grid = opened(quiz_docx("Đề", questions)).tables[0]

    rows = [[cell.text for cell in row.cells] for row in grid.rows]
    assert len(rows) == 6 and rows[0] == ["Câu", *map(str, range(1, 11))]
    assert rows[4] == ["Câu", "21", "22", "23", *[""] * 7] and rows[5][:4] == ["Đáp án", "B", "C", "D"]
    assert all(row._tr.trPr.find(qn("w:cantSplit")) is not None for row in grid.rows)
    assert round(sum(cell.width.cm for cell in grid.rows[0].cells), 1) == 16.0


def test_a_topic_that_returns_and_an_unheaded_group_after_a_part() -> None:
    questions = [question("a?", topic="Một"), question("b?", topic=""), question("c?", topic="Một")]
    document = opened(quiz_docx("Đề", questions))

    assert texts(document, "Heading 2")[:3] == ["Phần I. Một", "Phần II", "Phần III. Một"]
    assert [text[:6] for text in texts(document, "Quiz Question")] == ["Câu 1.", "Câu 2.", "Câu 3."]  # stored order


def test_hostile_text_in_every_field_of_a_quiz_stays_text() -> None:
    hostile = question(
        HOSTILE, topic=HOSTILE, options=(HOSTILE, f"b {HOSTILE}", f"c {HOSTILE}", f"d {HOSTILE}"),
        explanation=HOSTILE, source=QuizSource(label=HOSTILE, href="/doc/x"),
    )  # fmt: skip
    document = opened(quiz_docx(HOSTILE, [hostile]))

    fields = list(document.element.body.iter(qn("w:instrText"), qn("w:fldChar")))
    assert not fields  # the only field of the file is the page number in the footer
    assert full_text(document).count("DDEAUTO") == 9  # title, topic, question, four options, explanation, source
    assert texts(document, "Quiz Source") == [f"Nguồn: {HOSTILE_SHOWN}"] or texts(document, "Quiz Source") == [f"Source: {HOSTILE_SHOWN}"]


def test_a_stored_quiz_round_trips_into_the_paper() -> None:
    from bomesh.services.artifacts.quiz import read_quiz

    stored = read_quiz(render_quiz(VIETNAMESE_QUIZ))
    assert stored is not None
    document = opened(quiz_docx("Đề", stored))

    assert texts(document, "Quiz Source")[0] == "Nguồn: Giáo trình [Toán], tr. 14"  # the label, unescaped
    assert len(texts(document, "Quiz Question")) == 4


# -- PDF ----------------------------------------------------------------------------------------


def converter(fake: FakeGotenberg) -> GotenbergClient:
    return GotenbergClient("http://gotenberg.test", transport=fake.transport)


def temporary_files() -> set[Path]:
    import tempfile

    return set(Path(tempfile.gettempdir()).glob("bomesh-export-*"))


@pytest.mark.asyncio
async def test_a_word_file_is_converted_by_the_converter_and_its_temporary_file_removed() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    before = temporary_files()
    data = markdown_docx("t", "x")

    pdf = await docx_to_pdf(client, data)

    assert pdf.startswith(b"%PDF")
    assert fake.conversions == [(LIBREOFFICE_ROUTE, "document.docx", data)]
    assert temporary_files() == before
    await client.aclose()


@pytest.mark.asyncio
async def test_a_converter_that_does_not_answer_is_unavailable() -> None:
    fake = FakeGotenberg()
    fake.unreachable = True
    client = converter(fake)
    before = temporary_files()

    with pytest.raises(Unavailable) as failed:
        await docx_to_pdf(client, b"PK docx")

    assert failed.value.message == CONVERTER_UNAVAILABLE == "The document converter is not available; try again later."
    assert temporary_files() == before
    fake.unreachable, fake.statuses = False, [503]
    with pytest.raises(Unavailable):
        await docx_to_pdf(client, b"PK docx")
    await client.aclose()


@pytest.mark.asyncio
async def test_a_file_the_converter_refuses_is_a_failed_precondition() -> None:
    fake = FakeGotenberg()
    fake.statuses = [400]
    client = converter(fake)
    before = temporary_files()

    with pytest.raises(FailedPrecondition) as failed:
        await docx_to_pdf(client, b"PK docx")

    assert failed.value.message == CONVERSION_FAILED and "PDF" in failed.value.message
    assert temporary_files() == before
    await client.aclose()


# -- Dispatch -----------------------------------------------------------------------------------


def review_record() -> EvidenceReviewRecord:
    return EvidenceReviewRecord(
        options=(ReviewEntry(key="plan-a", display_name="Phương án A"),),
        criteria=(ReviewEntry(key="cost", display_name="Chi phí"),),
        cells=(
            CellRecord(
                option="plan-a", criterion="cost", state="SUPPORTED", summary="Rẻ hơn 20%.", available=True,
                citations=(
                    CitationRecord(available=True, item="workspaces/w/items/i", display_name="Báo giá", highlights=(Highlight(page=3),)),
                ),
            ),
        ),  # fmt: skip
        synthesis="Chọn phương án A.",
        synthesis_available=True,
    )


@pytest.mark.asyncio
async def test_a_quiz_exports_as_a_paper_and_any_other_text_as_a_plain_document() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    canonical = render_quiz(VIETNAMESE_QUIZ)

    quiz = opened(await render(ExportSource("Đề", "text/markdown", "quiz", text=canonical), rendering.DOCX, converter=client))
    rewritten = opened(await render(ExportSource("Đề", "text/markdown", "quiz", text="Ghi chú của giáo viên."), rendering.DOCX, converter=client))
    guide = opened(await render(ExportSource("Đề", "text/markdown", "study_guide", text=canonical), rendering.DOCX, converter=client))

    assert "Quiz Question" in styles(quiz) and texts(quiz, "Heading 1") == ["Đáp án"]
    assert styles(rewritten) == ["Title", "Body Text"]  # a quiz a person rewrote is an ordinary text
    assert "Quiz Question" not in styles(guide) and "Heading 2" in styles(guide)  # only a QUIZ is a paper
    assert fake.conversions == []  # Word needs no converter
    await client.aclose()


@pytest.mark.asyncio
async def test_the_pdf_is_the_word_file_converted() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    source = ExportSource("Đề", "text/markdown", "quiz", text=render_quiz(VIETNAMESE_QUIZ))

    pdf = await render(source, rendering.PDF, converter=client)

    assert pdf.startswith(b"%PDF")
    (route, name, uploaded), = fake.conversions
    assert (route, name) == (LIBREOFFICE_ROUTE, "document.docx")
    assert texts(opened(uploaded), "Heading 1") == ["Đáp án"]
    fake.unreachable = True
    with pytest.raises(Unavailable):
        await render(source, rendering.PDF, converter=client)
    await client.aclose()


@pytest.mark.asyncio
async def test_an_evidence_review_exports_as_a_document_and_as_csv() -> None:
    fake = FakeGotenberg()
    client = converter(fake)
    source = ExportSource("So sánh", "application/json", "evidence_review", review=review_record())

    document = opened(await render(source, rendering.DOCX, converter=client))
    markdown = await render(source, rendering.MARKDOWN, converter=client)
    csv = await render(source, rendering.CSV, converter=client)

    assert styles(document) == ["Heading 1", "Heading 2", "List Bullet", "Heading 2", "Body Text"]
    assert texts(document) == ["So sánh", "Phương án A", "Chi phí: SUPPORTED — Rẻ hơn 20%. (Báo giá, p. 3)", "Synthesis", "Chọn phương án A."]
    assert document.paragraphs[2].runs[0].bold is True
    assert markdown.decode().startswith("# So sánh\n\n## Phương án A\n")
    assert csv.decode().splitlines()[1] == "plan-a,cost,SUPPORTED,Rẻ hơn 20%.,workspaces/w/items/i"
    await client.aclose()


@pytest.mark.asyncio
async def test_markdown_csv_and_stored_bytes_pass_as_they_are() -> None:
    client = converter(FakeGotenberg())
    text = ExportSource("t", "text/markdown", "draft", text="# T\n\n$x$ [a](/doc/b)\n")
    table = ExportSource("t", "text/csv", "file", text="a,b\n1,2\n")
    picture = ExportSource("t", "image/png", "file", data=b"\x89PNG")

    assert await render(text, rendering.MARKDOWN, converter=client) == b"# T\n\n$x$ [a](/doc/b)\n"
    assert await render(table, rendering.CSV, converter=client) == b"a,b\n1,2\n"
    assert await render(picture, "image/png", converter=client) == b"\x89PNG"
    for source, target in ((text, rendering.CSV), (picture, rendering.PDF), (text, "image/png")):
        with pytest.raises(InvalidArgument):
            await render(source, target, converter=client)
    await client.aclose()


def test_the_old_plain_text_pdf_writer_is_gone() -> None:
    assert not {"_pdf", "_docx", "_page_stream", "_pdf_string"} & set(vars(rendering))
    assert set(rendering.__all__) >= {"CSV", "DOCX", "MARKDOWN", "PDF", "ExportSource", "export_file_name", "render", "review_markdown"}
    assert base.MONOSPACE == "Courier New"
