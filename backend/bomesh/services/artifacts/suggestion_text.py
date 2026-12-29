"""The text of a suggested edit, cleaned while the model writes it (``suggesting.py``).

The model answers in plain Markdown and names a source passage by its marker,
``[p3]``. :class:`SuggestionText` turns that stream into the document's own
text before any of it reaches a client: a marker becomes the citation of the
passage's document, placed before the sentence's closing punctuation; a
citation, link or address the model made up is dropped, one the passage being
edited already has is kept as written; a gap carries the document's own word; an
inline answer stays inside one paragraph; a heading never stands above the
passage's own level. Only what may still become such a mark is held back (a few
characters, a heading's line, a formula), so a mark is always whole in what
:meth:`SuggestionText.push` returns. Pure: no I/O, no model call.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from difflib import SequenceMatcher

from bomesh.services.artifacts.answers import without_stray
from bomesh.services.artifacts.report.body import MAX_LEVEL, Block, parse_blocks
from bomesh.services.artifacts.report.inline import CITE, CROSS, NAMED, span_end
from bomesh.services.artifacts.report_plan import caption_name, clean_title, gap, title_key

#: The longest run held back while it may still close as a mark, a link, a formula or a heading.
_LONGEST = 800
_BLANKS = " \t\r\n"
_WORD = re.compile(r"\w+")
_HEADING = re.compile(r"(#{1,6})[ \t]+(.*)")
_FENCE = re.compile(r"(`{3,}|~{3,})[ \t]*([^\s`]*)")
#: What opens a block, taken off the lines of an inline answer.
_BLOCK_LEAD = re.compile(r"(?:#{1,6}|[-*+>])[ \t]+")
_BLOCK_LEAD_OPEN = re.compile(r"(?:#{1,6}|[-*+>])$")
#: ``p3``, ``p3, p5``, ``cite:p3``, ``passage p3``: what the brackets of a passage marker hold.
_PASSAGES = re.compile(r"\s*(?:@|cite:|passages?)?\s*p\d+(?:\s*[,;–-]\s*@?p?\d+)*\s*", re.IGNORECASE)
_OPEN_PASSAGE = re.compile(r"\[{1,2}[\s@]*p[\d\s,;p]*$", re.IGNORECASE)
#: A numeric citation, ``[3]`` or ``[3, 5]``; one with a 0 is an interval.
_NUMBERS = re.compile(r"\d+(?:\s*[,;–-]\s*\d+)*")
_GAP = re.compile(r"(?:CẦN BỔ SUNG|TO ADD)\s*(?::\s*(.*))?", re.IGNORECASE)
#: OpenAI's own citation marks: private-use characters around the reference, or ``【3†source】``.
_NATIVE_OPEN, _NATIVE_CLOSE = "\ue200", "\ue201"
_PRIVATE = re.compile("[\ue000-\uf8ff]")
_ADDRESSES = ("https://", "http://", "www.", "/doc/")
_ADDRESS = re.compile(r"[^\s<>()\[\]|\"“”]*")
_AUTOLINKS = ("<https://", "<http://", "<mailto:")
_SENTENCE_END = re.compile(r"[.!?…]*")
#: What may directly follow a citation; anything else stuck to it is not part of the text.
_AFTER_CITATION = ".,;:!?…)]}\"'”’»*_|[\ue200【"
_GLUED = re.compile(r"\S+")
_BLANK_LINES = re.compile(r"[ \t\r]*\n[ \t\r]*(?:\n[ \t\r]*)+")


@dataclass(frozen=True, slots=True)
class Headings:
    """Which headings an answer may have: none above ``top`` (``None``: none at all), not the
    title of the section it goes into again."""

    top: int | None = None
    section: str | None = None
    #: The document computes its numbers: a typed one is taken off a title.
    computed: bool = True
    deepest: int = MAX_LEVEL


class SuggestionText:
    """One answer: give :meth:`push` each delta, then call :meth:`finish`.

    ``cite`` gives the reference key of a passage number (``None``: no such
    passage, or a document without references). ``kept`` is the text being
    edited: what it holds already (citations, links, numbers in brackets) may
    stay. ``names`` are the figures and tables of the document (``None``: it has no
    cross-references). ``aliases`` are
    the short names the model was shown for reference keys (:func:`with_aliases`).
    """

    def __init__(
        self,
        *,
        cite: Callable[[int], str | None],
        kept: str,
        names: Collection[str] | None,
        gap_word: str,
        known: Collection[str],
        inline: bool,
        headings: Headings,
        aliases: Mapping[str, str] | None = None,
    ) -> None:
        self._aliases = aliases or {}
        self._cite = cite
        self._kept = kept
        self._names = frozenset(names) if names is not None else None
        self._gap_word = gap_word
        self._known = known
        self._inline = inline
        self._headings = headings
        #: The heading lines the edited text has, never reworded.
        self._own_lines = {line.strip() for line in kept.splitlines() if line.startswith("#")}
        self._buffer = ""
        #: The end of a sentence and the blanks after it: a marker written after the
        #: period is placed before it.
        self._pending = ""
        self._line_start = True
        self._fence: str | None = None
        self._wrapped: str | None = None
        self._shift: int | None = None
        #: The keys of the citations written back to back, while nothing else followed.
        self._group: list[str] = []
        self._dropped = False
        #: The server wrote a citation and nothing followed yet.
        self._cited = False
        self._last = ""
        self._out: list[str] = []
        self._length = 0
        #: Where each citation the server wrote starts in the answer, and its text.
        self.citations: list[tuple[int, str]] = []

    @property
    def text(self) -> str:
        """Everything returned so far."""
        return "".join(self._out)

    def push(self, delta: str) -> str:
        """The text ``delta`` settles; ``""`` while it may still become a mark."""
        self._buffer += delta
        return self._drain(final=False)

    def finish(self) -> str:
        """The rest of the text: the answer ended."""
        before = len(self._out)
        self._drain(final=True)
        end = _SENTENCE_END.match(self._pending)
        if end is not None and end.group(0):
            self._put(end.group(0))
        self._pending = ""
        return "".join(self._out[before:])

    # -- Reading ------------------------------------------------------------------------------

    def _drain(self, *, final: bool) -> str:
        before = len(self._out)
        at = 0
        while at < len(self._buffer):
            following = self._step(self._buffer, at, final)
            if following is None:
                break
            at = following
        self._buffer = self._buffer[at:]
        return "".join(self._out[before:])

    def _step(self, text: str, at: int, final: bool) -> int | None:
        """Read what starts at ``at``; where to go on, or ``None`` when only more text decides."""
        char = text[at]
        if char in _BLANKS:
            end = at + 1
            while end < len(text) and text[end] in _BLANKS:
                end += 1
            blanks = text[at:end]
            if "\n" in blanks:
                self._line_start = True
                self._group = []
            self._pending += blanks
            return end
        if self._cited and not self._pending and char not in _AFTER_CITATION:
            # Letters stuck to a marker are a slip of the model when the answer ends with them.
            glued = _GLUED.match(text, at)
            assert glued is not None
            if glued.end() == len(text):
                return len(text) if final else None
            self._pending = " "
        if self._line_start:
            opened = self._line_opening(text, at, final)
            if opened is None or opened > at:
                return opened
        return self._token(text, at, final)

    def _line_opening(self, text: str, at: int, final: bool) -> int | None:
        """A line's block mark: a heading, a fence, a line of code; ``at`` when it has none."""
        rest = text[at : at + _LONGEST]
        if self._inline:
            lead = _BLOCK_LEAD.match(rest)
            if lead is not None:
                return at + lead.end()
            if _BLOCK_LEAD_OPEN.fullmatch(rest) and not final:
                return None
            return at
        newline = text.find("\n", at)
        whole = final or newline >= 0
        end = newline if newline >= 0 else len(text)
        if self._fence is not None:
            if not whole:
                return None
            line = text[at:end]
            self._emit(line)
            if line.strip().startswith(self._fence) and not line.strip().strip(self._fence[0]):
                self._fence = None
            return end
        if rest[0] in "`~":
            if not final and newline < 0 and (len(rest) < 3 or rest.startswith(("```", "~~~"))):
                return None
            fence = _FENCE.fullmatch(text[at:end].strip())
            if fence is None:
                return at
            if self._wrapped == fence.group(1):
                return end
            if not self._length and fence.group(2).casefold() in ("markdown", "md"):
                self._wrapped = fence.group(1)  # the whole answer in a fence: only its content counts
                return end
            self._emit(text[at:end])
            self._fence = fence.group(1)
            return end
        if rest[0] == "#":
            if not whole and len(text) - at < _LONGEST:
                return None
            heading = _HEADING.fullmatch(text[at:end].strip())
            if heading is None:
                return at
            line = self._heading(text[at:end].strip(), len(heading.group(1)), heading.group(2))
            if line:
                self._emit(line)
            return end
        return at

    def _heading(self, line: str, level: int, title: str) -> str:
        """The heading as the document may take it; ``""`` for one it may not."""
        rules = self._headings
        first = self._shift is None
        if rules.top is None:
            return ""
        if first and rules.section is not None and title_key(title) == title_key(rules.section):
            return ""
        if self._shift is None:
            self._shift = max(0, rules.top - level)
        level = min(max(level + self._shift, rules.top), rules.deepest)
        if line in self._own_lines:
            return f"{'#' * level} {title}"
        unnumbered = " {-}" if title.rstrip().endswith("{-}") else ""
        title = re.sub(r"\s*\[{1,2}@?p\d+\]{1,2}", "", title)
        words = clean_title(title) if rules.computed else title.strip()
        return f"{'#' * level} {words}{unnumbered if rules.computed else ''}" if words else ""

    def _token(self, text: str, at: int, final: bool) -> int | None:
        char = text[at]
        if char == "\\":
            return self._escaped(text, at, final)
        if char in "`$":
            return self._span(text, at, final)
        if char == "[":
            return self._bracket(text, at, final, image=False)
        if char == "!" and text[at + 1 : at + 2] in ("", "["):
            if at + 1 < len(text):
                return self._bracket(text, at + 1, final, image=True)
            if not final:
                return None
        if char == _NATIVE_OPEN:
            return self._closed_by(text, at, _NATIVE_CLOSE, final)
        if char == "【":
            return self._closed_by(text, at, "】", final)
        if _PRIVATE.match(char):
            return at + 1
        if char == "<" and any(_same_start(text[at : at + 9], link) for link in _AUTOLINKS):
            return self._autolink(text, at, final)
        if char in ".!?…" and not any(blank in self._pending for blank in _BLANKS + ",;"):
            self._pending += char
            self._line_start = False
            return at + 1
        if char in ",;" and (self._group or self._dropped):
            self._pending += char
            return at + 1
        if not (self._last.isalnum() or self._last == "/") or self._pending:
            reached = self._address(text, at, final)
            if reached is None or reached > at:
                return reached
        word = _WORD.match(text, at)
        end = word.end() if word is not None else at + 1
        self._emit(text[at:end])
        return end

    # -- Tokens -------------------------------------------------------------------------------

    def _escaped(self, text: str, at: int, final: bool) -> int | None:
        r"""A backslash and what it escapes; a formula written ``\(…\)`` or ``\[…\]`` becomes ``$…$``."""
        if at + 1 >= len(text) and not final:
            return None
        pair = text[at : at + 2]
        closing = {"\\(": "\\)", "\\[": "\\]"}.get(pair)
        if closing is not None and pair not in self._kept:
            end = text.find(closing, at + 2)
            if end < 0 and not final and len(text) - at < _LONGEST:
                return None
            formula = " ".join(text[at + 2 : end].split()) if end >= 0 else ""
            if formula:
                self._emit(f"${formula}$")
                return end + 2
        self._emit(pair)
        return at + len(pair)

    def _span(self, text: str, at: int, final: bool) -> int | None:
        """Inline code or a formula: whole, as written."""
        end = span_end(text, at)
        if end >= 0:
            # A closing "$" before a digit is money, and a run of backticks may go on.
            if end == len(text) and not final:
                return None
            self._emit(text[at:end])
            return end
        rest = text[at : at + _LONGEST]
        open_line = "\n" not in rest or rest.startswith("$$")
        literal = rest[0] == "$" and len(rest) > 1 and rest[1] in _BLANKS
        if not final and open_line and not literal and len(rest) < _LONGEST:
            return None
        end = at + 1
        while end < len(text) and text[end] == text[at]:
            end += 1
        self._emit(text[at:end])
        return end

    def _bracket(self, text: str, at: int, final: bool, *, image: bool) -> int | None:
        """What starts with ``[``: a passage marker, a citation, a cross-reference, a gap, a
        link, a number — or plain text."""
        start = at - image
        line_end = text.find("\n", at)
        close = text.find("]", at)
        if close < 0 or 0 <= line_end < close:
            if line_end < 0 and not final and len(text) - at < _LONGEST:
                return None
            if final and _OPEN_PASSAGE.match(text[at:]):
                return len(text)  # cut in the middle of a marker
            self._emit(text[start : at + 1])
            return at + 1
        content = text[at + 1 : close]
        after = close + 1
        if content.startswith("["):
            if after == len(text) and not final:
                return None
            if text[after : after + 1] != "]":
                self._emit(text[start : at + 1])
                return at + 1
            content, after = content[1:], after + 1
        if after == len(text) and not final:
            return None  # a link's address may follow
        written = text[start:after]
        if text[after : after + 1] == "(" and not _PASSAGES.fullmatch(content):
            return self._link(text, start, after, content, final, image=image)
        if image:
            self._emit(written)
        elif _PASSAGES.fullmatch(content):
            self._cite_passages(content)
        elif content.lstrip().startswith("@") or content in self._aliases:
            for part in re.split(r"[,;]", content):
                name = part.strip().removeprefix("@")
                key = self._aliases.get(name, name)
                if f"[@{key}]" in self._kept:
                    self._keep_citation(key)
                elif _PASSAGES.fullmatch(name):
                    self._cite_passages(name)
                else:
                    self._drop()
        elif written in self._kept:
            self._emit(written)
        elif CROSS.fullmatch(f"[{content}]"):
            # A name the answer itself gives to a table below is known only at the end.
            if self._names is not None and (content[1:] in self._names or not self._inline):
                self._emit(f"[{content}]")
            else:
                self._drop()
        elif missing := _GAP.fullmatch(content.strip()):
            self._emit(gap(self._gap_word, missing.group(1) or ""))
        elif (_NUMBERS.fullmatch(content.strip()) and not re.search(r"\b0", content)) or "†" in content:
            self._drop()
        else:
            self._emit("[")
            return at + 1
        return after

    def _link(
        self, text: str, start: int, opening: int, label: str, final: bool, *, image: bool
    ) -> int | None:
        """A link keeps its words, and its address only when the edited text has it; a picture
        nobody gave is a figure still to add."""
        end = text.find(")", opening)
        line_end = text.find("\n", opening)
        if end < 0 or 0 <= line_end < end:
            if line_end < 0 and not final and len(text) - start < _LONGEST:
                return None
            self._emit(label)
            return opening
        address = text[opening + 1 : end].strip().split(" ")[0].strip("<>")
        if address and address in self._kept:
            self._emit(text[start : end + 1])
        elif image and not self._inline:
            self._emit(f"![{label}]()")
        elif label:
            self._emit(label)
        else:
            self._drop()
        return end + 1

    def _closed_by(self, text: str, at: int, closing: str, final: bool) -> int | None:
        """A citation mark of the provider's own: the passages it names are cited, the rest is dropped."""
        end = text.find(closing, at)
        line_end = text.find("\n", at)
        if end < 0 or 0 <= line_end < end:
            if line_end < 0 and not final and len(text) - at < _LONGEST:
                return None
            if text[at] != _NATIVE_OPEN:
                self._emit(text[at])
                return at + 1
            self._drop()
            return line_end if line_end >= 0 else len(text)
        mark = text[at : end + 1]
        numbers = [int(number) for number in re.findall(r"(?<![A-Za-z0-9])p(\d+)(?!\w)", mark)]
        if text[at] != _NATIVE_OPEN and not numbers and "†" not in mark:
            self._emit(text[at])
            return at + 1
        for number in numbers:
            self._cite_passage(number)
        if not numbers:
            self._drop()
        return end + 1

    def _autolink(self, text: str, at: int, final: bool) -> int | None:
        end = re.compile(r"[\s>]").search(text, at)
        if end is None and not final and len(text) - at < _LONGEST:
            return None
        if not text.startswith(_AUTOLINKS, at):
            self._emit(text[at])
            return at + 1
        after = len(text) if end is None else end.end() if end.group(0) == ">" else end.start()
        if text[at:after] in self._kept:
            self._emit(text[at:after])
        else:
            self._drop()
        return after

    def _address(self, text: str, at: int, final: bool) -> int | None:
        """A bare address: kept when the edited text has it, else dropped; ``at`` for anything else."""
        rest = text[at : at + 8]
        prefix = next((prefix for prefix in _ADDRESSES if _same_start(rest, prefix)), None)
        if prefix is None:
            return at
        if not rest.casefold().startswith(prefix):
            return at if final or at + len(rest) < len(text) else None
        found = _ADDRESS.match(text, at)
        assert found is not None
        if found.end() == len(text) and not final and len(found.group(0)) < _LONGEST:
            return None
        address = found.group(0).rstrip(".,;:!?*_")
        if address in self._kept:
            self._emit(address)
        else:
            self._drop()
        return at + len(address)

    # -- Citations ----------------------------------------------------------------------------

    def _cite_passages(self, content: str) -> None:
        for number in re.findall(r"\d+", content):
            self._cite_passage(int(number))

    def _cite_passage(self, number: int) -> None:
        """The citation of a passage, before the period it was written after."""
        key = self._cite(number)
        if key is None or key in self._group:
            self._drop()
            return
        end = _SENTENCE_END.match(self._pending)
        punctuation = end.group(0) if end is not None else ""
        rest = self._pending[len(punctuation) :]
        mark = f"[@{key}]"
        if self._group:
            self._pending = ""
            self._put(", ")
        elif "\n" in rest or not self._length:
            # It opens a line: there is no sentence before it to close.
            self._put(punctuation)
            self._pending = rest
            self._flush(mark)
            punctuation = ""
        else:
            self._pending = ""
            self._put("" if self._last in "(“\"" else " ")
        self.citations.append((self._length, mark))
        self._put(mark)
        self._cited = True
        self._pending = punctuation
        self._group.append(key)
        self._dropped = False
        self._line_start = False

    def _keep_citation(self, key: str) -> None:
        """A citation the edited text has: where the model wrote it, once in a row."""
        if key in self._group:
            self._drop()
            return
        group = [*self._group, key]
        self._emit(f"[@{key}]")
        self._group = group

    def _drop(self) -> None:
        """Nothing is written; the blanks around it are closed up."""
        self._dropped = True
        self._line_start = False
        if self._group:
            self._pending = re.sub(r"[ \t,;]+", "", self._pending)

    # -- Writing ------------------------------------------------------------------------------

    def _emit(self, piece: str) -> None:
        self._flush(piece)
        self._put(piece.replace("\n", " ") if self._inline else piece)
        self._cited = False
        self._group = []
        self._dropped = False
        self._line_start = False

    def _flush(self, following: str) -> None:
        """Write the waiting sentence end and blanks as they belong before ``following``."""
        end = _SENTENCE_END.match(self._pending)
        punctuation = end.group(0) if end is not None else ""
        blanks = self._pending[len(punctuation) :]
        self._pending = ""
        if self._dropped and blanks and "\n" not in blanks:
            # What separated a dropped mark from the next one separates nothing now.
            separator = blanks.strip()[:1] if not following.startswith("[@") else ""
            blanks = "" if following[:1] in ",.;:!?)" else f"{separator} "
        if self._inline:
            blanks = " " if "\n" in blanks else blanks
        elif self._fence is None:
            blanks = _BLANK_LINES.sub("\n\n", blanks)
        self._put(punctuation + (blanks if self._length or punctuation else ""))

    def _put(self, piece: str) -> None:
        piece = without_stray(piece, self._known)
        if piece:
            self._out.append(piece)
            self._length += len(piece)
            self._last = piece[-1]


def _same_start(text: str, prefix: str) -> bool:
    """Whether ``text`` starts with ``prefix``, or may still when more of it comes."""
    text = text.casefold()
    return text.startswith(prefix) or (bool(text) and prefix.startswith(text))


def with_aliases(aliases: Mapping[str, str], text: str) -> str:
    """``text`` as the model is shown it: each citation by its short alias, copied more
    surely (and faster) than a long key."""
    short = {key: alias for alias, key in aliases.items()}
    return CITE.sub(lambda match: f"[@{short.get(match.group(1), match.group(1))}]", text)


def aliases_of(*texts: str) -> dict[str, str]:
    """An alias (``c1``, ``c2``…) for every reference key the ``texts`` cite."""
    keys = dict.fromkeys(match.group(1) for text in texts for match in CITE.finditer(text))
    return {f"c{number}": key for number, key in enumerate(keys, start=1)}


# -- The finished text ----------------------------------------------------------------------------


def with_cited_captions(text: str, *, kept: str) -> str:
    """``text`` whose tables cite one document once, in the caption, not in cell after cell.

    A table whose cells name several documents compares them: it stays as written,
    and so does one the edited text (``kept``) already has.
    """
    parts: list[str] = []
    at = 0
    for block in parse_blocks(text):
        marks = CITE.findall(block.text)
        if block.kind != "table" or not block.caption or len(marks) < 2 or block.text in kept:
            continue
        if len(set(marks)) > 1:
            continue
        mark = f"[@{marks[0]}]"
        caption, line_feed, rows = block.text.partition("\n")
        if mark not in caption:
            title = NAMED.sub("", caption).rstrip()
            caption = f"{title} {mark}{caption[len(title) :]}"
        parts += [text[at : block.start], caption, line_feed, re.sub(rf"[ \t]*{CITE.pattern}", "", rows)]
        at = block.end
    return "".join([*parts, text[at:]])


def with_known_names(text: str, names: Collection[str], *, own: Collection[str]) -> str:
    """``text`` whose tables are named and whose cross-references point to something.

    A captioned table without a name gets one; one the answer named like another
    figure or table of the document (``names``; ``own`` are the edited text's,
    which it may keep) gets a free one, its cross-references with it; a
    cross-reference to nothing is dropped.
    """
    taken = set(names)
    renamed: dict[str, str] = {}
    given: set[str] = set()
    parts: list[str] = []
    at = 0
    for block in parse_blocks(text):
        name = block.name
        if name is None and (block.kind != "table" or not block.caption):
            continue
        if name is not None and name not in given and (name in own or name not in taken):
            given.add(name)
            taken.add(name)
            continue
        fresh = caption_name(CITE.sub("", block.caption or ""), taken)
        if name is not None:
            renamed[name] = fresh
        given.add(fresh)
        parts += [text[at : block.start], _renamed(block, fresh)]
        at = block.end
    text = "".join([*parts, text[at:]])
    known = taken | given

    def pointed(match: re.Match[str]) -> str:
        name = renamed.get(match.group(2), match.group(2))
        return f"{match.group(1)}[#{name}]" if name in known else ""

    return re.sub(rf"([ \t]*){CROSS.pattern}", pointed, text)


def with_tables_pointed_to(text: str, *, own: Collection[str]) -> str:
    """``text`` where the paragraph before each new table names it, as a report asks: one the
    answer points to nowhere is added in brackets before that paragraph's closing period."""
    blocks = parse_blocks(text)
    result = text
    for above, block in reversed(list(zip(blocks, blocks[1:], strict=False))):
        pointer = f"[#{block.name}]"
        if block.kind != "table" or block.name is None or block.name in own or pointer in text:
            continue
        if above.kind == "paragraph":
            sentence = re.fullmatch(r"(.*?)((?:[ \t,]*\[@[^\]]*\])*[.:]?)", above.text, re.DOTALL)
            assert sentence is not None
            result = f"{result[: above.start]}{sentence.group(1)} ({pointer}){sentence.group(2)}{result[above.end :]}"
    return result


def _renamed(block: Block, name: str) -> str:
    """The table or figure ``block`` with ``name`` closing its caption."""
    if block.name is not None:
        return block.text.replace(f"{{#{block.name}}}", f"{{#{name}}}", 1)
    caption, line_feed, rows = block.text.partition("\n")
    return f"{caption.rstrip()} {{#{name}}}{line_feed}{rows}"


def names_in(*texts: str) -> set[str]:
    """The names of the figures and tables of ``texts``."""
    return {block.name for text in texts for block in parse_blocks(text) if block.name is not None}


def with_citations_only(original: str, answer: str, citations: Iterable[tuple[int, str]]) -> str:
    """``original`` with the citations of ``answer`` where the answer placed them.

    Asking for sources changes no word: whatever else the model reworded is
    undone, each citation goes after the same word of the original.
    """
    placed = list(citations)
    plain: list[str] = []
    offsets: list[tuple[int, str]] = []
    at = length = 0
    for start, mark in placed:
        before = answer[at:start]
        joined = before == ", "
        before = "" if joined else before.removesuffix(" ")
        plain.append(before)
        length += len(before)
        offsets.append((length, mark))
        at = start + len(mark)
    plain.append(answer[at:])
    bare = "".join(plain)
    old, new = _pieces(original), _pieces(bare)
    places = {len(bare): len(original)}
    if bare == original:
        places = {offset: offset for offset, _ in offsets}
    else:
        for a, b, size in SequenceMatcher(None, new, old, autojunk=False).get_matching_blocks():
            for index in range(size):
                places[_end(new, a + index)] = _end(old, b + index)
    grouped: dict[int, list[str]] = {}
    for offset, mark in offsets:
        anchor = max((place for place in places if place <= offset), default=0)
        if anchor:
            grouped.setdefault(places[anchor], []).append(mark)
    result = original
    for position in sorted(grouped, reverse=True):
        marks = [mark for mark in dict.fromkeys(grouped[position]) if not _cited_at(original, position, mark)]
        if marks:
            result = f"{result[:position]} {', '.join(marks)}{result[position:]}"
    return result


@dataclass(frozen=True, slots=True)
class _Piece:
    """A word or a sign of a text; compared by what it says, not where it is."""

    text: str
    end: int

    def __eq__(self, other: object) -> bool:
        return isinstance(other, _Piece) and self.text == other.text

    def __hash__(self) -> int:
        return hash(self.text)


def _pieces(text: str) -> list[_Piece]:
    return [_Piece(match.group(0), match.end()) for match in re.finditer(r"\[[@#][^\]]*\]|\w+|[^\w\s]", text)]


def _end(pieces: Sequence[_Piece], index: int) -> int:
    return pieces[index].end


def _cited_at(text: str, position: int, mark: str) -> bool:
    """Whether the citations around ``position`` hold ``mark`` already."""
    after = re.match(r"(?:[\s,]*\[@[^\]]*\])*", text[position:])
    before = re.search(r"(?:[\s,]*\[@[^\]]*\])*$", text[:position])
    return mark in (after.group(0) if after else "") + (before.group(0) if before else "")


__all__ = [
    "Headings",
    "SuggestionText",
    "aliases_of",
    "names_in",
    "with_aliases",
    "with_citations_only",
    "with_cited_captions",
    "with_known_names",
    "with_tables_pointed_to",
]
