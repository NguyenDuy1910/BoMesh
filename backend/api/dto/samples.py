"""Sample messages (``openapi.yaml`` tag Assistant, Sample part)."""

from __future__ import annotations

import re
from typing import Literal

from api.aip.messages import ProtoMessage
from api.dto.knowledge_items import HighlightMessage, highlight_messages
from bomesh.errors import InvalidArgument
from bomesh.samples import Sample, SampleCitation, SampleQuestion

#: Characters of an answer's opening a list carries.
_OPENING = 280
_MARKER = re.compile(r"\s*\[\d+\]")
_MARKDOWN = re.compile(r"\*\*|`|^\s*(?:[-*]|\d+\.)\s+", re.MULTILINE)


class SampleOriginMessage(ProtoMessage):
    title: str | None = None
    authors: str | None = None
    publisher: str | None = None
    uri: str | None = None
    license: str | None = None
    license_uri: str | None = None
    changes: str | None = None


class SampleDocumentMessage(ProtoMessage):
    display_name: str | None = None
    file_name: str | None = None
    page_count: int | None = None
    subject: dict[str, str] | None = None
    language_code: str | None = None
    origin: SampleOriginMessage | None = None


class SampleOutlineMessage(ProtoMessage):
    question_count: int | None = None
    difficulty: Literal["EASY", "BALANCED", "HARD"] | None = None
    time_limit_minutes: int | None = None
    chapter_count: int | None = None
    page_count: int | None = None


class SampleCitationMessage(ProtoMessage):
    number: int | None = None
    quote: str | None = None
    location: str | None = None
    highlights: list[HighlightMessage] | None = None


class SampleQuestionMessage(ProtoMessage):
    topic: str | None = None
    question: str | None = None
    options: list[str] | None = None
    correct_option: int | None = None
    explanation: str | None = None
    citation: SampleCitationMessage | None = None


class SamplePreviewMessage(ProtoMessage):
    question: SampleQuestionMessage | None = None
    prompt: str | None = None
    text: str | None = None
    location: str | None = None


class SampleAnswerMessage(ProtoMessage):
    text: str | None = None
    citations: list[SampleCitationMessage] | None = None


class SampleQuizMessage(ProtoMessage):
    questions: list[SampleQuestionMessage] | None = None


class SampleReportMessage(ProtoMessage):
    text: str | None = None
    citations: list[SampleCitationMessage] | None = None


class SampleStartMessage(ProtoMessage):
    template: str | None = None
    prompt: str | None = None


class SampleMessage(ProtoMessage):
    """The contract ``Sample``; its contents (``answer``, ``quiz``, ``report``) on Get only."""

    name: str | None = None
    display_name: str | None = None
    description: str | None = None
    kind: Literal["ANSWER", "QUIZ", "REPORT"] | None = None
    mode: str | None = None
    template: str | None = None
    prompt: str | None = None
    starts: list[SampleStartMessage] | None = None
    featured: bool | None = None
    source: SampleDocumentMessage | None = None
    outline: SampleOutlineMessage | None = None
    preview: SamplePreviewMessage | None = None
    answer: SampleAnswerMessage | None = None
    quiz: SampleQuizMessage | None = None
    report: SampleReportMessage | None = None


class ListSamplesResponse(ProtoMessage):
    samples: list[SampleMessage]
    next_page_token: str | None = None


class CopySampleRequest(ProtoMessage):
    sample: str
    include_result: bool = False


class CopySampleResponse(ProtoMessage):
    source_item: str
    artifact: str | None = None


def sample_message(sample: Sample, *, full: bool) -> SampleMessage:
    message = SampleMessage(
        name=f"samples/{sample.id}",
        display_name=sample.display_name,
        description=sample.description,
        kind=sample.kind,
        mode=sample.mode,
        template=sample.template,
        prompt=sample.prompt,
        starts=[SampleStartMessage(template=start.template, prompt=start.prompt) for start in sample.starts]
        or None,
        featured=sample.featured,
        source=SampleDocumentMessage(
            display_name=sample.source.display_name,
            file_name=sample.source.file_name,
            page_count=sample.source.page_count,
            subject=dict(sample.source.subject),
            language_code=sample.source.language,
            origin=SampleOriginMessage(**sample.source.origin.model_dump()),
        ),
        outline=_outline(sample),
        preview=_preview(sample),
    )
    if not full:
        return message
    citations = [_citation(citation) for citation in sample.citations]
    if sample.kind == "ANSWER":
        message.answer = SampleAnswerMessage(text=sample.answer, citations=citations)
    elif sample.kind == "QUIZ":
        message.quiz = SampleQuizMessage(questions=[_question(question) for question in sample.questions])
    else:
        message.report = SampleReportMessage(text=sample.report, citations=citations)
    return message


def parse_sample_name(value: str) -> str:
    """The ID in ``samples/{sample}``."""
    collection, _, sample_id = value.partition("/")
    if collection != "samples" or not sample_id or "/" in sample_id:
        raise InvalidArgument.for_field("sample", "sample must be samples/{sample}.")
    return sample_id


def _outline(sample: Sample) -> SampleOutlineMessage | None:
    if sample.kind == "QUIZ":
        return SampleOutlineMessage(
            question_count=len(sample.questions),
            difficulty=sample.difficulty,
            time_limit_minutes=sample.time_limit_minutes,
        )
    if sample.kind == "REPORT":
        return SampleOutlineMessage(chapter_count=len(sample.chapters), page_count=sample.report_page_count)
    return None


def _preview(sample: Sample) -> SamplePreviewMessage:
    if sample.kind == "QUIZ":
        first = sample.questions[0]
        return SamplePreviewMessage(question=_question(first), location=first.citation.location)
    location = sample.citations[0].location
    if sample.kind == "REPORT":
        return SamplePreviewMessage(text="\n".join(sample.chapters), location=location)
    return SamplePreviewMessage(prompt=sample.prompt, text=_opening(sample.answer or ""), location=location)


def _opening(answer: str) -> str:
    """The first lines of an answer as plain text, cut after a whole line."""
    text = _MARKDOWN.sub("", _MARKER.sub("", answer))
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    opening = lines[0]
    for line in lines[1:]:
        if len(opening) + len(line) >= _OPENING:
            break
        opening = f"{opening}\n{line}"
    return opening


def _question(question: SampleQuestion) -> SampleQuestionMessage:
    return SampleQuestionMessage(
        topic=question.topic,
        question=question.text,
        options=list(question.options),
        correct_option=question.answer,
        explanation=question.explanation,
        citation=_citation(question.citation),
    )


def _citation(citation: SampleCitation) -> SampleCitationMessage:
    return SampleCitationMessage(
        number=citation.number,
        quote=citation.quote,
        location=citation.location,
        highlights=highlight_messages(citation.highlights),
    )


__all__ = [
    "CopySampleRequest",
    "CopySampleResponse",
    "ListSamplesResponse",
    "SampleMessage",
    "parse_sample_name",
    "sample_message",
]
