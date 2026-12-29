"""The text of a suggested edit, cleaned while it streams: markers, marks, blocks (pure)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from bomesh.services.artifacts.answers import scripts
from bomesh.services.artifacts.report import parse
from bomesh.services.artifacts.suggestion_text import (
    Headings,
    SuggestionText,
    aliases_of,
    names_in,
    with_aliases,
    with_citations_only,
    with_cited_captions,
    with_known_names,
    with_tables_pointed_to,
)

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures" / "report"
KEYS = {1: "giao-trinh", 2: "giao-trinh", 3: "slide"}
NATIVE = "\ue200cite\ue202p3\ue201"


def answered(raw: str, *, size: int = 1, **fields: Any) -> tuple[str, list[str], SuggestionText]:
    """The answer ``raw`` streamed in deltas of ``size`` characters: its text and the deltas sent."""
    settings: dict[str, Any] = {
        "cite": KEYS.get,
        "kept": "",
        "names": (),
        "gap_word": "CẦN BỔ SUNG",
        "known": frozenset(),
        "inline": False,
        "headings": Headings(),
        **fields,
    }
    answer = SuggestionText(**settings)
    sent = [answer.push(raw[at : at + size]) for at in range(0, len(raw), size)]
    sent.append(answer.finish())
    assert "".join(sent) == answer.text
    return answer.text, [text for text in sent if text], answer


CASES: list[tuple[str, str]] = [
    # A marker becomes its document's citation, before the period, once per document in a row.
    ("Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [p3].", "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@slide]."),
    ("Bắc cầu.[p3] Tiếp theo.", "Bắc cầu [@slide]. Tiếp theo."),
    ("Bắc cầu. [p3] Tiếp theo.", "Bắc cầu [@slide]. Tiếp theo."),
    ("Bắc cầu [p1][p2].", "Bắc cầu [@giao-trinh]."),
    ("Bắc cầu [p1], [p2], và", "Bắc cầu [@giao-trinh], và"),
    ("Bắc cầu [p1, p3].", "Bắc cầu [@giao-trinh], [@slide]."),
    ("Bắc cầu [[p1]] [@p3].", "Bắc cầu [@giao-trinh], [@slide]."),
    ("Bắc cầu [p1]. Sau đó [p1].", "Bắc cầu [@giao-trinh]. Sau đó [@giao-trinh]."),
    ("- Một [p3]\n- Hai", "- Một [@slide]\n- Hai"),
    # What the model made up is dropped, the blanks around it closed.
    ("Bắc cầu [p9].", "Bắc cầu."),
    ("Bắc cầu [@bia-dat] và [3] đúng [4, 5].", "Bắc cầu và đúng."),
    ("Theo [Wikipedia](https://vi.wikipedia.org/wiki/FD), đúng.", "Theo Wikipedia, đúng."),
    ("Xem https://example.com/a?b=1. Hết.", "Xem. Hết."),
    ("Xem <https://example.com> rồi /doc/0b6f nhé.", "Xem rồi nhé."),
    # A provider's own marks: read when they name a passage, never shown.
    (f"Bắc cầu {NATIVE}.", "Bắc cầu [@slide]."),
    ("Bắc cầu \ue200cite\ue202turn0search1\ue201.", "Bắc cầu."),
    ("Bắc cầu【3†source】.", "Bắc cầu."),
    # Brackets, money, intervals, formulas and code are what they are.
    ("Khoảng [0, 1] và [a, b).", "Khoảng [0, 1] và [a, b)."),
    ("Giá $5 và $6 thôi.", "Giá $5 và $6 thôi."),
    ("Bao đóng $X_{[p1]}^+$ và `[p1]`.", "Bao đóng $X_{[p1]}^+$ và `[p1]`."),
    (r"Bao đóng \(X^+\) đúng.", "Bao đóng $X^+$ đúng."),
    ("Số 3.14, v.v... Hết!", "Số 3.14, v.v... Hết!"),
    # A gap carries the document's word.
    ("Đo được [TO ADD: số liệu đo] ms.", "Đo được [CẦN BỔ SUNG: số liệu đo] ms."),
    # Letters of a writing system nothing here uses are a slip.
    ("Kết quả เสđúng.", "Kết quả đúng."),
    # The whole answer in a fence counts as its content; a code block stays.
    ("```markdown\nMột đoạn.\n```", "Một đoạn."),
    ("Mã:\n\n```sql\nSELECT [p1];\n\n\nx\n```\n\nHết.", "Mã:\n\n```sql\nSELECT [p1];\n\n\nx\n```\n\nHết."),
    ("  Một.\n\n\n\nHai.  \n", "Một.\n\nHai."),
]


@pytest.mark.parametrize("size", [1, 3, 1000])
@pytest.mark.parametrize(("raw", "text"), CASES)
def test_the_stream_becomes_the_documents_own_text_however_it_is_split(raw: str, text: str, size: int) -> None:
    assert answered(raw, size=size)[0] == text


def test_a_mark_is_never_split_across_deltas() -> None:
    raw = "Một câu dài [p1], [p3]. Rồi [CẦN BỔ SUNG: số bản ghi] và $a + b$ xong."

    _, sent, _ = answered(raw)

    for mark in ("[@giao-trinh]", "[@slide]", "[CẦN BỔ SUNG: số bản ghi]", "$a + b$"):
        assert any(mark in delta for delta in sent), mark
    # Everything else goes out as it comes.
    assert sent[0] == "M" and len(sent) > 20


def test_what_the_edited_text_has_may_stay() -> None:
    kept = "Theo [trang chủ](https://bomesh.app) [@cu] ở [3] và https://a.vn/x, xem [#hinh-1].\n\n![Sơ đồ {#so-do}](/doc/0b6f)"

    assert answered(kept, kept=kept, names={"hinh-1"})[0] == kept
    # Its citation written beside the marker of the same document stays single.
    assert answered("Đúng [@slide] [p3].", kept="[@slide]")[0] == "Đúng [@slide]."


def test_a_document_without_references_takes_no_citation() -> None:
    assert answered("Đúng [p1]. Hết [p2].", cite=lambda _: None)[0] == "Đúng. Hết."


def test_an_inline_answer_stays_inside_its_paragraph() -> None:
    text, _, _ = answered("## Mục\n\n- phụ thuộc hàm\n- bắc cầu [p3]", inline=True)

    assert text == "Mục phụ thuộc hàm bắc cầu [@slide]"
    assert answered("xem [#bang-moi] nhé", inline=True)[0] == "xem nhé"
    assert answered("![Sơ đồ](https://x.vn/a.png) này", inline=True)[0] == "Sơ đồ này"


@pytest.mark.parametrize(
    ("rules", "raw", "text"),
    [
        (Headings(), "# Chương\n\nNội dung.", "Nội dung."),
        (Headings(top=2), "# Mục\n\nMột.\n\n## Con\n\nHai.", "## Mục\n\nMột.\n\n### Con\n\nHai."),
        (Headings(top=2, section="Dạng chuẩn"), "## 1.2. Dạng chuẩn\n\nMột.\n\n### 1.2.1 Con\n\nHai.", "Một.\n\n### Con\n\nHai."),
        (Headings(top=2, computed=False, deepest=6), "## 1.2. Mục\n\nMột.", "## 1.2. Mục\n\nMột."),
    ],
)
def test_headings_stand_where_the_passage_allows(rules: Headings, raw: str, text: str) -> None:
    assert answered(raw, headings=rules)[0] == text


def test_a_heading_the_passage_has_is_not_reworded() -> None:
    kept = "## 5 nguyên tắc {-}\n\nMột."

    assert answered(kept, kept=kept, headings=Headings(top=2))[0] == kept


def test_a_new_table_gets_a_free_name_and_no_cross_reference_points_to_nothing() -> None:
    table = "| A | B |\n|---|---|\n| 1 | 2 |"
    text = f"Xem [#bang-1] và [#khong-co].\n\nBảng: So sánh {{#bang-1}}\n\n{table}\n\nBảng: Khác\n\n{table}"

    named = with_known_names(text, {"bang-1"}, own=())

    assert named == (
        f"Xem [#so-sanh] và.\n\nBảng: So sánh {{#so-sanh}}\n\n{table}\n\nBảng: Khác {{#khac}}\n\n{table}"
    )
    # The passage's own table keeps its name.
    assert with_known_names(text, {"bang-1"}, own={"bang-1"}).startswith("Xem [#bang-1] và.")
    assert names_in(named) == {"so-sanh", "khac"}


def test_asking_for_sources_changes_no_word() -> None:
    original = "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu. Nó được dùng phổ biến [@slide]."
    answer = answered("Dạng chuẩn 3 loại bỏ các phụ thuộc bắc cầu [p1]. Nó dùng phổ biến [@slide] [p3].", kept=original)[2]

    text = with_citations_only(original, answer.text, answer.citations)

    assert text == "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@giao-trinh]. Nó được dùng phổ biến [@slide]."


def test_a_citation_is_read_by_the_alias_the_model_was_shown() -> None:
    kept = "Đúng [@giao-trinh-dai], [@slide]."
    aliases = aliases_of(kept, "Trước [@truoc].")

    assert with_aliases(aliases, kept) == "Đúng [@c1], [@c2]."
    assert answered("Đúng [@c1], [@c2]. Rồi [c1].", kept=kept, aliases=aliases)[0] == "Đúng [@giao-trinh-dai], [@slide]. Rồi [@giao-trinh-dai]."
    # One of the text around the passage is not the passage's: dropped, with what separated it.
    assert answered("Đúng [@c3], [@c2]. Hết [@c3], [@c3].", kept=kept, aliases=aliases)[0] == "Đúng [@slide]. Hết."
    assert answered("Đúng [@c3], và.", kept=kept, aliases=aliases)[0] == "Đúng, và."


def test_letters_stuck_to_the_last_marker_are_a_slip() -> None:
    assert answered("ràng buộc [p3]cuntegn")[0] == "ràng buộc [@slide]"
    assert answered("ràng buộc [p3]】【。")[0] == "ràng buộc [@slide]"
    assert answered("ràng buộc [p3]và khóa.")[0] == "ràng buộc [@slide] và khóa."


def test_a_table_cites_its_one_document_in_the_caption() -> None:
    rows = "| A | B |\n|---|---|\n| 1 [@slide] | 2 [@slide] |"

    assert with_cited_captions(f"Bảng: So sánh {{#so-sanh}}\n\n{rows}\n\nHết [@slide].", kept="") == (
        "Bảng: So sánh [@slide] {#so-sanh}\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nHết [@slide]."
    )
    several = f"Bảng: Các công trình\n\n{rows.replace('2 [@slide]', '2 [@khac]')}"
    assert with_cited_captions(several, kept="") == several
    assert with_cited_captions(f"Bảng: Cũ\n\n{rows}", kept=f"Bảng: Cũ\n\n{rows}") == f"Bảng: Cũ\n\n{rows}"


def test_the_paragraph_before_a_new_table_names_it() -> None:
    table = "Bảng: So sánh {#so-sanh}\n\n| A | B |\n|---|---|\n| 1 | 2 |"

    assert with_tables_pointed_to(f"Hai giao thức khác nhau [@slide].\n\n{table}", own=()).startswith(
        "Hai giao thức khác nhau ([#so-sanh]) [@slide].\n\nBảng"
    )
    pointed = f"Xem [#so-sanh]:\n\n{table}"
    assert with_tables_pointed_to(pointed, own=()) == pointed
    assert with_tables_pointed_to(f"Một.\n\n{table}", own={"so-sanh"}) == f"Một.\n\n{table}"
    assert with_tables_pointed_to(table, own=()) == table


@pytest.mark.parametrize("name", ["english", "standard", "thesis-gaps"])
@pytest.mark.parametrize("size", [1, 7])
def test_a_text_copied_back_is_returned_letter_for_letter(name: str, size: int) -> None:
    body = parse((FIXTURES / f"{name}.md").read_text(encoding="utf-8")).body.strip()

    copied, _, _ = answered(
        body, size=size, kept=body, names=names_in(body), known=scripts(body), headings=Headings(top=1)
    )

    assert copied == body
