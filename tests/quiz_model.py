"""The agent model of a quiz generation: a scripted writer and a check that solves what it wrote.

A quiz generation asks the model to write questions and then, in separate
requests, to solve them without their key and to rewrite the ones that failed
(``quiz_writer.py``). The writer's answers are scripted by the test, one per
writing request, and so are the rewrites (none scripted: the model rewrites
nothing); every check request is answered here from what the writer was
scripted to know: the text of each question's correct option, found again
among the options the check request lists (the server rearranges them). A test
makes the check disagree, stay undecided, flag a repeat or name a level per
question, or scripts a check answer word for word.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from bomesh.runtime import AppRuntime
from bomesh.services.artifacts import quiz_writer
from native_responses import ScriptedResponsesTransport, completed, created, message

LETTERS = "ABCD"
_CHECKED_QUESTION = re.compile(
    r"^(\d+)\. (.*) \((passage (\d+)|no passage)\)\n"
    r"   A\. (.*)\n   B\. (.*)\n   C\. (.*)\n   D\. (.*)$",
    re.MULTILINE,
)


def request_text(request: Mapping[str, Any]) -> str:
    """The user text of one recorded model request."""
    texts: list[str] = []
    for item in request["input"]:
        content = item.get("content") if isinstance(item, Mapping) else None
        if isinstance(content, str):
            texts.append(content)
        for part in content if isinstance(content, list) else []:
            if isinstance(part, Mapping) and isinstance(part.get("text"), str):
                texts.append(part["text"])
    return "\n".join(texts)


def quiz_answer(*questions: Mapping[str, Any], requested: int | None = None) -> str:
    """The writer's answer holding ``questions``, fenced as a model often writes it."""
    data: dict[str, Any] = {"questions": list(questions)}
    if requested is not None:
        data = {"requested_questions": requested, **data}
    return "```json\n" + json.dumps(data, ensure_ascii=False) + "\n```"


@dataclass(frozen=True, slots=True)
class CheckedQuestion:
    """One question as a check request shows it."""

    number: int
    text: str
    #: The number of the passage it names in that request (``None``: no passage).
    passage: int | None
    options: tuple[str, str, str, str]


def _key(text: str) -> str:
    return " ".join(text.split()).casefold()


class QuizModel(ScriptedResponsesTransport):
    """Writing requests take the scripted answers in order; check requests are solved.

    ``writing``, ``rewrites`` and ``checks`` hold the requests of each kind
    (``requests`` all of them, in order) and ``checked`` the questions each
    check request listed. Questions are named by their text (case and spacing aside):

    - ``differing``: solved to another option than the writer's;
    - ``undecided``: not decided at all (``null``);
    - ``unsupported``: not decided while the question names a passage;
    - ``repeating``: ``{text: the earlier question it repeats}``;
    - ``levels``: the level the check sees (default ``balanced``);
    - ``check_answers``: answers given word for word to the next check requests.
    """

    def __init__(self) -> None:
        super().__init__([])
        self.writing: list[dict[str, Any]] = []
        self.rewrites: list[dict[str, Any]] = []
        self.checks: list[dict[str, Any]] = []
        self.checked: list[list[CheckedQuestion]] = []
        self.differing: set[str] = set()
        self.undecided: set[str] = set()
        self.unsupported: set[str] = set()
        self.repeating: dict[str, str] = {}
        self.levels: dict[str, str] = {}
        self.check_answers: list[str] = []
        #: Questions a check listed that no scripted answer wrote: they stay undecided.
        self.unknown: list[str] = []
        self._answers: list[Sequence[str]] = []
        self._rewritten: list[str] = []
        self._correct: dict[str, str] = {}

    # -- The script -------------------------------------------------------------------------

    def write(self, *questions: Mapping[str, Any], requested: int | None = None) -> None:
        """Script the next writing answer: ``questions`` as the model's JSON."""
        for question in questions:
            options, answer = question.get("options"), question.get("answer")
            # A question the server must refuse may have no usable key: it is never checked.
            if isinstance(options, list) and type(answer) is int and 0 <= answer < len(options):
                self.knows(str(question.get("question")), str(options[answer]))
        self._answers.append([quiz_answer(*questions, requested=requested)])

    def rewrite(self, *questions: Mapping[str, Any]) -> None:
        """Script the next rewrite answer: ``questions`` as the model's JSON (each may name
        the ``number`` of the question it replaces)."""
        for question in questions:
            options, answer = question.get("options"), question.get("answer")
            if isinstance(options, list) and type(answer) is int and 0 <= answer < len(options):
                self.knows(str(question.get("question")), str(options[answer]))
        self._rewritten.append(quiz_answer(*questions))

    def say(self, *deltas: str, knows: Mapping[str, str] | None = None) -> None:
        """Script the next writing answer word for word, streamed as ``deltas``.

        ``knows`` names the correct option of each question it holds, both as
        the quiz is expected to store them: ``{question text: option text}``.
        """
        self._answers.append(deltas)
        for question, option in (knows or {}).items():
            self.knows(question, option)

    def knows(self, question: str, option: str) -> None:
        """The writer's key for ``question``: the text of its correct option."""
        self._correct[_key(question)] = _key(option)

    # -- The model --------------------------------------------------------------------------

    async def stream_response(self, *, input: Any, model: Any = None, **params: Any) -> Any:
        request = {"input": list(input), "model": model, **params}
        self.requests.append(request)
        if params.get("instructions") == quiz_writer._CHECK_SYSTEM:
            self.checks.append(request)
            listed = self._listed(request_text(request))
            self.checked.append(listed)
            deltas: Sequence[str] = [
                self.check_answers.pop(0) if self.check_answers else self._solved(listed)
            ]
        elif str(params.get("instructions")).startswith(quiz_writer._REWRITE_SYSTEM):
            self.rewrites.append(request)
            deltas = [self._rewritten.pop(0) if self._rewritten else quiz_answer()]
        else:
            self.writing.append(request)
            if len(self.writing) > len(self._answers):
                raise AssertionError("the writer was asked more often than it was scripted")
            deltas = self._answers[len(self.writing) - 1]
        events = [
            *created(),
            *message(item_id=f"msg_{len(self.requests)}", output_index=0, deltas=deltas),
            *completed(),
        ]

        async def iterator() -> Any:
            for event in events:
                yield event

        return iterator()

    @staticmethod
    def _listed(text: str) -> list[CheckedQuestion]:
        questions = text.split("\n\nPassages:\n", 1)[0]
        return [
            CheckedQuestion(
                number=int(match.group(1)),
                text=match.group(2),
                passage=int(match.group(4)) if match.group(4) else None,
                options=(match.group(5), match.group(6), match.group(7), match.group(8)),
            )
            for match in _CHECKED_QUESTION.finditer(questions)
        ]

    def _solved(self, listed: Sequence[CheckedQuestion]) -> str:
        numbers = {_key(question.text): question.number for question in listed}
        differing, undecided, unsupported = (
            {_key(text) for text in texts}
            for texts in (self.differing, self.undecided, self.unsupported)
        )
        repeating = {_key(text): _key(earlier) for text, earlier in self.repeating.items()}
        levels = {_key(text): level for text, level in self.levels.items()}
        answers: list[dict[str, Any]] = []
        for question in listed:
            key = _key(question.text)
            options = [_key(option) for option in question.options]
            correct = self._correct.get(key)
            letter: str | None = None
            if correct is None or correct not in options:
                self.unknown.append(question.text)
            elif key not in undecided and not (key in unsupported and question.passage is not None):
                position = options.index(correct) + (1 if key in differing else 0)
                letter = LETTERS[position % len(LETTERS)]
            answers.append(
                {
                    "question": question.number,
                    "answer": letter,
                    "level": levels.get(key, "balanced"),
                    "repeats": numbers.get(repeating.get(key, "")),
                }
            )
        return json.dumps({"answers": answers})


def quiz_model(runtime: AppRuntime, *answers: Sequence[Mapping[str, Any]] | str) -> QuizModel:
    """Make ``runtime``'s agent model a :class:`QuizModel` whose writer answers ``answers``
    in order: each a list of questions, or a text given word for word."""
    model = QuizModel()
    for answer in answers:
        if isinstance(answer, str):
            model.say(answer)
        else:
            model.write(*answer)
    runtime._agent_transport = model  # type: ignore[assignment]
    return model


__all__ = ["CheckedQuestion", "QuizModel", "quiz_answer", "quiz_model", "request_text"]
