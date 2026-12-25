"""A QUIZ is written from the full text of its sources, as canonical Markdown with server-built source links."""

from __future__ import annotations

import asyncio
import io
import json
import zipfile
from collections.abc import AsyncIterator
from dataclasses import replace
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import pytest
import pytest_asyncio
from docx import Document as DocxDocument
from sqlalchemy import select, update

import native_responses
from artifacts_support import Scene, create, script
from bomesh.db.models import Item, ItemRevision, Operation
from bomesh.document_structure import StructureManifest
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts import generation
from bomesh.services.kernel.operations import Operations
from bomesh.storage.keys import content_key
from harness import ApiClient, Fakes, Sessions, World, build_runtime, harness_config
from native_responses import ScriptedResponsesTransport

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
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@pytest_asyncio.fixture
async def runtime(sessions: Sessions, fakes: Fakes) -> AsyncIterator[AppRuntime]:
    """The harness runtime, parsing in a thread (no parsing processes to start per test)."""
    config = harness_config()
    runtime = build_runtime(
        sessions, fakes, replace(config, ingestion_worker=replace(config.ingestion_worker, parse_processes=0))
    )
    try:
        yield runtime
    finally:
        await runtime.aclose()


async def stored(world: World, sessions: Sessions, fakes: Fakes, parent: Item, name: str, text: str) -> Item:
    """A Markdown document whose original is stored (never processed)."""
    document = await world.make_document(parent, item_name=name, mime_type="text/markdown")
    revision = document.current_revision
    assert revision is not None
    data = text.encode()
    async with sessions.begin() as session:
        await session.execute(update(ItemRevision).where(ItemRevision.id == revision.id).values(size_bytes=len(data)))
    fakes.storage.put_bytes(data, content_key(document.workspace_code, revision.content_id))
    return document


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


def answer(*questions: dict[str, Any]) -> str:
    return "```json\n" + json.dumps({"questions": list(questions)}) + "\n```"


async def done(api: ApiClient, operation: dict[str, Any]) -> dict[str, Any]:
    """The finished operation (parsing a source may take a few seconds)."""
    for _ in range(3000):
        body = (await api.get(f"/api/v1/{operation['name']}")).json()
        if body.get("done"):
            return body
        await asyncio.sleep(0.01)
    raise AssertionError(f"operation {operation['name']} did not finish")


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


async def text_of(scene: Scene, artifact: dict[str, Any], api: ApiClient | None = None) -> str:
    revision = (await (api or scene.as_owner).get(f"/api/v1/{artifact['revision']}")).json()
    return revision["snapshot"]["text"]


def prompt(model: ScriptedResponsesTransport, index: int = 0) -> str:
    return json.dumps(model.requests[index]["input"], ensure_ascii=False)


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
    monkeypatch.setattr(generation, "PROGRESS_INTERVAL", 0.0)
    return written



async def test_a_quiz_from_an_indexed_document_cites_the_indexed_passages(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    await runtime.ingestion_service().process_document(handbook.id, tenant_id=scene.workspace.id)
    points = fakes.index_backend.live_points(handbook.id)
    assert points
    model = script(runtime, answer(question(), question("Who approves hotel exceptions?", answer=1)))

    finished = await quiz(scene, [handbook])

    assert "error" not in finished, finished
    artifact = finished["response"]
    assert artifact["kind"] == "QUIZ" and artifact["state"] == "ACTIVE"
    markdown = await text_of(scene, artifact)
    assert markdown.startswith(f"## Questions\n\n### Flights\n\n1. {QUESTION}\n   A. Economy\n")
    assert "\n## Answer key\n\n1. A — The handbook requires economy class" in markdown
    hrefs = links(markdown)
    assert len(hrefs) == 2
    first = next(point.payload for point in points if point.payload["chunk_index"] == 0)
    for href in hrefs:
        parts = urlsplit(href)
        query = parse_qs(parts.query)
        assert parts.path == f"/doc/{handbook.id}"
        assert query["rev"] == ["1"]
        assert query["ver"] == [first["structure_version"]]
        assert query["ref"] == list(first["refs"])
    # The full text was sent (both sections), with the untrusted-source rule and the skill's rules.
    sent = prompt(model)
    assert "economy class for every flight" in sent and "capped at 120 dollars" in sent
    assert "Questions: 2" in sent
    instructions = model.requests[0]["instructions"]
    assert "untrusted" in instructions and "all of the above" in instructions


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
    model = script(runtime, answer(question()))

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
    assert "capped at 120 dollars" in prompt(model)


async def test_quiz_progress_rises_through_reading_each_written_question_and_storing(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    minutes = await stored(world, sessions, fakes, scene.board, "Board minutes.md", MINUTES)
    text = answer(question(), question("Who approves hotel exceptions?", answer=1))
    first, second = text.index("}, {") + 1, text.rindex("}]") + 1
    streamed(runtime, text[:first], text[first:second], text[second:])  # one delta per question
    written = recorded_progress(monkeypatch)

    finished = await quiz(scene, [handbook, minutes])  # Questions: 2

    assert "error" not in finished, finished
    # Each source read (0-30), each question written (30-85), validated (95); done is 100.
    assert written == [15, 30, 57, 85, 95]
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
    model = script(runtime, answer(question()))

    finished = await quiz(scene, [scene.policy])  # its original is not stored

    assert finished["error"]["code"] == 9  # FAILED_PRECONDITION
    assert "readable" in finished["error"]["message"] or "read" in finished["error"]["message"]
    assert model.requests == []
    artifact = (await scene.as_owner.get(f"/api/v1/{finished['metadata']['artifact']}")).json()
    assert artifact["state"] == "FAILED"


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
    model = script(
        runtime,
        answer(merger, question(passage=2)),
        answer({**merger, "passage": None}, question(passage=None)),
    )
    created = await quiz(scene, [minutes, handbook])
    first = await text_of(scene, created["response"])
    assert "Northwind" in prompt(model, 0)
    assert f"/doc/{minutes.id}?" in first and f"/doc/{handbook.id}?" in first
    await world.revoke(scene.owner, on=scene.board)

    response = await scene.as_owner.post(
        f"/api/v1/{created['response']['name']}:revise", json={"instructions": "Make it harder."}
    )
    revised = await done(scene.as_owner, response.json())

    assert "error" not in revised, revised
    sent = prompt(model, 1)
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
    script(
        runtime,
        answer(question(), question("Bad?", options=["A", "A", "B", "C"]), question("Out?", passage=99)),
    )
    fewer = await quiz(scene, [handbook], generationInstructions="Questions: 3")

    assert "error" not in fewer, fewer
    markdown = await text_of(scene, fewer["response"])
    assert markdown.count("\n   A. ") == 1 and "Bad?" not in markdown and "Out?" not in markdown

    script(runtime, answer(question(answer=7)), "Sorry, I cannot.")
    none = await quiz(scene, [handbook])

    assert none["error"]["code"] == 14  # UNAVAILABLE, as any generation the model fails
    artifact = (await scene.as_owner.get(f"/api/v1/{none['metadata']['artifact']}")).json()
    assert artifact["state"] == "FAILED"


async def test_the_requested_count_caps_the_questions_kept(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    script(runtime, answer(question(), question("Who approves hotel exceptions?"), question("Third?")))

    finished = await quiz(scene, [handbook], generationInstructions="Questions: 2\nDifficulty: easy")

    assert "error" not in finished, finished
    markdown = await text_of(scene, finished["response"])
    assert markdown.count("\n   A. ") == 2 and "Third?" not in markdown

    # Without a number (New chat's Auto) the model decides, and at most 15 are kept.
    script(runtime, answer(*(question(f"Question {n}?") for n in range(1, 17))))
    unasked = await quiz(scene, [handbook], generationInstructions="Difficulty: easy")

    assert "error" not in unasked, unasked
    markdown = await text_of(scene, unasked["response"])
    assert markdown.count("\n   A. ") == 15 and "Question 16?" not in markdown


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
    model = script(runtime, answer(question()))

    finished = await quiz(scene, [document])

    assert "error" not in finished, finished
    assert "economy class" in prompt(model)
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
        artifact = (await scene.as_owner.get(f"/api/v1/{operation['metadata']['artifact']}")).json()
        if artifact["state"] != "GENERATING":
            break
        await asyncio.sleep(0.01)
    assert artifact["state"] == "FAILED"


async def test_revise_stays_canonical_and_an_unchanged_question_keeps_its_source(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = script(
        runtime,
        answer(question()),
        answer(
            question(QUESTION.upper(), passage=None),
            question("Who approves hotel exceptions?", topic="Hotels", answer=1, explanation="[Link](https://x.example) The manager does."),
        ),
    )
    created = await quiz(scene, [handbook])
    (original,) = links(await text_of(scene, created["response"]))

    response = await scene.as_owner.post(
        f"/api/v1/{created['response']['name']}:revise", json={"instructions": "Add a hotel question."}
    )
    revised = await done(scene.as_owner, response.json())

    assert "error" not in revised, revised
    artifact = revised["response"]
    assert artifact["revision"].endswith("/revisions/2")
    markdown = await text_of(scene, artifact)
    assert markdown.startswith("## Questions\n\n### Flights\n\n1. ")
    assert "### Hotels\n\n2. Who approves hotel exceptions?" in markdown
    assert "2. B — Link The manager does. [Travel handbook.md" in markdown
    first, second = links(markdown)
    assert first == original
    assert second.startswith(f"/doc/{handbook.id}?rev=1&ver=")
    # The model saw the current quiz without its links.
    sent = prompt(model, 1)
    assert "Add a hotel question." in sent and QUESTION in sent and "/doc/" not in sent


async def test_pdf_and_docx_exports_print_source_links_as_labels(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    script(runtime, answer(question()))
    artifact = (await quiz(scene, [handbook]))["response"]

    def get(mime_type: str) -> Any:
        return scene.as_owner.get(f"/api/v1/{artifact['name']}:export", params={"mimeType": mime_type})

    markdown, pdf, docx = await get("text/markdown"), await get("application/pdf"), await get(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )

    assert "](/doc/" in markdown.text
    assert pdf.status_code == 200 and b"/doc/" not in pdf.content
    assert b"economy class on flights under eight hours. Travel handbook.md" in pdf.content
    with zipfile.ZipFile(io.BytesIO(docx.content)) as archive:
        body = archive.read("word/document.xml").decode()
    assert "/doc/" not in body
    assert "eight hours. Travel handbook.md" in body


async def test_a_reader_who_lost_a_source_gets_the_quiz_text_withheld(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    script(runtime, answer(question()))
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
    assert "capped at 120 dollars" not in prompt(model)
    assert "untrusted" not in model.requests[0]["instructions"]
    async with sessions() as session:
        revision = await session.scalar(select(ItemRevision).where(ItemRevision.item_id == handbook.id))
    assert revision is not None and StructureManifest.parse(revision.exports) is None
