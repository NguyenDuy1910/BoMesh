"""What a list says about a Work artifact without opening it (``Artifact.outline``).

The outline is read once from the text a revision stores and kept with it
(``item_revisions.exports.outline``), so a page of artifacts needs no stored
object. Its words come from the text, so it is withheld with the text from a
reader who cannot open every source.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from bomesh.services.artifacts.quiz import read_quiz
from bomesh.services.artifacts.records import OutlineRecord
from bomesh.services.artifacts.report import GAP, ReportError, is_report, parse, sections

#: Topics kept of a quiz, each this long: a card shows two lines of them.
MAX_TOPICS = 6
TOPIC_CHARACTERS = 80
TITLE_CHARACTERS = 300


def work_outline(kind: str, data: bytes) -> dict[str, Any] | None:
    """The stored outline of a QUIZ or a student-report DRAFT; ``None`` for any other text."""
    if kind not in ("quiz", "draft"):
        return None
    text = data.decode(errors="replace")
    if kind == "quiz":
        questions = read_quiz(text)
        if not questions:
            return None
        topics = dict.fromkeys(q.topic.strip()[:TOPIC_CHARACTERS] for q in questions if q.topic.strip())
        return {"question_count": len(questions), "topics": list(topics)[:MAX_TOPICS]}
    if not is_report(text):
        return None
    try:
        report = parse(text)
    except ReportError:
        return None
    outline: dict[str, Any] = {
        "chapter_count": sum(1 for s in sections(report) if s.level == 1 and s.number and not s.appendix)
    }
    for key, value in (("title", report.header.title), ("type_label", report.header.kind_label)):
        if value and not GAP.search(value):
            outline[key] = value[:TITLE_CHARACTERS]
    return outline


def outline_record(stored: Mapping[str, Any] | None) -> OutlineRecord | None:
    """The record of a stored outline."""
    if not stored:
        return None
    return OutlineRecord(
        question_count=stored.get("question_count"),
        topics=tuple(stored.get("topics") or ()),
        title=stored.get("title"),
        type_label=stored.get("type_label"),
        chapter_count=stored.get("chapter_count"),
    )


__all__ = ["outline_record", "work_outline"]
