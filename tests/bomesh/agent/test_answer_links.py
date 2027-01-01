"""Links in an answer (``bomesh.agent.answer_links``): each opens a file of the turn, or is left alone."""

from __future__ import annotations

import pytest

from bomesh.agent.answer_links import AnswerLinks, LinkTarget
from bomesh.agent.citation_stream import CitationProjection
from bomesh.agent.protocol import ResponseOutputTextDeltaEvent, ResponseOutputTextDoneEvent

_COPY = "a9828244-3f63-59cf-a963-f2d936d3e91d"
_PLAN = "b1111111-3f63-49cf-a963-f2d936d3e91d"
_FILES = (
    LinkTarget(_COPY, "Đề mạng", "/work/quiz-1"),
    LinkTarget(_PLAN, "Plan.pdf", f"/doc/{_PLAN}"),
)


def _corrected(text: str, size: int) -> str:
    links = AnswerLinks(lambda: _FILES)
    return "".join(links.push(0, text[at : at + size]) for at in range(0, len(text), size)) + links.flush(0)


@pytest.mark.parametrize("size", [1, 5, 1000])
@pytest.mark.parametrize(
    ("written", "shown"),
    [
        # An address the model made up opens what its id, else its title, names.
        (f"**[Đề mạng](sandbox:/mnt/data/{_COPY})** đây", "**[Đề mạng](/work/quiz-1)** đây"),
        ("[Đề mạng](sandbox:/mnt/data/de.docx)", "[Đề mạng](/work/quiz-1)"),
        # The copy of a quiz opens the quiz; an id with one wrong character is still that file.
        (f"[a](/doc/{_COPY}), [b](/doc/{_PLAN[:-1]}e)", f"[a](/work/quiz-1), [b](/doc/{_PLAN})"),
        # The same address as models vary it.
        (f"[a]( /doc/{_COPY}) [b](<sandbox:/mnt/data/{_PLAN}>)", f"[a](/work/quiz-1) [b](/doc/{_PLAN})"),
        (f"[a](\\/doc\\/{_COPY})", "[a](/work/quiz-1)"),
        # Everything else is the model's own text: the web, a passage's deep link, a file of an
        # earlier answer, an unknown name, brackets that are no link, a link never closed.
        (f"[w](https://a.vn/{_COPY}) [p](/doc/{_COPY}?ref=1)", f"[w](https://a.vn/{_COPY}) [p](/doc/{_COPY}?ref=1)"),
        ("[c](/doc/c2222222-3f63-49cf-a963-f2d936d3e91d)", "[c](/doc/c2222222-3f63-49cf-a963-f2d936d3e91d)"),
        ("[Khác](sandbox:/mnt/data/x.docx) [1] (2)", "[Khác](sandbox:/mnt/data/x.docx) [1] (2)"),
        ("[a](/doc/abc\nTiếp [b](", "[a](/doc/abc\nTiếp [b]("),
    ],
)
def test_a_link_opens_the_file_it_names(written: str, shown: str, size: int) -> None:
    assert _corrected(written, size) == shown


def test_the_stored_answer_holds_the_corrected_link() -> None:
    projection = CitationProjection({}, workspace_id="ws-1", links=AnswerLinks(lambda: _FILES))
    streamed = "".join(
        event.delta
        for delta in ("Đây: [Đề", " mạng](sand", f"box:/mnt/data/{_COPY}", ") nhé [x](")
        for event in projection.project(
            ResponseOutputTextDeltaEvent(item_id="m", output_index=0, content_index=0, delta=delta)
        )
        if isinstance(event, ResponseOutputTextDeltaEvent)
    )
    *rest, done = projection.project(ResponseOutputTextDoneEvent(item_id="m", output_index=0, content_index=0, text=""))
    streamed += "".join(event.delta for event in rest)

    assert done.text == streamed == "Đây: [Đề mạng](/work/quiz-1) nhé [x]("
