"""Links in an answer: every one that names a file of the turn opens it.

The model links a file as ``[title](/doc/<its id>)`` (``agent_base.md``). It can
copy a long id wrong, name an address that opens nothing (``sandbox:/mnt/data/…``),
or link the copy a quiz left in My files rather than the quiz. So a link's target
is read while the answer streams, before it is shown or stored: what it names
among the turn's files decides the address, and nothing outside them is reached.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Hashable, Iterable
from dataclasses import dataclass

#: The longest target held back while its ``)`` may still come; a longer one is shown as written.
_MAX_TARGET_LENGTH = 512
#: How much of the text before a link is kept to read its title.
_MAX_TITLE_LENGTH = 300
_UUID = re.compile(r"([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{11,13}", re.IGNORECASE)
#: Addresses that open nothing for a reader: the model's own idea of where a file is.
_NOWHERE = re.compile(r"(?:sandbox|file|attachment):|/?mnt/|/home/|~/", re.IGNORECASE)
_OURS = re.compile(r"/(?:doc|work)/[^/?#]+/?$")


@dataclass(frozen=True, slots=True)
class LinkTarget:
    """A file the answer may link: its identity, its name and the page that opens it."""

    id: str
    name: str
    address: str


class AnswerLinks:
    """Correct the links of one response's text, part by part.

    Only the target of a link (what follows ``](``) is held back, until its ``)``;
    a target that is a web address, or that names no file of the turn, is shown
    exactly as written.
    """

    def __init__(self, targets: Callable[[], Iterable[LinkTarget]]) -> None:
        self._targets = targets
        #: Per part: the end of the text let through, and the open target.
        self._before: dict[Hashable, str] = {}
        self._held: dict[Hashable, str] = {}

    def push(self, key: Hashable, delta: str) -> str:
        """The part's text that can be shown now."""

        text = self._held.pop(key, "") + delta
        shown: list[str] = []
        while text:
            if not (text[0] == "(" and self._before.get(key, "").endswith("]")):
                title_end = text.find("](")
                if title_end < 0:
                    self._let(key, shown, text)
                    break
                self._let(key, shown, text[: title_end + 1])
                text = text[title_end + 1 :]
            end = next((i for i, c in enumerate(text) if c in ")\n"), -1)
            if end < 0:
                if len(text) <= _MAX_TARGET_LENGTH:
                    self._held[key] = text
                    break
                end = len(text) - 1
            target = text[1:end]
            if text[end] == ")":
                target = self._address(target, self._before.get(key, ""))
            self._let(key, shown, f"({target}{text[end]}")
            text = text[end + 1 :]
        return "".join(shown)

    def flush(self, key: Hashable) -> str:
        """The text still held when the part ends (a link never closed), as written."""

        return self._held.pop(key, "")

    def _let(self, key: Hashable, shown: list[str], text: str) -> None:
        if text:
            shown.append(text)
            self._before[key] = (self._before.get(key, "") + text)[-_MAX_TITLE_LENGTH:]

    def _address(self, written: str, before: str) -> str:
        # The same address as models vary it: spaces around it, ``<…>``, escaped slashes.
        target = written.replace("\\/", "/").strip().removeprefix("<").removesuffix(">")
        nowhere = _NOWHERE.match(target) is not None
        named = _UUID.search(target)
        if not nowhere and not _OURS.fullmatch(target):
            # A web address, or a passage's own deep link.
            return written
        targets = tuple(self._targets())
        if named is not None:
            identity = named.group(0).lower()
            exact = next((file for file in targets if file.id == identity), None)
            if exact is not None:
                return exact.address
            # The first block is enough to tell which file a miscopied id means.
            block = f"{named.group(1).lower()}-"
            close = {file.address for file in targets if file.id.startswith(block)}
            if len(close) == 1:
                return close.pop()
        if nowhere:
            title = before[before.rfind("[") + 1 : -1].strip("*_ ")
            titled = {file.address for file in targets if title and file.name == title}
            if len(titled) == 1:
                return titled.pop()
        return target


__all__ = ["AnswerLinks", "LinkTarget"]
