"""A quiz as an exam paper a teacher can print, with its answer key on a new page.

The paper: the title, a line to fill in (name, class, date), the number of
questions, then the questions in their stored order — numbered across the
whole paper and grouped under their topics as parts. A question and its four
options never part across pages. The key starts a new page: a compact grid
(number → letter), then for every question its answer, explanation and where
it comes from. A reader who may not edit the quiz gets the paper without it.

The fixed words follow the quiz's language (:data:`LABELS`): Vietnamese when
the questions are written in it, else English. Question, option and
explanation texts are Markdown inline text, so ``$…$`` prints as an equation.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass

from docx.document import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.shared import Cm

from bomesh.services.artifacts.quiz import LETTERS, QuizQuestion
from bomesh.services.artifacts.word.base import (
    HEADINGS,
    TABLE_HEADING,
    TITLE,
    PageLook,
    add_page_number,
    add_table,
    add_text,
    document_bytes,
    new_document,
    page_break,
    set_title,
    style,
    text_width,
)
from bomesh.services.artifacts.word.inline import InlineWriter

#: Paragraph styles of the paper.
INFO = "Quiz Info"
QUESTION = "Quiz Question"
OPTION = "Quiz Option"
EXPLANATION = "Quiz Explanation"
SOURCE = "Quiz Source"
#: Questions per row of the answer grid.
GRID_COLUMNS = 10
#: Width of the grid's first column, which names its rows (cm).
_GRID_LABEL_WIDTH = 2.4
#: Where an option's text starts and how far its letter hangs left (cm).
_OPTION_INDENT, _OPTION_HANGING = 1.5, 0.8
#: Letters only Vietnamese writes: đ, ă, ơ, ư and every vowel carrying a tone mark.
_VIETNAMESE = re.compile("[đĐăĂơƠưƯ\u1ea0-\u1ef9]")
_ROMAN = ((1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"),
          (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I"))  # fmt: skip


@dataclass(frozen=True, slots=True)
class Labels:
    """The fixed words of a paper in one language."""

    name: str
    class_name: str
    date: str
    count: str
    part: str
    question: str
    answer: str
    answer_key: str
    explanations: str
    source: str
    general_knowledge: str


LABELS = {
    "vi": Labels(
        name="Họ và tên",
        class_name="Lớp",
        date="Ngày",
        count="Số câu hỏi",
        part="Phần",
        question="Câu",
        answer="Đáp án",
        answer_key="Đáp án",
        explanations="Lời giải",
        source="Nguồn",
        general_knowledge="Kiến thức chung",
    ),
    "en": Labels(
        name="Name",
        class_name="Class",
        date="Date",
        count="Questions",
        part="Part",
        question="Question",
        answer="Answer",
        answer_key="Answer key",
        explanations="Explanations",
        source="Source",
        general_knowledge="General knowledge",
    ),
}


def quiz_language(questions: Sequence[QuizQuestion]) -> str:
    """``vi`` when any question, option, explanation or topic has a Vietnamese letter, else ``en``."""
    for question in questions:
        text = " ".join((question.topic, question.text, *question.options, question.explanation))
        if _VIETNAMESE.search(unicodedata.normalize("NFC", text)):
            return "vi"
    return "en"


def quiz_docx(title: str, questions: Sequence[QuizQuestion], *, answer_key: bool = True) -> bytes:
    """The paper as a Word file, and its answer key unless ``answer_key`` is false."""
    look = PageLook()
    labels = LABELS[quiz_language(questions)]
    document = new_document(look)
    _define_styles(document, look)
    add_page_number(document.sections[0])
    set_title(document, title)
    inline = InlineWriter()
    _paper(document, inline, labels, title, questions)
    if answer_key:
        _answer_key(document, inline, labels, questions)
    return document_bytes(document)


def _define_styles(document: Document, look: PageLook) -> None:
    justify = WD_ALIGN_PARAGRAPH.JUSTIFY
    info = style(document, look, INFO, align=WD_ALIGN_PARAGRAPH.LEFT, after=4)
    stops = info.paragraph_format.tab_stops
    for share in (0.55, 0.76):
        stops.add_tab_stop(Cm(look.width * share), WD_TAB_ALIGNMENT.LEFT, WD_TAB_LEADER.DOTS)
    stops.add_tab_stop(Cm(look.width), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
    style(document, look, QUESTION, align=justify, before=8, after=2, keep_next=True, keep_lines=True)
    style(document, look, OPTION, align=justify, left=_OPTION_INDENT, first=-_OPTION_HANGING,
          keep_lines=True)  # fmt: skip
    style(document, look, EXPLANATION, align=justify, before=8, keep_next=True)
    style(document, look, SOURCE, size=look.size - 1, italic=True, align=WD_ALIGN_PARAGRAPH.LEFT)


def _paper(
    document: Document,
    inline: InlineWriter,
    labels: Labels,
    title: str,
    questions: Sequence[QuizQuestion],
) -> None:
    if title.strip():
        add_text(document.add_paragraph(style=TITLE), title.strip())
    add_text(
        document.add_paragraph(style=INFO),
        f"{labels.name}: \t {labels.class_name}: \t {labels.date}: \t",
    )
    count = document.add_paragraph(style=INFO)
    add_text(count, f"{labels.count}: {len(questions)}", italic=True)
    part = 0
    topic: str | None = None
    for number, question in enumerate(questions, start=1):
        if question.topic != topic:
            topic = question.topic
            if topic or part:  # questions without a topic that open the paper need no heading
                part += 1
                _part_heading(document, inline, f"{labels.part} {_roman(part)}", topic)
        _question(document, inline, f"{labels.question} {number}.", question)


def _part_heading(document: Document, inline: InlineWriter, label: str, topic: str) -> None:
    heading = document.add_paragraph(style=HEADINGS[1])
    add_text(heading, f"{label}. " if topic else label)
    inline.write(heading, topic)


def _question(document: Document, inline: InlineWriter, label: str, question: QuizQuestion) -> None:
    """The question and its options, chained so a page never ends between them."""
    stem = document.add_paragraph(style=QUESTION)
    add_text(stem, f"{label} ", bold=True)
    inline.write(stem, question.text)
    for letter, text in zip(LETTERS, question.options, strict=True):
        option = document.add_paragraph(style=OPTION)
        add_text(option, f"{letter}.\t")
        inline.write(option, text)
        option.paragraph_format.keep_with_next = letter != LETTERS[-1]


def _answer_key(
    document: Document, inline: InlineWriter, labels: Labels, questions: Sequence[QuizQuestion]
) -> None:
    heading = document.add_paragraph(style=HEADINGS[0])
    add_text(heading, labels.answer_key)
    page_break(heading)
    _answer_grid(document, labels, questions)
    add_text(document.add_paragraph(style=HEADINGS[1]), labels.explanations)
    for number, question in enumerate(questions, start=1):
        explanation = document.add_paragraph(style=EXPLANATION)
        add_text(explanation, f"{labels.question} {number}. {LETTERS[question.answer]}", bold=True)
        if question.explanation:
            add_text(explanation, " — ")
            inline.write(explanation, question.explanation)
        source = question.source.label if question.source is not None else labels.general_knowledge
        add_text(document.add_paragraph(style=SOURCE), f"{labels.source}: {source}")


def _answer_grid(document: Document, labels: Labels, questions: Sequence[QuizQuestion]) -> None:
    """Number over letter, :data:`GRID_COLUMNS` questions to a row."""
    columns = min(GRID_COLUMNS, len(questions))
    if columns == 0:
        return
    rows: list[list[str]] = []
    for start in range(0, len(questions), columns):
        chunk = questions[start : start + columns]
        rows.append([labels.question, *(str(start + offset + 1) for offset in range(len(chunk)))])
        rows.append([labels.answer, *(LETTERS[question.answer] for question in chunk)])
    cell = (text_width(document) - _GRID_LABEL_WIDTH) / GRID_COLUMNS
    table = add_table(document, rows, [_GRID_LABEL_WIDTH, *([cell] * columns)], header=False)
    for position, row in enumerate(table.rows):
        for column, grid_cell in enumerate(row.cells):
            paragraph = grid_cell.paragraphs[0]
            if position % 2 == 0:
                paragraph.style = TABLE_HEADING
            if column:
                paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER


def _roman(number: int) -> str:
    numeral = ""
    for value, letters in _ROMAN:
        while number >= value:
            numeral += letters
            number -= value
    return numeral


__all__ = ["LABELS", "Labels", "quiz_docx", "quiz_language"]
