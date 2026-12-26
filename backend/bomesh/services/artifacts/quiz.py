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

    ``source`` is ``None`` for a question no passage grounds: one written from
    general knowledge for a topic the library holds nothing about.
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
    #: Index (0-3) of the correct option.
    answer: _Number
    explanation: str = ""
    #: Number of the source passage the question is grounded in (1-based, as sent).
    passage: _Number | None = None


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
    *,
    ungrounded: bool = False,
) -> list[QuizQuestion]:
    """The valid questions of the model's answer, in its order; ``[]`` when it is not JSON.

    ``sources[n - 1]`` is the source of passage ``n``. A question is kept only
    with a non-empty text and explanation, four distinct non-empty options, an
    answer index 0-3 and a passage that was sent — or, when revising, a text
    unchanged from the previous revision (``kept``, by :func:`question_key`),
    which keeps that revision's source. ``ungrounded`` (a topic was asked, no
    document) also keeps a question without a passage: it then has no source.
    Links, ``/doc/`` paths and passage markers the model wrote are removed; a
    topic is never numbered.
    """
    kept = kept or {}
    data = json_value(text)
    entries = data.get("questions") if isinstance(data, dict) else data
    if not isinstance(entries, list):
        return []
    questions: list[QuizQuestion] = []
    for entry in entries:
        try:
            raw = ModelQuestion.model_validate(entry)
        except ValidationError:
            continue
        question = _question(raw, sources, kept, ungrounded)
        if question is not None:
            questions.append(question)
    return questions


def requested_count(text: str) -> int | None:
    """``requested_questions`` of the model's answer: the number of questions the person's
    own words asked for (1 to ``MAX_QUESTIONS``), which no request line carried."""
    data = json_value(text)
    value = data.get("requested_questions") if isinstance(data, dict) else None
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        return None
    return min(value, MAX_QUESTIONS)


def written_questions(partial: str) -> int:
    """How many question objects a possibly unfinished answer has closed so far.

    Generation streams the model's answer and reports its writing progress by
    this count. ``partial`` is ``{"questions": [{…}, {…`` or a bare ``[{…}``,
    optionally after a fence or other text; it starts at its first ``{`` or
    ``[``, as :func:`parse_questions` reads it. Quoted text (escapes included)
    never counts, and an object still open is not written yet.
    """
    starts = [index for index in (partial.find("{"), partial.find("[")) if index >= 0]
    if not starts:
        return 0
    open_: list[str] = []
    questions: int | None = None  # the depth of the list of questions once it is open
    key = ""  # the last string written directly in a wrapping object
    count = 0
    string: int | None = None  # where the open string started
    escaped = False
    for index in range(min(starts), len(partial)):
        char = partial[index]
        if string is not None:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                if open_ == ["{"]:
                    key = partial[string + 1 : index]
                string = None
        elif char == '"':
            string = index
        elif char in "{[":
            open_.append(char)
            listed = open_ == ["["] or (open_ == ["{", "["] and key == "questions")
            if questions is None and listed:
                questions = len(open_)
        elif char in "}]":
            closed = open_.pop()
            if closed == "{" and len(open_) == questions:
                count += 1
            if not open_:
                break
    return count



def _question(
    raw: ModelQuestion,
    sources: Sequence[QuizSource],
    kept: Mapping[str, QuizSource | None],
    ungrounded: bool,
) -> QuizQuestion | None:
    text = _NUMBERED.sub("", _plain(raw.question))
    options = [_LEADING_LETTER.sub("", _plain(option)) for option in raw.options]
    explanation = _plain(raw.explanation)
    if not text or not explanation or len(options) != len(LETTERS) or not all(options):
        return None
    if len({option.casefold() for option in options}) != len(LETTERS):
        return None
    if not 0 <= raw.answer < len(LETTERS):
        return None
    key = question_key(text)
    source = kept.get(key)
    if key not in kept:
        if raw.passage is not None and 1 <= raw.passage <= len(sources):
            source = sources[raw.passage - 1]
        elif not ungrounded:
            return None
    return QuizQuestion(
        topic=topic_heading(raw.topic),
        text=text,
        options=(options[0], options[1], options[2], options[3]),
        answer=raw.answer,
        explanation=explanation,
        source=source,
    )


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
    "SOURCE_CHARACTERS",
    "ModelQuestion",
    "QuizQuestion",
    "QuizSettings",
    "QuizSource",
    "choose_passages",
    "highlight_param",
    "link_labels",
    "parse_questions",
    "question_key",
    "read_quiz",
    "reader_href",
    "render_quiz",
    "stored_sources",
    "topic_heading",
    "without_unreadable",
    "written_questions",
]
