"""The live quiz: its questions one by one while they are written, the owner's changes meanwhile,
stopping, going on, and who may see any of it."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from typing import Any

import pytest
import pytest_asyncio

from artifacts_support import Scene, done, parsing_runtime, reason, revise, state_of, stored, text_of
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts import quiz_writer
from bomesh.services.artifacts.quiz import read_quiz
from harness import Fakes, Sessions, World
from native_responses import completed, created, message
from quiz_model import QuizModel, quiz_answer, request_text
from test_artifacts_watch import HANDBOOK, HOTELS, QUESTION, question

pytestmark = pytest.mark.asyncio

CAP = "How much is a hotel night capped at?"
FLIGHT = "Up to how many hours is a flight economy?"
WRITTEN = [question(), question(HOTELS, answer=1), question(CAP), question(FLIGHT)]
MINE = {
    "text": "Which class do I book for a flight of two hours?",
    "options": ["Economy", "Business", "First", "None at all"],
    "correctChoice": "A",
    "explanation": "My own words.",
}


@pytest_asyncio.fixture
async def runtime(sessions: Sessions, fakes: Fakes) -> AsyncIterator[AppRuntime]:
    async with parsing_runtime(sessions, fakes) as runtime:
        yield runtime


class SteppedModel(QuizModel):
    """A quiz model whose requests stop where a test holds them.

    ``hold`` names the points: ``write:2`` before the third question of a writing answer (0-based
    count of questions sent), ``check`` and ``rewrite`` before the answer. ``release`` lets it go on.
    """

    def __init__(self) -> None:
        super().__init__()
        self.held: set[str] = set()
        self.reached: dict[str, asyncio.Event] = {}
        self.go: dict[str, asyncio.Event] = {}

    def hold(self, point: str) -> None:
        self.held.add(point)
        self.reached[point], self.go[point] = asyncio.Event(), asyncio.Event()

    async def at(self, point: str) -> None:
        await asyncio.wait_for(self.reached[point].wait(), timeout=30)

    def release(self, point: str) -> None:
        self.held.discard(point)
        self.go[point].set()

    async def _pass(self, point: str) -> None:
        if point in self.held:
            self.reached[point].set()
            await self.go[point].wait()

    def write(self, *questions: Any, requested: int | None = None) -> None:
        super().write(*questions, requested=requested)
        # One delta per question, so the answer streams question by question.
        text = quiz_answer(*questions, requested=requested)
        cuts = [index + 1 for index in range(len(text)) if text.startswith("}, {", index)]
        self._answers[-1] = [text[a:b] for a, b in zip([0, *cuts], [*cuts, len(text)], strict=True)]

    async def stream_response(self, *, input: Any, model: Any = None, **params: Any) -> Any:
        instructions = str(params.get("instructions"))
        kind = (
            "check"
            if instructions == quiz_writer._CHECK_SYSTEM
            else "rewrite"
            if instructions.startswith(quiz_writer._REWRITE_SYSTEM)
            else "write"
        )
        if kind != "write":
            await self._pass(kind)
            return await super().stream_response(input=input, model=model, **params)
        self.requests.append({"input": list(input), "model": model, **params})
        self.writing.append(self.requests[-1])
        deltas = self._answers[len(self.writing) - 1]
        body = [*message(item_id=f"msg_{len(self.requests)}", output_index=0, deltas=deltas)]

        async def iterator() -> Any:
            for event in created():
                yield event
            sent = 0
            for event in body:
                if event.type == "response.output_text.delta":
                    await self._pass(f"write:{sent}")
                    sent += 1
                yield event
            for event in completed():
                yield event

        return iterator()


@pytest.fixture
def model(runtime: AppRuntime) -> SteppedModel:
    model = SteppedModel()
    runtime._agent_transport = model  # type: ignore[assignment]
    return model


@pytest_asyncio.fixture
async def start(
    scene: Scene, world: World, sessions: Sessions, fakes: Fakes, runtime: AppRuntime
) -> Callable[..., Any]:
    """CreateArtifact of a quiz on the handbook; returns ``(operation, artifact name)``."""
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)

    async def create(instructions: str = "Questions: 4\nDifficulty: easy", **fields: Any) -> tuple[Any, str]:
        body = {
            "kind": "QUIZ",
            "displayName": "Travel",
            "sourceItems": [scene.item(handbook)],
            "generationInstructions": instructions,
            **fields,
        }
        response = await scene.as_owner.post(scene.url, json=body)
        assert response.status_code == 200, response.text
        return response.json(), response.json()["metadata"]["artifact"]

    return create


def shape(artifact: dict[str, Any]) -> list[tuple[str, str, str | None]]:
    return [(q["key"], q["state"], q.get("text")) for q in artifact["quizDraft"]["questions"]]


async def edit(scene: Scene, name: str, key: str, api: Any = None, **fields: Any) -> Any:
    return await (api or scene.as_owner).post(
        f"/api/v1/{name}:editQuizQuestion", json={"question": key, **MINE, **fields}
    )


async def again(scene: Scene, name: str, key: str, api: Any = None, **fields: Any) -> Any:
    return await (api or scene.as_owner).post(
        f"/api/v1/{name}:rewriteQuizQuestion", json={"question": key, **fields}
    )


async def stop(scene: Scene, operation: dict[str, Any], name: str) -> dict[str, Any]:
    response = await scene.as_owner.post(f"/api/v1/{operation['name']}:cancel", json={})
    assert response.status_code == 200, response.text
    for _ in range(500):
        artifact = await state_of(scene, name)
        states = [q["state"] for q in artifact.get("quizDraft", {}).get("questions", [])]
        if artifact["state"] != "GENERATING" and "WRITING" not in states:
            return artifact
        await asyncio.sleep(0.01)
    raise AssertionError("the quiz did not stop")


def texts(markdown: str) -> list[str]:
    return [q.text for q in read_quiz(markdown) or []]


async def test_the_frame_comes_first_then_each_question_while_the_next_is_written(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    model.write(*WRITTEN)
    for point in ("write:0", "write:2", "check"):
        model.hold(point)

    operation, name = await start()
    await model.at("write:0")
    frame = await state_of(scene, name)
    model.release("write:0")
    await model.at("write:2")
    midway = await state_of(scene, name)
    reread = await state_of(scene, name)
    model.release("write:2")
    await model.at("check")
    checking = await state_of(scene, name)
    model.release("check")
    finished = await done(scene.as_owner, operation)

    assert frame["state"] == "GENERATING" and "revision" not in frame
    assert (frame["quizDraft"]["requestedCount"], frame["quizDraft"]["difficulty"]) == (4, "EASY")
    assert shape(frame) == [(f"q{n}", "WAITING", None) for n in (1, 2, 3, 4)]
    # Two questions are there, valid and grounded, long before the quiz is.
    assert shape(midway) == [
        ("q1", "CHECKING", QUESTION),
        ("q2", "CHECKING", HOTELS),
        ("q3", "WRITING", None),
        ("q4", "WAITING", None),
    ]
    first = midway["quizDraft"]["questions"][0]
    assert first["options"][ord(first["correctChoice"]) - ord("A")] == "Economy"
    assert first["source"]["uri"].startswith("/doc/")
    assert reread["quizDraft"] == midway["quizDraft"]
    assert [state for _, state, _ in shape(checking)] == ["CHECKING"] * 4
    versions = [a["quizDraft"]["version"] for a in (frame, midway, checking)]
    assert versions == sorted(set(versions))
    # Stored whole: the draft is gone, one revision holds the questions as they were shown.
    assert "error" not in finished, finished
    assert "quizDraft" not in await state_of(scene, name)
    assert finished["response"]["revision"].endswith("/revisions/1")
    stored_quiz = read_quiz(await text_of(scene, finished["response"]))
    assert stored_quiz is not None and [q.text for q in stored_quiz] == [q["question"] for q in WRITTEN]
    assert list(stored_quiz[0].options) == first["options"]


async def test_the_parts_and_the_number_the_answer_names_first_complete_the_frame(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    body = quiz_answer(*WRITTEN[:3], requested=3)
    planned = body.replace('"questions"', '"parts": ["Flights", "2. Hotels", "Flights"], "questions"', 1)
    cut = planned.index('"questions"') + len('"questions": [')
    model.say(planned[:cut], planned[cut:], knows={q["question"]: q["options"][q["answer"]] for q in WRITTEN[:3]})
    model.hold("write:1")

    operation, name = await start("Three questions, please.")
    await model.at("write:1")
    frame = (await state_of(scene, name))["quizDraft"]
    model.release("write:1")
    assert "error" not in await done(scene.as_owner, operation)

    assert (frame["requestedCount"], frame["parts"]) == (3, ["Flights", "Hotels"])
    assert [q["state"] for q in frame["questions"]] == ["WRITING", "WAITING", "WAITING"]


async def test_a_question_the_owner_edits_is_never_written_over(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    model.write(*WRITTEN)
    # The check would throw the second and the third question out.
    model.differing = {HOTELS, CAP}
    model.rewrite({**question("Which hotels need an approval?"), "number": 1})
    model.hold("write:3")
    model.hold("check")

    operation, name = await start()
    await model.at("write:3")
    while_writing = await edit(scene, name, "q2")
    model.release("write:3")
    await model.at("check")
    while_checking = await edit(scene, name, "q3", text="My second question?")
    model.release("check")
    finished = await done(scene.as_owner, operation)

    assert while_writing.status_code == while_checking.status_code == 200, while_checking.text
    q2 = while_writing.json()["quizDraft"]["questions"][1]
    assert (q2["state"], q2["edited"], q2["text"]) == ("DONE", True, MINE["text"])
    assert q2["source"]["uri"].startswith("/doc/")
    # The owner's question is not even sent to the check.
    assert HOTELS not in [listed.text for listed in model.checked[0]]
    assert MINE["text"] not in [listed.text for listed in model.checked[0]]
    assert "error" not in finished, finished
    text = await text_of(scene, finished["response"])
    assert texts(text) == [QUESTION, MINE["text"], "My second question?", FLIGHT]
    assert model.rewrites == []


async def test_another_question_is_written_in_place_and_an_edited_one_needs_a_confirmation(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    model.write(*WRITTEN)
    model.rewrite({**question("Which class for the shortest flight?"), "number": 1})
    model.hold("write:3")
    model.hold("rewrite")

    operation, name = await start()
    await model.at("write:3")
    await edit(scene, name, "q1")
    refused = await again(scene, name, "q1")
    accepted = await again(scene, name, "q1", overwriteEdited=True, note="Easier,\nplease")
    unwritten = await again(scene, name, "q4")
    model.release("write:3")
    await model.at("rewrite")
    rewriting = (await state_of(scene, name))["quizDraft"]["questions"][0]
    model.release("rewrite")
    finished = await done(scene.as_owner, operation)

    assert refused.status_code == 400 and reason(refused) == "QUIZ_QUESTION_EDITED"
    assert accepted.status_code == 200 and accepted.json()["quizDraft"]["questions"][0]["rewriteRequested"] is True
    assert unwritten.status_code == 400
    # What it replaces stays in view until the new one passes.
    assert (rewriting["state"], rewriting["text"]) == ("WRITING", MINE["text"])
    assert "They want: Easier, please" in request_text(model.rewrites[0])
    assert texts(await text_of(scene, finished["response"])) == [
        "Which class for the shortest flight?", HOTELS, CAP, FLIGHT,
    ]


async def test_a_replacement_that_never_passes_leaves_the_question_as_it_was(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    model.write(*WRITTEN)
    model.hold("check")

    operation, name = await start()
    await model.at("check")
    assert (await again(scene, name, "q2")).status_code == 200
    model.release("check")
    finished = await done(scene.as_owner, operation)

    assert "error" not in finished, finished
    assert len(model.rewrites) == 2
    assert texts(await text_of(scene, finished["response"])) == [QUESTION, HOTELS, CAP, FLIGHT]


async def test_a_stopped_quiz_keeps_its_questions_and_goes_on_without_repeating_them(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    model.write(*WRITTEN)
    model.write(question(CAP), question(HOTELS), question(FLIGHT), question("A spare?"))
    model.hold("write:2")

    operation, name = await start()
    await model.at("write:2")
    stopped = await stop(scene, operation, name)
    edited = await edit(scene, name, "q2")
    free_text = await scene.as_owner.post(f"/api/v1/{name}:revise", json={"instructions": "Make it harder"})
    model.release("write:2")
    finished = await revise(scene, {"name": name}, "Write: empty")

    assert stopped["state"] == "FAILED"
    assert shape(stopped) == [
        ("q1", "CHECKING", QUESTION), ("q2", "CHECKING", HOTELS), ("q3", "WAITING", None), ("q4", "WAITING", None),
    ]
    assert edited.status_code == 200
    assert free_text.status_code == 400
    assert "error" not in finished, finished
    # Only the missing questions are asked for, beside the ones there are; what was written is checked now.
    asked = request_text(model.writing[1])
    assert f"- {QUESTION}" in asked and f"- {MINE['text']}" in asked and "Write 4 questions" in asked
    assert QUESTION in [listed.text for listed in model.checked[0]]
    assert texts(await text_of(scene, finished["response"])) == [QUESTION, MINE["text"], CAP, HOTELS]
    assert finished["response"]["revision"].endswith("/revisions/1")
    assert "quizDraft" not in await state_of(scene, name)


async def test_a_question_that_never_passes_does_not_cost_the_quiz_and_can_be_written_later(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    model.write(question(), question(HOTELS), question("Wrong key?"))
    model.differing = {"Wrong key?"}
    model.write(question(CAP), question(QUESTION))

    operation, name = await start("Questions: 3")
    finished = await done(scene.as_owner, operation)
    short = await state_of(scene, name)
    late = await edit(scene, name, "q3")
    completed_ = await revise(scene, {"name": name}, "Write: empty")

    assert texts(await text_of(scene, finished["response"])) == [QUESTION, HOTELS]
    assert short["state"] == "ACTIVE" and shape(short) == [("q3", "FAILED", None)]
    assert late.status_code == 400 and reason(late) == "QUIZ_DRAFT_CLOSED"
    assert "error" not in completed_, completed_
    assert texts(await text_of(scene, completed_["response"])) == [QUESTION, HOTELS, CAP]
    assert "quizDraft" not in await state_of(scene, name)


async def test_a_quiz_that_lacks_nothing_has_nothing_to_go_on_with(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    model.write(*WRITTEN)
    operation, name = await start()
    await done(scene.as_owner, operation)

    response = await scene.as_owner.post(f"/api/v1/{name}:revise", json={"instructions": "Write: empty"})

    assert response.status_code == 400, response.text
    assert (await state_of(scene, name))["state"] == "ACTIVE"


async def test_the_draft_is_its_owners_alone(
    scene: Scene, model: SteppedModel, start: Callable[..., Any]
) -> None:
    model.write(*WRITTEN)
    model.hold("write:2")

    operation, name = await start(space=scene.space_name)
    await model.at("write:2")
    shared = await scene.as_owner.patch(
        f"/api/v1/{name}?updateMask=audience", json={"audience": "SPACE"}
    )
    seen = (await scene.as_reader.get(f"/api/v1/{name}")).json()
    listed = (await scene.as_owner.get(scene.url)).json()["artifacts"][0]
    refusals = [
        await edit(scene, name, "q1", scene.as_reader),
        await again(scene, name, "q1", scene.as_reader),
        await edit(scene, name, "q1", scene.as_stranger),
        await again(scene, name, "q1", scene.as_outsider),
    ]
    await stop(scene, operation, name)

    assert shared.status_code == 200, shared.text
    # A member of its space sees that it is being written, never its questions or its key.
    assert seen["state"] == "GENERATING" and "quizDraft" not in seen
    assert "quizDraft" not in listed
    assert [r.status_code for r in refusals] == [403, 403, 404, 403]


async def test_an_edit_is_validated(scene: Scene, model: SteppedModel, start: Callable[..., Any]) -> None:
    model.write(*WRITTEN)
    model.hold("write:2")

    operation, name = await start()
    await model.at("write:2")
    responses = [
        await edit(scene, name, "q1", options=["One", "Two", "Three"]),
        await edit(scene, name, "q1", text="  "),
        await edit(scene, name, "q1", correctChoice="E"),
        await edit(scene, name, "q3"),
        await edit(scene, name, "q99"),
    ]
    untouched = shape(await state_of(scene, name))[0]
    await stop(scene, operation, name)

    assert [r.status_code for r in responses] == [400, 400, 400, 400, 404]
    assert untouched == ("q1", "CHECKING", QUESTION)
