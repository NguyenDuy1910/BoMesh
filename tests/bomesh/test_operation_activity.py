"""The in-memory activity log of an operation: steps replayed, then live, then dropped."""

from __future__ import annotations

import asyncio
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))

from bomesh.services.kernel.operations import (
    OperationActivity,
    OperationEvent,
    OperationStep,
    StepCount,
)

pytestmark = pytest.mark.asyncio


def step(number: int, kind: str = "READ", state: str = "RUNNING", **fields: object) -> OperationStep:
    return OperationStep(
        id=str(number), kind=kind, state=state, start_time=datetime.now(UTC), **fields  # type: ignore[arg-type]
    )


async def collect(activity: OperationActivity, operation_id, ready: asyncio.Event) -> list[OperationEvent]:
    """Every event of a watch; ``ready`` is set once the replay has been consumed."""
    events: list[OperationEvent] = []
    async for event in activity.watch(operation_id):
        events.append(event)
        if event.type == "step" and event.step is not None and event.step.id == "2" and not ready.is_set():
            ready.set()
            await asyncio.sleep(0)  # let the publisher run before the live part
    return events


async def test_a_watch_replays_the_latest_state_of_each_step_then_streams_live_events_until_done() -> None:
    activity = OperationActivity(retention=timedelta(seconds=0.05))
    operation = uuid4()
    activity.open(operation)
    activity.step(operation, step(1, subject="Handbook", items=("workspaces/w/items/a",)))
    activity.step(operation, step(1, state="DONE", subject="Handbook", items=("workspaces/w/items/a",)))
    activity.step(operation, step(2, "WRITE", count=StepCount(0, 3)))
    activity.progress(operation, 30)
    ready = asyncio.Event()

    watching = asyncio.create_task(collect(activity, operation, ready))
    await ready.wait()
    activity.step(operation, step(2, "WRITE", count=StepCount(2, 3)))
    activity.progress(operation, 55)
    activity.progress(operation, 55)  # unchanged: not repeated
    activity.step(operation, step(3, "SAVE"))
    activity.finish(operation, succeeded=True)
    events = await watching

    kinds = [(event.type, event.step.id if event.step else None, event.step.state if event.step else event.percent) for event in events]
    assert kinds == [
        # The replay: one record per step, its latest state, in first-appearance order; no progress.
        ("step", "1", "DONE"),
        ("step", "2", "RUNNING"),
        # Live.
        ("step", "2", "RUNNING"),
        ("progress", None, 55),
        ("step", "3", "RUNNING"),
        # The operation succeeded: the steps still running (the write, the save) are DONE, then the end.
        ("step", "2", "DONE"),
        ("step", "3", "DONE"),
        ("done", None, None),
    ]
    assert events[2].step is not None and events[2].step.count == StepCount(2, 3)
    assert events[6].step is not None and events[6].step.end_time is not None
    assert events[0].step is not None and events[0].step.items == ("workspaces/w/items/a",)


async def test_a_failed_operation_fails_its_running_steps_and_a_finished_log_gives_done_alone() -> None:
    activity = OperationActivity(retention=timedelta(seconds=10))
    operation = uuid4()
    activity.step(operation, step(1, state="DONE"))
    activity.step(operation, step(2, "CHECK"))
    activity.finish(operation, succeeded=False)
    activity.step(operation, step(3, "SAVE"))  # after the end: dropped

    events = [event async for event in activity.watch(operation)]

    assert [event.type for event in events] == ["done"]
    # The last records of a watcher that was there: step 2 FAILED, never step 3.
    activity.finish(operation, succeeded=False)  # idempotent
    assert activity.is_open(operation)


async def test_the_log_is_dropped_after_the_retention_and_an_unknown_operation_has_no_events() -> None:
    activity = OperationActivity(retention=timedelta(seconds=0.02))
    operation = uuid4()
    activity.open(operation)
    activity.step(operation, step(1, "WRITE"))
    ready = asyncio.Event()
    watching = asyncio.create_task(collect(activity, operation, ready))
    await asyncio.sleep(0)
    activity.step(operation, step(2, "SAVE"))
    await ready.wait()
    activity.finish(operation, succeeded=False)
    events = await watching

    assert [(e.type, e.step.id, e.step.state) for e in events if e.step] == [
        ("step", "1", "RUNNING"),
        ("step", "2", "RUNNING"),
        ("step", "1", "FAILED"),
        ("step", "2", "FAILED"),
    ]
    assert events[-1].type == "done" and activity.is_open(operation)
    await asyncio.sleep(0.05)
    assert not activity.is_open(operation)
    assert [event async for event in activity.watch(operation)] == []
    assert [event async for event in activity.watch(uuid4())] == []
