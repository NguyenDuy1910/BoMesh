"""A quiz's text: passage choice, the model's JSON answer and the canonical Markdown with reader links."""

from __future__ import annotations

import json
from collections import Counter
from dataclasses import replace
from typing import Any
from uuid import UUID

import pytest

from bomesh.document_structure import CitationTarget, Highlight
from bomesh.knowledge import Evidence
from bomesh.services.artifacts.quiz import (
    LETTERS,
    QuizQuestion,
    QuizSettings,
    QuizSource,
    arrange,
    asks_the_same,
    choose_passages,
    link_labels,
    parse_questions,
    read_quiz,
    reader_href,
    render_quiz,
    requested_count,
    stored_sources,
    topic_heading,
    without_unreadable,
    written_questions,
)

ITEM = UUID("3f2b6a8e-1c4d-4e5f-9a0b-123456789abc")
VERSION = "0123456789abcdef"


def _target(block: int = 0, **fields: Any) -> CitationTarget:
    return CitationTarget(
        item_id=fields.pop("item_id", ITEM),
        revision_number=3,
        structure_version=VERSION,
        refs=(f"texts/{block}",),
        **fields,
    )


def _sources(count: int) -> list[QuizSource]:
    return [
        QuizSource.of("Travel policy", _target(n, highlights=(Highlight(page=n + 1),)))
        for n in range(count)
    ]


def _answer(*questions: dict[str, Any]) -> str:
    return json.dumps({"questions": list(questions)}, ensure_ascii=False)


def _question(**fields: Any) -> dict[str, Any]:
    return {
        "topic": "Flights",
        "question": "Which class must staff book?",
        "options": ["Economy", "Business", "First", "Premium economy"],
        "answer": 0,
        "explanation": "The policy requires economy class for every flight.",
        "passage": 1,
        **fields,
    }


# -- Parsing the model's answer -------------------------------------------------------------------


def test_a_valid_answer_inside_prose_and_fences_is_read() -> None:
    sources = _sources(2)
    text = f"Here is the quiz:\n```json\n{_answer(_question(), _question(question='Who approves trips?', options=['The manager', 'HR', 'Finance', 'The CEO'], answer=2, passage=2))}\n```\nDone."

    questions = parse_questions(text, sources)

    assert [question.text for question in questions] == [
        "Which class must staff book?",
        "Who approves trips?",
    ]
    assert questions[0].options == ("Economy", "Business", "First", "Premium economy")
    assert questions[0].answer == 0
    assert questions[0].source == sources[0]
    assert questions[1].answer == 2
    assert questions[1].source == sources[1]


@pytest.mark.parametrize("text", ["", "No JSON here.", '{"questions": [', "{not json}", '{"questions": 3}'])
def test_malformed_json_gives_no_question(text: str) -> None:
    assert parse_questions(text, _sources(1)) == []


@pytest.mark.parametrize(
    "fields",
    [
        {"options": ["Economy", "Business", "First"]},
        {"options": ["Economy", "Business", "First", "Premium", "Charter"]},
        {"options": ["Economy", "Business", "economy ", "First"]},
        {"options": ["Economy", "Business", " ", "First"]},
        {"answer": 4},
        {"answer": -1},
        {"answer": True},
        {"answer": "B"},
        {"passage": 0},
        {"passage": 3},
        {"passage": None},
        {"question": "  "},
        {"explanation": ""},
    ],
)
def test_an_invalid_question_is_dropped_and_the_rest_kept(fields: dict[str, Any]) -> None:
    text = _answer(_question(**fields), _question(question="Who approves trips?"))

    questions = parse_questions(text, _sources(2))

    assert [question.text for question in questions] == ["Who approves trips?"]


def test_links_paths_and_markers_the_model_wrote_are_removed() -> None:
    text = _answer(
        _question(
            question="Per [the policy](https://evil.example/x), which class? [1]",
            options=["[Economy](/doc/x?rev=1)", "Business <https://a.example>", "First", "B. Premium"],
            explanation="See ![chart](https://evil.example/c.png) and /doc/abc?rev=2 [1, 2].",
        )
    )

    (question,) = parse_questions(text, _sources(1))

    assert question.text == "Per the policy, which class?"
    assert question.options == ("Economy", "Business", "First", "Premium")
    assert question.explanation == "See chart and."
    assert "evil" not in render_quiz([question])


def test_source_text_that_looks_like_a_site_or_a_number_is_kept() -> None:
    text = _answer(
        _question(
            question="Where are the rates published?",
            options=["www.vietcombank.com.vn", "https://sbv.gov.vn/rates", "LC-MS methods", "V-model testing"],
            explanation="The policy names www.vietcombank.com.vn for rates.",
        ),
        _question(question="3.5% of salary goes where?"),
        _question(question="1.5 million VND is the cap for which expense?"),
        _question(question="2024-2025: which plan applies?"),
        _question(question="2) Which class must staff book?"),
    )

    questions = parse_questions(text, _sources(1))

    assert [question.text for question in questions] == [
        "Where are the rates published?",
        "3.5% of salary goes where?",
        "1.5 million VND is the cap for which expense?",
        "2024-2025: which plan applies?",
        "Which class must staff book?",
    ]
    assert questions[0].options[:2] == ("www.vietcombank.com.vn", "https://sbv.gov.vn/rates")
    assert questions[0].explanation == "The policy names www.vietcombank.com.vn for rates."


@pytest.mark.parametrize(
    ("topic", "heading"),
    [
        ("1. Flights", "Flights"),
        ("2) Flights", "Flights"),
        ("3: Flights", "Flights"),
        ("Part 2: Hotels", "Part 2: Hotels"),
        ("II. Hotels", "Hotels"),
        ("IV) Meals", "Meals"),
        ("LC-MS methods", "LC-MS methods"),
        ("CV: writing", "CV: writing"),
        ("V-model testing", "V-model testing"),
        ("Mix. Ratios", "Mix. Ratios"),
        ("## Meals", "Meals"),
        ("2024 budget", ""),
        ("3.5% rule", ""),
        ("3", ""),
        ("", ""),
    ],
)
def test_a_topic_heading_never_starts_with_a_number(topic: str, heading: str) -> None:
    assert topic_heading(topic) == heading
    (question,) = parse_questions(_answer(_question(topic=topic)), _sources(1))
    assert question.topic == heading


def test_vietnamese_questions_are_kept_as_written() -> None:
    text = _answer(
        _question(
            topic="Đi lại",
            question="Nhân viên phải đặt vé hạng nào?",
            options=["Phổ thông", "Thương gia", "Hạng nhất", "Phổ thông đặc biệt"],
            answer=0,
            explanation="Quy định yêu cầu hạng phổ thông cho mọi chuyến bay.",
        )
    )

    (question,) = parse_questions(text, _sources(1))
    markdown = render_quiz([question])

    assert "### Đi lại" in markdown
    assert "1. Nhân viên phải đặt vé hạng nào?\n   A. Phổ thông\n" in markdown
    assert "1. A — Quy định yêu cầu hạng phổ thông cho mọi chuyến bay. [Travel policy, p. 1](" in markdown


def test_an_unchanged_question_keeps_its_previous_source_when_revised() -> None:
    old = QuizSource(label="Old handbook, p. 9", href="/doc/abc?rev=1&ver=0123456789abcdef&ref=texts%2F9")
    kept = {"which class must staff book?": old}
    text = _answer(
        _question(question="Which  class must staff book?", passage=None),
        _question(question="A new question?", passage=1),
    )

    unchanged, new = parse_questions(text, _sources(1), kept)

    assert unchanged.source == old
    assert new.source == _sources(1)[0]


def test_every_new_question_rests_on_a_passage_sent_in_this_run() -> None:
    sources = _sources(1)
    text = _answer(
        _question(question="From the library?", passage=1),
        _question(question="From general knowledge?", passage=None),
        _question(question="From a passage that was not sent?", passage=4),
    )

    (library,) = parse_questions(text, sources)

    assert library.source == sources[0]


def test_latex_written_with_one_backslash_is_read_as_it_was_meant() -> None:
    # ``\f``, ``\t``, ``\b``, ``\n`` and ``\r`` are JSON escapes; ``\s`` and ``\p`` are not JSON at all.
    text = (
        '{"questions": [{"topic": "Toán", "question": "Tính $\\frac{3}{4} \\times \\sqrt{16}$?", '
        '"options": ["$\\beta$", "$3$", "$\\neq 3$", "$\\rho + \\pi$"], "answer": 1, '
        '"explanation": "Vì $\\sqrt{16} = 4$ nên $\\frac{3}{4} \\times 4 = 3$.", "passage": 1}]}'
    )

    (question,) = parse_questions(text, _sources(1))

    assert question.text == r"Tính $\frac{3}{4} \times \sqrt{16}$?"
    assert question.options == (r"$\beta$", "$3$", r"$\neq 3$", r"$\rho + \pi$")
    assert question.explanation == r"Vì $\sqrt{16} = 4$ nên $\frac{3}{4} \times 4 = 3$."


@pytest.mark.parametrize(
    ("value", "count"),
    [(1, 1), (20, 20), (40, 40), (75, 40), (0, None), (-3, None), (True, None), ("20", None), (2.5, None), (None, None)],
)
def test_the_number_the_request_words_name_is_read_from_the_answer(value: Any, count: int | None) -> None:
    text = json.dumps({"requested_questions": value, "questions": [_question()]})

    assert requested_count(text) == count
    assert requested_count(json.dumps([_question()])) is None
    assert requested_count("Sorry, I cannot.") is None


# -- The order of the options -------------------------------------------------------------------


def _stored(text: str = "Which class must staff book?", **fields: Any) -> QuizQuestion:
    return QuizQuestion(
        **{
            "topic": "Flights",
            "text": text,
            "options": ("Economy", "Business", "First", "Premium economy"),
            "answer": 0,
            "explanation": "The policy requires economy class.",
            "source": None,
            **fields,
        }
    )


@pytest.mark.parametrize(
    ("options", "ascending"),
    [
        (("8", "2", "16", "4"), ("2", "4", "8", "16")),
        (("3,5 kg", "0,25 kg", "12 kg", "-1 kg"), ("-1 kg", "0,25 kg", "3,5 kg", "12 kg")),
        (("120 dollars", "1.5 dollars", "−40 dollars", "90 dollars"), ("−40 dollars", "1.5 dollars", "90 dollars", "120 dollars")),
    ],
)
def test_four_numeric_options_are_listed_in_ascending_order(
    options: tuple[str, str, str, str], ascending: tuple[str, str, str, str]
) -> None:
    for answer in range(4):
        arranged = arrange(_stored(options=options, answer=answer))

        assert arranged.options == ascending
        assert arranged.options[arranged.answer] == options[answer]


@pytest.mark.parametrize(
    "options",
    [
        ("Economy", "Business", "First", "Premium economy"),
        ("2", "4", "8", "Không xác định"),
        ("2 m", "2 kg", "3 m", "4 m"),
        ("$\\frac{1}{2}$", "$\\frac{1}{3}$", "$\\frac{1}{4}$", "$\\frac{1}{5}$"),
    ],
)
def test_arranging_keeps_the_four_options_and_the_correct_one(options: tuple[str, str, str, str]) -> None:
    for answer in range(4):
        question = _stored(options=options, answer=answer)

        arranged = arrange(question)

        assert sorted(arranged.options) == sorted(options)
        assert arranged.options[arranged.answer] == options[answer]
        assert replace(arranged, options=options, answer=answer) == question


@pytest.mark.parametrize(
    ("one", "other", "same"),
    [
        # The fact of another question in other words.
        (
            ("Thông điệp dữ liệu có giá trị như loại hợp đồng nào?", "Hợp đồng bằng văn bản"),
            ("Hợp đồng bằng thông điệp dữ liệu có giá trị như loại nào?", "Hợp đồng bằng văn bản"),
            True,
        ),
        (
            ("Người sử dụng lao động cung cấp thông tin như thế nào?", "Cung cấp trung thực, đầy đủ"),
            ("Người sử dụng lao động phải cung cấp thông tin như thế nào?", "Trung thực"),
            True,
        ),
        # One pattern, two facts; and one answer to two questions.
        (("Mặt nạ mặc định của lớp C?", "255.255.255.0"), ("Mặt nạ mặc định của lớp B?", "255.255.0.0"), False),
        (("Giao thức nào tìm địa chỉ MAC?", "ARP"), ("Bảng nào lưu cặp IP và MAC?", "ARP"), False),
    ],
)
def test_questions_that_test_one_fact_are_told_from_ones_of_one_pattern(
    one: tuple[str, str], other: tuple[str, str], same: bool
) -> None:
    def question(text: str, right: str) -> Any:
        return _stored(text=text, options=("a", right, "c", "d"), answer=1)

    assert asks_the_same(question(*one), question(*other)) is same


def test_the_same_question_always_gets_the_same_option_order() -> None:
    question = _stored("Nhân viên phải đặt vé hạng nào?")

    order = arrange(question).options

    assert arrange(question).options == order
    assert arrange(replace(question, topic="Khác", explanation="Lời giải khác.", answer=2)).options == order
    assert arrange(replace(question, text="  nhân viên phải  đặt vé HẠNG nào? ")).options == order


def test_the_correct_letter_spreads_over_all_four_positions() -> None:
    # A model favours the first positions; the stored letters must not.
    letters = Counter(LETTERS[arrange(_stored(f"Câu hỏi số {number} hỏi điều gì?")).answer] for number in range(400))

    assert sorted(letters) == list(LETTERS)
    assert min(letters.values()) >= 70, letters


# -- Reading a stored quiz ----------------------------------------------------------------------


def test_a_rendered_quiz_reads_back_and_renders_unchanged() -> None:
    first, second = _sources(2)
    labelled = QuizSource.of("Policy [draft] (v2)\\final", _target(quote="a (b) [c]", location="Annex"))
    questions = [
        _stored("Untitled, from general knowledge?", topic="", answer=2),
        _stored("Nhân viên phải đặt vé hạng nào?", topic="Đi lại", source=first, explanation="Quy định yêu cầu hạng phổ thông."),
        _stored(
            "What is $\\frac{240}{2}$ dollars?",
            topic="Đi lại",
            options=("100", "120", "150", "200"),
            answer=1,
            explanation="Half of 240 is $\\frac{240}{2} = 120$. That is the cap. Exceptions need approval.",
            source=second,
        ),
        _stored("Which annex applies?", topic="Hotels", answer=3, source=labelled),
        _stored("No explanation?", topic="Hotels", explanation="", answer=1),
    ]

    markdown = render_quiz(questions)
    read = read_quiz(markdown)

    assert read == questions
    assert render_quiz(read) == markdown


def test_a_quiz_a_person_edited_is_read_with_a_translated_key_and_no_links() -> None:
    link = "/doc/abc?rev=1&ver=0123456789abcdef&ref=texts%2F1"
    markdown = (
        "## Questions\n\n"
        "### Địa lý\n\n"
        "1. Thủ đô của Việt Nam\n   là thành phố nào?\n   A. Huế\n   B. Hà Nội\n   C. Đà Nẵng\n   D. Cần Thơ\n\n"
        "2) 2 + 2 = ?\n   A) 3\n   B) 4\n   C) 5\n   D) 6\n\n"
        "3. Sông nào dài nhất?\n   A. Hồng\n   B. Mê Kông\n   C. Đà\n   D. Mã\n\n"
        "## Đáp án\n\n"
        "1. B — Hà Nội là thủ đô. Từ năm 1945. Đến nay vẫn vậy.\n"
        "2) B: Vì 2 + 2 = 4.\n"
        f"3. B - Xem [bản đồ](https://map.example). [Sổ tay, p. 2]({link})\n"
    )

    read = read_quiz(markdown)

    assert read is not None
    capital, sum_, river = read
    assert (capital.topic, capital.text) == ("Địa lý", "Thủ đô của Việt Nam là thành phố nào?")
    assert capital.options == ("Huế", "Hà Nội", "Đà Nẵng", "Cần Thơ") and capital.answer == 1
    assert capital.explanation == "Hà Nội là thủ đô. Từ năm 1945. Đến nay vẫn vậy."
    assert capital.source is None
    assert (sum_.text, sum_.options, sum_.answer) == ("2 + 2 = ?", ("3", "4", "5", "6"), 1)
    assert (sum_.explanation, sum_.source) == ("Vì 2 + 2 = 4.", None)
    assert river.explanation == "Xem [bản đồ](https://map.example)."
    assert river.source == QuizSource(label="Sổ tay, p. 2", href=link)


@pytest.mark.parametrize(
    "text",
    [
        "",
        "# Draft\n\nBody with 1. a number\n",
        "---\nreport: 1\ntype: thesis\n---\n\n# Mở đầu {-}\n",
        "## Questions\n\n## Answer key\n",
        # Three options.
        "## Questions\n\n1. Q?\n   A. a\n   B. b\n   C. c\n\n## Answer key\n\n1. A — x\n",
        # No key line for the second question.
        "## Questions\n\n1. Q?\n   A. a\n   B. b\n   C. c\n   D. d\n\n2. R?\n   A. a\n   B. b\n   C. c\n   D. d\n\n"
        "## Answer key\n\n1. A — x\n",
        # A key that names no option.
        "## Questions\n\n1. Q?\n   A. a\n   B. b\n   C. c\n   D. d\n\n## Answer key\n\n1. E — x\n",
    ],
)
def test_a_text_that_is_not_a_whole_quiz_reads_as_none(text: str) -> None:
    assert read_quiz(text) is None


# -- Canonical Markdown ---------------------------------------------------------------------------


def test_the_canonical_text_groups_by_topic_and_links_every_source() -> None:
    sources = _sources(2)
    questions = parse_questions(
        _answer(
            _question(topic="Flights", question="Q1?", answer=1),
            _question(topic="Hotels", question="Q2?", passage=2, answer=3),
            _question(topic="Flights", question="Q3?", answer=2),
            _question(topic="", question="Q4?"),
        ),
        sources,
    )

    markdown = render_quiz(questions)

    assert markdown == (
        "## Questions\n\n"
        "1. Q4?\n   A. Economy\n   B. Business\n   C. First\n   D. Premium economy\n\n"
        "### Flights\n\n"
        "2. Q1?\n   A. Economy\n   B. Business\n   C. First\n   D. Premium economy\n\n"
        "3. Q3?\n   A. Economy\n   B. Business\n   C. First\n   D. Premium economy\n\n"
        "### Hotels\n\n"
        "4. Q2?\n   A. Economy\n   B. Business\n   C. First\n   D. Premium economy\n\n"
        "## Answer key\n\n"
        f"1. A — The policy requires economy class for every flight. [Travel policy, p. 1]({sources[0].href})\n"
        f"2. B — The policy requires economy class for every flight. [Travel policy, p. 1]({sources[0].href})\n"
        f"3. C — The policy requires economy class for every flight. [Travel policy, p. 1]({sources[0].href})\n"
        f"4. D — The policy requires economy class for every flight. [Travel policy, p. 2]({sources[1].href})\n"
    )


def test_reader_links_are_built_exactly_like_links_ts() -> None:
    target = CitationTarget(
        item_id=ITEM,
        revision_number=3,
        structure_version=VERSION,
        refs=("texts/12", "tables/0"),
        quote="Nhân viên phải đặt vé hạng phổ thông (economy) * ~ & = + / ? # 100%",
        location="Chương 2 › Đi lại",
        highlights=(
            Highlight(page=14, boxes=((0.12345, 0.5, 1.0, 0.99995), (0, 0.00005, 0.33333, 0.666666))),
            Highlight(page=2),
            Highlight(sheet="Bảng 1", range="A24:DH26"),
        ),
    )

    # The value readerHref (URLSearchParams) returns for this citation.
    assert reader_href(target) == (
        "/doc/3f2b6a8e-1c4d-4e5f-9a0b-123456789abc?rev=3&ver=0123456789abcdef"
        "&ref=texts%2F12&ref=tables%2F0"
        "&quote=Nh%C3%A2n+vi%C3%AAn+ph%E1%BA%A3i+%C4%91%E1%BA%B7t+v%C3%A9+h%E1%BA%A1ng+ph%E1%BB%95"
        "+th%C3%B4ng+%28economy%29+*+%7E+%26+%3D+%2B+%2F+%3F+%23+100%25"
        "&loc=Ch%C6%B0%C6%A1ng+2+%E2%80%BA+%C4%90i+l%E1%BA%A1i"
        "&hl=14%3A0.1235%2C0.5%2C1%2C1%3B0%2C0.0001%2C0.3333%2C0.6667&hl=2"
        "&hl=B%E1%BA%A3ng+1%21A24%3ADH26"
    )


def test_a_label_is_escaped_and_the_url_needs_no_escaping() -> None:
    source = QuizSource.of("Policy [draft] (v2)\\final", _target(quote="a (b) [c]", location="Annex"))

    assert source.label == "Policy [draft] (v2)\\final, Annex"
    assert source.markdown().startswith("[Policy \\[draft\\] (v2)\\\\final, Annex](/doc/")
    assert not any(character in source.href for character in " ()[]")
    stored = stored_sources(
        "## Questions\n\n1. Q?\n   A. a\n   B. b\n   C. c\n   D. d\n\n## Answer key\n\n"
        f"1. A — Because. {source.markdown()}\n"
    )
    assert stored == {"q?": source}


def test_stored_sources_read_old_and_translated_quizzes_and_only_reader_links() -> None:
    link = "/doc/abc?rev=1&ver=0123456789abcdef&ref=texts%2F1"
    assert stored_sources("1. Old question?\nA. a\n\nAnswer key: 1. A") == {}
    assert stored_sources(
        "## Questions\n\n1. Q1?\n   A. a\n   B. b\n   C. c\n   D. d\n"
        "2. Q2?\n   A. a\n   B. b\n   C. c\n   D. d\n\n"
        f"## Đáp án\n\n1. B — Vì. [Sổ tay, p. 2]({link})\n2. A — X. [Evil](https://evil.example)\n"
    ) == {"q1?": QuizSource(label="Sổ tay, p. 2", href=link)}


def test_the_model_sees_a_revised_quiz_without_links() -> None:
    source = _sources(1)[0]
    shown = link_labels(f"1. B — Because. {source.markdown()}")

    assert shown == "1. B — Because. Travel policy, p. 1"


def test_one_link_grammar_resolves_label_escapes_for_quizzes_and_exports() -> None:
    source = QuizSource(label="Rules [v2] \\ annex", href="/doc/abc?rev=1")

    assert link_labels(f"Read {source.markdown()} now.") == "Read Rules [v2] \\ annex now."
    assert link_labels('A ![chart](a.png "Chart") and [site](https://x.example).') == "A chart and site."
    # Markdown escapes only punctuation: a backslash before a letter stays.
    assert link_labels("[C:\\temp \\*](x)") == "C:\\temp *"


def test_questions_from_a_source_no_longer_readable_are_left_out_of_a_revision() -> None:
    other = UUID(int=7)
    readable = QuizSource.of("Travel policy", _target(1, highlights=(Highlight(page=2),)))
    revoked = QuizSource.of("Board minutes", _target(2, item_id=other))
    markdown = (
        "## Questions\n\n### Travel\n\n"
        "1. Q1?\n   A. a\n   B. b\n   C. c\n   D. d\n\n"
        "### Board\n\n"
        "2. Q2?\n   A. a\n   B. b\n   C. c\n   D. d\n\n"
        "3. Q3 without a source?\n   A. a\n   B. b\n   C. c\n   D. d\n\n"
        "## Answer key\n\n"
        f"1. A — One. {readable.markdown()}\n"
        f"2. B — Two. {revoked.markdown()}\n"
        "3. C — Three.\n"
    )

    kept = without_unreadable(markdown, {ITEM})

    assert "Q2?" not in kept and "Two." not in kept and "Board minutes" not in kept
    assert "1. Q1?" in kept and "3. Q3 without a source?" in kept and "3. C — Three." in kept
    assert stored_sources(kept) == {"q1?": readable}
    assert revoked.item == other and readable.item == ITEM
    assert without_unreadable(markdown, {ITEM, other}) == markdown


def test_quiz_settings_are_written_and_read_as_instruction_lines() -> None:
    settings = QuizSettings(questions=10, difficulty="hard", focus="  hotel\n rules ")

    assert settings.instructions() == "Questions: 10\nDifficulty: hard\nFocus: hotel rules"
    assert QuizSettings.parse(settings.instructions()) == QuizSettings(10, "hard", "hotel rules")
    assert QuizSettings.parse("Make it harder.\nquestions : 5\nDifficulty: Extreme") == QuizSettings(5)
    assert QuizSettings.parse(None) == QuizSettings()
    assert QuizSettings.parse("Questions: 0\nQuestions: ten") == QuizSettings()
    assert QuizSettings().instructions() == ""
    with pytest.raises(ValueError):
        QuizSettings(questions=0)
    with pytest.raises(ValueError):
        QuizSettings(difficulty="extreme")


# -- Choosing passages ----------------------------------------------------------------------------


def _document(item: int, sizes: list[int]) -> list[Evidence]:
    item_id = UUID(int=item)
    return [
        Evidence(
            id=f"{item_id}:{n}",
            item_id=str(item_id),
            chunk_id=f"{item_id}:{n}",
            title=f"Document {item}",
            content="x" * size,
            target=_target(n, item_id=item_id),
        )
        for n, size in enumerate(sizes)
    ]


def test_everything_is_sent_when_it_fits() -> None:
    first, second = _document(1, [100, 200]), _document(2, [300])

    assert choose_passages([first, second], budget=600) == [*first, *second]


def test_a_long_document_is_sampled_through_to_its_end() -> None:
    long = _document(1, [100] * 100)

    chosen = choose_passages([long], budget=1_000)

    assert sum(len(passage.content) for passage in chosen) <= 1_000
    assert chosen[0] is long[0]
    assert chosen[-1] is long[-1]
    assert len(chosen) == 10
    assert chosen == sorted(chosen, key=long.index)


def test_the_budget_is_shared_and_a_short_document_leaves_its_rest_to_the_others() -> None:
    short, long, longer = _document(1, [100]), _document(2, [100] * 50), _document(3, [100] * 80)

    chosen = choose_passages([short, long, longer], budget=2_100)

    by_document = {
        item: sum(len(passage.content) for passage in chosen if passage.item_id == item)
        for item in {passage.item_id for passage in chosen}
    }
    assert by_document == {short[0].item_id: 100, long[0].item_id: 1_000, longer[0].item_id: 1_000}
    assert longer[-1] in chosen and long[-1] in chosen


def test_large_early_passages_do_not_starve_the_end_of_a_document() -> None:
    document = _document(1, [2_000] * 100 + [200] * 300)

    chosen = choose_passages([document], budget=48_000)

    assert sum(len(passage.content) for passage in chosen) <= 48_000
    assert chosen[0].chunk_id == document[0].chunk_id
    assert chosen[-1].chunk_id == document[-1].chunk_id
    order = [passage.chunk_id for passage in document]
    assert [passage.chunk_id for passage in chosen] == sorted(
        (passage.chunk_id for passage in chosen), key=order.index
    )


def test_a_passage_larger_than_the_budget_is_cut_to_it() -> None:
    (huge,) = document = _document(1, [60_000])

    (chosen,) = choose_passages([document], budget=48_000)

    assert len(chosen.content) <= 48_000 and len(chosen.content) > 47_000
    assert chosen.content.endswith("…")
    assert (chosen.chunk_id, chosen.target) == (huge.chunk_id, huge.target)


def test_passage_choice_is_deterministic() -> None:
    documents = [_document(1, [70, 300, 20, 150] * 30), _document(2, [90] * 60)]

    assert choose_passages(documents, budget=3_000) == choose_passages(documents, budget=3_000)


# -- The streamed answer --------------------------------------------------------------------------


def _until_end_of(text: str, occurrence: int) -> str:
    """``text`` up to the end of its ``occurrence``-th question object (``"passage": 1}``)."""
    end = -1
    for _ in range(occurrence):
        end = text.index('"passage": 1}', end + 1)
    return text[: end + len('"passage": 1}')]


def test_written_questions_counts_the_closed_objects_of_a_wrapped_answer() -> None:
    text = _answer(_question(), _question(), _question())

    assert written_questions(_until_end_of(text, 1)) == 1
    assert written_questions(_until_end_of(text, 2)) == 2
    assert written_questions(text) == 3


def test_written_questions_reads_a_bare_list_and_a_fenced_answer() -> None:
    bare = json.dumps([_question(), _question()])
    fenced = "Here is the quiz:\n```json\n" + _answer(_question(), _question()) + "\n```"

    assert written_questions(_until_end_of(bare, 1)) == 1
    assert written_questions(bare) == 2
    assert written_questions(_until_end_of(fenced, 1)) == 1
    assert written_questions(fenced) == 2


def test_written_questions_ignores_braces_and_quotes_inside_strings() -> None:
    tricky = _question(
        question='Which "class" {see §2} is booked]?',
        explanation='A \\"quoted\\" }{ brace and a backslash \\\\',
    )
    text = _answer(tricky, _question())

    assert written_questions(_until_end_of(text, 1)) == 1
    assert written_questions(text) == 2


def test_written_questions_does_not_count_an_unfinished_object() -> None:
    text = _answer(_question(), _question())
    second = _until_end_of(text, 1) + ", " + json.dumps(_question())[:-1]

    assert written_questions(second) == 1
    assert written_questions('{"questions": [{"topic": "Flights", "options": ["A", "B"]') == 0


def test_written_questions_is_zero_before_any_question() -> None:
    assert written_questions("") == 0
    assert written_questions("```json\n") == 0
    assert written_questions('{"questions": [') == 0
    assert written_questions('{"note": {"a": 1}, "questions": [') == 0
