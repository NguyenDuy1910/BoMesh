"""The agent model of a report generation: it plans, writes the sections asked, frames and reads references.

A report run asks the model, in this order: the outline, one request per
chapter, the introduction / conclusion / summary, then the references of the
cited documents; a revise asks for a chapter's sections or one paragraph
(``report_writer.py``). Each kind of request is told from its instructions and
answered from what the test scripted: the outline; the blocks of a section by
its title (any other section gets one plain paragraph); the frame; the
references; the changed paragraph. A block may name the fact it states
(``"cites": "<words of a passage>"``): the model then gives the number that
passage has in the request it answers — or none when the passage was not sent.
"""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from bomesh.runtime import AppRuntime
from bomesh.services.artifacts import report_writer
from native_responses import ScriptedResponsesTransport, completed, created, failed, message
from quiz_model import request_text

_ASKED = re.compile(r"^- id (S\d+) — (?:\d+(?:\.\d+)* )?(.+?) — ", re.MULTILINE)
_PASSAGE = re.compile(r"^\[(\d+)\] ", re.MULTILINE)
#: What the model answers when it does not do as asked.
REFUSAL = "Xin lỗi, tôi không thể viết phần này."

Answer = Mapping[str, Any] | str


@dataclass(frozen=True, slots=True)
class Asked:
    """One section a writing request asked for."""

    id: str
    title: str


def passages_of(text: str) -> dict[int, str]:
    """The numbered passages a request carries, by number."""
    starts = list(_PASSAGE.finditer(text))
    return {
        int(match.group(1)): text[match.end() : starts[position + 1].start() if position + 1 < len(starts) else None]
        for position, match in enumerate(starts)
    }


class ReportModel(ScriptedResponsesTransport):
    """Answers each request of a report run by its kind; records them by kind.

    ``outlines`` are the answers to the outline requests in order (the last
    one again after that). ``blocks`` holds the blocks written for a section,
    by its title; ``own`` the titles of sections the model says are the
    student's own (``"own_data": true``); ``refused`` the titles of sections
    whose request gets an answer that is not JSON; ``frame``, ``references``
    and ``paragraph`` the
    answers of those requests. ``hanging`` names a section whose request never
    returns (``waiting`` is set once it is asked); ``failing`` makes every
    request after the outline fail: ``"error"`` (the provider reports a failed
    response) or ``"raise"`` (the connection breaks).
    """

    def __init__(self, *outlines: Answer) -> None:
        super().__init__([])
        self.outlines = list(outlines)
        self.blocks: dict[str, Sequence[Mapping[str, Any]]] = {}
        self.own: set[str] = set()
        self.refused: set[str] = set()
        self.frame: Answer = {
            "introduction": [{"type": "paragraph", "text": "Báo cáo này trình bày chủ đề theo từng chương."}],
            "conclusion": [{"type": "paragraph", "text": "Báo cáo đã trình bày các nội dung chính của chủ đề."}],
            "summary": "Báo cáo tổng hợp các nội dung chính của chủ đề.",
        }
        self.references: Answer = {"documents": []}
        self.paragraph: Answer = REFUSAL
        self.hanging: str | None = None
        self.waiting = asyncio.Event()
        self.failing: str | None = None
        self.planned: list[dict[str, Any]] = []
        self.written: list[dict[str, Any]] = []
        self.framed: list[dict[str, Any]] = []
        self.referenced: list[dict[str, Any]] = []
        self.changed: list[dict[str, Any]] = []
        #: The sections each writing request asked for.
        self.asked: list[list[Asked]] = []

    async def stream_response(self, *, input: Any, model: Any = None, **params: Any) -> Any:
        request = {"input": list(input), "model": model, **params}
        self.requests.append(request)
        instructions = str(params.get("instructions") or "")
        text = request_text(request)
        if instructions.startswith(report_writer._OUTLINE_SYSTEM):
            self.planned.append(request)
            answer = self.outlines[min(len(self.planned), len(self.outlines)) - 1]
            if not isinstance(answer, str):
                # An outline may say which library passages are about the topic.
                answer = _numbered(answer, text, into="sources")
        elif self.failing == "raise":
            raise ConnectionError("the model provider closed the connection")
        elif self.failing == "error":
            return _stream([*created(), *failed("server_error", "The provider failed.")])
        elif instructions.startswith(report_writer._WRITE_SYSTEM):
            self.written.append(request)
            asked = [Asked(match.group(1), match.group(2)) for match in _ASKED.finditer(text)]
            self.asked.append(asked)
            if self.hanging is not None and any(section.title == self.hanging for section in asked):
                self.waiting.set()
                await asyncio.Event().wait()
            answer = self._sections(asked, text)
        elif instructions.startswith(report_writer._FRAME_SYSTEM):
            self.framed.append(request)
            answer = self.frame
        elif instructions.startswith(report_writer._PARAGRAPH_SYSTEM):
            self.changed.append(request)
            answer = self.paragraph if isinstance(self.paragraph, str) else _numbered(self.paragraph, text)
        elif instructions == report_writer._REFERENCES_SYSTEM:
            self.referenced.append(request)
            answer = self.references
        else:
            raise AssertionError(f"a report run made a request this model does not know: {instructions[:80]!r}")
        delta = answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False)
        return _stream(
            [*created(), *message(item_id=f"msg_{len(self.requests)}", output_index=0, deltas=[delta]), *completed()]
        )

    def _sections(self, asked: Sequence[Asked], text: str) -> Answer:
        if any(section.title in self.refused for section in asked):
            return REFUSAL
        return {
            "sections": [
                {
                    "id": section.id,
                    "blocks": [
                        _numbered(block, text)
                        for block in self.blocks.get(
                            section.title, [{"type": "paragraph", "text": f"Nội dung của mục {section.title}."}]
                        )
                    ],
                    "summary": f"Đã trình bày {section.title}.",
                    "own_data": section.title in self.own,
                }
                for section in asked
            ]
        }


def _numbered(block: Mapping[str, Any], text: str, *, into: str = "passages") -> dict[str, Any]:
    """``block`` as the model writes it: ``cites`` turned into the numbers of the passages
    of this request that hold those words."""
    written = {key: value for key, value in block.items() if key != "cites"}
    if "cites" not in block:
        return written
    wanted = [block["cites"]] if isinstance(block["cites"], str) else list(block["cites"])
    sent = passages_of(text)
    numbers = [number for words in wanted for number, passage in sent.items() if words in passage]
    return {**written, into: [*written.get(into, []), *dict.fromkeys(numbers)]}


def _stream(events: Sequence[Any]) -> Any:
    async def iterator() -> Any:
        for event in events:
            yield event

    return iterator()


def report_model(runtime: AppRuntime, *outlines: Answer) -> ReportModel:
    """Make ``runtime``'s agent model a :class:`ReportModel` that plans ``outlines``."""
    model = ReportModel(*outlines)
    runtime._agent_transport = model  # type: ignore[assignment]
    return model


__all__ = ["REFUSAL", "Asked", "ReportModel", "passages_of", "report_model"]
