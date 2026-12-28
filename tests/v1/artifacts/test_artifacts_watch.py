"""WatchOperation: what a generation is doing, streamed as steps while it runs."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
import pytest_asyncio

from artifacts_support import Scene, done, index, parsing_runtime, state_of, stored
from bomesh.iam.authorizer import Principal
from bomesh.runtime import AppRuntime
from bomesh.services.kernel import operations as kernel
from bomesh.services.kernel.operations import (
    OPERATION_ACTIVITY,
    OperationEvent,
    Operations,
    OperationStep,
    StepCount,
)
from harness import ApiClient, Fakes, Sessions, World
from native_responses import ScriptedResponsesTransport
from quiz_model import QuizModel, quiz_answer, quiz_model
from report_model import report_model

pytestmark = pytest.mark.asyncio

CANCELLED, UNAVAILABLE = 1, 14
HANDBOOK = (
    "# Travel handbook\n\n"
    "## Flights\n\n"
    "Staff book economy class for every flight shorter than eight hours.\n\n"
    "## Hotels\n\n"
    "Hotel nights are capped at 120 dollars in every city; the manager approves exceptions.\n"
)
MINUTES = "# Board minutes\n\nThe board approved the confidential merger with Northwind.\n"
QUESTION, HOTELS = "Which class do staff book for short flights?", "Who approves hotel exceptions?"
TEXTBOOK = (
    "# Giáo trình Cơ sở dữ liệu\n\n"
    "Tác giả: Nguyễn Văn An. Nhà xuất bản Giáo dục Việt Nam.\n\n"
    "## Phụ thuộc hàm\n\n"
    "Phụ thuộc hàm là ràng buộc giữa hai tập thuộc tính của một quan hệ.\n\n"
    "## Dạng chuẩn\n\n"
    "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu vào khóa.\n"
)
OUTLINE: dict[str, Any] = {
    "type": "course",
    "language": "vi",
    "title": "Chuẩn hóa cơ sở dữ liệu quan hệ.",
    "chapters": [
        {"title": "Mở đầu", "role": "introduction"},
        {
            "title": "Chương 1: Cơ sở lý thuyết",
            "role": "body",
            "sections": [{"title": "Phụ thuộc hàm", "keywords": ["ràng buộc"]}],
        },
        {"title": "Thực nghiệm", "role": "body", "sections": [{"title": "Kết quả đo", "own_data": True}]},
        {"title": "Kết luận", "role": "conclusion"},
    ],
}
BLOCKS = {
    "Phụ thuộc hàm": [{"type": "paragraph", "text": "Phụ thuộc hàm là ràng buộc.", "cites": "ràng buộc"}],
    "Kết quả đo": [{"type": "paragraph", "text": "Mục này trình bày kết quả đo."}],
}


@pytest_asyncio.fixture
async def runtime(sessions: Sessions, fakes: Fakes) -> AsyncIterator[AppRuntime]:
    async with parsing_runtime(sessions, fakes) as runtime:
        yield runtime


# -- Helpers --------------------------------------------------------------------------------------


def question(text: str = QUESTION, *, passage: int | None = 1, answer: int = 0, **fields: Any) -> dict[str, Any]:
    return {
        "topic": "Flights",
        "question": text,
        "options": ["Economy", "Business", "First", "Premium economy"],
        "answer": answer,
        "explanation": "The handbook says so.",
        "passage": passage,
        **fields,
    }


def sse(response: Any) -> list[tuple[str, dict[str, Any]]]:
    """``(event, data)`` of every frame; ``id`` must count up from 1 on the connection."""
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    events: list[tuple[str, dict[str, Any]]] = []
    for frame in response.text.split("\n\n"):
        if not frame.strip() or frame.startswith(":"):
            continue
        fields = dict(line.split(": ", 1) for line in frame.splitlines())
        assert fields["id"] == str(len(events) + 1)
        events.append((fields["event"], json.loads(fields["data"])))
    return events


def recorded(monkeypatch: pytest.MonkeyPatch) -> list[OperationEvent]:
    """Every event the activity log publishes, in order (whether or not anyone watches)."""
    events: list[OperationEvent] = []
    publish = kernel._ActivityLog.publish

    def recording(self: Any, event: OperationEvent) -> None:
        events.append(event)
        publish(self, event)

    monkeypatch.setattr(kernel._ActivityLog, "publish", recording)
    return events


Trail = tuple[str, str, str | None, str, tuple[int, int] | None, tuple[str, ...]]


def trail(events: list[OperationEvent]) -> list[Trail]:
    """The step events as ``(id, kind, subject, state, (done, total), items)``."""
    return [
        (
            s.id,
            s.kind,
            s.subject,
            s.state,
            (s.count.done, s.count.total) if s.count is not None else None,
            s.items,
        )
        for event in events
        if (s := event.step) is not None
    ]


def final(events: list[OperationEvent]) -> list[Trail]:
    """The last record of each step, in first-appearance order."""
    last: dict[str, Trail] = {}
    for record in trail(events):
        last[record[0]] = record
    return list(last.values())


async def operation_row(sessions: Sessions, scene: Scene, **fields: Any) -> UUID:
    async with sessions.begin() as session:
        operation = await Operations(session).create(
            Principal(scene.owner.id),
            **{"verb": "exportAuditEvents", "target": "auditEvents", "workspace_id": None, **fields},
        )
        return operation.id


def step(number: int, kind: str, state: str = "RUNNING", **fields: Any) -> OperationStep:
    return OperationStep(id=str(number), kind=kind, state=state, start_time=datetime.now(UTC), **fields)  # type: ignore[arg-type]


async def start(scene: Scene, body: dict[str, Any]) -> dict[str, Any]:
    response = await scene.as_owner.post(scene.url, json=body)
    assert response.status_code == 200, response.text
    return response.json()


# -- The route ------------------------------------------------------------------------------------


async def test_watch_is_own_only(scene: Scene, sessions: Sessions, client: ApiClient) -> None:
    operation = await operation_row(sessions, scene)

    assert (await scene.as_reader.get(f"/api/v1/operations/{operation}:watch")).status_code == 403
    assert (await scene.as_owner.get(f"/api/v1/operations/{uuid4()}:watch")).status_code == 404
    assert (await client.get(f"/api/v1/operations/{operation}:watch")).status_code == 401


async def test_watch_replays_the_steps_so_far_then_streams_live_events_then_done(
    scene: Scene, sessions: Sessions
) -> None:
    operation = await operation_row(sessions, scene)
    OPERATION_ACTIVITY.open(operation)
    read = step(1, "READ", "DONE", subject="Handbook", items=(scene.item(scene.policy),), end_time=datetime.now(UTC))
    Operations.step(operation, read)
    Operations.step(operation, step(2, "WRITE", count=StepCount(1, 3)))

    async def job() -> None:
        await asyncio.sleep(0.1)
        Operations.step(operation, step(2, "WRITE", count=StepCount(3, 3)))
        async with sessions.begin() as session:
            await Operations(session).progress(operation, 60)
        await asyncio.sleep(0.05)
        Operations.step(operation, step(3, "SAVE"))
        async with sessions.begin() as session:
            await Operations(session).complete(
                operation, result_expires_at=datetime.now(UTC) + timedelta(hours=1)
            )

    work = asyncio.create_task(job())
    response = await scene.as_owner.get(f"/api/v1/operations/{operation}:watch")
    await work

    events = sse(response)
    assert response.headers["cache-control"] == "no-cache"
    names = [name for name, _ in events]
    assert names == [
        "operation.step",  # replay: 1 READ DONE
        "operation.step",  # replay: 2 WRITE 1/3
        "operation.step",  # live: 2 WRITE 3/3
        "operation.progress",
        "operation.step",  # 3 SAVE
        "operation.step",  # the operation completed: 2 DONE
        "operation.step",  # 3 DONE
        "operation.done",
    ]
    first = events[0][1]
    assert first == {
        "name": f"operations/{operation}/steps/1",
        "kind": "READ",
        "state": "DONE",
        "subject": "Handbook",
        "items": [scene.item(scene.policy)],
        "startTime": first["startTime"],
        "endTime": first["endTime"],
    }
    assert first["startTime"].endswith("Z") and "id" not in first
    assert events[1][1]["count"] == {"done": 1, "total": 3} and "endTime" not in events[1][1]
    assert events[2][1]["count"] == {"done": 3, "total": 3}
    assert events[3][1] == {"progressPercent": 60}
    assert (events[4][1]["name"], events[4][1]["kind"], events[4][1]["state"]) == (
        f"operations/{operation}/steps/3", "SAVE", "RUNNING",
    )
    assert [(e["name"][-1], e["state"]) for _, e in events[5:7]] == [("2", "DONE"), ("3", "DONE")]
    finished = events[7][1]
    assert finished["name"] == f"operations/{operation}" and finished["done"] is True
    assert finished["metadata"]["progressPercent"] == 100
    assert finished["response"]["downloadUri"].startswith("https://storage.test/")


async def test_a_finished_operation_sends_only_done(scene: Scene, sessions: Sessions) -> None:
    operation = await operation_row(sessions, scene)
    async with sessions.begin() as session:
        await Operations(session).complete(operation, result_expires_at=datetime.now(UTC) + timedelta(hours=1))

    events = sse(await scene.as_owner.get(f"/api/v1/operations/{operation}:watch"))

    assert [name for name, _ in events] == ["operation.done"]
    assert events[0][1]["done"] is True


async def test_a_generation_whose_worker_is_gone_is_settled_unavailable_then_done(
    scene: Scene, sessions: Sessions
) -> None:
    # Unfinished, a verb whose work runs in this process, and no activity log: the API restarted.
    operation = await operation_row(
        sessions,
        scene,
        verb="createArtifact",
        target=f"workspaces/{scene.workspace.id}/artifacts/{uuid4()}",
        workspace_id=scene.workspace.id,
    )

    events = sse(await scene.as_owner.get(f"/api/v1/operations/{operation}:watch"))

    assert [name for name, _ in events] == ["operation.done"]
    error = events[0][1]["error"]
    assert error["code"] == UNAVAILABLE and "restart" in error["message"]
    assert (await scene.as_owner.get(f"/api/v1/operations/{operation}")).json()["done"] is True


# -- What the writers emit ------------------------------------------------------------------------


async def test_a_quiz_from_documents_reads_each_source_writes_counting_questions_checks_and_saves(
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
    model.say(text[:first], text[first:second], text[second:], knows={QUESTION: "Economy", HOTELS: "Business"})
    runtime._agent_transport = model  # type: ignore[assignment]
    events = recorded(monkeypatch)

    operation = await start(
        scene,
        {
            "kind": "QUIZ",
            "sourceItems": [scene.item(handbook), scene.item(minutes)],
            "generationInstructions": "Questions: 2\nDifficulty: balanced",
        },
    )
    watched = sse(await scene.as_owner.get(f"/api/v1/{operation['name']}:watch"))
    finished = await done(scene.as_owner, operation)

    assert "error" not in finished, finished
    hb, bm = scene.item(handbook), scene.item(minutes)
    assert trail(events) == [
        ("1", "READ", "Travel handbook.md", "RUNNING", None, (hb,)),
        ("1", "READ", "Travel handbook.md", "DONE", None, (hb,)),
        ("2", "READ", "Board minutes.md", "RUNNING", None, (bm,)),
        ("2", "READ", "Board minutes.md", "DONE", None, (bm,)),
        ("3", "WRITE", None, "RUNNING", None, ()),
        ("3", "WRITE", None, "RUNNING", (1, 2), ()),  # from the streamed text
        ("3", "WRITE", None, "RUNNING", (2, 2), ()),
        ("3", "WRITE", None, "DONE", (2, 2), ()),
        ("4", "CHECK", None, "RUNNING", None, ()),
        ("4", "CHECK", None, "RUNNING", (0, 2), ()),
        ("4", "CHECK", None, "RUNNING", (2, 2), ()),
        ("4", "CHECK", None, "DONE", (2, 2), ()),
        ("5", "SAVE", None, "RUNNING", None, ()),
        ("5", "SAVE", None, "DONE", None, ()),  # the operation's commit ends the save
    ]
    assert events[-1].type == "done"
    # The stream shows the same work and ends with the finished operation.
    assert watched[-1][0] == "operation.done" and watched[-1][1]["done"] is True
    assert [e["kind"] for name, e in watched if name == "operation.step"][:1] == ["READ"]
    last = {e["name"]: e for name, e in watched if name == "operation.step"}
    assert [(e["kind"], e["state"]) for e in last.values()] == [
        ("READ", "DONE"), ("READ", "DONE"), ("WRITE", "DONE"), ("CHECK", "DONE"), ("SAVE", "DONE"),
    ]


async def test_a_topic_quiz_searches_the_library_and_the_search_lists_the_documents_adopted(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, monkeypatch: pytest.MonkeyPatch
) -> None:
    await index(runtime, sessions, scene.secret, ["The board approved the travel merger with Northwind."])
    merger = question("Which merger did the board approve?", options=["Northwind", "Contoso", "Fabrikam", "Litware"])
    partner = question("Who is the board's merger partner?", options=["Northwind", "Contoso", "Fabrikam", "Litware"])
    quiz_model(runtime, [merger, partner])
    events = recorded(monkeypatch)

    operation = await start(scene, {"kind": "QUIZ", "generationInstructions": "Focus: travel merger"})
    finished = await done(scene.as_owner, operation)

    assert "error" not in finished, finished
    assert finished["response"]["sourceItems"] == [scene.item(scene.secret)]
    assert final(events) == [
        # The search's items are the library documents adopted at the end.
        ("1", "SEARCH", "travel merger", "DONE", None, (scene.item(scene.secret),)),
        ("2", "WRITE", None, "DONE", None, ()),  # no number asked: no count
        ("3", "CHECK", None, "DONE", (2, 2), ()),
        ("4", "SAVE", None, "DONE", None, ()),
    ]


async def test_a_model_that_breaks_fails_the_running_step_before_the_operation(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)

    class Breaking(ScriptedResponsesTransport):
        async def stream_response(self, **kwargs: Any) -> Any:
            raise RuntimeError("connection reset")

    runtime._agent_transport = Breaking([])  # type: ignore[assignment]
    events = recorded(monkeypatch)

    operation = await start(scene, {"kind": "QUIZ", "sourceItems": [scene.item(handbook)]})
    finished = await done(scene.as_owner, operation)

    assert finished["error"]["code"] == UNAVAILABLE
    assert final(events) == [
        ("1", "READ", "Travel handbook.md", "DONE", None, (scene.item(handbook),)),
        ("2", "WRITE", None, "FAILED", None, ()),
    ]
    failed = next(i for i, e in enumerate(events) if e.step is not None and e.step.state == "FAILED")
    assert events[-1].type == "done" and failed < len(events) - 1


async def test_cancel_fails_the_running_step_and_the_stream_ends_with_the_cancelled_operation(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    started = asyncio.Event()

    class Hanging(ScriptedResponsesTransport):
        async def stream_response(self, **kwargs: Any) -> Any:
            started.set()
            await asyncio.Event().wait()

    runtime._agent_transport = Hanging([])  # type: ignore[assignment]
    operation = await start(scene, {"kind": "QUIZ", "sourceItems": [scene.item(handbook)]})
    watching = asyncio.create_task(scene.as_owner.get(f"/api/v1/{operation['name']}:watch"))
    await asyncio.wait_for(started.wait(), timeout=30)

    cancelled = await scene.as_owner.post(f"/api/v1/{operation['name']}:cancel", json={})

    assert cancelled.status_code == 200, cancelled.text
    events = sse(await asyncio.wait_for(watching, timeout=30))
    steps = [(e["kind"], e["state"]) for name, e in events if name == "operation.step"]
    assert steps[-1] == ("WRITE", "FAILED") and ("READ", "DONE") in steps
    assert events[-1][0] == "operation.done" and events[-1][1]["error"]["code"] == CANCELLED
    for _ in range(200):
        if (await state_of(scene, operation["metadata"]["artifact"]))["state"] != "GENERATING":
            break
        await asyncio.sleep(0.01)


async def test_a_report_reads_outlines_writes_each_chapter_the_frame_and_the_references_then_saves(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = report_model(runtime, OUTLINE)
    model.blocks.update(BLOCKS)
    events = recorded(monkeypatch)

    operation = await start(
        scene,
        {
            "kind": "DRAFT",
            "displayName": "Chuẩn hóa cơ sở dữ liệu",
            "sourceItems": [scene.item(textbook)],
            "generationInstructions": "Report: thesis\nViết về phụ thuộc hàm.",
        },
    )
    finished = await done(scene.as_owner, operation)

    assert "error" not in finished, finished
    assert final(events) == [
        ("1", "READ", "Giáo trình Cơ sở dữ liệu.md", "DONE", None, (scene.item(textbook),)),
        ("2", "OUTLINE", None, "DONE", None, ()),
        ("3", "WRITE", "Cơ sở lý thuyết", "DONE", None, ()),
        ("4", "WRITE", "Thực nghiệm", "DONE", None, ()),
        ("5", "WRITE", "Mở đầu, Kết luận, Tóm tắt", "DONE", None, ()),
        ("6", "WRITE", "Tài liệu tham khảo", "DONE", None, ()),
        ("7", "SAVE", None, "DONE", None, ()),
    ]
    # Each step ran in its turn: begun after the one before it ended.
    order = [(s.id, s.state) for e in events if (s := e.step) is not None]
    assert order.index(("2", "RUNNING")) > order.index(("1", "DONE"))
    assert order.index(("3", "RUNNING")) > order.index(("2", "DONE"))
    assert order.index(("4", "RUNNING")) > order.index(("3", "DONE"))


async def test_a_chapter_the_model_fails_to_write_is_a_failed_step_of_a_finished_report(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = report_model(runtime, OUTLINE)
    model.blocks.update(BLOCKS)
    model.refused = {"Kết quả đo"}
    events = recorded(monkeypatch)

    operation = await start(
        scene,
        {"kind": "DRAFT", "sourceItems": [scene.item(textbook)], "generationInstructions": "Report: thesis"},
    )
    finished = await done(scene.as_owner, operation)

    assert "error" not in finished, finished
    assert [(record[1], record[2], record[3]) for record in final(events)] == [
        ("READ", "Giáo trình Cơ sở dữ liệu.md", "DONE"),
        ("OUTLINE", None, "DONE"),
        ("WRITE", "Cơ sở lý thuyết", "DONE"),
        ("WRITE", "Thực nghiệm", "FAILED"),
        ("WRITE", "Mở đầu, Kết luận, Tóm tắt", "DONE"),
        ("WRITE", "Tài liệu tham khảo", "DONE"),
        ("SAVE", None, "DONE"),
    ]
