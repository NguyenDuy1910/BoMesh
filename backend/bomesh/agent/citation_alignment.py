"""Which issued passage a citation stands on, and the part of it a reader is shown.

The model writes a marker after a claim and names one of the passages retrieval
issued this turn. Two things then go wrong in practice, whatever the document:
the model names a neighbouring passage of the one that states the claim (a
table cut into several chunks, the next article of a regulation), and a long
passage's quote (its first characters) shows other rows or clauses than the
claim. Both are decided here from the claim's own words, with no model call:

* :meth:`Passages.align` keeps the model's choice unless another issued passage
  of the same document states clearly more of the claim (:data:`ALIGN_MIN_COVERAGE`,
  :data:`ALIGN_MARGIN`). The document stays the model's: which source it relied
  on is its call, and other documents sharing the claim's words (a template, a
  related form) are not evidence of that. Only issued passages are candidates,
  so a citation never points outside what the model was shown.
* :meth:`Passages.quote` is the window of the passage that states most of the
  claim, at most :data:`MAX_QUOTE_CHARACTERS` long.

Words are weighted by how rare they are among the issued passages (a word every
passage has tells them apart by nothing) and doubled when they hold a digit
(numbers, codes and dates are what a citation most often has to show). Nothing
here knows a language, a document type or a layout.
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections.abc import Collection, Mapping

from bomesh.document_structure import MAX_QUOTE_CHARACTERS
from bomesh.knowledge import Evidence

_WORD = re.compile(r"\w+")
#: Markdown that frames a claim without saying anything (list bullets, emphasis, table pipes, headings).
_DECORATION = re.compile(r"(^|\n)\s*(?:[-*+]|\d+[.)]|#+|>)\s+|[*_`|]")
#: A passage the model did not name is chosen only when it states at least this share of the claim…
ALIGN_MIN_COVERAGE = 0.5
#: …and at least this much more of it than the named passage does.
ALIGN_MARGIN = 0.25
#: Claims shorter than this many distinct words are too thin to judge a passage by.
MIN_CLAIM_TERMS = 2


def terms(text: str) -> list[str]:
    """The words of ``text`` as compared: NFC, case-folded, single letters dropped (digits kept)."""

    folded = unicodedata.normalize("NFC", text).casefold()
    return [word for word in _WORD.findall(folded) if len(word) > 1 or word.isdigit()]


def claim_text(text: str) -> str:
    """The words of a claim without the Markdown around them."""

    return _DECORATION.sub(" ", text).strip()


class Passages:
    """The turn's issued passages, compared with the claims citations are attached to."""

    def __init__(self, evidence: Mapping[str, Evidence]) -> None:
        self._evidence = evidence
        self._terms: dict[str, frozenset[str]] = {}
        self._weights: dict[str, float] | None = None
        self._unseen = 0.0

    def align(self, evidence_id: str, claim: str, *, taken: Collection[str] = ()) -> str:
        """The passage this claim's citation should point at: ``evidence_id`` unless another
        issued passage of its document (not already ``taken`` by the same marker) states
        clearly more of it."""

        named_evidence = self._evidence.get(evidence_id)
        wanted = set(terms(claim_text(claim)))
        if len(wanted) < MIN_CLAIM_TERMS or named_evidence is None:
            return evidence_id
        named = self._coverage(wanted, evidence_id)
        best, best_coverage = evidence_id, named
        for candidate, evidence in self._evidence.items():
            if candidate == evidence_id or candidate in taken or evidence.item_id != named_evidence.item_id:
                continue
            coverage = self._coverage(wanted, candidate)
            if coverage > best_coverage:
                best, best_coverage = candidate, coverage
        if best_coverage >= ALIGN_MIN_COVERAGE and best_coverage - named >= ALIGN_MARGIN:
            return best
        return evidence_id

    def quote(self, evidence_id: str, claim: str, limit: int = MAX_QUOTE_CHARACTERS) -> str | None:
        """The part of the passage (at most ``limit`` characters, whitespace collapsed) that
        states most of the claim; ``None`` when the claim shares no word with it."""

        evidence = self._evidence.get(evidence_id)
        if evidence is None:
            return None
        content = unicodedata.normalize("NFC", " ".join(evidence.content.split()))
        wanted = set(terms(claim_text(claim)))
        if not wanted or not content:
            return None
        # Words are matched one by one, so positions stay those of ``content`` itself.
        spans = [
            (match.start(), match.end(), word)
            for match in _WORD.finditer(content)
            if (word := match.group().casefold()) in wanted
        ]
        if not spans:
            return None
        if len(content) <= limit:
            return content
        # The window stating most of the claim; among equals the tightest one (the claim's words
        # close together, not spread over rows that each repeat some of them).
        best_score, best_start, best_end = 0.0, 0, 0
        for first, (start, _, _) in enumerate(spans):
            seen: set[str] = set()
            score, end = 0.0, start
            for _, span_end, word in spans[first:]:
                if span_end - start > limit:
                    break
                if word not in seen:
                    seen.add(word)
                    score += self._weight(word)
                    end = span_end
            score = round(score, 9)
            if score > best_score or (score == best_score and end - start < best_end - best_start):
                best_score, best_start, best_end = score, start, end
        start = _sentence_start(content, best_start, best_end, limit)
        if start + limit >= len(content):
            return content[start:]
        window = content[start : start + limit]
        cut = window.rfind(" ")
        if cut > limit // 2:
            window = window[:cut]
        return f"{window.rstrip()[: limit - 1]}…"

    def _coverage(self, wanted: set[str], evidence_id: str) -> float:
        have = self._terms_of(evidence_id)
        total = sum(self._weight(word) for word in wanted)
        return sum(self._weight(word) for word in wanted if word in have) / total if total else 0.0

    def _terms_of(self, evidence_id: str) -> frozenset[str]:
        found = self._terms.get(evidence_id)
        if found is None:
            found = frozenset(terms(self._evidence[evidence_id].content))
            self._terms[evidence_id] = found
        return found

    def _weights_of(self) -> dict[str, float]:
        if self._weights is None:
            frequency: dict[str, int] = {}
            for evidence_id in self._evidence:
                for word in self._terms_of(evidence_id):
                    frequency[word] = frequency.get(word, 0) + 1
            count = len(self._evidence)
            # A word no passage has weighs most: it still counts against every passage's coverage.
            self._weights = {word: math.log(1 + count / (1 + seen)) for word, seen in frequency.items()}
            self._unseen = math.log(1 + count)
        return self._weights

    def _weight(self, word: str) -> float:
        base = self._weights_of().get(word, self._unseen)
        return base * (2.0 if any(character.isdigit() for character in word) else 1.0)


def _sentence_start(content: str, start: int, end: int, limit: int) -> int:
    """Where the quote begins: the start of the sentence (else the clause) holding the best
    window, when the window still fits from there, else the window's own start."""

    for marks in ((". ",), ("; ", ": ")):
        boundary = max(content.rfind(mark, 0, start) for mark in marks)
        if boundary < 0 and end <= limit:
            return 0
        if boundary >= 0 and end - (boundary + 2) <= limit:
            return boundary + 2
    return start


__all__ = ["ALIGN_MARGIN", "ALIGN_MIN_COVERAGE", "Passages", "claim_text", "terms"]
