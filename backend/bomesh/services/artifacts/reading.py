"""A Work artifact's current text as the assistant reads it in its conversation (``read_resource``).

Each kind is shown with the numbers its ReviseArtifact lines name: a quiz's
questions numbered as ``Replace: N`` counts them, with their options, answer,
explanation and source; a report's sections numbered as ``Write: N`` counts
them and each section's blocks as ``Paragraph: N.B`` does, the outline first
so a long report still shows every section when its text is cut. Any other
text is shown as stored, links printed as their labels.
"""

from __future__ import annotations

from bomesh.services.artifacts.quiz import LETTERS, link_labels, read_quiz
from bomesh.services.artifacts.report import ReportError, Section, is_report, parse, sections


def artifact_text(kind: str, text: str, *, max_characters: int) -> str:
    """``text`` (the current revision of an artifact of ``kind``) for the model, within the limit."""

    if kind == "QUIZ":
        shown = _quiz(text)
    elif kind == "DRAFT" and is_report(text):
        shown = _report(text)
    else:
        shown = link_labels(text).strip()
    return shown if len(shown) <= max_characters else f"{shown[:max_characters].rstrip()}…"


def _quiz(text: str) -> str:
    questions = read_quiz(text)
    if questions is None:
        return link_labels(text).strip()
    lines = [f"{len(questions)} questions; the number is the one `Replace: N` names."]
    for number, question in enumerate(questions, start=1):
        topic = f"[{question.topic}] " if question.topic else ""
        lines.append(f"\n{number}. {topic}{question.text}")
        lines.extend(f"   {letter}. {option}" for letter, option in zip(LETTERS, question.options, strict=True))
        explanation = f" — {question.explanation}" if question.explanation else ""
        lines.append(f"   Answer: {LETTERS[question.answer]}{explanation}")
        source = question.source.label if question.source is not None else "none (general knowledge)"
        lines.append(f"   Source: {source}")
    return "\n".join(lines)


def _report(text: str) -> str:
    try:
        report = parse(text)
    except ReportError:
        return link_labels(text).strip()
    listed = sections(report)
    header = report.header
    title = f"; title: {header.title}" if header.title else ""
    lines = [
        f"Report type: {header.type}; language: {header.language}{title}.",
        "Outline (`Write: N` names section N; `Paragraph: N.B` names block B of section N):",
    ]
    lines.extend(f"{_heading(section)} — {_state(section)}" for section in listed)
    lines.append("\nText:")
    for section in listed:
        lines.append(f"\n{_heading(section)}")
        lines.extend(
            f"{section.index}.{number} [{block.kind}] {link_labels(block.text).strip()}"
            for number, block in enumerate(section.blocks, start=1)
        )
    return "\n".join(lines)


def _heading(section: Section) -> str:
    number = f"{section.number} " if section.number else ""
    return f"§{section.index} {'#' * section.level} {number}{section.title}"


def _state(section: Section) -> str:
    if section.empty:
        return "empty"
    size = "1 block" if len(section.blocks) == 1 else f"{len(section.blocks)} blocks"
    return f"{size}, has a gap to fill" if section.has_gap else size


__all__ = ["artifact_text"]
