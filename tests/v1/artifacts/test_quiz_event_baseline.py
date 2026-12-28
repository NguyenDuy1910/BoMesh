"""The event sequence of making a quiz, as clients read it before the live canvas existed.

A client that knows nothing of ``quizDraft`` keeps working only while these stay as they are: the frames of
WatchOperation (their names, payload keys and order) and the requests the model gets, in order. Nothing the
canvas adds may change an expected value here.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import pytest
import pytest_asyncio

from artifacts_support import Scene, done, parsing_runtime, stored
from bomesh.runtime import AppRuntime
from harness import Fakes, Sessions, World
from quiz_model import quiz_model
from test_artifacts_watch import HANDBOOK, HOTELS, QUESTION, final, question, recorded, sse, trail

pytestmark = pytest.mark.asyncio

CAP = "How much is a hotel night capped at?"


@pytest_asyncio.fixture
async def runtime(sessions: Sessions, fakes: Fakes) -> AsyncIterator[AppRuntime]:
    async with parsing_runtime(sessions, fakes) as runtime:
        yield runtime


async def test_a_quiz_with_a_rewritten_question_keeps_its_steps_and_model_requests(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    model = quiz_model(runtime, [question(), question("Wrong key?"), question(HOTELS, answer=1)])
    model.differing = {"Wrong key?"}
    model.rewrite(
        {**question(CAP, options=["100 dollars", "120 dollars", "150 dollars", "200 dollars"], answer=1), "number": 1}
    )
    events = recorded(monkeypatch)

    response = await scene.as_owner.post(
        scene.url,
        json={
            "kind": "QUIZ",
            "sourceItems": [scene.item(handbook)],
            "generationInstructions": "Questions: 3",
        },
    )
    operation = response.json()
    watched = sse(await scene.as_owner.get(f"/api/v1/{operation['name']}:watch"))
    finished = await done(scene.as_owner, operation)

    assert "error" not in finished, finished
    source = (scene.item(handbook),)
    assert trail(events) == [
        ("1", "READ", "Travel handbook.md", "RUNNING", None, source),
        ("1", "READ", "Travel handbook.md", "DONE", None, source),
        ("2", "WRITE", None, "RUNNING", None, ()),
        ("2", "WRITE", None, "RUNNING", (3, 3), ()),
        ("2", "WRITE", None, "DONE", (3, 3), ()),
        ("3", "CHECK", None, "RUNNING", None, ()),
        ("3", "CHECK", None, "RUNNING", (0, 3), ()),
        ("3", "CHECK", None, "RUNNING", (3, 3), ()),
        ("4", "WRITE", None, "RUNNING", None, ()),
        ("4", "WRITE", None, "DONE", None, ()),
        ("3", "CHECK", None, "RUNNING", (3, 4), ()),
        ("3", "CHECK", None, "RUNNING", (4, 4), ()),
        ("3", "CHECK", None, "DONE", (4, 4), ()),
        ("5", "SAVE", None, "RUNNING", None, ()),
        ("5", "SAVE", None, "DONE", None, ()),
    ]
    assert [record[1] for record in final(events)] == ["READ", "WRITE", "CHECK", "WRITE", "SAVE"]
    # One writing request, its check, one rewrite, its check: what the model is asked, in this order.
    kinds = [
        "check" if request in model.checks else "rewrite" if request in model.rewrites else "write"
        for request in model.requests
    ]
    assert kinds == ["write", "check", "rewrite", "check"]
    # The stream speaks only these frames, with only these keys, and ends with `operation.done`.
    assert {name for name, _ in watched} <= {"operation.step", "operation.progress", "operation.done"}
    allowed = {"name", "kind", "state", "subject", "count", "items", "startTime", "endTime"}
    steps: list[dict[str, Any]] = [data for name, data in watched if name == "operation.step"]
    assert steps and all(set(data) <= allowed for data in steps)
    assert [name for name, _ in watched].index("operation.done") == len(watched) - 1
    assert finished["response"]["revision"].endswith("/revisions/1")
    assert QUESTION in (await scene.as_owner.get(f"/api/v1/{finished['response']['revision']}")).json()["snapshot"]["text"]
