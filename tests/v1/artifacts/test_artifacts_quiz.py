"""A QUIZ is written from its sources or a topic, every question solved again before it is kept."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import zipfile
from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import pytest
import pytest_asyncio
from docx import Document as DocxDocument
from sqlalchemy import select, update

import native_responses
from artifacts_support import (
    Scene,
    create,
    done,
    index,
    parsing_runtime,
    revise,
    script,
    state_of,
    stored,
    text_of,
    unreadable,
)
from bomesh.db.models import Item, ItemRevision, Operation
from bomesh.document_structure import StructureManifest
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.runtime import AppRuntime
from bomesh.services import DocumentProcessingError
from bomesh.services.artifacts import authoring, quiz_writer
from bomesh.services.artifacts.quiz import LETTERS, QuizQuestion, arrange, read_quiz
from bomesh.services.kernel.operations import Operations
from bomesh.storage.keys import content_key
from harness import ApiClient, Fakes, Sessions, World
from native_responses import ScriptedResponsesTransport
from quiz_model import QuizModel, quiz_answer, quiz_model, request_text

pytestmark = pytest.mark.asyncio

HANDBOOK = (
    "# Travel handbook\n\n"
    "## Flights\n\n"
    "Staff book economy class for every flight shorter than eight hours.\n\n"
    "## Hotels\n\n"
    "Hotel nights are capped at 120 dollars in every city; the manager approves exceptions.\n"
)
MINUTES = "# Board minutes\n\nThe board approved the confidential merger with Northwind.\n"
QUESTION = "Which class do staff book for short flights?"
HOTELS = "Who approves hotel exceptions?"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
UNAVAILABLE, INVALID_ARGUMENT, FAILED_PRECONDITION = 14, 3, 9


@pytest_asyncio.fixture
async def runtime(sessions: Sessions, fakes: Fakes) -> AsyncIterator[AppRuntime]:
    async with parsing_runtime(sessions, fakes) as runtime:
        yield runtime


def question(text: str = QUESTION, *, passage: int | None = 1, answer: int = 0, **fields: Any) -> dict[str, Any]:
    return {
        "topic": "Flights",
        "question": text,
        "options": ["Economy", "Business", "First", "Premium economy"],
        "answer": answer,
        "explanation": "The handbook requires economy class on flights under eight hours.",
        "passage": passage,
        **fields,
    }


def numbered(count: int, start: int = 1) -> list[dict[str, Any]]:
    return [question(f"Question {n}?") for n in range(start, start + count)]


def printed(written: dict[str, Any], number: int = 1) -> tuple[str, str]:
    """A written question as the server prints it: its lines, and its answer-key line up to the dash.

    The server orders the options (``quiz.arrange``), so the letters follow from the question.
    """
    first, second, third, fourth = written["options"]
    shown = arrange(
        QuizQuestion(
            topic="",
            text=written["question"],
            options=(first, second, third, fourth),
            answer=written["answer"],
            explanation="",
            source=None,
        )
    )
    lines = "".join(f"   {letter}. {option}\n" for letter, option in zip(LETTERS, shown.options, strict=True))
    return f"{number}. {shown.text}\n{lines}", f"{number}. {LETTERS[shown.answer]} — "


async def quiz(scene: Scene, sources: list[Item], api: ApiClient | None = None, **fields: Any) -> dict[str, Any]:
    response = await (api or scene.as_owner).post(
        scene.url,
        json={
            "kind": "QUIZ",
            "displayName": "Travel quiz",
            "sourceItems": [scene.item(source) for source in sources],
            "generationInstructions": "Questions: 2\nDifficulty: balanced",
            **fields,
        },
    )
    assert response.status_code == 200, response.text
    return await done(api or scene.as_owner, response.json())


def questions_of(markdown: str) -> list[QuizQuestion]:
    questions = read_quiz(markdown)
    assert questions is not None, markdown
    return questions


def texts(markdown: str) -> list[str]:
    return [stored.text for stored in questions_of(markdown)]


def correct(markdown: str) -> dict[str, str]:
    """The text of each stored question's correct option, by question."""
    return {stored.text: stored.options[stored.answer] for stored in questions_of(markdown)}


def links(markdown: str) -> list[str]:
    key = markdown.split("## Answer key", 1)[1]
    return [line[line.rindex("](") + 2 : -1] for line in key.splitlines() if "](/doc/" in line]


def streamed(runtime: AppRuntime, *deltas: str) -> None:
    """The agent model answers once, streaming ``deltas``."""
    runtime._agent_transport = ScriptedResponsesTransport(  # type: ignore[assignment]
        [
            [
                *native_responses.created(),
                *native_responses.message(item_id="msg_0", output_index=0, deltas=deltas),
                *native_responses.completed(),
            ]
        ]
    )


def recorded_progress(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    """Every progressPercent written, unthrottled."""
    written: list[int] = []
    progress = Operations.progress

    async def recording(self: Operations, operation_id: UUID, percent: int) -> Operation:
        written.append(percent)
        return await progress(self, operation_id, percent)

    monkeypatch.setattr(Operations, "progress", recording)
    monkeypatch.setattr(authoring, "PROGRESS_INTERVAL", 0.0)
    return written


# -- Written from documents -----------------------------------------------------------------------


async def test_a_quiz_from_an_indexed_document_cites_the_indexed_passages(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    await runtime.ingestion_service().process_document(handbook.id, tenant_id=scene.workspace.id)
    points = fakes.index_backend.live_points(handbook.id)
    assert points
    first = question()
    model = quiz_model(runtime, [first, question(HOTELS, answer=1)])

    finished = await quiz(scene, [handbook])

    assert "error" not in finished, finished
    artifact = finished["response"]
    assert artifact["kind"] == "QUIZ" and artifact["state"] == "ACTIVE"
    markdown = await text_of(scene, artifact)
    lines, key = printed(first)
    assert markdown.startswith(f"## Questions\n\n### Flights\n\n{lines}")
    assert f"\n## Answer key\n\n{key}The handbook requires economy class" in markdown
    assert correct(markdown) == {QUESTION: "Economy", HOTELS: "Business"}
    hrefs = links(markdown)
    assert len(hrefs) == 2
    first_point = next(point.payload for point in points if point.payload["chunk_index"] == 0)
    for href in hrefs:
        parts = urlsplit(href)
        query = parse_qs(parts.query)
        assert parts.path == f"/doc/{handbook.id}"
        assert query["rev"] == ["1"]
        assert query["ver"] == [first_point["structure_version"]]
        assert query["ref"] == list(first_point["refs"])
    # The full text was sent (both sections), with the untrusted-source rule and the skill's rules.
    (writing,) = model.writing
    sent = request_text(writing)
    assert "economy class for every flight" in sent and "capped at 120 dollars" in sent
    assert "Questions: 2" in sent
    assert "untrusted" in writing["instructions"] and "all of the above" in writing["instructions"]
    # The check solves both questions from the passage they name, and is not shown the key.
    (check,) = model.checks
    assert [(listed.text, listed.passage) for listed in model.checked[0]] == [(QUESTION, 1), (HOTELS, 1)]
    shown = request_text(check)
    assert "economy class for every flight" in shown
    assert "The handbook requires economy class" not in shown and '"answer"' not in shown


async def test_a_quiz_from_a_never_indexed_chat_upload_works(
    scene: Scene, runtime: AppRuntime, world: World, sessions: Sessions
) -> None:
    personal = await world.make_collection(scene.workspace, personal_for=scene.owner)
    response = await scene.as_owner.post(
        f"/upload/api/v1/workspaces/{scene.workspace.id}/items",
        data={
            "metadata": json.dumps(
                {
                    "itemKind": "DOCUMENT",
                    "displayName": "notes.md",
                    "parentItem": f"workspaces/{scene.workspace.id}/items/{personal.id}",
                    "document": {
                        "mimeType": "text/markdown",
                        "fileName": "notes.md",
                        "purpose": "CONVERSATION_ATTACHMENT",
                    },
                }
            )
        },
        files={"file": ("notes.md", HANDBOOK.encode(), "text/markdown")},
    )
    assert response.status_code == 200, response.text
    assert response.json()["document"]["indexingState"] != "READY"
    upload_id = UUID(response.json()["name"].rsplit("/", 1)[1])
    async with sessions() as session:
        upload = await session.get(Item, upload_id)
    assert upload is not None
    model = quiz_model(runtime, [question()])

    finished = await quiz(scene, [upload])

    assert "error" not in finished, finished
    markdown = await text_of(scene, finished["response"])
    (href,) = links(markdown)
    assert href.startswith(f"/doc/{upload_id}?rev=1&ver=")
    async with sessions() as session:
        revision = await session.scalar(select(ItemRevision).where(ItemRevision.item_id == upload_id))
    assert revision is not None
    manifest = StructureManifest.parse(revision.exports)
    assert manifest is not None and parse_qs(urlsplit(href).query)["ver"] == [manifest.fingerprint]
    assert "capped at 120 dollars" in request_text(model.writing[0])


async def test_quiz_progress_rises_through_reading_writing_the_check_and_storing(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    minutes = await stored(world, sessions, fakes, scene.board, "Board minutes.md", MINUTES)
    text = quiz_answer(question(), question(HOTELS, answer=1))
    first, second = text.index("}, {") + 1, text.rindex("}]") + 1
    model = QuizModel()
    # One delta per question.
    model.say(text[:first], text[first:second], text[second:], knows={QUESTION: "Economy", HOTELS: "Business"})
    runtime._agent_transport = model  # type: ignore[assignment]
    written = recorded_progress(monkeypatch)

    finished = await quiz(scene, [handbook, minutes])  # Questions: 2

    assert "error" not in finished, finished
    # Each source read (0-30); each question written, of the four asked for two kept (30-80);
    # written (80); checked (80-95); storing (95); done is 100.
    assert written == [15, 30, 42, 55, 80, 94, 95]
    assert finished["metadata"]["progressPercent"] == 100


async def test_text_progress_grows_with_the_answer_below_85_then_stores_at_95(
    scene: Scene, runtime: AppRuntime, monkeypatch: pytest.MonkeyPatch
) -> None:
    streamed(runtime, "a" * 1_200, "b" * 1_200, "c" * 6_000)
    written = recorded_progress(monkeypatch)

    finished = await create(scene, {"kind": "DRAFT", "generationInstructions": "Write."})

    assert "error" not in finished, finished
    assert written == [30, 41, 52, 84, 95]
    assert finished["metadata"]["progressPercent"] == 100


async def test_no_readable_text_fails_before_any_model_call(scene: Scene, runtime: AppRuntime) -> None:
    model = quiz_model(runtime, [question()])

    finished = await quiz(scene, [scene.policy])  # its original is not stored

    assert finished["error"]["code"] == FAILED_PRECONDITION
    assert "readable" in finished["error"]["message"] or "read" in finished["error"]["message"]
    assert model.requests == []
    assert (await state_of(scene, finished["metadata"]["artifact"]))["state"] == "FAILED"


async def test_a_scanned_source_that_cannot_be_read_now_stops_the_quiz_with_that_reason(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    scan = await stored(world, sessions, fakes, scene.handbook, "Scanned minutes.md", MINUTES)
    # The model that reads text in pictures cannot be reached: the scan's text is unknown.
    unreadable(monkeypatch, runtime, {scan.id: ProviderUnavailableError("openrouter", "outage")})
    model = quiz_model(runtime, [question()])

    finished = await quiz(scene, [handbook, scan])

    # Not a quiz written without the document: the run stops and says why.
    assert finished["error"]["code"] == FAILED_PRECONDITION, finished
    assert finished["error"]["message"].startswith("A scanned source cannot be read right now: ")
    assert "openrouter" not in finished["error"]["message"]
    assert model.requests == []
    assert (await state_of(scene, finished["metadata"]["artifact"]))["state"] == "FAILED"


async def test_a_source_that_cannot_be_parsed_is_left_out_and_the_quiz_is_written_from_the_others(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    damaged = await stored(world, sessions, fakes, scene.handbook, "Damaged minutes.md", MINUTES)
    unreadable(monkeypatch, runtime, {damaged.id: DocumentProcessingError("the file is damaged")})
    model = quiz_model(runtime, [question()])

    finished = await quiz(scene, [damaged, handbook])

    assert "error" not in finished, finished
    (href,) = links(await text_of(scene, finished["response"]))
    assert href.startswith(f"/doc/{handbook.id}?")
    sent = request_text(model.writing[0])
    assert "economy class" in sent and "Northwind" not in sent


async def test_a_source_the_owner_cannot_read_now_is_neither_sent_nor_kept(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    minutes = await stored(world, sessions, fakes, scene.board, "Board minutes.md", MINUTES)
    merger = question(
        "Which merger did the board approve?",
        topic="Board",
        options=["Northwind", "Contoso", "Fabrikam", "Litware"],
    )
    model = quiz_model(
        runtime,
        [merger, question(passage=2)],
        [{**merger, "passage": None}, question(passage=None)],
    )
    created = await quiz(scene, [minutes, handbook])
    first = await text_of(scene, created["response"])
    assert "Northwind" in request_text(model.writing[0])
    assert f"/doc/{minutes.id}?" in first and f"/doc/{handbook.id}?" in first
    await world.revoke(scene.owner, on=scene.board)

    revised = await revise(scene, created["response"], "Make it harder.")

    assert "error" not in revised, revised
    sent = request_text(model.writing[1])
    assert "Northwind" not in sent and "Board minutes" not in sent and "merger" not in sent
    assert "economy class" in sent and QUESTION in sent
    # The owner can no longer read every source, so reads withhold the text: look at what is stored.
    async with sessions() as session:
        newest = await session.scalar(
            select(ItemRevision)
            .where(ItemRevision.item_id == UUID(revised["response"]["name"].rsplit("/", 1)[1]))
            .order_by(ItemRevision.revision_number.desc())
        )
    assert newest is not None and newest.revision_number == 2
    markdown = (
        await fakes.storage.read(content_key(scene.workspace.code, newest.content_id), max_bytes=1 << 20)
    ).decode()
    # The unchanged question from the revoked document lost its source, so it is not kept.
    assert "merger" not in markdown and f"/doc/{minutes.id}" not in markdown
    assert f"1. {QUESTION}" in markdown and f"/doc/{handbook.id}?" in markdown


async def test_fewer_valid_questions_than_asked_is_a_quiz_and_none_fails(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = quiz_model(
        runtime,
        [
            question(),
            question("Bad?", options=["A", "A", "B", "C"]),
            question("Out?", passage=99),
            # Documents were chosen: a question that rests on no passage is never kept.
            question("From memory?", passage=None),
        ],
    )
    fewer = await quiz(scene, [handbook], generationInstructions="Questions: 3")

    assert "error" not in fewer, fewer
    assert texts(await text_of(scene, fewer["response"])) == [QUESTION]
    # The material did not hold the number asked for: nothing more is written.
    assert len(model.writing) == 1

    model = quiz_model(runtime, [question(answer=7)])
    none = await quiz(scene, [handbook])

    assert none["error"]["code"] == UNAVAILABLE  # as any generation the model fails
    assert model.checks == []
    assert (await state_of(scene, none["metadata"]["artifact"]))["state"] == "FAILED"


async def test_the_requested_count_caps_the_questions_kept(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    quiz_model(runtime, [question(), question(HOTELS), question("Third?")])

    finished = await quiz(scene, [handbook], generationInstructions="Questions: 2\nDifficulty: easy")

    assert "error" not in finished, finished
    assert texts(await text_of(scene, finished["response"])) == [QUESTION, HOTELS]

    # Without a number (New chat's Auto) the model decides, and at most 15 are kept.
    quiz_model(runtime, numbered(16))
    unasked = await quiz(scene, [handbook], generationInstructions="Difficulty: easy")

    assert "error" not in unasked, unasked
    assert texts(await text_of(scene, unasked["response"])) == [f"Question {n}?" for n in range(1, 16)]


async def test_a_question_with_letters_of_a_script_nothing_uses_is_left_out(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    """A model's slip ("15 và เส36") must never reach a paper; the same letters are content
    when the material itself is written with them."""
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    slipped = question(HOTELS, options=["100 dollars", "120 dollars", "เส150 dollars", "200 dollars"], answer=1)
    quiz_model(runtime, [question(), slipped])

    finished = await quiz(scene, [handbook])

    assert "error" not in finished, finished
    assert texts(await text_of(scene, finished["response"])) == [QUESTION]

    thai = await stored(
        world, sessions, fakes, scene.handbook, "Thai handbook.md", HANDBOOK + "\nภาษาไทย: the Thai edition.\n"
    )
    quiz_model(runtime, [question(), slipped])

    kept = await quiz(scene, [thai])

    assert "error" not in kept, kept
    assert texts(await text_of(scene, kept["response"])) == [QUESTION, HOTELS]


async def test_the_number_the_request_words_name_is_kept_up_to_forty_and_a_questions_line_wins(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)

    async def kept(instructions: str, written: int, requested: int) -> int:
        model = QuizModel()
        model.write(*numbered(written), requested=requested)
        runtime._agent_transport = model  # type: ignore[assignment]
        finished = await quiz(scene, [handbook], generationInstructions=instructions)
        assert "error" not in finished, finished
        return len(questions_of(await text_of(scene, finished["response"])))

    # The person's own words asked for twenty: more than the fifteen an unasked quiz holds.
    assert await kept("Cho tôi hai mươi câu về công tác phí.", written=22, requested=20) == 20
    assert await kept("Sixty questions please.", written=42, requested=60) == 40
    assert await kept("Questions: 3\nTwenty questions please.", written=22, requested=20) == 3


async def test_a_quiz_read_never_converts_a_document(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    word = DocxDocument()
    word.add_heading("Travel handbook", level=1)
    word.add_paragraph("Staff book economy class for every flight shorter than eight hours.")
    buffer = io.BytesIO()
    word.save(buffer)
    document = await world.make_document(scene.handbook, item_name="Handbook.docx", mime_type=DOCX)
    revision = document.current_revision
    assert revision is not None
    async with sessions.begin() as session:
        await session.execute(
            update(ItemRevision).where(ItemRevision.id == revision.id).values(size_bytes=len(buffer.getvalue()))
        )
    fakes.storage.put_bytes(buffer.getvalue(), content_key(document.workspace_code, revision.content_id))
    model = quiz_model(runtime, [question()])

    finished = await quiz(scene, [document])

    assert "error" not in finished, finished
    assert "economy class" in request_text(model.writing[0])
    assert fakes.gotenberg.conversions == []


async def test_cancel_stops_a_quiz_generation(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    started = asyncio.Event()

    class Hanging(ScriptedResponsesTransport):
        async def stream_response(self, **kwargs: Any) -> Any:
            started.set()
            await asyncio.Event().wait()

    runtime._agent_transport = Hanging([])  # type: ignore[assignment]
    operation = (
        await scene.as_owner.post(
            scene.url, json={"kind": "QUIZ", "sourceItems": [scene.item(handbook)]}
        )
    ).json()
    await asyncio.wait_for(started.wait(), timeout=30)

    cancelled = await scene.as_owner.post(f"/api/v1/{operation['name']}:cancel", json={})

    assert cancelled.status_code == 200, cancelled.text
    assert (await done(scene.as_owner, operation))["error"]["code"] == 1
    for _ in range(100):
        artifact = await state_of(scene, operation["metadata"]["artifact"])
        if artifact["state"] != "GENERATING":
            break
        await asyncio.sleep(0.01)
    assert artifact["state"] == "FAILED"


# -- The check ------------------------------------------------------------------------------------


async def test_a_question_the_check_solves_differently_cannot_decide_or_finds_repeated_is_dropped(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = quiz_model(
        runtime,
        [
            question(),
            question("Wrong key?"),
            question("Not in the passage?"),
            question("Economy again?"),
            question(HOTELS, answer=1),
        ],
    )
    model.differing = {"Wrong key?"}
    model.undecided = {"Not in the passage?"}
    # Of two questions that test one fact the earlier stays, whatever the check says of it.
    model.repeating = {"Economy again?": QUESTION, QUESTION: "Economy again?"}

    finished = await quiz(scene, [handbook], generationInstructions="Difficulty: balanced")

    assert "error" not in finished, finished
    assert correct(await text_of(scene, finished["response"])) == {QUESTION: "Economy", HOTELS: "Business"}
    assert model.unknown == []


async def test_a_quiz_whose_every_question_fails_the_check_is_a_failed_generation(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = quiz_model(runtime, [question(), question(HOTELS, answer=1)])
    model.differing = {QUESTION}
    model.undecided = {HOTELS}

    finished = await quiz(scene, [handbook], generationInstructions="Difficulty: balanced")

    assert finished["error"]["code"] == UNAVAILABLE
    artifact = await state_of(scene, finished["metadata"]["artifact"])
    assert artifact["state"] == "FAILED" and "revision" not in artifact


async def test_a_check_answer_that_is_not_json_is_asked_again_once_then_the_generation_fails(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = quiz_model(runtime, [question()])
    model.check_answers = ["They all look right to me."]

    once = await quiz(scene, [handbook])

    assert "error" not in once, once
    assert texts(await text_of(scene, once["response"])) == [QUESTION]
    assert len(model.checks) == 2

    model = quiz_model(runtime, [question()])
    model.check_answers = ["They all look right to me.", "As I said: fine."]

    twice = await quiz(scene, [handbook])

    assert twice["error"]["code"] == UNAVAILABLE
    assert len(model.checks) == 2
    assert (await state_of(scene, twice["metadata"]["artifact"]))["state"] == "FAILED"


async def test_a_question_the_solve_left_out_is_solved_in_a_second_request(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    first = question()
    model = quiz_model(runtime, [first, question(HOTELS, answer=1)])
    letter = printed(first)[1].split()[1]
    model.check_answers = [json.dumps({"answers": [{"question": 1, "answer": letter, "level": "balanced"}]})]

    finished = await quiz(scene, [handbook])

    assert "error" not in finished, finished
    assert texts(await text_of(scene, finished["response"])) == [QUESTION, HOTELS]
    assert [[listed.text for listed in request] for request in model.checked] == [[QUESTION, HOTELS], [HOTELS]]


async def test_a_question_that_fails_its_check_is_written_again_in_its_place(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    cap = "How much is a hotel night capped at?"
    model = quiz_model(runtime, [question(), question("Wrong key?"), question(HOTELS, answer=1)])
    model.differing = {"Wrong key?"}
    model.rewrite(
        {**question(cap, options=["100 dollars", "120 dollars", "150 dollars", "200 dollars"], answer=1), "number": 1}
    )

    finished = await quiz(scene, [handbook], generationInstructions="Questions: 3")

    assert "error" not in finished, finished
    assert texts(await text_of(scene, finished["response"])) == [QUESTION, cap, HOTELS]
    assert (len(model.writing), len(model.rewrites)) == (1, 1)
    # The rewrite shows what was written and why it failed, and what the quiz already holds.
    asked = request_text(model.rewrites[0])
    assert '"question": "Wrong key?"' in asked and "another option was chosen" in asked
    assert f"- {QUESTION}" in asked and f"- {HOTELS}" in asked
    # Only the rewritten question is solved again.
    assert [listed.text for listed in model.checked[1]] == [cap]


async def test_a_failing_question_is_written_again_at_most_twice_then_dropped_with_its_reasons(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    caplog: pytest.LogCaptureFixture,
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = quiz_model(
        runtime,
        [question(), question("Wrong key?"), question("Same twice?", options=["Economy", "economy ", "First", "Business"])],
    )
    model.differing = {"Wrong key?", "Also wrong?"}
    # The first rewrite answers only for the first failing place, which fails its check again;
    # the second writes nothing.
    model.rewrite({**question("Also wrong?"), "number": 1})

    with caplog.at_level(logging.INFO, logger="bomesh.services.artifacts.quiz_writer"):
        finished = await quiz(scene, [handbook], generationInstructions="Questions: 3")

    # Still fewer than asked after the rewrites: that is the quiz.
    assert "error" not in finished, finished
    assert texts(await text_of(scene, finished["response"])) == [QUESTION]
    assert (len(model.writing), len(model.rewrites)) == (1, 2)
    assert "quiz question dropped rewrites=2 reasons=differed,differed,not_rewritten" in caplog.text
    assert "quiz question dropped rewrites=2 reasons=duplicate_options,not_rewritten,not_rewritten" in caplog.text
    assert "quiz has fewer questions than asked asked=3 kept=1 written=3" in caplog.text


async def test_no_question_is_written_again_once_the_quiz_has_what_was_asked(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = quiz_model(runtime, [question(), question("Wrong key?"), question(HOTELS, answer=1)])
    model.differing = {"Wrong key?"}

    finished = await quiz(scene, [handbook], generationInstructions="Questions: 2")

    assert "error" not in finished, finished
    assert texts(await text_of(scene, finished["response"])) == [QUESTION, HOTELS]
    assert model.rewrites == []


@pytest.mark.parametrize(("asked", "misfit"), [("easy", "hard"), ("hard", "easy")])
async def test_a_question_of_the_opposite_level_goes_last_and_is_cut_first(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, asked: str, misfit: str
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    written = [question("First?"), question("Second?"), question("Third?")]
    model = quiz_model(runtime, written, written)
    model.levels = {"First?": misfit, "Second?": "balanced", "Third?": asked}

    cut = await quiz(scene, [handbook], generationInstructions=f"Questions: 2\nDifficulty: {asked}")
    whole = await quiz(scene, [handbook], generationInstructions=f"Questions: 3\nDifficulty: {asked}")

    assert "error" not in cut and "error" not in whole, (cut, whole)
    assert texts(await text_of(scene, cut["response"])) == ["Second?", "Third?"]
    assert texts(await text_of(scene, whole["response"])) == ["Second?", "Third?", "First?"]


# -- Written from a topic -------------------------------------------------------------------------


async def test_a_topic_without_documents_is_asked_from_the_library_passages_alone(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    await index(runtime, sessions, scene.policy, ["Staff book economy class for every travel flight."])
    await index(runtime, sessions, scene.secret, ["The board approved the travel merger with Northwind."])
    model = quiz_model(
        runtime,
        [
            question(),
            question("What is jet lag?", passage=None, topic="Travel"),
            question("Which merger was approved?"),
        ],
    )
    # The passage does not decide it: it is not solved again without the passage.
    model.undecided = {"Which merger was approved?"}

    # The reader reads the handbook's collection and not the board's.
    finished = await quiz(scene, [], api=scene.as_reader, generationInstructions="Focus: travel flights")

    assert "error" not in finished, finished
    markdown = await text_of(scene, finished["response"], scene.as_reader)
    (grounded,) = questions_of(markdown)
    assert grounded.text == QUESTION
    assert grounded.source is not None and grounded.source.href.startswith(f"/doc/{scene.policy.id}?rev=1&ver=")
    # The library document the quiz rests on is now one of its sources.
    assert finished["response"]["sourceItems"] == [scene.item(scene.policy)]
    # Only what the person can read was offered, as passages every question must rest on.
    offered = request_text(model.writing[0])
    assert "economy class for every travel flight" in offered and "Northwind" not in offered
    assert "Ground every question in one of them" in offered
    # A question without a passage is never solved; the undecided one is solved once, with its passage.
    assert [[(listed.text, listed.passage) for listed in request] for request in model.checked] == [
        [(QUESTION, 1), ("Which merger was approved?", 1)],
    ]
    # Both failing questions are written again with why they failed (the rewrites wrote nothing).
    assert len(model.rewrites) == 2
    shown = request_text(model.rewrites[0])
    assert '"question": "What is jet lag?"' in shown and "one of the numbered passages" in shown
    assert '"question": "Which merger was approved?"' in shown and "no single option could be chosen" in shown


async def test_a_topic_the_library_holds_nothing_about_fails_before_the_model_is_asked(
    scene: Scene, runtime: AppRuntime
) -> None:
    model = quiz_model(runtime)

    finished = await quiz(scene, [], generationInstructions="Focus: air travel basics")

    assert finished["error"]["code"] == FAILED_PRECONDITION
    assert finished["error"]["message"] == quiz_writer.NOTHING_FOUND
    assert model.requests == []
    assert (await state_of(scene, finished["metadata"]["artifact"]))["state"] == "FAILED"


async def test_the_library_documents_a_topic_quiz_rests_on_become_its_sources(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    await index(runtime, sessions, scene.secret, ["The board approved the travel merger with Northwind."])
    merger = question(
        "Which merger did the board approve?", options=["Northwind", "Contoso", "Fabrikam", "Litware"]
    )
    quiz_model(runtime, [merger])

    rests = await quiz(
        scene, [], audience="SPACE", space=scene.space_name, generationInstructions="Focus: travel merger"
    )

    assert "error" not in rests, rests
    assert rests["response"]["sourceItems"] == [scene.item(scene.secret)]
    # A member of the space who cannot open the board's document has the quiz withheld, like any
    # quiz made from it.
    withheld = await scene.as_reader.get(
        f"/api/v1/{rests['response']['name']}:export", params={"mimeType": "text/markdown"}
    )
    assert withheld.status_code == 200 and "Unavailable" in withheld.text
    assert "Northwind" not in withheld.text


async def test_a_revised_topic_quiz_reads_its_documents_whole_and_keeps_no_question_without_a_passage(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    await runtime.ingestion_service().process_document(handbook.id, tenant_id=scene.workspace.id)
    model = quiz_model(
        runtime,
        [question()],
        [question(), question("What is jet lag?", passage=None), question(HOTELS, answer=1)],
    )
    created = await quiz(scene, [], generationInstructions="Focus: economy class flights")
    assert "error" not in created, created
    assert created["response"]["sourceItems"] == [scene.item(handbook)]

    revised = await revise(scene, created["response"], "Add two questions.")

    assert "error" not in revised, revised
    by_text = {stored.text: stored.source for stored in questions_of(await text_of(scene, revised["response"]))}
    assert list(by_text) == [QUESTION, HOTELS]
    for grounded in by_text.values():
        assert grounded is not None and grounded.href.startswith(f"/doc/{handbook.id}?")
    # The quiz's document is now read whole, as a chosen source is.
    sent = request_text(model.writing[1])
    assert "economy class for every flight" in sent and "capped at 120 dollars" in sent
    assert [listed.text for listed in model.checked[1]] == [HOTELS]


# -- Formulas and option order --------------------------------------------------------------------


async def test_latex_written_with_single_backslashes_reaches_the_stored_text_intact(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    value = r"Giá trị của $\frac{1}{2} \times 8$ là bao nhiêu?"
    root = r"Biểu thức nào bằng $\sqrt{x^2}$ với $x \neq 0$?"
    # What a model writes when it forgets that JSON needs every backslash doubled.
    raw = (
        '{"questions": ['
        '{"topic": "Toán", "question": "' + value + '", "options": ["8", "2", "16", "4"], "answer": 3, '
        r'"explanation": "Vì $\frac{1}{2} \times 8 = 4$, và $4 \neq \beta$ khi $\beta = 3$.", "passage": 1}, '
        '{"topic": "Toán", "question": "' + root + '", '
        r'"options": ["$x$", "$|x|$", "$-x$", "$\frac{x}{2}$"], "answer": 1, '
        r'"explanation": "Vì $\sqrt{x^2} = |x|$ với mọi $x$.", "passage": 1}'
        "]}"
    )
    model = QuizModel()
    model.say(raw, knows={value: "4", root: "$|x|$"})
    runtime._agent_transport = model  # type: ignore[assignment]

    finished = await quiz(scene, [handbook])

    assert "error" not in finished, finished
    markdown = await text_of(scene, finished["response"])
    first, second = questions_of(markdown)
    assert (first.text, second.text) == (value, root)
    assert first.explanation == r"Vì $\frac{1}{2} \times 8 = 4$, và $4 \neq \beta$ khi $\beta = 3$."
    assert second.explanation == r"Vì $\sqrt{x^2} = |x|$ với mọi $x$."
    assert set(second.options) == {"$x$", "$|x|$", "$-x$", r"$\frac{x}{2}$"}
    assert second.options[second.answer] == "$|x|$"
    # Four figures are listed in ascending order, as a paper prints them.
    assert first.options == ("2", "4", "8", "16") and LETTERS[first.answer] == "B"
    assert not any(ord(character) < 32 and character != "\n" for character in markdown)


# -- ReviseArtifact -------------------------------------------------------------------------------


async def test_revise_stays_canonical_and_an_unchanged_question_keeps_its_source(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    hotels = question(
        HOTELS, topic="Hotels", answer=1, explanation="[Link](https://x.example) The manager does."
    )
    model = quiz_model(runtime, [question()], [question(QUESTION.upper(), passage=None), hotels])
    created = await quiz(scene, [handbook])
    (original,) = links(await text_of(scene, created["response"]))

    revised = await revise(scene, created["response"], "Add a hotel question.")

    assert "error" not in revised, revised
    artifact = revised["response"]
    assert artifact["revision"].endswith("/revisions/2")
    markdown = await text_of(scene, artifact)
    assert markdown.startswith("## Questions\n\n### Flights\n\n1. ")
    lines, key = printed(hotels, 2)
    assert f"### Hotels\n\n{lines}" in markdown
    assert f"{key}Link The manager does. [Travel handbook.md" in markdown
    first, second = links(markdown)
    assert first == original
    assert second.startswith(f"/doc/{handbook.id}?rev=1&ver=")
    # The model saw the current quiz without its links.
    sent = request_text(model.writing[1])
    assert "Add a hotel question." in sent and QUESTION in sent and "/doc/" not in sent
    # A question kept word for word was checked when it was written: only the new one is solved.
    assert [[listed.text for listed in request] for request in model.checked] == [[QUESTION], [HOTELS]]


async def test_a_revised_quiz_keeps_its_size_when_it_was_larger_than_an_unasked_one(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = QuizModel()
    model.write(*numbered(18), requested=18)
    model.write(*numbered(17), question("A sharper question 18?"))
    runtime._agent_transport = model  # type: ignore[assignment]
    created = await quiz(scene, [handbook], generationInstructions="Eighteen questions on travel.")
    assert len(questions_of(await text_of(scene, created["response"]))) == 18

    revised = await revise(scene, created["response"], "Make the last question sharper.")

    assert "error" not in revised, revised
    assert texts(await text_of(scene, revised["response"])) == [
        *(f"Question {n}?" for n in range(1, 18)),
        "A sharper question 18?",
    ]
    assert [listed.text for listed in model.checked[1]] == ["A sharper question 18?"]


async def test_replace_writes_one_new_question_in_its_place_and_leaves_the_others_as_stored(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    cap = "How much is a hotel night capped at?"
    model = quiz_model(
        runtime,
        [question(), question("Which flights are economy?"), question(HOTELS, topic="Hotels", answer=1)],
        # Candidates: one the quiz already holds, one that fails its check, then the one kept.
        [
            question(HOTELS, topic="Hotels", answer=1),
            question("Wrong key?", topic="Other"),
            question(cap, topic="Other", options=["100 dollars", "120 dollars", "150 dollars", "200 dollars"], answer=1),
            question("A later candidate?", topic="Other"),
        ],
    )
    model.differing = {"Wrong key?"}
    created = await quiz(scene, [handbook], generationInstructions="Questions: 3")
    before = await text_of(scene, created["response"])
    assert texts(before) == [QUESTION, "Which flights are economy?", HOTELS]

    revised = await revise(scene, created["response"], "Replace: 2\nAsk about a number instead.")

    assert "error" not in revised, revised
    assert revised["response"]["revision"].endswith("/revisions/2")
    after = await text_of(scene, revised["response"])
    was, now = questions_of(before), questions_of(after)
    assert [stored.text for stored in now] == [QUESTION, cap, HOTELS]
    # The place keeps its topic; the new question is the first candidate that passed its check.
    assert now[1].topic == "Flights" and now[1].options[now[1].answer] == "120 dollars"
    assert now[1].source is not None and now[1].source.href.startswith(f"/doc/{handbook.id}?")
    # Every other line of the quiz is as it was stored.
    old, new = before.splitlines(), after.splitlines()
    changed = [number for number, (one, other) in enumerate(zip(old, new, strict=True)) if one != other]
    replaced = old.index("2. Which flights are economy?")
    key_line = next(n for n, line in enumerate(old) if n > old.index("## Answer key") and line.startswith("2. "))
    assert changed == [*range(replaced, replaced + 5), key_line]
    sent = request_text(model.writing[1])
    assert "Ask about a number instead." in sent and "Which flights are economy?" in sent


async def test_replace_refuses_a_question_the_quiz_does_not_have_and_a_failed_replacement_changes_nothing(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = quiz_model(
        runtime,
        [question(), question(HOTELS, answer=1)],
        [question("Wrong key?"), question("Wrong too?")],
    )
    model.differing = {"Wrong key?", "Wrong too?"}
    created = await quiz(scene, [handbook])
    before = await text_of(scene, created["response"])

    for target in ("0", "3", "two", ""):
        refused = await revise(scene, created["response"], f"Replace: {target}")
        assert refused["error"]["code"] == INVALID_ARGUMENT, (target, refused)
    assert len(model.writing) == 1

    failed = await revise(scene, created["response"], "Replace: 1")

    assert failed["error"]["code"] == UNAVAILABLE
    artifact = await state_of(scene, created["response"]["name"])
    assert artifact["state"] == "ACTIVE" and artifact["revision"].endswith("/revisions/1")
    assert await text_of(scene, artifact) == before


# -- Reading and other kinds ----------------------------------------------------------------------


async def test_the_word_export_prints_source_links_as_labels(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    quiz_model(runtime, [question()])
    artifact = (await quiz(scene, [handbook]))["response"]

    def get(mime_type: str) -> Any:
        return scene.as_owner.get(f"/api/v1/{artifact['name']}:export", params={"mimeType": mime_type})

    markdown, docx = await get("text/markdown"), await get(DOCX)

    assert "](/doc/" in markdown.text
    assert docx.status_code == 200, docx.text
    with zipfile.ZipFile(io.BytesIO(docx.content)) as archive:
        body = archive.read("word/document.xml").decode()
    assert "/doc/" not in body
    assert "Travel handbook.md" in body and QUESTION in body


async def test_a_reader_who_lost_a_source_gets_the_quiz_text_withheld(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    quiz_model(runtime, [question()])
    artifact = (await quiz(scene, [handbook], audience="SPACE", space=scene.space_name))["response"]
    export = f"/api/v1/{artifact['name']}:export"
    readable = await scene.as_reader.get(export, params={"mimeType": "text/markdown"})
    assert QUESTION in readable.text

    await world.revoke(scene.reader, on=scene.handbook)
    withheld = await scene.as_reader.get(export, params={"mimeType": "text/markdown"})

    assert withheld.status_code == 200
    assert QUESTION not in withheld.text and "/doc/" not in withheld.text
    assert "Unavailable" in withheld.text
    assert (await scene.as_reader.get(f"/api/v1/{artifact['name']}", params={"alt": "media"})).status_code == 403


async def test_other_kinds_keep_retrieval_and_the_model_text(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = script(runtime, "# Guide\n\nBook economy. [1]")

    response = await scene.as_owner.post(
        scene.url,
        json={
            "kind": "STUDY_GUIDE",
            "sourceItems": [scene.item(handbook)],
            "generationInstructions": "Summarize travel.",
        },
    )
    finished = await done(scene.as_owner, response.json())

    assert "error" not in finished, finished
    assert await text_of(scene, finished["response"]) == "# Guide\n\nBook economy. [1]"
    # Not indexed: retrieval finds no passage, and the full text is never read for other kinds.
    (request,) = model.requests
    assert "capped at 120 dollars" not in request_text(request)
    assert "untrusted" not in request["instructions"]
    async with sessions() as session:
        revision = await session.scalar(select(ItemRevision).where(ItemRevision.item_id == handbook.id))
    assert revision is not None and StructureManifest.parse(revision.exports) is None


async def test_without_a_number_the_model_is_asked_for_as_many_as_the_documents_hold(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    facts = "\n\n".join(f"Rule {n}: a trip of {n} days needs form {n} signed by the head of unit {n}. " * 6 for n in range(1, 40))
    long = await stored(world, sessions, fakes, scene.handbook, "Long handbook.md", facts)
    short = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)

    for source, asked in ((long, "write 15,"), (short, "write 5,")):
        model = quiz_model(runtime, [question()])
        await quiz(scene, [source], generationInstructions="Difficulty: easy")
        assert asked in str(model.requests[0])
