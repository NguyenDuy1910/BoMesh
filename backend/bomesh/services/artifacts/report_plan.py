"""What a report is planned and assembled from: type profiles, the outline, the model's blocks.

Pure helpers of ``report_writer.py`` (no I/O, no model call). The model never
writes report text directly: it answers JSON — an outline, or the blocks of
sections with the numbers of the passages each rests on — and everything here
turns a validated answer into the canonical report text of
``services/artifacts/report``: titles without typed numbers, paragraphs
without the links, citations or references a model invents, citations written
by the server from passage numbers, gaps where a section has nothing to rest
on. It also reads the author's own unfinished text into that form
(:func:`imported`) and ranks passages for a section (:class:`Corpus`).
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from bomesh.document_structure import ContentNode, NodeKind
from bomesh.services.artifacts.answers import restore_latex, without_stray

#: Limits of one plan: a model that runs on is cut, never followed.
MAX_CHAPTERS = 12
MAX_SECTIONS = 8
MAX_SUBSECTIONS = 6
MAX_TITLE = 200
#: Limits of one written table.
_MAX_COLUMNS = 8
_MAX_ROWS = 40
#: Gap markers one section keeps: each names one thing; a longer list is noise.
MAX_GAPS = 5

_FRONT_MATTER = re.compile(r"\A---\n(.*?)\n---\n(.*)\Z", re.DOTALL)
#: A number a title was typed with: "Chương 2:", "CHƯƠNG II.", "Chapter 3 -", "2.1.", "2.1.3 ".
_TYPED_NUMBER = re.compile(
    r"^\s*(?:(?:chương|chuong|chapter|phần|part)\s+(?:\d+|[ivxlc]+)\s*[.:–—-]?\s*|\d+(?:\.\d+){0,3}[.)]?\s+)",
    re.IGNORECASE,
)
_CHAPTER_NUMBER = re.compile(r"^\s*(?:chương|chuong|chapter)\s+(?:\d+|[ivxlc]+)\b", re.IGNORECASE)
_SECTION_NUMBER = re.compile(r"^\s*(\d+(?:\.\d+){1,3})[.)]?\s+\S")
_UNNUMBERED_MARK = re.compile(r"\s*\{-\}\s*$")
_LINK = re.compile(r"!?\[((?:\\.|[^\\\]])*)\]\(\s*<?[^()\s<>]*>?(?:\s+\"[^\"]*\")?\s*\)")
_URL = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_AUTOLINK = re.compile(r"<(?:https?|mailto):[^>]*>", re.IGNORECASE)
_DOC_PATH = re.compile(r"(?<![\w/])/doc/\S+")
#: What only the server may write: a citation, a cross-reference, a passage marker.
_CITATION = re.compile(r"\s*\[@[^\]]*\]")
_CROSS = re.compile(r"\[#[^\]]*\]")
_MARKER = re.compile(r"\s*\[\d+(?:\s*[,;–-]\s*\d+)*\]")
#: The marker a written paragraph points to one of its section's tables with: ``[[T1]]``.
_TABLE_MARK = re.compile(r"\[\[\s*([A-Za-z]\w{0,15})\s*\]\]")
#: What is never rewritten inside a paragraph: a formula, inline code.
_PROTECTED = re.compile(r"\$[^$\n]+\$|`[^`\n]+`")
_SENTENCE_END = re.compile(r"[.!?…]+[\"”’)]*$")
_WORD = re.compile(r"\w+")
#: The gap word a model repeats inside a gap's text, with a bracket it may open.
_GAP_WORD = re.compile(r"^[\[(\s]*(?:CẦN BỔ SUNG|TO ADD)\s*[:：–-]?\s*", re.IGNORECASE)
#: A gap marker written inside a paragraph, whichever language's word it carries.
_INLINE_GAP = re.compile(r"\[\s*(?:CẦN BỔ SUNG|TO ADD)\s*(?::\s*([^\]]*))?\]", re.IGNORECASE)


# -- Type profiles --------------------------------------------------------------------------------

#: The colour a template is shown in; the client maps each to its own pastel/deep pair.
Tone = Literal["blue", "orange", "green", "purple", "red", "pink", "teal", "amber"]
TONES: tuple[Tone, ...] = ("blue", "orange", "green", "purple", "red", "pink", "teal", "amber")
#: A template's icon: a name from the client's icon set (``graduation-cap``, ``book-open``, …).
ICON_PATTERN = r"^[a-z][a-z0-9-]{0,31}$"
#: What a quick request of a type is about: the section the caret is in, or the passage pointed to.
AssistScope = Literal["SECTION", "PASSAGE"]


class Assist(BaseModel):
    """A quick request of a document type: what its button says and what it asks the assistant.

    Shown beside the text being written; ``instruction`` is sent as the person's
    own words (SuggestArtifactEdit). Both are maps by language, Vietnamese and
    English always.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    label: dict[str, str]
    instruction: dict[str, str]
    scope: AssistScope

    @field_validator("label", "instruction")
    @classmethod
    def _in_both_languages(cls, texts: dict[str, str]) -> dict[str, str]:
        if any(not texts.get(language, "").strip() for language in ("vi", "en")):
            raise ValueError("needs a text in vi and en")
        return texts


class Profile(BaseModel):
    """One document type: what its cover and front hold and how it is structured.

    A profile is a file of the ``student-report`` skill
    (``references/types/<key>.md``): a YAML header and the guidance the outline
    is planned with. Adding a type is adding a file. ``description`` (one
    sentence: when to use the type) and ``examples`` (topics, verbatim) are
    what the app shows as the type's template; both are maps by language.
    ``icon`` and ``tone`` are the look of that template (both optional).
    ``assists`` are the quick requests offered while such a document is edited.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    key: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,31}$")
    label: dict[str, str]
    description: dict[str, str] = Field(min_length=1)
    examples: tuple[dict[str, str], ...] = Field(min_length=1)
    cover: tuple[str, ...]
    front: tuple[str, ...]
    chapters: tuple[int, int]
    guidance: str = ""
    #: Where the type stands among the templates the app offers; unordered ones follow, by key.
    order: int | None = None
    icon: str | None = Field(default=None, pattern=ICON_PATTERN)
    tone: Tone | None = None
    assists: tuple[Assist, ...] = ()

    @field_validator("examples")
    @classmethod
    def _examples_have_text(cls, examples: tuple[dict[str, str], ...]) -> tuple[dict[str, str], ...]:
        if any(not example for example in examples):
            raise ValueError("every example names a topic in at least one language")
        return examples

    def name(self, language: str) -> str:
        return self.label.get(language) or self.label.get("vi") or self.key


def front_matter(path: Path, *, what: str) -> tuple[dict[str, Any], str]:
    """The YAML header of ``path`` and the text after it; a file without one is an error."""
    match = _FRONT_MATTER.match(path.read_text(encoding="utf-8"))
    if match is None:
        raise ValueError(f"{path.name} has no {what} header")
    data = yaml.safe_load(match.group(1))
    if not isinstance(data, dict):
        raise ValueError(f"{path.name} has no {what} header")
    return data, match.group(2).strip()


def read_profiles(folder: Path) -> dict[str, Profile]:
    """Every type profile of ``folder``, by key; a file that is not a valid profile is an error."""
    profiles: dict[str, Profile] = {}
    for path in sorted(folder.glob("*.md")):
        data, guidance = front_matter(path, what="profile")
        try:
            profile = Profile.model_validate({**data, "guidance": guidance})
        except ValidationError as exc:
            raise ValueError(f"{path.name} is not a valid profile: {exc}") from exc
        if profile.key != path.stem:
            raise ValueError(f"{path.name} declares the key {profile.key!r}")
        profiles[profile.key] = profile
    if not profiles:
        raise ValueError("the student-report skill has no type profile")
    return profiles


# -- The outline --------------------------------------------------------------------------------


class PlannedSection(BaseModel):
    """A section of the plan (second or third level)."""

    model_config = ConfigDict(extra="ignore")

    title: str
    #: Terms to look for in the sources when the section is written.
    keywords: list[str] = Field(default_factory=list)
    #: Only the student can supply its content (results, measurements, their own work).
    own_data: bool = False
    sections: list[PlannedSection] = Field(default_factory=list)


class PlannedChapter(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: str
    role: Literal["introduction", "body", "conclusion"] = "body"
    keywords: list[str] = Field(default_factory=list)
    sections: list[PlannedSection] = Field(default_factory=list)


class Plan(BaseModel):
    """The outline the model proposed, validated."""

    model_config = ConfigDict(extra="ignore")

    type: str = ""
    language: Literal["vi", "en"] = "vi"
    title: str = ""
    course: str = ""
    chapters: list[PlannedChapter]
    #: Numbers of the library passages whose document is about the report's topic.
    sources: list[int] = Field(default_factory=list)
    #: What the model copied from the title page of the author's own file; kept only when
    #: that page states it (``stated``).
    cover: dict[str, Any] = Field(default_factory=dict)

    @field_validator("sources", mode="before")
    @classmethod
    def _numbers(cls, value: Any) -> list[int]:
        """What is asked on the side never voids the outline: a wrong shape is nothing."""
        listed = value if isinstance(value, list) else []
        return [number for number in listed if isinstance(number, int) and not isinstance(number, bool)]

    @field_validator("cover", mode="before")
    @classmethod
    def _details(cls, value: Any) -> dict[str, Any]:
        return value if isinstance(value, dict) else {}


@dataclass(frozen=True, slots=True)
class Entry:
    """One heading of the plan, in document order, with what its section is written from."""

    level: int
    title: str
    numbered: bool
    role: str
    keywords: tuple[str, ...] = ()
    own_data: bool = False


def plan_of(data: Any, *, types: Collection[str], fixed_type: str | None, title: str) -> Plan | None:
    """The plan in the model's answer, cleaned and cut to its limits; ``None`` when it has
    no numbered chapter with a title. ``fixed_type`` (the request named a type) wins over
    the model's; an unknown type falls back to the first of ``types``."""
    try:
        plan = Plan.model_validate(data)
    except ValidationError:
        return None
    chapters: list[PlannedChapter] = []
    for chapter in plan.chapters[:MAX_CHAPTERS]:
        name = clean_title(chapter.title)
        if not name:
            continue
        sections = [] if chapter.role != "body" else _sections(chapter.sections, MAX_SECTIONS, deep=True)
        chapters.append(
            chapter.model_copy(update={"title": name, "sections": sections, "keywords": _terms(chapter.keywords)})
        )
    if not any(chapter.role == "body" for chapter in chapters):
        return None
    kind = fixed_type or plan.type
    return plan.model_copy(
        update={
            "type": kind if kind in types else next(iter(types)),
            "title": clean_title(plan.title) or clean_title(title) or title.strip()[:MAX_TITLE],
            "course": one_line(plan.course)[:MAX_TITLE],
            "chapters": chapters,
        }
    )


def _sections(sections: Sequence[PlannedSection], limit: int, *, deep: bool) -> list[PlannedSection]:
    kept: list[PlannedSection] = []
    for section in sections[:limit]:
        name = clean_title(section.title)
        if not name:
            continue
        kept.append(
            section.model_copy(
                update={
                    "title": name,
                    "keywords": _terms(section.keywords),
                    "sections": _sections(section.sections, MAX_SUBSECTIONS, deep=False) if deep else [],
                }
            )
        )
    return kept


def _terms(values: Sequence[Any]) -> list[str]:
    return [term for value in values[:12] if isinstance(value, str) and (term := one_line(value)[:80])]


def entries(plan: Plan) -> list[Entry]:
    """The headings of ``plan`` in document order. Introduction and conclusion are
    unnumbered chapters; a chapter's own section carries its keywords."""
    listed: list[Entry] = []
    for chapter in plan.chapters:
        listed.append(
            Entry(1, chapter.title, chapter.role == "body", chapter.role, tuple(chapter.keywords))
        )
        for section in chapter.sections:
            listed.append(
                Entry(2, section.title, True, "body", tuple(section.keywords), section.own_data)
            )
            listed += [
                Entry(3, deeper.title, True, "body", tuple(deeper.keywords), deeper.own_data or section.own_data)
                for deeper in section.sections
            ]
    return listed


def clean_title(value: str) -> str:
    """A heading as the report stores it: one line, no typed number, no trailing period."""
    title = one_line(plain(value))
    title = _UNNUMBERED_MARK.sub("", title).lstrip("#").strip()
    title = _TYPED_NUMBER.sub("", title).strip()
    return title.rstrip(".:").strip()[:MAX_TITLE]


def title_key(value: str) -> str:
    """What makes two headings the same heading: letters and digits only, case and marks aside."""
    folded = unicodedata.normalize("NFD", clean_title(value).casefold().replace("đ", "d"))
    return "".join(char for char in folded if char.isalnum())


def merged(existing: Sequence[tuple[int, str]], planned: Sequence[Entry]) -> list[tuple[Entry, bool]]:
    """The outline of a report continued from the author's own text.

    ``existing`` are the author's headings (level, title) in order; every one
    is kept, in its order. A planned heading that matches one of them is that
    heading; any other is added where the plan puts it. A section of the
    author's the plan does not hold stays in its chapter: it follows the
    author's heading before it, ahead of what the plan adds there. The
    author's own introduction or conclusion is the report's: the plan adds no
    second one, and its conclusion always closes the report. A section named
    like one of them inside a chapter is that chapter's, not the report's.
    Each entry comes with whether it is the author's (``True``: its text is
    already there).
    """
    keys = [title_key(title) for _, title in existing]

    def held(entry: Entry, start: int = 0) -> int | None:
        """Where the author's headings from ``start`` hold the planned ``entry``."""
        key = title_key(entry.title)
        frame = entry.level == 1 and entry.role != "body"
        return next(
            (
                index
                for index in range(start, len(keys))
                if keys[index] == key and (existing[index][0] == 1 or not frame)
            ),
            None,
        )

    planned_at = {index for entry in planned if (index := held(entry)) is not None}
    own_frame = {frame_part(title) for level, title in existing if level == 1}
    result: list[tuple[Entry, bool]] = []
    cursor = 0
    for entry in planned:
        found = held(entry, cursor)
        if found is None:
            if held(entry) is None and not (entry.level == 1 and entry.role in own_frame):
                result.append((entry, False))
            continue
        for index in range(cursor, found + 1):
            result.append((_kept(existing[index], entry if index == found else None), True))
        cursor = found + 1
        while cursor < len(keys) and existing[cursor][0] > 1 and cursor not in planned_at:
            result.append((_kept(existing[cursor], None), True))
            cursor += 1
    # What the plan left out of the author's last chapters stays ahead of a conclusion
    # the plan adds; the author's appendices stay behind it.
    closing: list[tuple[Entry, bool]] = []
    while cursor < len(keys) and result and not result[-1][1] and result[-1][0].role == "conclusion":
        closing.insert(0, result.pop())
    rest = [(_kept(heading, None), True) for heading in existing[cursor:]]
    back = next(
        (index for index, (entry, _) in enumerate(rest) if entry.level == 1 and _is_appendix(entry.title)),
        len(rest),
    )
    return result + rest[:back] + closing + rest[back:]


def _kept(heading: tuple[int, str], match: Entry | None) -> Entry:
    level, title = heading
    if match is not None:
        return Entry(level, title, match.numbered, match.role, match.keywords, match.own_data)
    role = (frame_part(title) if level == 1 else None) or "body"
    return Entry(level, title, not is_unnumbered(title), role)


# -- Text the model wrote ---------------------------------------------------------------------


class WrittenBlock(BaseModel):
    """One block of a section as the model writes it."""

    model_config = ConfigDict(extra="ignore")

    type: Literal["paragraph", "list", "table", "gap"] = "paragraph"
    text: str = ""
    items: list[str] = Field(default_factory=list)
    #: A table's handle, which a paragraph of the section points to as ``[[T1]]``.
    id: str = ""
    caption: str = ""
    header: list[str] = Field(default_factory=list)
    rows: list[list[str]] = Field(default_factory=list)
    #: Numbers of the passages the block states facts from.
    passages: list[int] = Field(default_factory=list)


class WrittenSection(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str
    blocks: list[WrittenBlock] = Field(default_factory=list)
    #: One sentence on what the section established, for the sections written after it.
    summary: str = ""
    #: The model judged the section's substance to be the student's own (asked only when
    #: the outline's plan is no longer known).
    own_data: bool = False


def written_sections(data: Any) -> dict[str, WrittenSection]:
    """The valid sections of the model's answer, by the id each was asked with."""
    listed = data.get("sections") if isinstance(data, dict) else data
    found: dict[str, WrittenSection] = {}
    for entry in listed if isinstance(listed, list) else []:
        try:
            section = WrittenSection.model_validate(entry)
        except ValidationError:
            continue
        found.setdefault(section.id.strip(), section)
    return found


@dataclass(slots=True)
class Wording:
    """The words and names one report's text is assembled with."""

    gap: str
    table: str
    #: Names (``{#name}``) already used in the report; a new table gets one that is free.
    names: set[str] = field(default_factory=set)
    #: The writing systems the request, the report and its sources use (``answers.scripts``);
    #: ``None``: unknown, nothing is taken out.
    known: frozenset[str] | None = None

    def clean(self, text: str) -> str:
        """``text`` without the letters of a writing system nothing here uses: a slip of
        the model in the middle of a word, never content."""
        return text if self.known is None else without_stray(text, self.known)


def section_text(
    blocks: Sequence[WrittenBlock],
    wording: Wording,
    cite: Callable[[int], str | None],
) -> str:
    """The Markdown of one section from its written blocks.

    ``cite`` gives the reference key of a passage number (``None``: no such
    passage). A citation is written before the block's closing period, as IEEE
    places it; a table gets a caption line with a name, and ``[[id]]`` in a
    paragraph becomes the cross-reference to it.
    """
    names = {
        block.id.strip().casefold(): caption_name(block.caption or block.id, wording.names)
        for block in blocks
        if block.type == "table" and block.id.strip() and _table_rows(block)
    }
    parts: list[str] = []
    gaps = 0
    for block in blocks:
        keys = list(dict.fromkeys(key for number in block.passages if (key := cite(number))))
        if block.type == "gap":
            gaps += 1
            if gaps <= MAX_GAPS:
                parts.append(gap(wording.gap, block.text))
        elif block.type == "list":
            items = [text for item in block.items if (text := worded(prose(item, names), wording.gap))]
            if items:
                items[-1] = cited(items[-1], keys)
                parts.append("\n".join(f"- {item}" for item in items))
        elif block.type == "table":
            table = _table(block, wording, names, keys)
            if table:
                parts.append(table)
        elif text := worded(prose(block.text, names), wording.gap):
            parts.append(cited(text, keys))
    return wording.clean("\n\n".join(parts))


def worded(text: str, word: str) -> str:
    """``text`` with every gap marker a model wrote in it carrying the report's own gap word."""
    return _INLINE_GAP.sub(lambda match: gap(word, match.group(1) or ""), text)


def prose(value: str, tables: Mapping[str, str] | None = None, *, keep: Collection[str] = ()) -> str:
    """One paragraph as the report stores it: one line, without the links, addresses,
    citations and cross-references a model writes (``keep``: the marks it was asked to
    copy from the paragraph it rewrote); formulas and inline code are left as they are."""
    text = restore_latex(value)
    protected: list[str] = []

    def protect(match: re.Match[str]) -> str:
        protected.append(match.group(0))
        return f"\x00{len(protected) - 1}\x00"

    kept = set(keep)
    text = _PROTECTED.sub(protect, text)
    text = _LINK.sub(lambda match: match.group(1), text)
    text = _AUTOLINK.sub("", text)
    text = _DOC_PATH.sub("", text)
    text = _URL.sub("", text)
    text = _TABLE_MARK.sub(
        lambda match: f"[#{tables[match.group(1).casefold()]}]"
        if tables and match.group(1).casefold() in tables
        else "",
        text,
    )
    text = _CITATION.sub(lambda match: match.group(0) if match.group(0).strip() in kept else "", text)
    text = _CROSS.sub(
        lambda match: match.group(0)
        if match.group(0) in kept or (tables and match.group(0)[2:-1] in tables.values())
        else "",
        text,
    )
    text = _MARKER.sub("", text)
    # One paragraph stays one paragraph: it never opens as a heading, a quote or a table row.
    text = one_line(text.replace("```", " ")).lstrip("#>|").lstrip()
    text = re.sub(r"\s+([,.;:])", r"\1", text)
    return re.sub(r"\x00(\d+)\x00", lambda match: protected[int(match.group(1))], text)


def plain(value: str) -> str:
    """A title or a cell: the label of a link, no address."""
    return _URL.sub("", _LINK.sub(lambda match: match.group(1), restore_latex(value)))


def cited(text: str, keys: Sequence[str]) -> str:
    """``text`` with the citations of ``keys`` before its closing punctuation."""
    if not keys or not text:
        return text
    marks = ", ".join(f"[@{key}]" for key in keys)
    end = _SENTENCE_END.search(text)
    if end is None:
        return f"{text} {marks}"
    return f"{text[: end.start()].rstrip()} {marks}{end.group(0)}"


def gap(word: str, what: str) -> str:
    """A gap marker saying ``what`` is missing. The gap word or a bracket the model
    repeated inside it is dropped; a bracket left inside would end the marker early."""
    text = one_line(plain(what))
    repeated = _GAP_WORD.match(text)
    if repeated is not None:
        text = text[repeated.end() :]
        if repeated.group(0).lstrip()[:1] in ("[", "(") and text[-1:] in ("]", ")"):
            text = text[:-1]
    text = text.replace("[", "(").replace("]", ")").strip(" .:")
    return f"[{word}: {text}]" if text else f"[{word}]"


def _table_rows(block: WrittenBlock) -> list[list[str]]:
    header = [one_line(plain(cell)) for cell in block.header[:_MAX_COLUMNS]]
    if len(header) < 2 or not all(header):
        return []
    rows = [
        [_cell(row[index]) if index < len(row) else "" for index in range(len(header))]
        for row in block.rows[:_MAX_ROWS]
        if isinstance(row, list) and row
    ]
    return [[_escape_cell(cell) for cell in header], *rows] if rows else []


def _cell(value: Any) -> str:
    return _escape_cell(prose(value if isinstance(value, str) else str(value)))


def _escape_cell(value: str) -> str:
    return value.replace("|", "\\|")


def _table(
    block: WrittenBlock, wording: Wording, names: Mapping[str, str], keys: Sequence[str]
) -> str:
    rows = _table_rows(block)
    if not rows:
        return ""
    caption = cited(one_line(plain(block.caption)).rstrip("."), keys) or wording.table
    name = names.get(block.id.strip().casefold()) or caption_name(caption, wording.names)
    lines = [f"{wording.table}: {caption} {{#{name}}}", ""]
    lines.append("| " + " | ".join(rows[0]) + " |")
    lines.append("|" + "---|" * len(rows[0]))
    lines += ["| " + " | ".join(row) + " |" for row in rows[1:]]
    return "\n".join(lines)


def caption_name(text: str, taken: set[str]) -> str:
    """A free name for a caption: its words in ASCII, at most 32 characters."""
    base = slug(text)[:32].strip("-") or "bang"
    name, number = base, 2
    while name in taken:
        name, number = f"{base[:29]}-{number}", number + 1
    taken.add(name)
    return name


def slug(text: str) -> str:
    folded = unicodedata.normalize("NFD", text.casefold().replace("đ", "d"))
    ascii_text = "".join(char for char in folded if not unicodedata.combining(char))
    return re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")


def one_line(value: str) -> str:
    return " ".join(str(value).split())


# -- References ---------------------------------------------------------------------------------


def stated(value: Any, text: str) -> str:
    """``value`` when the document's own text states it letter for letter (case and
    spacing aside), else ``""``: a reference is never built from what the model recalls."""
    if not isinstance(value, str | int) or isinstance(value, bool):
        return ""
    wanted = one_line(str(value))
    if len(wanted) < 2 or len(wanted) > 300:
        return ""
    return wanted if wanted.casefold() in one_line(text).casefold() else ""


def reference_text(
    *, authors: str, title: str, publisher: str, year: str, gap_word: str, language: str
) -> str:
    """An IEEE entry from what the document states; what it does not state is a gap."""
    missing_author = "tác giả" if language == "vi" else "author"
    missing_year = "năm xuất bản" if language == "vi" else "year"
    parts = [f"{authors or f'[{gap_word}: {missing_author}]'},", f"“{title},”"]
    if publisher:
        parts.append(f"{publisher},")
    parts.append(f"{year or f'[{gap_word}: {missing_year}]'}.")
    return " ".join(parts).replace(", ”", ",”")


def reference_key(title: str, taken: Collection[str], *, mark: str = "") -> str:
    """A citation key for a document: its title in ASCII (and ``mark``), at most 24 characters, free."""
    base = slug(title)[: 24 - len(mark) - 1 if mark else 24].strip("-") or "nguon"
    base = f"{base}-{mark}" if mark else base
    key, number = base, 2
    while key in taken:
        key, number = f"{base[:21]}-{number}", number + 1
    return key


# -- Passages for a section ---------------------------------------------------------------------


class Corpus:
    """The passages of a report's sources, ranked for a section by its words (BM25).

    The sources are read whole, indexed or not, so a section's passages are
    chosen here rather than by the search index: the same ranking whether a
    document was just uploaded or has long been in the library.
    """

    def __init__(self, texts: Sequence[str]) -> None:
        self._counts = [Counter(_tokens(text)) for text in texts]
        self._lengths = [sum(counts.values()) for counts in self._counts]
        self._average = (sum(self._lengths) / len(self._lengths)) if self._lengths else 0.0
        documents = Counter(token for counts in self._counts for token in counts)
        total = len(self._counts)
        self._idf = {
            token: math.log(1 + (total - seen + 0.5) / (seen + 0.5)) for token, seen in documents.items()
        }

    def best(self, query: str, limit: int) -> list[int]:
        """Positions of the passages that share words with ``query``, best first."""
        wanted = set(_tokens(query))
        scores: list[tuple[float, int]] = []
        for position, counts in enumerate(self._counts):
            score = 0.0
            for token in wanted:
                seen = counts.get(token, 0)
                if not seen:
                    continue
                norm = 1.5 * (1 - 0.75 + 0.75 * self._lengths[position] / (self._average or 1.0))
                score += self._idf.get(token, 0.0) * seen * 2.5 / (seen + norm)
            if score > 0:
                scores.append((score, position))
        scores.sort(key=lambda entry: (-entry[0], entry[1]))
        return [position for _, position in scores[:limit]]


def _tokens(text: str) -> list[str]:
    return [token for token in _WORD.findall(text.casefold()) if len(token) > 1 and not token.isdigit()]


# -- The author's own text ----------------------------------------------------------------------

#: Headings that name a part the report keeps elsewhere, by :func:`title_key`.
_FRONT_TEXTS = {
    "loicamdoan": "declaration",
    "declaration": "declaration",
    "loicamon": "acknowledgements",
    "acknowledgements": "acknowledgements",
    "acknowledgments": "acknowledgements",
    "acknowledgement": "acknowledgements",
    "tomtat": "summary",
    "tomtatkhoaluan": "summary",
    "abstract": "summary",
    "summary": "summary",
}
#: Lists the export builds itself: the author's copy is left out.
_BUILT = frozenset(
    {
        "mucluc", "tableofcontents", "contents", "danhmuchinh", "danhmuchinhanh", "danhmuchinhve",
        "danhmucbang", "danhmucbangbieu", "danhmuccacbang", "danhmuccachinh", "listoffigures",
        "listoftables",
    }
)
_ABBREVIATIONS = frozenset(
    {"danhmucchuviettat", "danhmuctuviettat", "danhmuccactuviettat", "danhmuccacchuviettat", "abbreviations", "listofabbreviations"}
)
_REFERENCES = frozenset({"tailieuthamkhao", "danhmuctailieuthamkhao", "references", "bibliography"})
_INTRODUCTIONS = frozenset({"modau", "loimodau", "loinoidau", "phanmodau", "introduction"})
_CONCLUSIONS = frozenset(
    {
        "ketluan", "phanketluan", "ketluanvakiennghi", "ketluanvahuongphattrien", "ketluanvadenghi",
        "conclusion", "conclusions",
    }
)
_UNNUMBERED = _INTRODUCTIONS | _CONCLUSIONS
#: Text before the first heading shorter than this is a title page, which the cover replaces.
_TITLE_PAGE_CHARACTERS = 2_500


def frame_part(title: str) -> str | None:
    """``introduction`` / ``conclusion`` when a heading names that part of a report, else ``None``."""
    key = title_key(title)
    if key in _INTRODUCTIONS:
        return "introduction"
    return "conclusion" if key in _CONCLUSIONS else None


def is_unnumbered(title: str) -> bool:
    """Whether a heading names a part that carries no chapter number (introduction, conclusion…)."""
    return title_key(title) in _UNNUMBERED or _is_appendix(title)


def _is_appendix(title: str) -> bool:
    return title_key(title).startswith(("phuluc", "appendix"))


@dataclass(frozen=True, slots=True)
class Segment:
    """One heading of the author's text with the text under it (up to the next heading)."""

    level: int
    title: str
    #: The heading line and its blocks, as report text.
    text: str


@dataclass(frozen=True, slots=True)
class Imported:
    """The author's unfinished text as report sections, and the parts kept in the header."""

    segments: tuple[Segment, ...]
    #: ``declaration`` / ``acknowledgements`` / ``summary`` texts the file holds.
    front: dict[str, str]
    abbreviations: dict[str, str]
    #: The entries of the file's own reference list, as written.
    references: tuple[str, ...]
    #: What the file's title page says (left out of the body: the cover replaces it).
    title_page: str = ""


def imported(nodes: Iterable[ContentNode], *, table_word: str, existing_word: str) -> Imported:
    """The reading flow of the author's file as report text.

    Headings come from the file's heading styles, or from lines typed as
    headings ("Chương 2: …", "2.1 …") when it has none; a typed number is
    dropped (numbers are computed). The file's wording is kept as it is. Its
    title page, contents and lists of figures and tables are left out (the
    export builds them); its declaration, acknowledgements, summary,
    abbreviations and reference list go where the report keeps them.
    """
    blocks = [_ImportedBlock.of(node) for node in nodes]
    if not any(block.level for block in blocks):
        for block in blocks:
            block.level = block.typed_level()
    document_title = _level_headings(blocks)
    first = next((index for index, block in enumerate(blocks) if block.level), len(blocks))
    segments: list[list[Any]] = []  # [level, title, parts]
    front: dict[str, list[str]] = {}
    abbreviations: dict[str, str] = {}
    references: list[str] = []
    lead = [text for block in blocks[:first] if (text := block.markdown(table_word))]
    # Text before the first heading is a title page unless there is too much of it.
    title_page = ""
    if lead and (first == len(blocks) or sum(len(text) for text in lead) > _TITLE_PAGE_CHARACTERS):
        segments.append([1, existing_word, [f"# {existing_word} {{-}}", *lead]])
    else:
        title_page = "\n".join(text for text in (document_title, *lead) if text)[:_TITLE_PAGE_CHARACTERS]
    target: str | None = None
    target_level = 0
    for block in blocks[first:]:
        if block.level:
            title = clean_title(block.text)
            if not title or (target is not None and block.level > target_level):
                continue  # a heading inside a part kept elsewhere stays with that part
            key = title_key(title)
            target = (
                _FRONT_TEXTS.get(key)
                or ("built" if key in _BUILT else None)
                or ("abbreviations" if key in _ABBREVIATIONS else None)
                or ("references" if key in _REFERENCES else None)
            )
            target_level = block.level
            if target is None:
                level = min(block.level, 3)
                unnumbered = level == 1 and not block.typed_number() and is_unnumbered(title)
                line = f"{'#' * level} {title}{' {-}' if unnumbered else ''}"
                segments.append([level, title, [line]])
            continue
        if target == "built":
            continue
        if target == "abbreviations":
            abbreviations.update(block.pairs())
            continue
        text = block.markdown(table_word)
        if not text:
            continue
        if target == "references":
            references += [
                one_line(line.lstrip("-0123456789.[]) ")) for line in text.split("\n") if line.strip()
            ]
        elif target is not None:
            front.setdefault(target, []).append(text)
        elif segments:
            segments[-1][2].append(text)
    return Imported(
        segments=tuple(Segment(level, title, "\n\n".join(parts)) for level, title, parts in segments),
        front={key: "\n\n".join(texts) for key, texts in front.items()},
        abbreviations=abbreviations,
        references=tuple(entry for entry in references if entry),
        title_page=title_page,
    )


def _level_headings(blocks: Sequence[_ImportedBlock]) -> str:
    """Bring the file's heading levels to 1, 2, 3 and return the document's own title.

    A file's top heading level is whatever its styles gave (a document title
    above the chapters, or chapters starting at level 2). A lone top heading
    that opens the file above all others is its title, not a chapter: it is
    taken out (the cover carries the title). The remaining levels then start
    at 1, and a level the file skips (a section styled two levels below its
    chapter) is closed: a report numbers a heading by the one that holds it.
    """
    headings = [block for block in blocks if block.level]
    levels = sorted({block.level for block in headings})
    document_title = ""
    if len(levels) > 1 and headings[0].level == levels[0]:
        if sum(1 for block in headings if block.level == levels[0]) == 1:
            document_title = headings[0].text
            headings[0].level = 0
            headings = headings[1:]
    open_levels: list[int] = []
    for block in headings:
        while open_levels and open_levels[-1] >= block.level:
            open_levels.pop()
        open_levels.append(block.level)
        block.level = len(open_levels)
    return document_title


@dataclass(slots=True)
class _ImportedBlock:
    node: ContentNode
    text: str
    level: int

    @classmethod
    def of(cls, node: ContentNode) -> _ImportedBlock:
        level = max(1, node.level or 1) if node.kind == NodeKind.HEADING else 0
        return cls(node=node, text=one_line(node.text), level=level)

    def typed_number(self) -> bool:
        return bool(_TYPED_NUMBER.match(self.text))

    def typed_level(self) -> int:
        """The level of a paragraph typed as a heading, else 0: a short line that opens
        with a chapter or section number, or is the bare name of a standard part."""
        if self.node.kind != NodeKind.PARAGRAPH or not self.text or len(self.text) > 160:
            return 0
        if _SENTENCE_END.search(self.text) and not self.text.endswith(":"):
            return 0
        if _CHAPTER_NUMBER.match(self.text):
            return 1
        if section := _SECTION_NUMBER.match(self.text):
            return min(section.group(1).count(".") + 1, 3)
        key = title_key(self.text)
        named = key in _UNNUMBERED or key in _REFERENCES or key in _BUILT or key in _ABBREVIATIONS
        return 1 if named or key in _FRONT_TEXTS else 0

    def pairs(self) -> dict[str, str]:
        """The rows of a two-column table: abbreviation and meaning."""
        found: dict[str, str] = {}
        for row in self.node.rows[1:] if self.node.kind == NodeKind.TABLE else ():
            cells = [one_line(cell.text) for cell in row]
            if len(cells) >= 2 and cells[0] and cells[-1] and len(cells[0]) <= 40:
                found[cells[0]] = cells[-1]
        return found

    def markdown(self, table_word: str) -> str:
        node = self.node
        if node.kind == NodeKind.PARAGRAPH:
            return _runs(node)
        if node.kind == NodeKind.LIST:
            marker = "1." if node.ordered else "-"
            items = [one_line(_runs(item) or item.text) for item in node.children]
            return "\n".join(f"{marker} {item}" for item in items if item)
        if node.kind == NodeKind.LIST_ITEM:
            return f"- {_runs(node)}" if self.text else ""
        if node.kind == NodeKind.CODE:
            return f"```\n{node.text.strip(chr(10))}\n```" if node.text.strip() else ""
        if node.kind == NodeKind.FORMULA:
            return f"${self.text}$" if self.text else ""
        if node.kind == NodeKind.PICTURE:
            return f"![{one_line(node.caption or '')}]()"
        if node.kind == NodeKind.TABLE:
            return _imported_table(node, table_word)
        return ""


def _runs(node: ContentNode) -> str:
    """The node's text with its emphasis, on one line."""
    parts: list[str] = []
    for run in node.runs:
        text = run.text
        core = text.strip()
        if not core:
            parts.append(text)
            continue
        mark = "**" if run.bold else "*" if run.italic else ""
        lead, tail = text[: len(text) - len(text.lstrip())], text[len(text.rstrip()) :]
        parts.append(f"{lead}{mark}{core}{mark}{tail}")
    return one_line("".join(parts))


def _imported_table(node: ContentNode, table_word: str) -> str:
    rows = [[_escape_cell(one_line(cell.text)) for cell in row] for row in node.rows if row]
    width = max((len(row) for row in rows), default=0)
    if width < 1 or not rows:
        return ""
    rows = [row + [""] * (width - len(row)) for row in rows]
    lines = [f"{table_word}: {one_line(node.caption)}", ""] if node.caption else []
    lines.append("| " + " | ".join(rows[0]) + " |")
    lines.append("|" + "---|" * width)
    lines += ["| " + " | ".join(row) + " |" for row in rows[1:]]
    return "\n".join(lines)


__all__ = [
    "Assist",
    "AssistScope",
    "Corpus",
    "Entry",
    "Imported",
    "Segment",
    "Plan",
    "Profile",
    "ICON_PATTERN",
    "TONES",
    "Tone",
    "MAX_GAPS",
    "Wording",
    "caption_name",
    "worded",
    "WrittenBlock",
    "WrittenSection",
    "cited",
    "clean_title",
    "entries",
    "front_matter",
    "gap",
    "imported",
    "is_unnumbered",
    "merged",
    "one_line",
    "plan_of",
    "prose",
    "read_profiles",
    "reference_key",
    "reference_text",
    "section_text",
    "slug",
    "stated",
    "title_key",
    "written_sections",
]
