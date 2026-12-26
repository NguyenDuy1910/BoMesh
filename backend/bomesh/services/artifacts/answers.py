r"""Reading what the model answered: its JSON, the LaTeX a JSON string may have damaged, stray letters.

Pure helpers shared by every writer. A model asked for JSON often writes a
formula's backslash once (``"$\frac{1}{2}$"`` instead of ``"$\\frac{1}{2}$"``):
either the answer is then not JSON at all (``\s`` of ``\sqrt``), or it parses
and the escape silently becomes a control character (``\f`` of ``\frac`` is a
form feed, ``\t`` of ``\times`` a tab). Both are repaired here, so a formula
reaches the text as it was meant. It also now and then emits letters of a
writing system nothing in the request or the material uses
(:func:`stray_letters`).
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Collection
from typing import Any

_JSON = (re.compile(r"\{.*\}", re.DOTALL), re.compile(r"\[.*\]", re.DOTALL))
#: A doubled backslash (kept as it is), or a backslash that starts no JSON escape: the model
#: wrote LaTeX with one backslash. ``\u`` is an escape only before four hex digits (``\uparrow``).
_LONE_BACKSLASH = re.compile(r'\\\\|\\(?!["/bfnrt]|u[0-9a-fA-F]{4})')
#: One formula: ``$…$`` on any number of lines (a JSON escape may have become a line break).
_MATH = re.compile(r"\$[^$]*\$")
#: The control character each JSON escape gives, back to the letter the LaTeX command starts with.
_ESCAPED = {"\x08": "\\b", "\x0c": "\\f", "\t": "\\t", "\r": "\\r"}
_CONTROL = re.compile(r"[\x08\x0c\t\r]|\n(?=[a-z])")


def json_value(text: str) -> Any:
    """The JSON object or list in a model's answer (fences and chatter around it ignored), else ``None``.

    An answer that is not JSON only because of single backslashes is read with
    them doubled.
    """
    for pattern in _JSON:
        match = pattern.search(text)
        if match is None:
            continue
        for candidate in (match.group(0), _LONE_BACKSLASH.sub(r"\\\\", match.group(0))):
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                continue
    return None


def restore_latex(value: str) -> str:
    """``value`` with the control characters a JSON escape left inside ``$…$`` turned back
    into the LaTeX they were (``\\f`` + ``rac`` → ``\\frac``); text outside a formula is untouched."""

    def restored(match: re.Match[str]) -> str:
        return _CONTROL.sub(lambda char: _ESCAPED.get(char.group(0), "\\n"), match.group(0))

    return _MATH.sub(restored, value)


#: Letters above U+0400 that belong to no other writing system: Greek and Latin extensions,
#: letter-like symbols (ℝ, Ω, ℓ) and the mathematical alphabets — what a formula may hold.
_NEUTRAL = (
    (0x1E00, 0x1FFF),
    (0x2071, 0x209F),
    (0x2100, 0x218F),
    (0x2C60, 0x2C7F),
    (0xA720, 0xA7FF),
    (0xFF21, 0xFF5A),
    (0x1D400, 0x1D7FF),
)


def scripts(*texts: str) -> frozenset[str]:
    """The writing systems other than Latin and Greek whose letters ``texts`` hold
    (``THAI``, ``CJK``, ``CYRILLIC``, ``HANGUL``…: the first word of a letter's Unicode name)."""
    found: set[str] = set()
    for text in texts:
        for char in text:
            code = ord(char)
            if code < 0x400 or not char.isalpha():
                continue
            if any(low <= code <= high for low, high in _NEUTRAL):
                continue
            found.add(unicodedata.name(char, "UNKNOWN").split(" ", 1)[0])
    return frozenset(found)


def stray_letters(text: str, known: Collection[str]) -> bool:
    """Whether ``text`` holds a letter of a writing system that neither the material nor
    the request uses (``known``, from :func:`scripts`).

    A model sometimes emits a few letters of an unrelated script in the middle
    of a word or a number ("15 và เส36"). Nothing the person gave has that
    script, so it is never content.
    """
    return not scripts(text) <= set(known)


def without_stray(text: str, known: Collection[str]) -> str:
    """``text`` without the letters :func:`stray_letters` finds."""
    if not stray_letters(text, known):
        return text
    allowed = set(known)
    return "".join(char for char in text if not scripts(char) or scripts(char) <= allowed)


__all__ = ["json_value", "restore_latex", "scripts", "stray_letters", "without_stray"]
