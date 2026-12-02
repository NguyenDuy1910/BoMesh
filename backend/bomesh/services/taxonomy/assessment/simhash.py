"""Near-duplicate fingerprints: a 64-bit simhash of a Document's normalized text.

Words are folded (no diacritics, lower case), and every three consecutive
words form a feature hashed with BLAKE2b; the simhash keeps, per bit, the sign
of the features' votes. Two texts at Hamming distance ≤ :data:`MAX_DISTANCE`
with lengths within :data:`LENGTH_RATIO` are near duplicates. The value is
stored as a signed ``bigint`` (``document_profiles.content_simhash``).
"""

from __future__ import annotations

import hashlib
import re

from .detectors import fold

MAX_DISTANCE = 3
#: The shorter text is at least this share of the longer one.
LENGTH_RATIO = 0.8
#: Texts with fewer words carry no fingerprint (too little to compare).
MIN_WORDS = 20
_SHINGLE = 3
#: Features read at most (the leading text): bounds the cost of a very long Document.
MAX_FEATURES = 20_000
_BITS = 64
_MASK = (1 << _BITS) - 1
_WORD = re.compile(r"\w+")


def simhash(text: str) -> int | None:
    """The signed 64-bit simhash of ``text``; ``None`` below :data:`MIN_WORDS` words."""

    words = _WORD.findall(fold(text))
    if len(words) < MIN_WORDS:
        return None
    votes = [0] * _BITS
    for start in range(min(len(words) - _SHINGLE + 1, MAX_FEATURES)):
        feature = " ".join(words[start : start + _SHINGLE]).encode("utf-8")
        value = int.from_bytes(hashlib.blake2b(feature, digest_size=8).digest(), "big")
        for bit in range(_BITS):
            votes[bit] += 1 if value >> bit & 1 else -1
    unsigned = sum(1 << bit for bit in range(_BITS) if votes[bit] > 0)
    return unsigned - (1 << _BITS) if unsigned >= 1 << (_BITS - 1) else unsigned


def distance(left: int, right: int) -> int:
    """Hamming distance of two (signed or unsigned) 64-bit simhashes."""

    return ((left ^ right) & _MASK).bit_count()


def similar_length(left: int, right: int) -> bool:
    """Whether two text lengths are within :data:`LENGTH_RATIO` of each other."""

    if left <= 0 or right <= 0:
        return False
    return min(left, right) >= LENGTH_RATIO * max(left, right)


__all__ = ["LENGTH_RATIO", "MAX_DISTANCE", "MIN_WORDS", "distance", "similar_length", "simhash"]
