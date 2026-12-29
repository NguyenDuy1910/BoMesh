"""What every assistant-written artifact shares: the request lines and the reading of a model's JSON answer."""

from __future__ import annotations

import json

import pytest

from bomesh.services.artifacts.answers import json_value, restore_latex, scripts, stray_letters, without_stray
from bomesh.services.artifacts.authoring import request_lines

# -- Request lines --------------------------------------------------------------------------------


def test_request_lines_are_read_whatever_their_case_and_the_rest_is_the_persons_own_words() -> None:
    instructions = (
        "Viết báo cáo về chuẩn hóa cơ sở dữ liệu.\n"
        "REPORT: thesis\n"
        "  layout :  {\"size\": 13, \"header\": \"title\"}  \n"
        "Yêu cầu của giảng viên: tối thiểu 30 trang\n"
        "Continue:\n"
        "\n"
        "Nộp trước 20/12."
    )

    found, words = request_lines(instructions, {"report", "layout", "continue"})

    assert found == {"report": "thesis", "layout": '{"size": 13, "header": "title"}', "continue": ""}
    assert words == (
        "Viết báo cáo về chuẩn hóa cơ sở dữ liệu.\n"
        "Yêu cầu của giảng viên: tối thiểu 30 trang\n"
        "\n"
        "Nộp trước 20/12."
    )


def test_the_first_line_of_a_key_wins_and_a_later_one_is_not_the_persons_words() -> None:
    found, words = request_lines("Write: 3\nMake it formal.\nwrite: empty", {"write", "paragraph", "action"})

    assert found == {"write": "3"}
    assert words == "Make it formal."


@pytest.mark.parametrize(
    "line",
    [
        "Note: keep it short",  # a key the writer does not read
        "My report: thesis",  # the key is not the whole start of the line
        "https://example.com/report: x",
        "Report thesis",
        "- Report: thesis",
    ],
)
def test_a_line_that_is_not_a_request_line_stays_in_the_persons_words(line: str) -> None:
    found, words = request_lines(f"Topic.\n{line}", {"report"})

    assert found == {}
    assert words == f"Topic.\n{line}"


def test_no_instructions_ask_for_nothing() -> None:
    assert request_lines(None, {"report"}) == ({}, "")
    assert request_lines("  \n\n", {"report"}) == ({}, "")
    assert request_lines("Report: auto", set()) == ({}, "Report: auto")


# -- A model's JSON answer ------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "value"),
    [
        ('{"a": 1}', {"a": 1}),
        ('Here it is:\n```json\n{"questions": [{"q": "x"}]}\n```\nDone.', {"questions": [{"q": "x"}]}),
        ('[{"q": "x"}, {"q": "y"}]', [{"q": "x"}, {"q": "y"}]),
        ('Sure: [1, 2, 3] as asked', [1, 2, 3]),
        ('{"text": "dòng một\\ndòng \\"hai\\" é \\u00e9 a\\\\b \\/"}', {"text": 'dòng một\ndòng "hai" é é a\\b /'}),
    ],
)
def test_the_json_in_an_answer_is_read_through_fences_and_chatter(text: str, value: object) -> None:
    assert json_value(text) == value


@pytest.mark.parametrize("text", ["", "Sorry, I cannot.", '{"questions": [', "{not json}", "[1, 2"])
def test_an_answer_without_json_reads_as_none(text: str) -> None:
    assert json_value(text) is None


@pytest.mark.parametrize(
    "formula",
    [
        r"$\frac{1}{2}$",
        r"$a \times b$",
        r"$\sqrt{x^2 + 1}$",
        r"$\alpha + \beta \neq \rho$",
        r"$\sqrt{16} \times \frac{3}{4} \leq \pi$",
        r"$A \cup B \subseteq \Omega$",
        r"$x \uparrow$ và $\underline{y}$",
        r"$\left( \frac{a}{b} \right)$",
    ],
)
def test_a_formula_reaches_the_text_whether_its_backslashes_were_doubled_or_not(formula: str) -> None:
    text = f"Tính {formula} với x > 0."
    doubled = json.dumps({"text": text}, ensure_ascii=False)
    single = doubled.replace("\\\\", "\\")
    assert single != doubled

    assert restore_latex(json_value(doubled)["text"]) == text
    assert restore_latex(json_value(single)["text"]) == text


def test_an_answer_that_doubles_some_backslashes_and_not_others_is_still_read() -> None:
    answer = '{"a": "$\\\\sqrt{2}$ và $\\\\frac{1}{2}$", "b": "$\\pi r^2$ và $\\frac{1}{3}$"}'

    value = json_value(answer)

    assert value is not None
    assert {key: restore_latex(text) for key, text in value.items()} == {
        "a": r"$\sqrt{2}$ và $\frac{1}{2}$",
        "b": r"$\pi r^2$ và $\frac{1}{3}$",
    }


def test_text_outside_a_formula_keeps_its_line_breaks_and_tabs() -> None:
    text = "Bước 1:\tcộng\nbước 2: nhân $a \\times b$\nxong"

    assert restore_latex(text) == text
    assert restore_latex("không có công thức\tnào\n") == "không có công thức\tnào\n"


# -- Letters of a writing system nothing uses -----------------------------------------------------


def test_latin_greek_and_what_a_formula_holds_are_no_writing_system_of_their_own() -> None:
    text = "Tần số góc ω = 2πf, tập ℝ, điện trở 5 Ω, chiều dài ℓ, Å, x₁, x², 𝑥 ∈ ℕ — Trường Đại học"

    assert scripts(text) == frozenset()
    assert scripts("") == frozenset()


def test_the_writing_systems_of_a_text_are_named() -> None:
    assert scripts("Xin chào 日本語 и привет", "ภาษาไทย") == {"CJK", "CYRILLIC", "THAI"}


def test_a_slip_into_another_script_is_stray_unless_the_material_uses_that_script() -> None:
    slip = "15 và เส36 tín chỉ"

    assert stray_letters(slip, scripts("Quy chế đào tạo từ xa"))
    assert not stray_letters(slip, scripts("Tài liệu song ngữ: ภาษาไทย"))
    assert not stray_letters("10 và 28 tín chỉ, $\\omega = 2\\pi f$, α + β", frozenset())


def test_stray_letters_are_taken_out_and_everything_else_stays() -> None:
    known = scripts("Giáo trình tiếng Nhật 日本語")

    assert without_stray("15 và เส36 tín chỉ", known) == "15 và 36 tín chỉ"
    assert without_stray("Từ 日本語 nghĩa là tiếng Nhật", known) == "Từ 日本語 nghĩa là tiếng Nhật"
    assert without_stray("Không có gì lạ: ω, ℝ, đ, ư.", frozenset()) == "Không có gì lạ: ω, ℝ, đ, ư."
