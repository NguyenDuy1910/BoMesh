"""Context management elides old images and large outputs before it evicts anything."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

_TESTS_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_TESTS_ROOT.parent / "backend"))

from bomesh.agent import (
    ContextManager,
    ConversationState,
    ResolvedStepSettings,
    SessionConfiguration,
    StepContext,
)
from bomesh.agent.protocol import (
    FunctionCallItem,
    FunctionCallOutputItem,
    InputImage,
    InputText,
    Item,
    MessageItem,
)

BUDGET = 10_000


def _call(call_id: str, name: str, arguments: dict[str, object], output: str) -> tuple[Item, Item]:
    return (
        FunctionCallItem(id=f"fc_{call_id}", call_id=call_id, name=name, arguments=json.dumps(arguments)),
        FunctionCallOutputItem(call_id=call_id, output=output),
    )


def _step() -> StepContext:
    settings = ResolvedStepSettings(model="m", temperature=None, max_output_tokens=None, parallel_tool_calls=True)
    return StepContext(turn_id="turn", step_index=1, settings=settings, sandbox_guidance=None, resources=(), tool_names=())


def _conversation() -> ConversationState:
    conversation = ConversationState()
    conversation.initialize((MessageItem(role="user", content=(InputText(text="Build the report"),)),))
    return conversation


def _read(call_id: str, resource_id: str, output: str) -> tuple[Item, Item]:
    return _call(call_id, "read_resource", {"resource_id": resource_id, "offset": None, "limit": None, "pages": None}, output)


def _shell(call_id: str, output: str) -> tuple[Item, Item]:
    return _call(call_id, "run_shell", {"commands": ["python build.py"], "timeout_seconds": None}, output)


@pytest.mark.asyncio
async def test_old_images_and_large_outputs_are_elided_keeping_recent_results_and_skill_bodies() -> None:
    manager = ContextManager(configuration=SessionConfiguration(max_tool_context_characters=BUDGET))
    conversation = _conversation()
    skill_body = "# xlsx skill\n" + "Use openpyxl.\n" * 220
    long_shell = json.dumps({
        "results": [{"exit_code": 0, "timed_out": False, "stdout": "row\n" * 700, "stderr": "",
                     "stdout_full": "~/work/.tool-output/call_2.stdout", "stdout_omitted_lines": 900}],
        "changed_files": [],
    })
    page = MessageItem(role="user", content=(InputImage(image_url="data:image/png;base64,AAAA"),))
    recent = [f"recent output {index}\n" + "x" * 1_500 for index in range(3)]
    conversation.record((
        *_read("call_1", "/skills/xlsx/SKILL.md", skill_body),
        *_shell("call_2", long_shell),
        *_read("call_3", "~/work/report.pdf", "Page 1 of ~/work/report.pdf"),
        page,
        *_shell("call_4", recent[0]),
        *_shell("call_5", recent[1]),
        *_shell("call_6", recent[2]),
    ))

    first = manager.build_model_input(conversation, _step(), tools=()).input_items
    second = manager.build_model_input(conversation, _step(), tools=()).input_items

    outputs = {item.call_id: item.output for item in first if isinstance(item, FunctionCallOutputItem)}
    assert outputs["call_1"] == skill_body
    assert outputs["call_2"] == (
        f"[output elided: {long_shell[:160]} … full output: ~/work/.tool-output/call_2.stdout]"
    )
    assert [outputs[f"call_{index}"] for index in (4, 5, 6)] == recent
    elided_page = next(item for item in first if isinstance(item, MessageItem) and item.role == "user" and item is not first[0])
    assert elided_page.content == (InputText(text="[image elided: ~/work/report.pdf]"),)
    # Nothing was evicted, and the elisions stick: the next step sends the same prefix.
    assert len(first) == len(conversation.items)
    assert second == first
    assert set(conversation.elided) == {4, 7}  # absolute indexes in the conversation


@pytest.mark.asyncio
async def test_a_context_within_budget_is_sent_verbatim() -> None:
    manager = ContextManager(configuration=SessionConfiguration(max_tool_context_characters=BUDGET))
    conversation = _conversation()
    image = MessageItem(role="user", content=(InputImage(image_url="data:image/png;base64," + "A" * 50_000),))
    conversation.record((*_read("call_1", "~/work/chart.png", "chart.png 800x600"), image))

    items = manager.build_model_input(conversation, _step(), tools=()).input_items

    # An image counts by its pixels (a fixed cost), not by its data URL.
    assert items == conversation.items
    assert conversation.elided == {}


@pytest.mark.asyncio
async def test_whole_interactions_are_evicted_only_after_elision() -> None:
    manager = ContextManager(configuration=SessionConfiguration(max_tool_context_characters=BUDGET))
    conversation = _conversation()
    skills = [_read(f"call_{index}", f"/skills/s{index}/SKILL.md", "body\n" * 900) for index in range(1, 4)]
    conversation.record((*skills[0], *skills[1], *skills[2], *_shell("call_9", "latest")))

    items = manager.build_model_input(conversation, _step(), tools=()).input_items

    kept = [item.call_id for item in items if isinstance(item, FunctionCallOutputItem)]
    # Skill bodies are never elided, so the oldest interaction goes as a whole.
    assert kept == ["call_2", "call_3", "call_9"]
    assert conversation.elided == {}
