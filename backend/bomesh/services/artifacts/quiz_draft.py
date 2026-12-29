"""The draft of a QUIZ: its questions one by one while the assistant writes them.

A quiz is one revision once every question is checked (``quiz.py``); until then
its questions live here, in ``artifacts.quiz_draft``, saved as each is written.
The owner reads the draft with GetArtifact (``quizDraft``), so a page that is
reloaded, or opened on another device, shows the same questions, and a run that
was stopped goes on from them (``Write: empty`` of ReviseArtifact).

Two writers change it, each under the artifact's row lock: the generation
(``quiz_desk.py``) and the owner (:func:`edited`, :func:`asked_again`). The
owner's words win: a question they edited is never written over. ``version``
rises with every stored change, so a client drops a read older than what it
shows. Everything here is pure: no I/O, no model call.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any, Literal

from bomesh.errors import FailedPrecondition, InvalidArgument, NotFound
from bomesh.services.artifacts.quiz import LETTERS, QuizQuestion, QuizSettings, QuizSource

DraftState = Literal["waiting", "writing", "checking", "done", "failed"]

#: FAILED_PRECONDITION reasons a client acts on.
DRAFT_CLOSED = "QUIZ_DRAFT_CLOSED"
QUESTION_EDITED = "QUIZ_QUESTION_EDITED"


@dataclass(frozen=True, slots=True)
class DraftQuestion:
    """One place of the quiz being written."""

    id: str
    state: DraftState = "waiting"
    #: What the place holds now; while another question is asked for, the one it would replace.
    question: QuizQuestion | None = None
    #: The question is the owner's: the assistant never writes over it.
    edited: bool = False
    #: The owner asked for another question here, ``note`` saying how it should differ.
    rewrite: bool = False
    note: str = ""
    #: The other question asked for could not be written: the one before stays.
    kept: bool = False
    #: Written beyond the number asked for, to stand in for one that fails: not shown.
    spare: bool = False


@dataclass(frozen=True, slots=True)
class QuizDraft:
    """The request and the questions so far."""

    instructions: str | None
    #: How many questions were asked for; ``None`` until the request's own words are read.
    asked: int | None = None
    difficulty: str | None = None
    #: The parts of the quiz, as planned before its first question.
    parts: tuple[str, ...] = ()
    questions: tuple[DraftQuestion, ...] = ()
    version: int = 0
    #: The quiz is being stored from these questions: nothing changes them any more.
    closed: bool = False

    @classmethod
    def opened(cls, instructions: str | None) -> QuizDraft:
        """The frame of a quiz not written yet: a waiting place per question asked for."""
        settings = QuizSettings.parse(instructions)
        return cls(
            instructions=instructions,
            asked=settings.questions,
            difficulty=settings.difficulty,
            questions=places(settings.questions or 0),
        )

    @property
    def shown(self) -> tuple[DraftQuestion, ...]:
        return tuple(question for question in self.questions if not question.spare)

    def to_json(self) -> dict[str, Any]:
        return {
            "instructions": self.instructions,
            "asked": self.asked,
            "difficulty": self.difficulty,
            "parts": list(self.parts),
            "questions": [_question_json(question) for question in self.questions],
            "version": self.version,
            "closed": self.closed,
        }

    @classmethod
    def from_json(cls, value: Mapping[str, Any] | None) -> QuizDraft | None:
        if value is None:
            return None
        return cls(
            instructions=value["instructions"],
            asked=value["asked"],
            difficulty=value["difficulty"],
            parts=tuple(value["parts"]),
            questions=tuple(_question_of(entry) for entry in value["questions"]),
            version=value["version"],
            closed=value["closed"],
        )


def places(count: int, start: int = 1) -> tuple[DraftQuestion, ...]:
    return tuple(DraftQuestion(f"q{number}") for number in range(start, start + count))


def _question_json(entry: DraftQuestion) -> dict[str, Any]:
    question = entry.question
    return {
        "id": entry.id,
        "state": entry.state,
        "question": (
            {
                "topic": question.topic,
                "text": question.text,
                "options": list(question.options),
                "answer": question.answer,
                "explanation": question.explanation,
                "source": (
                    {"label": question.source.label, "href": question.source.href}
                    if question.source is not None
                    else None
                ),
            }
            if question is not None
            else None
        ),
        # Only what is set: most places carry none of these.
        **{name: True for name in ("edited", "rewrite", "kept", "spare") if getattr(entry, name)},
        **({"note": entry.note} if entry.note else {}),
    }


def _question_of(value: Mapping[str, Any]) -> DraftQuestion:
    stored = value["question"]
    question = None
    if stored is not None:
        first, second, third, fourth = stored["options"]
        source = stored["source"]
        question = QuizQuestion(
            topic=stored["topic"],
            text=stored["text"],
            options=(first, second, third, fourth),
            answer=stored["answer"],
            explanation=stored["explanation"],
            source=QuizSource(source["label"], source["href"]) if source is not None else None,
        )
    return DraftQuestion(
        id=value["id"],
        state=value["state"],
        question=question,
        edited=value.get("edited", False),
        rewrite=value.get("rewrite", False),
        note=value.get("note", ""),
        kept=value.get("kept", False),
        spare=value.get("spare", False),
    )


# -- The owner's changes ------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class QuestionEdit:
    """The owner's words for one question."""

    text: str
    options: Sequence[str]
    answer: int
    explanation: str = ""


def edited(draft: QuizDraft, question_id: str, edit: QuestionEdit) -> QuizDraft:
    """``draft`` with the owner's question in the place: it keeps its part and its source."""
    entry = _open_place(draft, question_id)
    text, explanation = _line(edit.text), _line(edit.explanation)
    options = [_line(option) for option in edit.options]
    if not text:
        raise InvalidArgument.for_field("text", "text is required.")
    if len(options) != len(LETTERS) or not all(options):
        raise InvalidArgument.for_field("options", "A question has exactly four options, none empty.")
    if entry.question is None and entry.state != "failed":
        raise FailedPrecondition("This question is not written yet.")
    first, second, third, fourth = options
    before = entry.question
    question = QuizQuestion(
        topic=before.topic if before is not None else "",
        text=text,
        options=(first, second, third, fourth),
        answer=edit.answer,
        explanation=explanation,
        source=before.source if before is not None else None,
    )
    return _with(draft, DraftQuestion(entry.id, "done", question, edited=True, spare=entry.spare))


def asked_again(draft: QuizDraft, question_id: str, note: str = "", *, overwrite: bool = False) -> QuizDraft:
    """``draft`` with another question asked for in the place. The run writes it with its next
    rewrites; a stopped quiz, when it goes on. An edited question needs ``overwrite``."""
    entry = _open_place(draft, question_id)
    if entry.edited and not overwrite:
        raise FailedPrecondition("This question was edited; confirm before replacing it.", reason=QUESTION_EDITED)
    if entry.question is None and entry.state != "failed":
        raise FailedPrecondition("This question is not written yet.")
    # A place without a question has nothing to replace: it is simply still to be written.
    return _with(
        draft,
        replace(
            entry, state="waiting", edited=False, kept=False, rewrite=entry.question is not None, note=_line(note)
        ),
    )


def _open_place(draft: QuizDraft, question_id: str) -> DraftQuestion:
    if draft.closed:
        raise FailedPrecondition("The quiz is finished: change it as a quiz.", reason=DRAFT_CLOSED)
    for entry in draft.questions:
        if entry.id == question_id:
            return entry
    raise NotFound(f"The quiz being written has no question '{question_id}'.")


def _with(draft: QuizDraft, entry: DraftQuestion) -> QuizDraft:
    return replace(
        draft, questions=tuple(entry if known.id == entry.id else known for known in draft.questions)
    )


def _line(value: str) -> str:
    return " ".join(value.split())


# -- After a run --------------------------------------------------------------------------------


def left_over(draft: QuizDraft | None) -> QuizDraft | None:
    """What stays of a draft once its quiz is stored: the places whose question never passed,
    so they can be written later; ``None`` when there is none (or the draft is an older quiz's)."""
    if draft is None or not draft.closed:
        return None
    failed = tuple(
        DraftQuestion(entry.id, "failed") for entry in draft.shown if entry.state == "failed"
    )
    if not failed:
        return None
    return replace(draft, asked=len(failed), questions=failed, closed=False, version=draft.version + 1)


def stopped(draft: QuizDraft | None, *, published: bool) -> QuizDraft | None:
    """The draft a run left behind when it failed or was stopped. What was being written waits;
    a draft with no question at all is dropped. With a stored quiz (``published``) the places
    being written again have failed again."""
    if draft is None:
        return None
    if published:
        questions = tuple(DraftQuestion(entry.id, "failed") for entry in draft.shown)
    else:
        questions = tuple(
            replace(entry, state="waiting") if entry.state == "writing" else entry
            for entry in draft.questions
        )
        if not any(entry.question is not None for entry in questions):
            return None
    if questions == draft.questions and not draft.closed:
        return draft
    return replace(draft, questions=questions, closed=False, version=draft.version + 1)


__all__ = [
    "DRAFT_CLOSED",
    "QUESTION_EDITED",
    "DraftQuestion",
    "DraftState",
    "QuestionEdit",
    "QuizDraft",
    "asked_again",
    "edited",
    "left_over",
    "places",
    "stopped",
]
