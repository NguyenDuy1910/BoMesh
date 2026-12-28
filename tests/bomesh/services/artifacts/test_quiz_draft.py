"""The draft of a quiz: what the generation and the owner each may change, and reading a streamed answer."""

from __future__ import annotations

import json
from dataclasses import replace

import pytest

from bomesh.errors import FailedPrecondition
from bomesh.services.artifacts.quiz import QuestionScanner, QuizQuestion, QuizSource, planned
from bomesh.services.artifacts.quiz_desk import Slot, laid_out, merged
from bomesh.services.artifacts.quiz_draft import QuestionEdit, QuizDraft, asked_again, edited, left_over, stopped


def quiz_question(text: str) -> QuizQuestion:
    return QuizQuestion("Topic", text, ("a", "b", "c", "d"), 1, "Why.", QuizSource("Doc, p. 1", "/doc/x"))


MINE = QuestionEdit("Mine?", ("1", "2", "3", "4"), 2, "Because.")


def test_a_draft_survives_storage_and_is_only_as_new_as_its_version() -> None:
    draft = QuizDraft.opened("Questions: 2\nDifficulty: hard")
    draft = merged(draft, [Slot("q1", question=quiz_question("One?"))], writing={"q2"})
    draft = asked_again(draft, "q1", "shorter")

    assert QuizDraft.from_json(json.loads(json.dumps(draft.to_json()))) == draft
    assert (draft.asked, draft.difficulty, [q.state for q in draft.questions]) == (2, "hard", ["waiting", "writing"])


def test_storing_the_same_slots_twice_changes_nothing() -> None:
    slots = [Slot("q1", question=quiz_question("One?")), Slot("q2", question=quiz_question("Two?"), fits=True)]
    once = merged(QuizDraft.opened("Questions: 3"), slots, writing={"q3"})

    assert merged(once, slots, writing={"q3"}) == once
    assert [q.state for q in once.questions] == ["checking", "done", "writing"]


@pytest.mark.parametrize("fits", [None, True, False])
def test_the_owners_words_stand_whatever_the_run_decides_later(fits: bool | None) -> None:
    slot = Slot("q1", question=quiz_question("One?"))
    draft = edited(merged(QuizDraft.opened("Questions: 1"), [slot]), "q1", MINE)
    # The verdict (or a rewrite) lands after the edit.
    slot.question, slot.fits = (None if fits is None else quiz_question("Another?")), fits

    after = laid_out(draft, [slot])

    [entry] = after.questions
    assert entry.edited and entry.state == "done" and entry.question is not None
    assert (entry.question.text, entry.question.source) == ("Mine?", quiz_question("One?").source)
    assert slot.question == entry.question and slot.fits is True and slot.edited


def test_a_replaced_question_stays_in_view_until_another_passes_and_can_be_replaced_again() -> None:
    slot = Slot("q1", question=quiz_question("One?"), fits=True)
    draft = merged(QuizDraft.opened("Questions: 1"), [slot])
    for new in ("Two?", "Three?"):
        shown = draft.questions[0].question
        draft = merged(asked_again(draft, "q1"), [slot], writing={"q1"})
        assert draft.questions[0].question == shown and draft.questions[0].state == "writing"
        slot.question = quiz_question(new)
        draft = merged(draft, [slot])
        assert draft.questions[0].question == shown  # written, not checked yet
        slot.fits = True
        draft = merged(draft, [slot])
        assert draft.questions[0].question == quiz_question(new) and not draft.questions[0].rewrite


def test_an_edited_question_is_replaced_only_when_said_so() -> None:
    draft = edited(merged(QuizDraft.opened("Questions: 1"), [Slot("q1", question=quiz_question("One?"))]), "q1", MINE)

    with pytest.raises(FailedPrecondition):
        asked_again(draft, "q1")
    assert asked_again(draft, "q1", overwrite=True).questions[0].rewrite


def test_a_closed_draft_takes_no_change() -> None:
    draft = replace(merged(QuizDraft.opened("Questions: 1"), [Slot("q1", question=quiz_question("One?"))]), closed=True)

    with pytest.raises(FailedPrecondition):
        edited(draft, "q1", MINE)
    with pytest.raises(FailedPrecondition):
        asked_again(draft, "q1")


def test_a_spare_stands_in_for_a_failed_question_but_never_for_the_owners() -> None:
    slots = [Slot(f"q{n}", question=quiz_question(f"{n}?"), fits=True) for n in (1, 2, 3)]
    draft = merged(QuizDraft.opened("Questions: 2"), slots)
    assert [q.id for q in draft.shown] == ["q1", "q2"]

    slots[0].question, slots[0].fits = None, None
    assert [q.id for q in laid_out(draft, slots).shown] == ["q2", "q3"]

    mine = edited(draft, "q1", MINE)
    assert [q.id for q in laid_out(mine, slots).shown] == ["q1", "q2"]


def test_what_a_run_leaves_behind() -> None:
    draft = merged(QuizDraft.opened("Questions: 3"), [Slot("q1", question=quiz_question("One?"))], writing={"q2"})

    kept = stopped(draft, published=False)
    assert kept is not None and [q.state for q in kept.questions] == ["checking", "waiting", "waiting"]
    # Nothing written: there is nothing to go on from.
    assert stopped(QuizDraft.opened("Questions: 3"), published=False) is None
    # Stored: only the places that never passed remain; an open draft is an older quiz's.
    closed = replace(
        draft, closed=True, questions=(draft.questions[0], *(replace(q, state="failed") for q in draft.questions[1:]))
    )
    rest = left_over(closed)
    assert rest is not None and [(q.id, q.state) for q in rest.questions] == [("q2", "failed"), ("q3", "failed")]
    assert left_over(draft) is None


@pytest.mark.parametrize("size", [1, 2, 7, 1000])
def test_a_streamed_answer_gives_each_question_once_however_it_is_cut(size: int) -> None:
    questions = [{"question": 'Set {a, b} "or" [c]?', "n": n, "nested": {"x": [1]}} for n in range(3)]
    answer = "```json\n" + json.dumps({"requested_questions": 3, "parts": ["A", "B"], "questions": questions})
    scanner = QuestionScanner()
    closed = [raw for end in range(size, len(answer) + size, size) for raw in scanner.feed(answer[:end])]

    assert [json.loads(raw) for raw in closed] == questions
    assert scanner.count == 3 and scanner.feed(answer) == []
    assert scanner.head is not None and planned(scanner.head) == (["A", "B"], 3)


def test_an_answer_without_a_plan_plans_nothing() -> None:
    scanner = QuestionScanner()
    scanner.feed('[{"question": "One?"}')

    assert (scanner.count, planned(scanner.head or "")) == (1, ([], None))
