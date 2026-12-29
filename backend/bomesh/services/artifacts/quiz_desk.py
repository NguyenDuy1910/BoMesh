"""Where the quiz writer lays out its questions: the places it fills, kept in step with the stored draft.

The writer (``quiz_writer.py``) works on :class:`Slot` rows in memory. At the
points where it already has something to say — a question closed in the streamed
answer, a verdict, a rewrite — :class:`QuizDesk` stores them as the draft
(``quiz_draft.py``) and, under the same row lock, takes what the owner did
meanwhile: an edited question is theirs from then on, one they want replaced is
written again. A job that revises a stored quiz has no draft: its desk is idle.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from bomesh.db.models import Artifact
from bomesh.services.artifacts.authoring import Workbench
from bomesh.services.artifacts.quiz import QuizQuestion
from bomesh.services.artifacts.quiz_draft import DraftQuestion, QuizDraft


@dataclass(slots=True)
class Slot:
    """One place of the quiz being written: what the model last wrote for it and why it failed."""

    id: str = ""
    #: The model's JSON for the place (shown to it again when the place is rewritten).
    entry: Any = None
    question: QuizQuestion | None = None
    #: The code of every failure of the place so far, in order (``quiz_writer._REASONS``).
    failures: list[str] = field(default_factory=list)
    #: Set once its question passed: whether its level fits what was asked.
    fits: bool | None = None
    #: The question is the owner's: it is not checked, not rewritten and never cut.
    edited: bool = False
    #: The owner asked for another question here instead of ``previous``; cleared once the
    #: draft shows what came of it.
    rewrite: bool = False
    note: str = ""
    previous: QuizQuestion | None = None
    previous_edited: bool = False
    #: Times the owner's request was tried.
    attempts: int = 0
    kept: bool = False

    def take(self, question: QuizQuestion) -> None:
        """The owner's words: the place is done."""
        self.question, self.fits, self.edited = question, True, True
        self.rewrite, self.previous, self.kept = False, None, False

    def ask_again(self, entry: DraftQuestion) -> None:
        question = entry.question
        assert question is not None
        self.previous, self.previous_edited = question, self.edited
        self.entry = {
            "topic": question.topic,
            "question": question.text,
            "options": list(question.options),
            "answer": question.answer,
            "explanation": question.explanation,
        }
        self.rewrite, self.note, self.attempts, self.kept = True, entry.note, 0, False
        self.question, self.fits, self.edited = None, None, False
        self.failures.append("asked")

    def restore(self) -> None:
        """No other question could be written: the one before stays."""
        self.question, self.fits, self.edited = self.previous, True, self.previous_edited
        self.kept = True


class QuizDesk:
    """The stored draft of the quiz a job writes (idle without ``bench``: every call does nothing)."""

    def __init__(self, bench: Workbench | None, draft: QuizDraft | None = None) -> None:
        self._bench = bench
        self._draft = draft

    @property
    def idle(self) -> bool:
        return self._bench is None

    async def open(self, instructions: str | None) -> None:
        """Lay the frame before anything is read: what was asked for, a place per question."""
        await self._store(lambda _: QuizDraft.opened(instructions))

    async def take_over(self, slots: Sequence[Slot], free: Sequence[str]) -> None:
        """Go on from a draft: the places ``free`` are empty again, a question no slot holds is gone."""
        held, empty = {slot.id for slot in slots}, set(free)
        await self._store(
            lambda draft: replace(
                draft,
                closed=False,
                questions=tuple(
                    DraftQuestion(entry.id) if entry.id in empty else entry
                    for entry in draft.questions
                    if entry.id in empty or entry.id in held
                ),
            )
        )

    async def plan(self, parts: Sequence[str], asked: int | None) -> None:
        """The parts the model planned, and the number of questions the request's own words name."""

        def planned(draft: QuizDraft) -> QuizDraft:
            wanted = draft.asked or asked
            known = {entry.id for entry in draft.questions}
            added = [
                DraftQuestion(f"q{number}")
                for number in range(1, (wanted or 0) + 1)
                if f"q{number}" not in known
            ]
            return replace(
                draft,
                asked=wanted,
                parts=draft.parts or tuple(dict.fromkeys(part for part in parts if part)),
                questions=(*draft.questions, *added),
            )

        await self._store(planned)

    async def written(self, slots: Sequence[Slot], coming: str | None) -> None:
        """Store the questions closed so far while the answer still streams; ``coming`` is the
        place the model writes now."""
        await self._store(lambda draft: merged(draft, slots, writing={coming} if coming else ()))

    async def sync(self, slots: Sequence[Slot], *, writing: Collection[str] = ()) -> None:
        """Store what the slots say now and take what the owner changed meanwhile."""
        await self._store(lambda draft: laid_out(draft, slots, writing))

    async def finish(self, slots: Sequence[Slot]) -> bool:
        """Close the draft: the quiz is stored from these slots. ``False`` when the owner has just
        asked for another question: it is written first."""
        if self.idle:
            return True
        open_ = False

        def closing(draft: QuizDraft) -> QuizDraft:
            nonlocal open_
            draft = laid_out(draft, slots)
            open_ = any(slot.rewrite for slot in slots)
            if open_:
                return draft
            questions = tuple(
                replace(entry, state="failed") if entry.question is None else entry
                for entry in draft.questions
            )
            return replace(draft, questions=questions, closed=True)

        await self._store(closing)
        return not open_

    async def _store(self, change: Any) -> None:
        if self._bench is None:
            return

        def apply(artifact: Artifact) -> bool:
            draft = QuizDraft.from_json(artifact.quiz_draft)
            changed = change(draft if draft is not None else self._draft)
            if changed == draft:
                return False
            version = draft.version if draft is not None else 0
            self._draft = replace(changed, version=version + 1)
            artifact.quiz_draft = self._draft.to_json()
            return True

        await self._bench.change_artifact(apply)


def merged(draft: QuizDraft, slots: Sequence[Slot], *, writing: Collection[str] = ()) -> QuizDraft:
    """``draft`` with what ``slots`` say; a slot whose place the owner changed takes their change.

    Places without a slot stay as they are, except the one named in ``writing``.
    A slot of a place the draft does not have yet adds it (``spare`` beyond the
    number asked for).
    """
    entries = {entry.id: entry for entry in draft.questions}
    for slot in slots:
        entries[slot.id] = _entry(entries.get(slot.id), slot, writing)
    for place in writing:
        known = entries.get(place, DraftQuestion(place))
        if known.question is None:
            entries[place] = replace(known, state="writing")
    asked = draft.asked
    questions = tuple(
        replace(entry, spare=asked is not None and index >= asked)
        for index, entry in enumerate(entries.values())
    )
    return replace(draft, questions=questions)


def _entry(stored: DraftQuestion | None, slot: Slot, writing: Collection[str]) -> DraftQuestion:
    if stored is not None and stored.edited:
        assert stored.question is not None
        if not slot.edited or slot.question != stored.question:
            slot.take(stored.question)
        return stored
    if stored is not None and stored.rewrite and not slot.rewrite:
        slot.ask_again(stored)
    if slot.rewrite and slot.fits is not None:
        slot.rewrite, slot.previous = False, None
    if slot.rewrite:
        # The question it replaces stays in view until the new one passes.
        busy = slot.id in writing or slot.question is not None
        return DraftQuestion(
            slot.id, "writing" if busy else "waiting", slot.previous, rewrite=True, note=slot.note
        )
    if slot.question is not None:
        state = "done" if slot.fits is not None else "checking"
        return DraftQuestion(slot.id, state, slot.question, edited=slot.edited, kept=slot.kept)
    return DraftQuestion(slot.id, "writing" if slot.id in writing else "waiting")


def laid_out(draft: QuizDraft, slots: Sequence[Slot], writing: Collection[str] = ()) -> QuizDraft:
    """:func:`merged` once the answer has ended: a place the model did not get to waits (or is
    gone, when no number was asked for), and :func:`chosen_first` decides which are shown."""
    draft = merged(draft, slots, writing=writing)
    filled = {slot.id for slot in slots}
    questions = tuple(
        replace(entry, state="waiting") if entry.state == "writing" and entry.id not in filled else entry
        for entry in draft.questions
        if draft.asked is not None or entry.id in filled or entry.question is not None
    )
    return chosen_first(replace(draft, questions=questions), slots)


def chosen_first(draft: QuizDraft, slots: Sequence[Slot]) -> QuizDraft:
    """Once the answer is written, a spare that stands takes the place of a question that does
    not: which places are shown, the number asked for, in the order they were written."""
    if draft.asked is None or len(draft.questions) <= draft.asked:
        return draft
    by_id = {slot.id: slot for slot in slots}

    def rank(entry: DraftQuestion) -> int:
        slot = by_id.get(entry.id)
        if entry.edited or entry.rewrite:
            return 0
        if entry.question is None:
            return 4
        if slot is not None and slot.fits is None:
            return 2
        return 3 if slot is not None and not slot.fits else 1

    order = sorted(range(len(draft.questions)), key=lambda index: (rank(draft.questions[index]), index))
    shown = set(order[: draft.asked])
    return replace(
        draft,
        questions=tuple(
            replace(entry, spare=index not in shown) for index, entry in enumerate(draft.questions)
        ),
    )


__all__ = ["QuizDesk", "Slot", "chosen_first", "laid_out", "merged"]
