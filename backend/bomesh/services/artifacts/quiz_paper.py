"""A quiz as its takers get it: the paper without the key, and the key of each question they submit.

ReadQuizPaper hands out the questions of the canonical text (:func:`quiz.read_quiz`)
without answers, explanations or source links; GradeQuiz returns those for the
questions an answer was submitted for, and nothing about the others
(``api_design.md`` "Artifact", Quiz, *Taking it*). An export for a reader who
may not edit the quiz prints the paper alone (:func:`paper_markdown`).
Everything here is pure: no I/O.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from uuid import UUID

from bomesh.errors import InvalidArgument
from bomesh.services.artifacts.quiz import (
    ANSWER_KEY_HEADING,
    LETTERS,
    QuizQuestion,
    QuizSource,
    render_quiz,
)


@dataclass(frozen=True, slots=True)
class PaperQuestion:
    """One question as the paper prints it; ``cited``: a passage grounds it."""

    number: int
    topic: str
    text: str
    options: tuple[str, str, str, str]
    cited: bool


@dataclass(frozen=True, slots=True)
class QuizAnswer:
    """The answer submitted for question ``number``: an option index, ``None`` when left open."""

    question: int
    choice: int | None


@dataclass(frozen=True, slots=True)
class QuizGrade:
    """What grading one submitted question tells: what the graded paper shows of it."""

    question: int
    correct: bool
    correct_choice: int
    explanation: str
    source: QuizSource | None


@dataclass(frozen=True, slots=True)
class QuizPaperRecord:
    """ReadQuizPaper's result: the paper of revision ``revision``."""

    workspace_id: UUID
    artifact_id: UUID
    revision: int
    questions: tuple[PaperQuestion, ...]


@dataclass(frozen=True, slots=True)
class QuizGradesRecord:
    """GradeQuiz's result: the grades of the answers submitted on revision ``revision``."""

    workspace_id: UUID
    artifact_id: UUID
    revision: int
    grades: tuple[QuizGrade, ...]


def paper(questions: Sequence[QuizQuestion]) -> tuple[PaperQuestion, ...]:
    """The questions in their stored order, numbered from 1 as the text numbers them."""
    return tuple(
        PaperQuestion(
            number=number,
            topic=question.topic,
            text=question.text,
            options=question.options,
            cited=question.source is not None,
        )
        for number, question in enumerate(questions, start=1)
    )


def grade(questions: Sequence[QuizQuestion], answers: Sequence[QuizAnswer]) -> tuple[QuizGrade, ...]:
    """The grade of each answer, in the order given; INVALID_ARGUMENT for none, an unknown
    question or a question answered twice."""
    if not answers:
        raise InvalidArgument.for_field("answers", "Submit at least one answer.")
    seen: set[int] = set()
    grades: list[QuizGrade] = []
    for answer in answers:
        if not 1 <= answer.question <= len(questions):
            raise InvalidArgument.for_field(
                "answers", f"The quiz has no question {answer.question}; it has {len(questions)}."
            )
        if answer.question in seen:
            raise InvalidArgument.for_field(
                "answers", f"Question {answer.question} is submitted more than once."
            )
        if answer.choice is not None and not 0 <= answer.choice < len(LETTERS):
            raise InvalidArgument.for_field("answers", f"A choice is one of {', '.join(LETTERS)}.")
        seen.add(answer.question)
        question = questions[answer.question - 1]
        grades.append(
            QuizGrade(
                question=answer.question,
                correct=answer.choice == question.answer,
                correct_choice=question.answer,
                explanation=question.explanation,
                source=question.source,
            )
        )
    return tuple(grades)


def paper_markdown(questions: Sequence[QuizQuestion]) -> str:
    """The canonical text of ``questions`` without its answer key: the paper alone."""
    text = render_quiz(questions)
    return text[: text.index(f"\n{ANSWER_KEY_HEADING}\n")].rstrip("\n") + "\n"


__all__ = [
    "PaperQuestion",
    "QuizAnswer",
    "QuizGrade",
    "QuizGradesRecord",
    "QuizPaperRecord",
    "grade",
    "paper",
    "paper_markdown",
]
