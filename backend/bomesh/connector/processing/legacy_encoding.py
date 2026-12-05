"""Vietnamese text typed in a legacy 8-bit font encoding (TCVN3/ABC, VNI), back in Unicode.

Before Unicode, Vietnamese documents were typed in fonts that drew Vietnamese
letters over Latin-1 code points: ``Tr­êng §¹i häc`` in a TCVN3 font
(``.VnTime``), ``Tröôøng Ñaïi hoïc`` in a VNI font (``VNI-Times``), both
"Trường Đại học". Word, Excel and LibreOffice keep those code points as they
are, so the extracted text is gibberish to search and to the model. The
encodings are recognized and transcoded to Unicode NFC here, after
extraction, whatever the format (a ``.doc`` rendered to PDF, ``.docx`` runs,
workbook cells).

Recognition is conservative, word by word, because the same Latin-1 letters
spell real Unicode Vietnamese (``án``) and other languages (``für``):

* a word counts as legacy when it decodes to a valid Vietnamese syllable and
  is not a valid Unicode Vietnamese syllable as it stands;
* a document is transcoded only when such words are plentiful
  (:data:`MIN_LEGACY_WORDS`) and outnumber, :data:`MIN_LEGACY_RATIO` to one,
  the words the encoding cannot decode;
* a word valid both ways (``dù`` is TCVN3 "dự" and Unicode "dù") is
  transcoded only in a block holding legacy words and no Unicode Vietnamese.

A TCVN3 ``ư`` is code point U+00AD, the soft hyphen, which LibreOffice does
not draw: in a PDF rendered from such a ``.doc`` it is gone (``Ch¬ng`` for
"Chương"). Where the rest of the syllable can only be read with it (``ơng``,
``ơc``, ``ơu`` are not Vietnamese rhymes; ``ương``, ``ươc``, ``ươu`` are) it
is put back; elsewhere (``sư`` → ``s``) it cannot be told and stays lost.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from functools import lru_cache

from docling_core.types.doc import DoclingDocument, TableItem, TextItem

#: Legacy words a document needs before anything is transcoded.
MIN_LEGACY_WORDS = 5
#: Legacy words per word the encoding could not decode.
MIN_LEGACY_RATIO = 3

_TONES = frozenset({"\u0300", "\u0301", "\u0303", "\u0309", "\u0323"})
#: Tones a syllable closed by a stop consonant (c, ch, p, t) can carry.
_STOP_TONES = frozenset({"\u0301", "\u0323"})
_STOPS = ("ch", "c", "p", "t")
_ONSETS = (
    "ngh", "ng", "nh", "ch", "gh", "gi", "kh", "ph", "th", "tr", "qu",
    "b", "c", "d", "đ", "g", "h", "k", "l", "m", "n", "p", "r", "s", "t", "v", "x", "",
)
_RHYMES = frozenset(
    """
    a ai ao au ay ac ach am an ang anh ap at
    ăc ăm ăn ăng ăp ăt
    âc âm ân âng âp ât âu ây
    e eo ec em en eng ep et
    ê êch êm ên ênh êp êt êu
    i ia ich im in inh ip it iu iêc iêm iên iêng iêp iêt iêu
    o oa oai oao oay oac oach oam oan oang oanh oap oat oăc oăm oăn oăng oăt
    oe oeo oen oet oi oc om on ong op ot ooc oong
    ô ôi ôc ôm ôn ông ôp ôt
    ơ ơi ơm ơn ơp ơt
    u ua uân uâng uât uây uê uêch uênh uơ uy uya uych uyên uyêt uynh uyt uyu
    ui uc um un ung up ut uôc uôi uôm uôn uông uôt
    ư ưa ưi ưu ưc ưm ưn ưng ưt ươc ươi ươm ươn ương ươp ươt ươu
    y yêm yên yêng yêt yêu
    """.split()
)
#: A run of letters, Latin-1 symbols included: TCVN3 letters sit on ``§`` ``¸`` ``µ``.
_WORD = re.compile(r"[A-Za-z\u00a1-\u00ff\u0100-\u01b0\u0300-\u0323\u1ea0-\u1ef9]+")
#: Letters only Unicode Vietnamese has (beyond Latin-1).
_UNICODE_VIETNAMESE = re.compile(
    r"[\u0102\u0103\u0110\u0111\u0128\u0129\u0168\u0169\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9]"
)

_TCVN3 = dict(
    zip(
        map(
            chr,
            [
                0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0xA6, 0xA7,
                0xA8, 0xA9, 0xAA, 0xAB, 0xAC, 0xAD, 0xAE,
                0xB5, 0xB6, 0xB7, 0xB8, 0xB9,
                0xBB, 0xBC, 0xBD, 0xBE, 0xC6,
                0xC7, 0xC8, 0xC9, 0xCA, 0xCB,
                0xCC, 0xCE, 0xCF, 0xD0, 0xD1,
                0xD2, 0xD3, 0xD4, 0xD5, 0xD6,
                0xD7, 0xD8, 0xDC, 0xDD, 0xDE,
                0xDF, 0xE1, 0xE2, 0xE3, 0xE4,
                0xE5, 0xE6, 0xE7, 0xE8, 0xE9,
                0xEA, 0xEB, 0xEC, 0xED, 0xEE,
                0xEF, 0xF1, 0xF2, 0xF3, 0xF4,
                0xF5, 0xF6, 0xF7, 0xF8, 0xF9,
                0xFA, 0xFB, 0xFC, 0xFD, 0xFE,
            ],
        ),
        "ĂÂÊÔƠƯĐăâêôơưđ"
        "àảãáạ" "ằẳẵắặ" "ầẩẫấậ" "èẻẽéẹ" "ềểễếệ" "ìỉĩíị"
        "òỏõóọ" "ồổỗốộ" "ờởỡớợ" "ùủũúụ" "ừửữứự" "ỳỷỹýỵ",
        strict=True,
    )
)

#: VNI: a base letter followed by its marks, each a Latin-1 letter
#: (lowercase after a lowercase letter, uppercase after an uppercase one).
_VNI_MARKS = {
    "ù": "\u0301", "ø": "\u0300", "û": "\u0309", "õ": "\u0303", "ï": "\u0323",
    "â": "\u0302", "ê": "\u0306",
    "á": "\u0302\u0301", "à": "\u0302\u0300", "å": "\u0302\u0309", "ã": "\u0302\u0303",
    "ä": "\u0302\u0323",
    "é": "\u0306\u0301", "è": "\u0306\u0300", "ú": "\u0306\u0309", "ü": "\u0306\u0303",
    "ë": "\u0306\u0323",
}
_VNI_MARKS |= {mark.upper(): marks for mark, marks in _VNI_MARKS.items()}
#: VNI letters of their own.
_VNI_LETTERS = {
    "ô": "ơ", "ö": "ư", "ñ": "đ", "í": "í", "ì": "ì", "æ": "ỉ", "ó": "ĩ", "ò": "ị", "î": "ỵ",
}
_VNI_LETTERS |= {letter.upper(): unicode.upper() for letter, unicode in _VNI_LETTERS.items()}
#: The letters a shape mark goes on: a circumflex on a, e, o; a breve on a.
_VNI_SHAPES = {"\u0302": "aeoAEO", "\u0306": "aA"}
_VOWELS = frozenset("aeiouyAEIOUY")
#: Every lowercase letter of the Vietnamese alphabet, tones included (NFC).
_ALPHABET = frozenset("bcdđghklmnpqrstvx") | frozenset(
    unicodedata.normalize("NFC", vowel + tone)
    for vowel in "aăâeêioôơuưy"
    for tone in ("", *_TONES)
)

Decoder = Callable[[str], "str | None"]


def transcode_legacy_vietnamese(document: DoclingDocument) -> int:
    """Rewrite ``document``'s legacy-encoded words in Unicode NFC; the number of blocks changed.

    Texts and table cells are rewritten in place (``text``; a text's ``orig``
    keeps what was extracted). Nothing changes unless the document as a
    whole reads as one of the encodings (module docstring).
    """

    changed = 0
    for decode in _decoders(text for text, _ in _segments(document)):
        for text, assign in _segments(document):
            converted = _transcode(text, decode)
            if converted != text:
                assign(converted)
                changed += 1
    return changed


def _segments(document: DoclingDocument) -> Iterator[tuple[str, Callable[[str], None]]]:
    for item, _ in document.iterate_items(traverse_pictures=False):
        if isinstance(item, TextItem):
            yield item.text, lambda value, item=item: setattr(item, "text", value)
        elif isinstance(item, TableItem):
            for cell in item.data.table_cells:
                yield cell.text, lambda value, cell=cell: setattr(cell, "text", value)


@dataclass(frozen=True, slots=True)
class _Verdict:
    #: Valid Vietnamese only once decoded.
    legacy: bool
    #: Valid Vietnamese both as it stands and decoded.
    ambiguous: bool
    #: Valid neither way: the encoding does not explain it.
    undecodable: bool


def _decoders(texts: Iterable[str]) -> list[Decoder]:
    """The encodings the document's words read as, most legacy words first."""

    counts: dict[Decoder, list[int]] = {_decode_tcvn3: [0, 0], _decode_vni: [0, 0]}
    for text in texts:
        for word in _WORD.findall(text):
            if not _candidate(word):
                continue
            for decode, count in counts.items():
                verdict = _verdict(word, decode)
                count[0] += verdict.legacy
                count[1] += verdict.undecodable
    accepted = [
        (legacy, decode)
        for decode, (legacy, undecodable) in counts.items()
        if legacy >= MIN_LEGACY_WORDS and legacy >= MIN_LEGACY_RATIO * undecodable
    ]
    return [decode for _, decode in sorted(accepted, key=lambda pair: -pair[0])]


def _transcode(text: str, decode: Decoder) -> str:
    words = [match for match in _WORD.finditer(text) if _candidate(match.group())]
    if not words:
        return text
    verdicts = [_verdict(match.group(), decode) for match in words]
    pure = any(verdict.legacy for verdict in verdicts) and not _UNICODE_VIETNAMESE.search(text)
    output: list[str] = []
    position = 0
    for match, verdict in zip(words, verdicts, strict=True):
        if verdict.legacy or (verdict.ambiguous and pure):
            output.append(text[position : match.start()])
            output.append(decode(match.group()) or match.group())
            position = match.end()
    output.append(text[position:])
    return "".join(output)


def _candidate(word: str) -> bool:
    """A word with a Latin-1 character above ASCII and no Unicode-only Vietnamese letter."""

    return any("\u00a1" <= character <= "\u00ff" for character in word) and not (
        _UNICODE_VIETNAMESE.search(word)
    )


@lru_cache(maxsize=65_536)
def _verdict(word: str, decode: Decoder) -> _Verdict:
    decoded = decode(word)
    valid = decoded is not None and decoded != word and _is_vietnamese(decoded)
    as_is = _is_vietnamese(word)
    return _Verdict(
        legacy=valid and not as_is,
        ambiguous=valid and as_is,
        undecodable=not valid and not as_is,
    )


@lru_cache(maxsize=65_536)
def _decode_tcvn3(word: str) -> str | None:
    if any("\u00a1" <= character <= "\u00ff" and character not in _TCVN3 for character in word):
        return None
    decoded = unicodedata.normalize(
        "NFC", "".join(_TCVN3.get(character, character) for character in word)
    )
    if not _is_vietnamese(decoded):
        return _with_lost_u_horn(decoded) or decoded
    return decoded


def _with_lost_u_horn(word: str) -> str | None:
    """``word`` with the ``ư`` LibreOffice dropped before its ``ơ`` put back, when only that reads."""

    bare = unicodedata.normalize("NFD", word)
    position = bare.casefold().find("o\u031b")
    if position < 0:
        return None
    letter = "Ư" if bare[position].isupper() else "ư"
    restored = unicodedata.normalize("NFC", f"{bare[:position]}{letter}{bare[position:]}")
    if not re.search(r"ươ(?:c|ng|u)$", _strip_tones(restored.casefold())):
        return None
    return restored if _is_vietnamese(restored) else None


@lru_cache(maxsize=65_536)
def _decode_vni(word: str) -> str | None:
    output: list[str] = []
    for character in word:
        if character in _VNI_LETTERS:
            output.append(_VNI_LETTERS[character])
            continue
        marks = _VNI_MARKS.get(character)
        if marks is None:
            if "\u00a1" <= character <= "\u00ff":
                return None
            output.append(character)
            continue
        if not output:
            return None
        base = unicodedata.normalize("NFD", output[-1])
        if base[0] not in _VOWELS or character.isupper() != base[0].isupper():
            return None
        shape = marks[0] if marks[0] in _VNI_SHAPES else ""
        if shape and (base[0] not in _VNI_SHAPES[shape] or len(base) > 1):
            return None
        if any(mark in _TONES for mark in base[1:]):
            return None
        output[-1] = unicodedata.normalize("NFC", base + marks)
    return unicodedata.normalize("NFC", "".join(output))


def _strip_tones(word: str) -> str:
    return unicodedata.normalize(
        "NFC", "".join(mark for mark in unicodedata.normalize("NFD", word) if mark not in _TONES)
    )


@lru_cache(maxsize=65_536)
def _is_vietnamese(word: str) -> bool:
    """Whether ``word`` is one Vietnamese syllable in Unicode: onset, rhyme, at most one tone."""

    folded = unicodedata.normalize("NFC", word.casefold())
    if not folded or any(letter not in _ALPHABET for letter in folded):
        return False
    lowered = unicodedata.normalize("NFD", folded)
    tones = [mark for mark in lowered if mark in _TONES]
    if len(tones) > 1:
        return False
    syllable = _strip_tones(lowered)
    if not syllable.isalpha():
        return False
    for onset in _ONSETS:
        if not syllable.startswith(onset):
            continue
        rhyme = syllable[len(onset) :]
        # "gì", "gìn": the onset gi lends its i to the rhyme.
        if onset == "gi" and (rhyme == "" or f"i{rhyme}" in _RHYMES):
            rhyme = f"i{rhyme}"
        if rhyme in _RHYMES and (not rhyme.endswith(_STOPS) or (tones and tones[0] in _STOP_TONES)):
            return True
    return False


__all__ = ["MIN_LEGACY_RATIO", "MIN_LEGACY_WORDS", "transcode_legacy_vietnamese"]
