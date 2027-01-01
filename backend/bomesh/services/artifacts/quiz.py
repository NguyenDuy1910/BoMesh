"""A QUIZ's text: its request, the passages it is written from, the model's answer and the canonical Markdown.

What a quiz asks for travels in ``generationInstructions`` as lines
(:class:`QuizSettings`). The canonical text (``api_design.md`` "Artifact") is
the only form a quiz revision is stored in::

    ## Questions

    ### Topic

    1. Question?
       A. …
       B. …
       C. …
       D. …

    ## Answer key

    1. B — One-sentence explanation. [Document title, p. 14](/doc/{item}?rev=…&ver=…&ref=…)

The server writes every source link from the passage the question was
grounded in, with the reader address the web client builds for a citation
(``apps/web/src/modules/knowledge/reader/links.ts``); a link the model wrote
is removed. This module also owns the Markdown link grammar other exports
print (:func:`link_labels`). Everything here is pure: no I/O, no model call.
"""

from __future__ import annotations

import hashlib
import math
import re
import unicodedata
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Annotated, Any
from urllib.parse import quote_plus, unquote
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, ValidationError

from bomesh.document_structure import CitationTarget, Highlight
from bomesh.knowledge import Evidence
from bomesh.services.artifacts.answers import json_value, restore_latex

#: Characters of source text one quiz prompt carries, shared by all its sources.
SOURCE_CHARACTERS = 48_000
#: A sampled passage cut shorter than this is left out rather than sent.
MIN_CUT_CHARACTERS = 200
QUESTIONS_HEADING = "## Questions"
ANSWER_KEY_HEADING = "## Answer key"
#: Headings a reader also accepts for the answer key (a teacher may have translated it).
ANSWER_KEY_HEADINGS = (ANSWER_KEY_HEADING, "## Đáp án")
LETTERS = "ABCD"
DIFFICULTIES = ("easy", "balanced", "hard")
#: Questions kept when the request names no number (question-rules.md says the same to the model).
MAX_UNASKED_QUESTIONS = 15
#: The most questions one quiz holds, whoever asks.
MAX_QUESTIONS = 40

#: A Markdown link or image: ``[label](url "title")``; ``\`` escapes in the label.
_LINK = re.compile(r"!?\[((?:\\.|[^\\\]])*)\]\(\s*<?[^()\s<>]*>?(?:\s+\"[^\"]*\")?\s*\)")
#: A reader link as the server writes it: an escaped label and a ``/doc/`` address.
_DOC_LINK = re.compile(r"\[((?:\\.|[^\\\]])*)\]\((/doc/[^\s()]+)\)")
_SOURCE_LINK = re.compile(_DOC_LINK.pattern + r"\s*$")
#: Markdown escapes only ASCII punctuation; a backslash before anything else is a backslash.
_ESCAPED = re.compile(r"\\([!-/:-@\[-`{-~])")
_AUTOLINK = re.compile(r"<(?:https?|mailto):[^>]*>", re.IGNORECASE)
_DOC_PATH = re.compile(r"(?<![\w/])/doc/\S+")
_MARKER = re.compile(r"\s*\[\d+(?:\s*[,;]\s*\d+)*\]")
#: A list number before a question: ``1.`` or ``1)`` and a space (never ``3.5%``).
_NUMBERED = re.compile(r"^\d+[.)]\s+")
_ROMAN = r"(?=[MDCLXVI])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})"
#: A part number before a topic: ``2.``, ``2)``, ``2:``, ``2 -`` or a Roman ``II.`` / ``II)``, and a space.
_NUMBERED_PART = re.compile(rf"^(?:\d+(?:[.)]|\s*[:–—-])|{_ROMAN}[.)])\s+")
_LEADING_LETTER = re.compile(r"^[A-Da-d][.)]\s+")
_QUESTION_LINE = re.compile(r"^(\d+)[.)]\s+(.+)$")
_KEY_LINE = re.compile(r"^(\d+)[.)]\s+([A-D])\b(.*)$")
_OPTION_LINE = re.compile(r"^\s+([A-D])[.)]\s+(.+)$")
_KEY_SEPARATOR = re.compile(r"^\s*[—–:-]\s*")
#: A number an option starts with: ``12``, ``-3,5``, ``0.25`` (a unit may follow).
_LEADING_NUMBER = re.compile(r"^[-−]?\d+(?:[.,]\d+)?(?![\d.,]*\d)")
_REQUEST_LINE = re.compile(r"^\s*(questions|difficulty|focus)\s*:\s*(.*?)\s*$", re.IGNORECASE)
#: An option that points at other options. Options are shuffled, so such an option means
#: nothing on the printed paper. Letters are matched upper-case only: ``cả a và b`` is
#: algebra, ``cả A và B`` names options.
_POINTS_AT_OPTIONS = re.compile(
    r"(?i:\b(?:all|none|both|neither|any)\s+of\s+the\s+(?:above|previous|preceding|others|other\s+(?:options|answers|choices))\b)"
    r"|(?i:\ball\s+the\s+above\b)"
    r"|(?i:^(?:all|none|both|neither)\s+of\s+these\W*$)"
    r"|(?i:\b(?:both|neither|either|only))\s+[A-D]\s*(?:,\s*[A-D]\s*)*(?i:and|or|nor|&)\s+[A-D]\b"
    r"|\b[A-D]\s*(?:,\s*[A-D]\s*)*(?i:and|&)\s+[A-D]\s+(?i:are\s+(?:both\s+)?(?:correct|true|right|wrong|false))"
    r"|(?i:\btất\s+cả\s+(?:(?:các|những)\s+)?(?:đáp\s+án|phương\s+án|ý|câu\s+trả\s+lời|câu|lựa\s+chọn)\s+(?:trên|đã\s+nêu|kể\s+trên|đều)\b)"
    r"|(?i:\btất\s+cả\s+đều\s+(?:đúng|sai)\b)"
    r"|(?i:\bkhông\s+(?:có\s+)?(?:đáp\s+án|phương\s+án|ý|câu\s+trả\s+lời|câu|lựa\s+chọn)\s+nào\b)"
    r"|(?i:\bcả\s+(?:hai|ba|bốn)\s+(?:đáp\s+án|phương\s+án|ý|câu|lựa\s+chọn)\s*(?:trên|đều|$))"
    r"|(?i:\b(?:cả|chỉ))\s+[A-D]\s*(?:,\s*[A-D]\s*)*(?i:và|lẫn)\s+[A-D]\b"
    r"|\b[A-D]\s*(?:,\s*[A-D]\s*)*(?i:và|lẫn)\s+[A-D]\s+(?i:đều|cùng)\b"
    r"|(?i:\b(?:đáp\s+án|phương\s+án|lựa\s+chọn))\s+[A-D]\s*(?i:và|,)\s*[A-D]\b"
)
#: An explanation that names an option by its letter or its place ("option B", "đáp án
#: đúng là C", "the second option", "phương án thứ hai", "B. …" at its start). The paper
#: prints the options shuffled, so such a reference points at the wrong one. Narrow on
#: purpose: a letter only after one of these words, and upper-case (``answer a question``,
#: ``vitamin D`` pass).
_NAMES_OPTION = re.compile(
    r"(?i:\b(?:options?|answers?|choices?|đáp\s+án|phương\s+án|lựa\s+chọn|câu\s+trả\s+lời|ý)"
    r"(?:\s+(?:đúng|sai|correct|right|wrong|incorrect))?(?:\s+(?:là|is|was))?)\s*\(?[A-D]\)?(?![\w'’])"
    r"|(?i:\b(?:first|second|third|fourth|last)\s+(?:option|answer|choice)s?\b)"
    r"|(?i:\b(?:đáp\s+án|phương\s+án|lựa\s+chọn|câu\s+trả\s+lời)\s+(?:thứ\s+(?:nhất|hai|ba|tư|bốn|[1-4])|đầu\s+tiên|cuối\s+cùng)\b)"
    r"|^\(?[A-D]\)?\s*(?:[.:)–—-]\s|(?i:(?:is|là|đúng|sai)\b))"
)
#: A correct option this many times as long as the longest other one, and this many
#: characters longer, gives the answer away by its length.
_LONGER_RATIO, _LONGER_BY = 1.5, 20


def _not_bool(value: Any) -> Any:
    if isinstance(value, bool):
        raise ValueError("a number is expected")
    return value


#: A number the model wrote (``true`` is not 1).
_Number = Annotated[int, BeforeValidator(_not_bool)]


# -- The request --------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class QuizSettings:
    """What a quiz asks for, written into ``generationInstructions`` as lines.

    ``Questions: 10`` caps the questions kept (without it the model writes as many
    as the material supports, at most ``MAX_UNASKED_QUESTIONS``), ``Difficulty:
    easy | balanced | hard`` and ``Focus: …`` are read by the model. Each line is
    optional; other text in the instructions is the person's own and passes as it is.
    """

    questions: int | None = None
    difficulty: str | None = None
    focus: str | None = None

    def __post_init__(self) -> None:
        if self.questions is not None and self.questions < 1:
            raise ValueError("a quiz asks for at least one question")
        if self.difficulty is not None and self.difficulty not in DIFFICULTIES:
            raise ValueError(f"difficulty is one of {', '.join(DIFFICULTIES)}")

    def instructions(self) -> str:
        """The ``generationInstructions`` of this request (``""`` when it asks for nothing)."""
        focus = _one_line(self.focus or "")
        lines = [
            f"Questions: {self.questions}" if self.questions is not None else "",
            f"Difficulty: {self.difficulty}" if self.difficulty is not None else "",
            f"Focus: {focus}" if focus else "",
        ]
        return "\n".join(line for line in lines if line)

    @classmethod
    def parse(cls, instructions: str | None) -> QuizSettings:
        """The request lines of ``instructions``; one that is not well formed asks for nothing."""
        found: dict[str, str] = {}
        for line in (instructions or "").splitlines():
            if match := _REQUEST_LINE.match(line):
                found.setdefault(match.group(1).casefold(), match.group(2))
        count = found.get("questions", "")
        difficulty = found.get("difficulty", "").casefold()
        return cls(
            questions=min(int(count), MAX_QUESTIONS) if count.isdigit() and int(count) > 0 else None,
            difficulty=difficulty if difficulty in DIFFICULTIES else None,
            focus=_one_line(found.get("focus", "")) or None,
        )


# -- Questions ----------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class QuizSource:
    """Where a question comes from: a reader link to the passage."""

    label: str
    href: str

    @classmethod
    def of(cls, title: str, target: CitationTarget) -> QuizSource:
        """The link of a passage: its document's title and page (else its place)."""
        where = f"p. {target.page}" if target.page is not None else target.location
        label = ", ".join(part for part in (_one_line(title), _one_line(where)) if part)
        return cls(label=label or str(target.item_id), href=reader_href(target))

    @property
    def item(self) -> UUID | None:
        """The document the link opens."""
        try:
            return UUID(unquote(self.href.removeprefix("/doc/").split("?", 1)[0]))
        except ValueError:
            return None

    def markdown(self) -> str:
        return f"[{_escape_label(self.label)}]({self.href})"


@dataclass(frozen=True, slots=True)
class QuizQuestion:
    """One valid question: four distinct options, one answer, and its source.

    ``source`` is ``None`` only for a stored question no passage grounds: one
    its owner wrote, or one an earlier version wrote from general knowledge.
    Every question the model writes now rests on a passage it was sent.
    """

    topic: str
    text: str
    options: tuple[str, str, str, str]
    answer: int
    explanation: str
    source: QuizSource | None


class ModelQuestion(BaseModel):
    """One question as the model writes it (``{"questions": [...]}``)."""

    model_config = ConfigDict(extra="ignore")

    topic: str = ""
    question: str
    options: list[str]
    #: Index (0-3) of the correct option: exactly one.
    answer: _Number
    explanation: str = ""
    #: Number of the source passage the question is grounded in (1-based, as sent).
    passage: _Number | None = None


#: The rules :func:`review_questions` checks, by the code it reports.
RULES = (
    "malformed",  # no text or explanation, not exactly four non-empty options
    "answer",  # not exactly one answer index 0-3
    "duplicate_options",  # two options equal once Unicode (NFC), spacing and case are normalised
    "passage",  # no passage, or one that was not sent in this run
    "points_at_options",  # an option such as "all of the above" or "cả A và B"
    "explanation_names_option",  # the explanation names an option by letter or place
)


@dataclass(frozen=True, slots=True)
class Reviewed:
    """One entry of the model's answer: the question it makes, or the rule it breaks."""

    #: What the model wrote, as parsed JSON (shown to it again when it rewrites the question).
    entry: Any
    question: QuizQuestion | None
    #: The code of :data:`RULES` the entry breaks (``None`` with a question).
    rule: str | None
    #: The number of the question this one replaces, when the model was asked to rewrite some.
    number: int | None = None


# -- Passages -----------------------------------------------------------------------------------


def choose_passages(
    documents: Sequence[Sequence[Evidence]], budget: int = SOURCE_CHARACTERS
) -> list[Evidence]:
    """The passages a quiz is written from, document by document in reading order.

    Everything fits the budget: all of it. Otherwise the budget is shared
    between the documents (one that needs less than an equal share leaves the
    rest to the others) and each document is sampled at evenly spaced passages
    from its first to its last, so late chapters are covered too.
    Deterministic: the same documents give the same passages.
    """
    sizes = [sum(len(passage.content) for passage in document) for document in documents]
    if sum(sizes) <= budget:
        return [passage for document in documents for passage in document]
    return [
        passage
        for document, share in zip(documents, _shares(sizes, budget), strict=True)
        for passage in _sample(document, share)
    ]


def _shares(sizes: Sequence[int], budget: int) -> list[int]:
    shares = [0] * len(sizes)
    left = budget
    order = sorted(range(len(sizes)), key=lambda index: (sizes[index], index))
    for position, index in enumerate(order):
        shares[index] = min(sizes[index], left // (len(order) - position))
        left -= shares[index]
    return shares


def _sample(passages: Sequence[Evidence], share: int) -> list[Evidence]:
    """Evenly spaced passages from the first to the last, within ``share`` characters.

    Each pick may use what is left divided by the picks still to come, so the
    last passage always gets its part; a passage larger than its part is cut
    to it (a single passage larger than the share is cut to the share).
    """
    total = sum(len(passage.content) for passage in passages)
    if total <= share:
        return list(passages)
    last = len(passages) - 1
    count = max(1, share * len(passages) // total)
    picks = sorted({index * last // (count - 1) for index in range(count)}) if count > 1 else [0]
    chosen: list[Evidence] = []
    left = share
    for position, index in enumerate(picks):
        allowance = left // (len(picks) - position)
        passage = passages[index]
        if len(passage.content) > allowance:
            if allowance < MIN_CUT_CHARACTERS:
                continue
            passage = replace(passage, content=_cut(passage.content, allowance))
        chosen.append(passage)
        left -= len(passage.content)
    return chosen


def _cut(text: str, limit: int) -> str:
    """``text`` cut to at most ``limit`` characters, at a space when one is near, marked ``…``."""
    cut = text[: limit - 1]
    space = cut.rfind(" ")
    if space > limit // 2:
        cut = cut[:space]
    return f"{cut.rstrip()}…"


# -- The model's answer -------------------------------------------------------------------------


def parse_questions(
    text: str,
    sources: Sequence[QuizSource],
    kept: Mapping[str, QuizSource | None] | None = None,
) -> list[QuizQuestion]:
    """The questions of the model's answer that keep every rule, in its order (:func:`review_questions`)."""
    return [reviewed.question for reviewed in review_questions(text, sources, kept) if reviewed.question]


def review_questions(
    text: str,
    sources: Sequence[QuizSource],
    kept: Mapping[str, QuizSource | None] | None = None,
) -> list[Reviewed]:
    """Every entry of the model's answer, in its order, with its question or the rule it
    breaks (:data:`RULES`); ``[]`` when the answer is not JSON.

    ``sources[n - 1]`` is the source of passage ``n``: the passages sent in this
    run, so a passage number outside them is refused. A question needs a
    non-empty text and explanation, exactly four non-empty options that differ
    once Unicode form (NFC), spacing and case are normalised (the four places
    A-D are its option ids, unique by construction), exactly one answer index
    0-3, and a passage. A new question also needs options that stand alone (no
    "all of the above", "cả A và B": the paper shuffles them) and an explanation
    that names no option by letter or place. A text unchanged from the revision
    being revised (``kept``, by :func:`question_key`) keeps that revision's
    source and is the owner's or was checked before: only its form is checked.
    Links, ``/doc/`` paths and passage markers the model wrote are removed; a
    topic is never numbered.
    """
    kept = kept or {}
    data = json_value(text)
    entries = data.get("questions") if isinstance(data, dict) else data
    if not isinstance(entries, list):
        return []
    reviewed: list[Reviewed] = []
    for entry in entries:
        number = entry.get("number") if isinstance(entry, dict) else None
        number = number if isinstance(number, int) and not isinstance(number, bool) else None
        try:
            raw = ModelQuestion.model_validate(entry)
        except ValidationError as error:
            answer = any(detail["loc"][:1] == ("answer",) for detail in error.errors())
            reviewed.append(Reviewed(entry, None, "answer" if answer else "malformed", number))
            continue
        result = _question(raw, sources, kept)
        if isinstance(result, str):
            reviewed.append(Reviewed(entry, None, result, number))
        else:
            reviewed.append(Reviewed(entry, result, None, number))
    return reviewed


def requested_count(text: str) -> int | None:
    """``requested_questions`` of the model's answer: the number of questions the person's
    own words asked for (1 to ``MAX_QUESTIONS``), which no request line carried."""
    return _requested(json_value(text))


def _requested(data: Any) -> int | None:
    value = data.get("requested_questions") if isinstance(data, dict) else None
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        return None
    return min(value, MAX_QUESTIONS)


class QuestionScanner:
    """The question objects a model's answer has closed so far, read while it streams.

    ``feed`` takes the whole answer so far and reads on from where it stopped,
    so a long answer is read once. The answer is ``{"questions": [{…}, {…`` or a
    bare ``[{…}``, optionally after a fence or other text; reading starts at its
    first ``{`` or ``[``, as :func:`parse_questions` does. Quoted text (escapes
    included) never counts, and an object still open is not written yet.
    """

    __slots__ = ("_at", "_ended", "_escaped", "_key", "_list", "_object", "_open", "_string", "count", "head")

    def __init__(self) -> None:
        self._at = 0
        self._open: list[str] = []
        self._list: int | None = None  # the depth of the list of questions once it is open
        self._object = 0  # where the open question started
        self._key = ""  # the last string written directly in a wrapping object
        self._string: int | None = None  # where the open string started
        self._escaped = False
        self._ended = False
        self.count = 0
        #: What the answer says before its questions, once their list is open.
        self.head: str | None = None

    def feed(self, answer: str) -> list[str]:
        """The JSON of every question closed since the last call."""
        closed: list[str] = []
        if not self._open and not self._ended:
            starts = [index for index in (answer.find("{"), answer.find("[")) if index >= 0]
            if not starts:
                return closed
            self._at = min(starts)
        while self._at < len(answer) and not self._ended:
            self._read(answer, closed)
            self._at += 1
        return closed

    def _read(self, answer: str, closed: list[str]) -> None:
        index = self._at
        char = answer[index]
        if self._string is not None:
            if self._escaped:
                self._escaped = False
            elif char == "\\":
                self._escaped = True
            elif char == '"':
                if self._open == ["{"]:
                    self._key = answer[self._string + 1 : index]
                self._string = None
        elif char == '"':
            self._string = index
        elif char in "{[":
            if char == "{" and len(self._open) == self._list:
                self._object = index
            self._open.append(char)
            listed = self._open == ["["] or (self._open == ["{", "["] and self._key == "questions")
            if self._list is None and listed:
                self._list = len(self._open)
                self.head = answer[:index]
        elif char in "}]":
            opened = self._open.pop()
            if opened == "{" and len(self._open) == self._list:
                self.count += 1
                closed.append(answer[self._object : index + 1])
            self._ended = not self._open


def written_questions(partial: str) -> int:
    """How many question objects a possibly unfinished answer has closed so far (:class:`QuestionScanner`)."""
    scanner = QuestionScanner()
    scanner.feed(partial)
    return scanner.count


def planned(head: str) -> tuple[list[str], int | None]:
    """The parts and the number of questions an answer names before its questions (``head``)."""
    data = json_value(re.sub(r'[,\s]*"questions"\s*:\s*$', "", head) + "}")
    if not isinstance(data, dict):
        return [], None
    parts = data.get("parts")
    names = [topic_heading(part) for part in parts if isinstance(part, str)] if isinstance(parts, list) else []
    return [name for name in names if name], _requested(data)


def _question(
    raw: ModelQuestion,
    sources: Sequence[QuizSource],
    kept: Mapping[str, QuizSource | None],
) -> QuizQuestion | str:
    """The question ``raw`` makes, or the code of the rule it breaks."""
    text = _NUMBERED.sub("", _plain(raw.question))
    options = [_LEADING_LETTER.sub("", _plain(option)) for option in raw.options]
    explanation = _plain(raw.explanation)
    if not text or not explanation or len(options) != len(LETTERS) or not all(options):
        return "malformed"
    if not 0 <= raw.answer < len(LETTERS):
        return "answer"
    if len({_comparable(option) for option in options}) != len(LETTERS):
        return "duplicate_options"
    key = question_key(text)
    if key in kept:
        source = kept[key]
    elif raw.passage is None or not 1 <= raw.passage <= len(sources):
        return "passage"
    elif any(_POINTS_AT_OPTIONS.search(_nfc(option)) for option in options):
        return "points_at_options"
    elif _NAMES_OPTION.search(_nfc(explanation)):
        return "explanation_names_option"
    else:
        source = sources[raw.passage - 1]
    return QuizQuestion(
        topic=topic_heading(raw.topic),
        text=text,
        options=(options[0], options[1], options[2], options[3]),
        answer=raw.answer,
        explanation=explanation,
        source=source,
    )


def answer_stands_out(question: QuizQuestion) -> bool:
    """Whether the correct option is so much longer than every other that its length gives it away."""
    correct = len(question.options[question.answer])
    longest = max(len(option) for index, option in enumerate(question.options) if index != question.answer)
    return correct >= _LONGER_RATIO * longest and correct - longest >= _LONGER_BY


def _nfc(value: str) -> str:
    """One line in Unicode's composed form (a model may write Vietnamese decomposed)."""
    return " ".join(unicodedata.normalize("NFC", value).split())


def _comparable(option: str) -> str:
    """What makes two options the same answer: composed form, spacing and case aside."""
    return _nfc(option).casefold()


def arrange(question: QuizQuestion) -> QuizQuestion:
    """``question`` with its options in the order a paper prints them.

    A model favours some positions for the correct option however it is told
    not to, so the server orders the options: four numeric options ascend, as
    a paper lists figures; any others are shuffled by the question's text, so
    the same question always gets the same order and the correct letters of a
    quiz spread evenly.
    """
    numbers = [_leading_number(option) for option in question.options]
    if all(number is not None for number in numbers) and len(set(numbers)) == len(LETTERS):
        order = sorted(range(len(LETTERS)), key=lambda index: numbers[index] or 0.0)
    else:
        digest = hashlib.sha256(question_key(question.text).encode()).digest()
        order = sorted(range(len(LETTERS)), key=lambda index: (digest[index], index))
    first, second, third, fourth = (question.options[index] for index in order)
    return replace(
        question, options=(first, second, third, fourth), answer=order.index(question.answer)
    )


def _leading_number(option: str) -> float | None:
    match = _LEADING_NUMBER.match(option)
    if match is None:
        return None
    return float(match.group(0).replace("−", "-").replace(",", "."))


def topic_heading(value: str) -> str:
    """A topic as a heading: one plain line that never starts with a number (else ``""``)."""
    topic = _NUMBERED_PART.sub("", _plain(value).lstrip("#").strip())
    return "" if not topic or topic[0].isdigit() else topic


def question_key(text: str) -> str:
    """What makes two question texts the same question (case and spacing aside)."""
    return " ".join(text.split()).casefold()


def asks_the_same(one: QuizQuestion, other: QuizQuestion) -> bool:
    """Whether two questions, worded differently or not, test one fact: most of their words and
    their right answer are the same. Questions of one pattern (the default mask of class B, of
    class C) share words but not the answer."""
    return _overlap(one.text, other.text) >= 0.5 and _same_answer(
        one.options[one.answer], other.options[other.answer]
    )


def _words(text: str) -> set[str]:
    # Split at spaces only: ``255.255.0.0`` and ``n + 1`` are told apart by their signs.
    return {word.strip(".,;:?!()“”\"'") for word in question_key(text).split()} - {""}


def _overlap(one: str, other: str) -> float:
    a, b = _words(one), _words(other)
    return len(a & b) / len(a | b) if a | b else 0.0


def _same_answer(one: str, other: str) -> bool:
    a, b = _words(one), _words(other)
    return bool(a and b) and (a <= b or b <= a or _overlap(one, other) >= 0.6)


# -- Canonical Markdown -------------------------------------------------------------------------


def render_quiz(questions: Sequence[QuizQuestion]) -> str:
    """The canonical text; questions are grouped by topic, untitled ones first."""
    first: dict[str, int] = {}
    for position, question in enumerate(questions):
        first.setdefault(question.topic, position)
    ordered = sorted(questions, key=lambda question: (question.topic != "", first[question.topic]))
    lines = [QUESTIONS_HEADING, ""]
    topic = ""
    for number, question in enumerate(ordered, start=1):
        if question.topic != topic:
            topic = question.topic
            lines += [f"### {topic}", ""]
        lines.append(f"{number}. {question.text}")
        lines += [f"   {letter}. {option}" for letter, option in zip(LETTERS, question.options, strict=True)]
        lines.append("")
    lines += [ANSWER_KEY_HEADING, ""]
    lines += [
        " ".join(
            part
            for part in (
                f"{number}. {LETTERS[question.answer]} — {question.explanation}".rstrip(" —"),
                question.source.markdown() if question.source is not None else "",
            )
            if part
        )
        for number, question in enumerate(ordered, start=1)
    ]
    return "\n".join(lines) + "\n"


def read_quiz(markdown: str) -> list[QuizQuestion] | None:
    """The questions of a stored quiz in its order, or ``None`` when the text is not a quiz.

    Reads what :func:`render_quiz` and the web client's editor write (an answer
    key headed ``## Đáp án`` too): every question needs its four options and a
    key line. ``render_quiz(read_quiz(text))`` gives a canonical text back
    unchanged, which is how one question is replaced without touching the others.
    """
    topic = ""
    section = None
    drafts: dict[str, dict[str, Any]] = {}
    order: list[str] = []
    current: dict[str, Any] | None = None
    keys: dict[str, tuple[int, str, QuizSource | None]] = {}
    for line in markdown.splitlines():
        stripped = line.strip()
        if stripped.startswith("## "):
            section = _section(stripped)
            current = None
            continue
        if section == "questions":
            if stripped.startswith("### "):
                topic = stripped[4:].strip()
                current = None
            elif question := _QUESTION_LINE.match(line):
                current = {"topic": topic, "text": question.group(2).strip(), "options": []}
                drafts[question.group(1)] = current
                order.append(question.group(1))
            elif current is not None and (option := _OPTION_LINE.match(line)):
                current["options"].append(option.group(2).strip())
            elif current is not None and stripped and not current["options"]:
                current["text"] = f"{current['text']} {stripped}"
        elif section == "key" and (key := _KEY_LINE.match(stripped)):
            rest = key.group(3)
            link = _SOURCE_LINK.search(rest)
            source = (
                QuizSource(label=_unescape(link.group(1)), href=link.group(2))
                if link is not None
                else None
            )
            explanation = _KEY_SEPARATOR.sub("", rest[: link.start()] if link else rest).strip()
            keys[key.group(1)] = (LETTERS.index(key.group(2)), explanation, source)
    questions: list[QuizQuestion] = []
    for number in order:
        draft = drafts[number]
        if len(draft["options"]) != len(LETTERS) or number not in keys:
            return None
        answer, explanation, source = keys[number]
        first, second, third, fourth = draft["options"]
        questions.append(
            QuizQuestion(
                topic=draft["topic"],
                text=draft["text"],
                options=(first, second, third, fourth),
                answer=answer,
                explanation=explanation,
                source=source,
            )
        )
    return questions or None


def stored_sources(markdown: str) -> dict[str, QuizSource]:
    """The source of every question of a stored quiz, by :func:`question_key`.

    Reads the canonical text (also with a ``## Đáp án`` answer key); questions
    without a ``/doc/`` link have none.
    """
    texts, links = _stored(markdown)
    return {
        question_key(text): links[number] for number, text in texts.items() if number in links
    }


def without_unreadable(markdown: str, readable: Collection[UUID]) -> str:
    """A stored quiz without the questions whose source is not one of ``readable``.

    Revising shows the model the current quiz and lets unchanged questions keep
    their source: a question taken from a document the owner can no longer
    read must take part in neither. Questions without a source link stay.
    """
    _, links = _stored(markdown)
    dropped = {number for number, source in links.items() if source.item not in readable}
    if not dropped:
        return markdown
    lines: list[str] = []
    section = None
    skipping = False
    for line in markdown.splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            skipping = False
            if stripped.startswith("## "):
                section = _section(stripped)
        elif section == "questions" and (question := _QUESTION_LINE.match(line)):
            skipping = question.group(1) in dropped
        elif section == "key" and (key := _KEY_LINE.match(stripped)):
            if key.group(1) in dropped:
                continue
        if not skipping:
            lines.append(line)
    return "\n".join(lines) + ("\n" if markdown.endswith("\n") else "")


def _stored(markdown: str) -> tuple[dict[str, str], dict[str, QuizSource]]:
    """Question texts and answer-key sources of a stored quiz, by question number."""
    texts: dict[str, str] = {}
    links: dict[str, QuizSource] = {}
    section = None
    for line in markdown.splitlines():
        stripped = line.strip()
        if stripped.startswith("## "):
            section = _section(stripped)
            continue
        if section == "questions" and (question := _QUESTION_LINE.match(line)):
            texts[question.group(1)] = question.group(2)
        elif section == "key" and (key := _KEY_LINE.match(stripped)):
            if link := _SOURCE_LINK.search(key.group(3)):
                links[key.group(1)] = QuizSource(label=_unescape(link.group(1)), href=link.group(2))
    return texts, links


def _section(heading: str) -> str | None:
    if heading == QUESTIONS_HEADING:
        return "questions"
    return "key" if heading in ANSWER_KEY_HEADINGS else None


def link_labels(markdown: str) -> str:
    """``markdown`` with every link and image printed as its label (escapes resolved).

    How a quiz is shown to the model when it is revised, and how PDF and DOCX
    exports print links: a paper has none.
    """
    return _LINK.sub(lambda match: _unescape(match.group(1)), markdown)


# -- Reader addresses (links.ts) ----------------------------------------------------------------


def reader_href(target: CitationTarget) -> str:
    """``/doc/{item}?rev=&ver=&ref=&quote=&loc=&hl=``, exactly as ``readerHref`` builds it."""
    pairs = [
        ("rev", str(target.revision_number)),
        ("ver", target.structure_version),
        *(("ref", ref) for ref in target.refs),
        ("quote", target.quote),
        ("loc", target.location),
        *(("hl", highlight_param(highlight)) for highlight in target.highlights),
    ]
    query = "&".join(f"{key}={_form(value)}" for key, value in pairs if value)
    return f"/doc/{quote_plus(str(target.item_id), safe='')}" + (f"?{query}" if query else "")


def highlight_param(highlight: Highlight) -> str:
    """``3``, ``3:l,t,r,b;l,t,r,b`` or ``Sheet!A1:B2`` (``highlightParam``)."""
    if highlight.sheet and highlight.range:
        return f"{highlight.sheet}!{highlight.range}"
    boxes = ";".join(",".join(_fraction(value) for value in box) for box in highlight.boxes)
    return f"{highlight.page or 0}" + (f":{boxes}" if boxes else "")


def _fraction(value: float) -> str:
    """JavaScript's ``String(Math.round(value * 10_000) / 10_000)``."""
    rounded = math.floor(value * 10_000 + 0.5) / 10_000
    return str(int(rounded)) if rounded == int(rounded) else repr(rounded)


def _form(value: str) -> str:
    """``URLSearchParams`` encoding: only ASCII letters, digits and ``*-._`` stay; space is ``+``."""
    return quote_plus(value, safe="*").replace("~", "%7E")


# -- Text ---------------------------------------------------------------------------------------


def _plain(value: str) -> str:
    """One line without the links, ``/doc/`` paths and passage markers the model wrote;
    a formula keeps the LaTeX a JSON escape may have damaged."""
    text = link_labels(restore_latex(value))
    text = _AUTOLINK.sub("", text)
    text = _DOC_PATH.sub("", text)
    text = _MARKER.sub("", text)
    return _one_line(text)


def _one_line(value: str) -> str:
    return " ".join(value.split())


def _escape_label(value: str) -> str:
    return re.sub(r"([\\\[\]])", r"\\\1", value)


def _unescape(value: str) -> str:
    return _ESCAPED.sub(r"\1", value)


__all__ = [
    "ANSWER_KEY_HEADING",
    "ANSWER_KEY_HEADINGS",
    "DIFFICULTIES",
    "QUESTIONS_HEADING",
    "RULES",
    "SOURCE_CHARACTERS",
    "ModelQuestion",
    "QuestionScanner",
    "QuizQuestion",
    "QuizSettings",
    "QuizSource",
    "Reviewed",
    "answer_stands_out",
    "choose_passages",
    "highlight_param",
    "link_labels",
    "parse_questions",
    "planned",
    "asks_the_same",
    "question_key",
    "read_quiz",
    "reader_href",
    "render_quiz",
    "review_questions",
    "stored_sources",
    "topic_heading",
    "without_unreadable",
    "written_questions",
]
