"""The rules a generated quiz question must keep, checked in code, and what the writer does with one that breaks them.

Each rule of ``quiz.review_questions`` passes and fails here; the writer
(``quiz_writer.write_quiz``) is driven with a fake workbench whose model
answers are scripted: a failing question is written again at most twice, then
dropped and logged with its reasons; a topic the library holds nothing about
fails before the model is asked.
"""

from __future__ import annotations

import json
import logging
import re
import unicodedata
from collections.abc import Awaitable, Callable, Sequence
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest

from bomesh.agent.skills import BUILTIN_SKILLS_DIR
from bomesh.db.models import Artifact
from bomesh.document_structure import CitationTarget
from bomesh.errors import FailedPrecondition
from bomesh.knowledge import Evidence
from bomesh.services.artifacts import quiz_writer
from bomesh.services.artifacts.authoring import GenerationFailed, Job, Passage
from bomesh.services.artifacts.quiz import (
    LETTERS,
    RULES,
    QuizQuestion,
    QuizSource,
    answer_stands_out,
    read_quiz,
    review_questions,
)

ITEM = UUID("3f2b6a8e-1c4d-4e5f-9a0b-123456789abc")
VERSION = "0123456789abcdef"


def _sources(count: int) -> list[QuizSource]:
    return [
        QuizSource.of(
            "Sổ tay", CitationTarget(item_id=ITEM, revision_number=1, structure_version=VERSION, refs=(f"texts/{n}",))
        )
        for n in range(count)
    ]


def _question(**fields: Any) -> dict[str, Any]:
    return {
        "topic": "Khóa",
        "question": "Khóa chính trong một bảng là gì?",
        "options": [
            "Cột xác định duy nhất mỗi dòng",
            "Cột tham chiếu đến bảng khác",
            "Cột được tạo chỉ mục",
            "Cột có giá trị mặc định",
        ],
        "answer": 0,
        "explanation": "Khóa chính xác định duy nhất mỗi dòng của bảng và không được rỗng.",
        "passage": 1,
        **fields,
    }


def _review(*questions: dict[str, Any], sources: int = 2, kept: dict[str, QuizSource | None] | None = None) -> list[str | None]:
    """The rule each question breaks (``None``: it passes)."""
    text = json.dumps({"questions": list(questions)}, ensure_ascii=False)
    return [reviewed.rule for reviewed in review_questions(text, _sources(sources), kept)]


# -- Each rule ------------------------------------------------------------------------------------


def test_a_question_that_keeps_every_rule_passes_with_the_source_of_its_passage() -> None:
    (reviewed,) = review_questions(json.dumps({"questions": [_question(passage=2)]}), _sources(2))

    assert reviewed.rule is None and reviewed.question is not None
    assert reviewed.question.source == _sources(2)[1]
    assert set(RULES) == {
        "malformed",
        "answer",
        "duplicate_options",
        "passage",
        "points_at_options",
        "explanation_names_option",
    }


@pytest.mark.parametrize(
    "fields",
    [
        {"options": ["Một", "Hai", "Ba"]},
        # Four places A-D are the option ids: a fifth option has no id.
        {"options": ["Một", "Hai", "Ba", "Bốn", "Năm"]},
        {"options": ["Một", "Hai", " ", "Bốn"]},
        {"question": "  "},
        {"explanation": ""},
    ],
)
def test_a_question_without_its_parts_or_with_other_than_four_options_is_malformed(fields: dict[str, Any]) -> None:
    assert _review(_question(**fields)) == ["malformed"]


@pytest.mark.parametrize("answer", [4, -1, [0, 1], "B", True, None])
def test_a_question_needs_exactly_one_answer_among_its_four_options(answer: Any) -> None:
    assert _review(_question(answer=answer)) == ["answer"]


@pytest.mark.parametrize(
    "options",
    [
        ["Economy class", "economy  class", "First", "Business"],
        ["Khóa chính", "KHÓA CHÍNH", "Khóa ngoại", "Chỉ mục"],
        # The same word composed and decomposed (a model may write Vietnamese either way).
        ["Khóa chính", unicodedata.normalize("NFD", "Khóa chính"), "Khóa ngoại", "Chỉ mục"],
    ],
)
def test_two_options_equal_once_unicode_spacing_and_case_are_normalised_are_duplicates(options: list[str]) -> None:
    assert _review(_question(options=options)) == ["duplicate_options"]
    assert _review(_question(options=["Khóa chính", "Khóa ngoại", "Khóa phụ", "Chỉ mục"])) == [None]


@pytest.mark.parametrize("passage", [None, 0, 3, True])
def test_a_question_must_name_a_passage_sent_in_this_run(passage: Any) -> None:
    assert _review(_question(passage=passage), sources=2) == ["passage" if passage is not True else "malformed"]


@pytest.mark.parametrize(
    "option",
    [
        "All of the above",
        "None of the above",
        "Both A and B",
        "A and B are correct",
        "all the above",
        "None of these",
        "Tất cả các đáp án trên",
        "Tất cả các ý trên đều đúng",
        "Tất cả đều sai",
        "Không có đáp án nào đúng",
        "Không có phương án nào",
        "Cả A và B",
        "Cả A, B và C",
        "Cả hai đáp án trên",
        "A và B đều đúng",
        "Đáp án A và C",
        "Chỉ B và D",
    ],
)
def test_an_option_that_points_at_other_options_is_refused(option: str) -> None:
    options = ["Cột xác định duy nhất mỗi dòng", "Cột tham chiếu đến bảng khác", "Cột được tạo chỉ mục", option]

    assert _review(_question(options=options)) == ["points_at_options"]


@pytest.mark.parametrize(
    "option",
    [
        "Cả a và b đều chia hết cho 3",
        "Tất cả các câu lệnh SELECT",
        "Không có câu lệnh nào chạy",
        "All of these devices use TCP",
        "Both are integers",
        "Vitamin A and B12",
        "Cả hai câu lệnh đều chạy",
    ],
)
def test_an_option_that_only_shares_words_with_those_phrases_passes(option: str) -> None:
    options = ["Cột xác định duy nhất mỗi dòng", "Cột tham chiếu đến bảng khác", "Cột được tạo chỉ mục", option]

    assert _review(_question(options=options)) == [None]


@pytest.mark.parametrize(
    "explanation",
    [
        "Option B is correct because the handbook says so.",
        "The correct answer is (D).",
        "The second option is wrong: it confuses the two keys.",
        "B. Khóa chính xác định duy nhất mỗi dòng.",
        "A sai vì thiếu điều kiện không rỗng.",
        "Đáp án đúng là C vì khóa chính không được rỗng.",
        "Phương án thứ hai sai vì đó là khóa ngoại.",
        "Đáp án cuối cùng sai vì chỉ mục cho phép trùng.",
        "Ý B sai vì đó là khóa ngoại.",
        "Lựa chọn A đúng theo sổ tay.",
    ],
)
def test_an_explanation_naming_an_option_by_letter_or_place_is_refused(explanation: str) -> None:
    assert _review(_question(explanation=explanation)) == ["explanation_names_option"]


@pytest.mark.parametrize(
    "explanation",
    [
        "Students answer a question about vitamin D in the second chapter.",
        "A primary key identifies each row; the answer depends on that rule.",
        "Answer: the manager approves exceptions to the cap.",
        "Đáp án đúng vì sổ tay quy định khóa chính không được rỗng.",
        "Ý chính của đoạn là mỗi dòng có một khóa duy nhất.",
        "B-tree indexes speed up lookups but allow duplicates.",
    ],
)
def test_an_explanation_with_ordinary_words_passes(explanation: str) -> None:
    assert _review(_question(explanation=explanation)) == [None]


def test_a_question_kept_from_the_revised_quiz_is_checked_for_its_form_only() -> None:
    """The owner's own wording (or one checked when it was written) keeps its stored source."""
    old = QuizSource(label="Sổ tay, p. 9", href="/doc/abc?rev=1&ver=v1&ref=texts%2F9")
    owner = _question(
        passage=None,
        options=["Cột xác định duy nhất mỗi dòng", "Cột tham chiếu", "Cột chỉ mục", "Tất cả các đáp án trên"],
        explanation="Đáp án A đúng.",
    )
    kept = {"khóa chính trong một bảng là gì?": old}

    (reviewed,) = review_questions(json.dumps({"questions": [owner]}, ensure_ascii=False), _sources(1), kept)
    assert reviewed.rule is None and reviewed.question is not None and reviewed.question.source == old
    duplicate = {**owner, "options": ["Một", "một", "Hai", "Ba"]}
    assert _review(duplicate, kept=kept) == ["duplicate_options"]


def test_a_much_longer_correct_option_stands_out() -> None:
    def question(correct: str, others: Sequence[str]) -> QuizQuestion:
        a, b, c = others
        return QuizQuestion("", "Q?", (correct, a, b, c), 0, "Why.", None)

    long = "Cột hoặc tập cột xác định duy nhất mỗi dòng của bảng và không được rỗng"
    assert answer_stands_out(question(long, ["Một bảng", "Màu của bảng", "Câu lệnh SQL"]))
    assert not answer_stands_out(question("Economy", ["Business", "First", "Premium economy"]))
    assert not answer_stands_out(
        question("Cột xác định duy nhất mỗi dòng", ["Cột tham chiếu đến bảng khác", "Cột được tạo chỉ mục", "Cột có giá trị mặc định"])
    )


# -- The writer -----------------------------------------------------------------------------------

_LISTED = re.compile(r"^(\d+)\. (.*) \(passage (\d+)\)\n   A\. (.*)\n   B\. (.*)\n   C\. (.*)\n   D\. (.*)$", re.MULTILINE)


class _Step:
    def __init__(self) -> None:
        self.current = SimpleNamespace(count=None)
        self.state = "RUNNING"

    def count(self, done: int, total: int) -> None:
        self.current = SimpleNamespace(count=SimpleNamespace(done=done, total=total))

    def done(self, *, items: Any = None) -> None:
        self.state = "DONE"

    def fail(self) -> None:
        self.state = "FAILED"

    async def __aenter__(self) -> _Step:
        return self

    async def __aexit__(self, *exc: object) -> None:
        self.state = "FAILED" if exc[0] else "DONE"


class _Progress:
    def __init__(self) -> None:
        self.steps: list[tuple[str, _Step]] = []

    async def report(self, percent: int, *, stage: bool = False) -> None:
        return None

    async def within(self, low: int, high: int, done: int, total: int) -> None:
        return None

    def begin(self, kind: str, subject: str | None = None, items: Any = ()) -> _Step:
        step = _Step()
        self.steps.append((kind, step))
        return step


class _Bench:
    """A workbench for a quiz asked by topic: the library passages, scripted writing answers,
    scripted rewrites, and a solve that picks each question's scripted correct option."""

    sources: tuple[UUID, ...] = ()

    def __init__(
        self,
        *,
        passages: Sequence[str] = ("Khóa chính xác định duy nhất mỗi dòng và không được rỗng.",),
        answers: Sequence[Sequence[dict[str, Any]]] = (),
        rewrites: Sequence[Sequence[dict[str, Any]]] = (),
        search_fails: bool = False,
    ) -> None:
        self.progress = _Progress()
        self.passages = [
            Passage(
                Evidence(
                    id=f"{ITEM}:{n}",
                    item_id=str(ITEM),
                    chunk_id=f"{ITEM}:{n}",
                    title="Sổ tay",
                    content=content,
                    target=CitationTarget(item_id=ITEM, revision_number=1, structure_version=VERSION, refs=(f"texts/{n}",)),
                )
            )
            for n, content in enumerate(passages)
        ]
        self.answers = [json.dumps({"questions": list(answer)}, ensure_ascii=False) for answer in answers]
        self.rewrites = [json.dumps({"questions": list(answer)}, ensure_ascii=False) for answer in rewrites]
        self.search_fails = search_fails
        self.correct = {
            question["question"]: question["options"][question["answer"]]
            for answer in (*answers, *rewrites)
            for question in answer
            if isinstance(question.get("answer"), int) and 0 <= question["answer"] < len(question["options"])
        }
        self.requests: list[tuple[str, str]] = []
        self.adopted: list[UUID] = []
        self.artifact = Artifact(kind="quiz")

    async def change_artifact(self, change: Any) -> None:
        change(self.artifact)

    def skill_file(self, skill_name: str, path: str) -> str:
        return (BUILTIN_SKILLS_DIR / skill_name / path).read_text(encoding="utf-8").strip()

    async def library(self, queries: Sequence[str], *, limit: int) -> list[Passage]:
        if self.search_fails:
            raise RuntimeError("index unavailable")
        return list(self.passages)

    def resource_name(self, item: UUID) -> str:
        return f"items/{item}"

    async def adopt(self, items: Sequence[UUID]) -> None:
        self.adopted = list(items)

    async def ask(
        self, instructions: str, text: str, *, on_text: Callable[[str], Awaitable[None]] | None = None
    ) -> str:
        if instructions.startswith(quiz_writer._REWRITE_SYSTEM):
            self.requests.append(("rewrite", text))
            return self.rewrites.pop(0) if self.rewrites else '{"questions": []}'
        self.requests.append(("write", text))
        return self.answers.pop(0)

    async def ask_json(self, instructions: str, text: str) -> Any:
        assert instructions == quiz_writer._CHECK_SYSTEM
        self.requests.append(("check", text))
        answers = []
        for match in _LISTED.finditer(text):
            options = [match.group(n) for n in range(4, 8)]
            correct = self.correct.get(match.group(2))
            letter = LETTERS[options.index(correct)] if correct in options else None
            answers.append({"question": int(match.group(1)), "answer": letter, "level": "balanced"})
        return {"answers": answers}


def _job(instructions: str = "Questions: 2\nFocus: khóa chính") -> Job:
    return Job(kind="QUIZ", title="Khóa trong cơ sở dữ liệu", instructions=instructions, previous=None, source_count=0)


def _kinds(bench: _Bench) -> list[str]:
    return [kind for kind, _ in bench.requests]


@pytest.mark.asyncio
async def test_a_failing_question_is_written_again_and_the_rewrite_takes_its_place() -> None:
    fixed = _question(question="Khóa chính có được rỗng không?", options=["Không", "Có", "Chỉ khi có chỉ mục", "Chỉ ở bảng con"], number=1)
    bench = _Bench(
        answers=[[_question(), _question(question="Câu hỏi hỏng?", options=["Một", "Hai", "Ba", "Tất cả các đáp án trên"])]],
        rewrites=[[fixed]],
    )

    text = await quiz_writer.write_quiz(bench, _job())  # type: ignore[arg-type]

    questions = read_quiz(text)
    assert questions is not None
    assert [question.text for question in questions] == ["Khóa chính trong một bảng là gì?", "Khóa chính có được rỗng không?"]
    assert _kinds(bench) == ["write", "check", "rewrite", "check"]
    shown = bench.requests[2][1]
    assert '"question": "Câu hỏi hỏng?"' in shown and "points at other options" in shown
    # Only the rewritten question is solved the second time; the library document becomes a source.
    assert "Khóa chính trong một bảng" not in bench.requests[3][1]
    assert bench.adopted == [ITEM, ITEM]


@pytest.mark.asyncio
async def test_a_question_still_failing_after_two_rewrites_is_dropped_and_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    banned = _question(question="Câu hỏi hỏng?", options=["Một", "Hai", "Ba", "Cả A và B"])
    lettered = {**banned, "options": ["Một", "Hai", "Ba", "Bốn"], "explanation": "Đáp án A đúng.", "number": 1}
    bench = _Bench(answers=[[_question(), banned]], rewrites=[[{**banned, "number": 1}], [lettered]])

    with caplog.at_level(logging.INFO, logger="bomesh.services.artifacts.quiz_writer"):
        text = await quiz_writer.write_quiz(bench, _job())  # type: ignore[arg-type]

    questions = read_quiz(text)
    assert questions is not None and [question.text for question in questions] == ["Khóa chính trong một bảng là gì?"]
    assert _kinds(bench) == ["write", "check", "rewrite", "rewrite"]
    assert (
        "quiz question dropped rewrites=2 reasons=points_at_options,points_at_options,explanation_names_option"
        in caplog.text
    )
    assert "quiz has fewer questions than asked asked=2 kept=1 written=2" in caplog.text


@pytest.mark.asyncio
async def test_a_topic_question_without_a_passage_is_never_kept() -> None:
    bench = _Bench(answers=[[_question(), _question(question="Từ kiến thức chung?", passage=None)]])

    text = await quiz_writer.write_quiz(bench, _job())  # type: ignore[arg-type]

    questions = read_quiz(text)
    assert questions is not None and [question.text for question in questions] == ["Khóa chính trong một bảng là gì?"]
    assert all(question.source is not None for question in questions)
    assert "one of the numbered passages" in bench.requests[2][1]
    assert "Ground every question in one of them" in bench.requests[0][1]


@pytest.mark.asyncio
async def test_no_rewrite_once_the_quiz_has_what_was_asked() -> None:
    bench = _Bench(answers=[[_question(), _question(question="Câu hỏi hỏng?", options=["Một", "một", "Hai", "Ba"])]])

    await quiz_writer.write_quiz(bench, _job("Questions: 1"))  # type: ignore[arg-type]

    assert _kinds(bench) == ["write", "check"]


@pytest.mark.asyncio
async def test_a_topic_the_library_holds_nothing_about_fails_with_a_reason_before_any_writing() -> None:
    bench = _Bench(passages=())

    with pytest.raises(FailedPrecondition) as failure:
        await quiz_writer.write_quiz(bench, _job())  # type: ignore[arg-type]

    assert str(failure.value) == quiz_writer.NOTHING_FOUND or quiz_writer.NOTHING_FOUND in str(failure.value)
    assert bench.requests == []


@pytest.mark.asyncio
async def test_a_failed_library_search_fails_the_generation() -> None:
    bench = _Bench(search_fails=True)

    with pytest.raises(GenerationFailed):
        await quiz_writer.write_quiz(bench, _job())  # type: ignore[arg-type]

    assert bench.requests == []
    assert [(kind, step.state) for kind, step in bench.progress.steps] == [("SEARCH", "FAILED")]


@pytest.mark.asyncio
async def test_a_much_longer_correct_option_is_logged_and_kept(caplog: pytest.LogCaptureFixture) -> None:
    long = _question(
        options=[
            "Cột hoặc tập cột xác định duy nhất mỗi dòng của bảng và không được rỗng",
            "Một bảng",
            "Màu của bảng",
            "Câu lệnh SQL",
        ]
    )
    bench = _Bench(answers=[[long]])

    with caplog.at_level(logging.WARNING, logger="bomesh.services.artifacts.quiz_writer"):
        text = await quiz_writer.write_quiz(bench, _job("Questions: 1"))  # type: ignore[arg-type]

    assert read_quiz(text) is not None
    assert "correct option is much longer than the others" in caplog.text
