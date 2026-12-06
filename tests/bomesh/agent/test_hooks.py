"""Pre-present checks and pre-finish hooks: generic nudges, capped per turn."""

from __future__ import annotations

import io
import json
import sys
import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

_TESTS_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_TESTS_ROOT))
sys.path.insert(0, str(_TESTS_ROOT.parent / "backend"))

from native_responses import (
    ScriptedResponsesTransport,
    completed,
    created,
    function_call,
    message,
)

from bomesh.agent import (
    ContextManager,
    ResolvedStepSettings,
    SandboxArtifact,
    Session,
    SessionConfiguration,
    SessionServices,
    ShellCommandResult,
    ShellRun,
    TextInput,
    TurnContext,
    TurnEnvironmentSnapshot,
    UserTurn,
)
from bomesh.agent.hooks import (
    MAX_NUDGES_PER_TURN,
    HookContext,
    InternalIdCheck,
    OpensCheck,
    OutputsNotPresented,
    UnverifiedOutputs,
    VerifiedBeforePresent,
)
from bomesh.agent.models import AgentContext, ToolResult
from bomesh.agent.sources import internal_ids
from bomesh.agent.tools import Tool, ToolInvocation, ToolRegistry, ToolSpec
from bomesh.agent.tools.export_sandbox_file import ExportSandboxFile
from bomesh.agent.tools.run_shell import RunShell
from bomesh.agent.turn import run_turn
from bomesh.services import ArtifactValidationError

ITEM_PATH = "workspaces/8c1f2d3e-0000-4000-8000-00000000000a/items/"


class FakeSandbox:
    """A request workspace: scripted shell runs, in-memory files, recorded exports."""

    guidance = "Commands run in /home/sandbox/work."

    def __init__(self, *, runs: list[ShellRun] | None = None, files: dict[str, bytes] | None = None) -> None:
        self.bound = True
        self.runs = list(runs or [])
        self.files = dict(files or {})
        self.commands: list[tuple[str, ...]] = []
        self.exports: list[str] = []
        self.artifacts: tuple[SandboxArtifact, ...] = ()

    async def run_commands(self, commands: tuple[str, ...], *, timeout_seconds: int | None) -> ShellRun:
        self.commands.append(commands)
        return self.runs.pop(0)

    async def read_file(self, path: str, *, max_bytes: int) -> bytes:
        key = path.removeprefix("~/")
        if key not in self.files:
            raise ArtifactValidationError(f"{path} does not exist")
        return self.files[key]

    async def write_file(self, path: str, content: bytes) -> str:
        self.files[path.removeprefix("~/")] = content
        return path

    async def promote_file(self, file_name: str, *, summary: str, source_ids: tuple[str, ...]) -> SandboxArtifact:
        self.exports.append(file_name)
        artifact = SandboxArtifact(
            id=f"00000000-0000-0000-0000-{len(self.exports):012d}", title=file_name,
            name=file_name.rsplit("/", 1)[-1], mime_type="text/plain", revision=1,
            size_bytes=3, updated_at=None,
        )
        self.artifacts = (*self.artifacts, artifact)
        return artifact


def _ok(command: str = "python build.py", *, changed: tuple[str, ...] = ()) -> ShellRun:
    return ShellRun(results=(ShellCommandResult(command=command, stdout="", stderr="", exit_code=0),), changed_files=changed)


def _call(index: int, name: str, arguments: dict[str, Any]) -> list[Any]:
    return [
        *created(f"resp_{index}"),
        *function_call(item_id=f"fc_{index}", output_index=0, call_id=f"call_{index}", name=name, argument_deltas=[json.dumps(arguments)]),
        *completed(f"resp_{index}"),
    ]


def _answer(index: int, text: str = "Done.") -> list[Any]:
    return [
        *created(f"resp_{index}"),
        *message(item_id=f"msg_{index}", output_index=0, deltas=[text], phase="final_answer"),
        *completed(f"resp_{index}"),
    ]


def _shell(*commands: str) -> dict[str, Any]:
    return {"commands": list(commands), "timeout_seconds": None}


def _session(transport: ScriptedResponsesTransport, sandbox: FakeSandbox, *, tools: tuple[Any, ...], hooks: tuple[Any, ...]) -> Session:
    registry = ToolRegistry()
    for tool in tools:
        registry.register(tool)
    configuration = SessionConfiguration(max_model_turns=8, max_tool_rounds=6)
    return Session(
        configuration,
        SessionServices(model=transport, tool_registry=registry, sandbox_runtime=sandbox, hooks=hooks),
        ContextManager(configuration=configuration),
    )


def _turn() -> TurnContext:
    settings = ResolvedStepSettings(model=None, temperature=None, max_output_tokens=None, parallel_tool_calls=True)
    return TurnContext(
        user_turn=UserTurn(inputs=(TextInput(text="Build the report"),)),
        environment=TurnEnvironmentSnapshot(agent_context=AgentContext(user_id="user", tenant_id="tenant")),
        initial_settings=settings,
        current_settings=settings,
    )


def _developer_notes(request: dict[str, Any]) -> list[str]:
    return [item["content"] for item in request["input"] if item.get("role") == "developer"]


def _outputs(request: dict[str, Any]) -> list[str]:
    return [item["output"] for item in request["input"] if item.get("type") == "function_call_output"]


@pytest.mark.asyncio
async def test_a_final_answer_with_unpresented_outputs_is_sent_back_once_then_presented() -> None:
    transport = ScriptedResponsesTransport([
        _call(1, "run_shell", _shell("python build.py")),
        _answer(2, "The report is ready."),
        _call(3, "export_sandbox_file", {"file_name": "~/outputs/report.xlsx"}),
        _answer(4, "Here is the report."),
    ])
    sandbox = FakeSandbox(runs=[_ok(changed=("outputs/report.xlsx",))])
    session = _session(
        transport, sandbox,
        tools=(RunShell(max_timeout_seconds=60, max_result_characters=12_000), ExportSandboxFile(checks=())),
        hooks=(OutputsNotPresented(),),
    )
    turn = _turn()

    events = [event async for event in run_turn(session, turn)]

    assert len(transport.requests) == 4
    assert _developer_notes(transport.requests[2]) == [
        (
            "These files were written under ~/outputs/ in this turn but not presented: "
            "~/outputs/report.xlsx. Export each finished deliverable with export_sandbox_file "
            "(delete drafts you do not want to deliver), then answer."
        )
    ]
    assert sandbox.exports == ["~/outputs/report.xlsx"]
    assert turn.nudges == 1
    assert events[-1].type == "response.completed"
    assert events[-1].response.final_answer_text == "Here is the report."


class Insistent:
    name = "insistent"

    def __init__(self) -> None:
        self.calls = 0

    async def before_finish(self, ctx: HookContext) -> str | None:
        self.calls += 1
        return "Keep going."


@pytest.mark.asyncio
async def test_a_turn_gets_at_most_two_corrective_messages_then_ends() -> None:
    transport = ScriptedResponsesTransport([_answer(1), _answer(2), _answer(3), _answer(4)])
    hook = Insistent()
    session = _session(transport, FakeSandbox(), tools=(), hooks=(hook,))
    turn = _turn()

    events = [event async for event in run_turn(session, turn)]

    assert MAX_NUDGES_PER_TURN == 2
    assert len(transport.requests) == 3
    assert _developer_notes(transport.requests[2]) == ["Keep going.", "Keep going."]
    assert turn.nudges == 2
    assert hook.calls == 2  # never asked once the nudges are spent
    assert events[-1].type == "response.completed"


@pytest.mark.asyncio
async def test_a_failing_present_check_refuses_once_then_exports_with_a_warning() -> None:
    transport = ScriptedResponsesTransport([
        _call(1, "run_shell", _shell("python build.py")),
        _call(2, "export_sandbox_file", {"file_name": "~/outputs/notes.md"}),
        _call(3, "export_sandbox_file", {"file_name": "~/outputs/notes.md"}),
        _answer(4),
    ])
    sandbox = FakeSandbox(runs=[_ok(changed=("outputs/notes.md",))], files={"outputs/notes.md": b"Leave is 20 days [ref_3]."})
    session = _session(
        transport, sandbox,
        tools=(RunShell(max_timeout_seconds=60, max_result_characters=12_000), ExportSandboxFile(checks=(InternalIdCheck(),))),
        hooks=(),
    )
    turn = _turn()

    _ = [event async for event in run_turn(session, turn)]

    refused, exported = _outputs(transport.requests[3])[1:]
    assert refused.startswith("Tool error: Not exported yet. ~/outputs/notes.md contains internal identifiers (ref_3)")
    assert exported.startswith("Saved notes.md as a conversation artifact")
    assert "\nWarning: ~/outputs/notes.md contains internal identifiers (ref_3)" in exported
    assert sandbox.exports == ["~/outputs/notes.md"]
    assert turn.nudges == 1


class LookAtPage(Tool):
    """Stands in for ``read_resource`` on a rendered page (its recording is tested with the resource tools)."""

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="look",
            description="Read a rendered page.",
            input_schema={"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"], "additionalProperties": False},
            repeatable=True,
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        invocation.turn.files.record_view(str(invocation.payload.arguments["path"]))
        return ToolResult(content="page")


_RENDER = "bash /skills/xlsx/scripts/render.sh ~/outputs/report.xlsx"


def _rendered_report() -> ShellRun:
    return ShellRun(
        results=(
            ShellCommandResult(command="python build.py", stdout="", stderr="", exit_code=0),
            ShellCommandResult(command=_RENDER, stdout="/home/sandbox/work/render/report/page-1.png\n", stderr="", exit_code=0),
        ),
        changed_files=("outputs/report.xlsx", "work/render/report/page-1.png"),
    )


@pytest.mark.asyncio
async def test_a_file_read_back_after_rendering_is_exported_without_a_nudge() -> None:
    transport = ScriptedResponsesTransport([
        _call(1, "run_shell", _shell("python build.py", _RENDER)),
        _call(2, "look", {"path": "~/work/render/report/page-1.png"}),
        _call(3, "export_sandbox_file", {"file_name": "~/outputs/report.xlsx"}),
        _answer(4),
    ])
    sandbox = FakeSandbox(runs=[_rendered_report()], files={"outputs/report.xlsx": b"PK\x03\x04clean"})
    session = _session(
        transport, sandbox,
        tools=(RunShell(max_timeout_seconds=60, max_result_characters=12_000), LookAtPage(), ExportSandboxFile()),
        hooks=(OutputsNotPresented(), UnverifiedOutputs()),
    )
    turn = _turn()

    _ = [event async for event in run_turn(session, turn)]

    assert sandbox.exports == ["~/outputs/report.xlsx"]
    assert turn.nudges == 0
    assert turn.files.verified_since_write("~/outputs/report.xlsx")


@pytest.mark.asyncio
async def test_rendering_without_reading_the_page_back_is_not_verification() -> None:
    transport = ScriptedResponsesTransport([
        _call(1, "run_shell", _shell("python build.py", _RENDER)),
        _call(2, "export_sandbox_file", {"file_name": "~/outputs/report.xlsx"}),
        _answer(3),
    ])
    sandbox = FakeSandbox(runs=[_rendered_report()], files={"outputs/report.xlsx": b"PK\x03\x04clean"})
    session = _session(
        transport, sandbox,
        tools=(RunShell(max_timeout_seconds=60, max_result_characters=12_000), ExportSandboxFile(checks=(VerifiedBeforePresent(),))),
        hooks=(),
    )
    turn = _turn()

    _ = [event async for event in run_turn(session, turn)]

    assert sandbox.exports == []
    assert _outputs(transport.requests[2])[1].startswith("Tool error: Not exported yet.")
    assert not turn.files.verified_since_write("~/outputs/report.xlsx")


@pytest.mark.asyncio
async def test_verified_before_present_needs_a_look_after_the_last_write() -> None:
    turn = _turn()
    ctx = HookContext(turn=turn)
    check = VerifiedBeforePresent()

    assert await check.check(ctx, "~/outputs/a.xlsx", b"") is None  # not written this turn
    turn.files.record_write("outputs/a.xlsx")
    assert await check.check(ctx, "~/outputs/a.xlsx", b"") is not None
    turn.files.record_view("/home/sandbox/work/a-1.png")  # a page rendered from it
    assert await check.check(ctx, "~/outputs/a.xlsx", b"") is None
    turn.files.record_write("~/outputs/a.xlsx")
    turn.files.record_check("~/outputs/a.xlsx")  # a script ran on it: not a read-back
    assert await check.check(ctx, "~/outputs/a.xlsx", b"") is not None
    turn.files.record_view("~/work/render/a/page-2.png")  # a page in the folder named after it
    assert await check.check(ctx, "~/outputs/a.xlsx", b"") is None
    turn.files.record_write("~/outputs/a.xlsx")
    turn.files.record_view("~/work/ab.png")  # another file's rendition
    assert await check.check(ctx, "~/outputs/a.xlsx", b"") is not None


@pytest.mark.asyncio
async def test_opens_check_runs_the_verify_script_of_the_skill_for_the_extension() -> None:
    failing = ShellRun(results=(ShellCommandResult(command="verify", stdout="", stderr="File is not a zip file", exit_code=1),))
    sandbox = FakeSandbox(runs=[failing, _ok()])
    skills = SimpleNamespace(skills=lambda: (
        SimpleNamespace(name="docx", metadata={"file_extensions": (".docx",), "verify": "scripts/verify.py"}),
        SimpleNamespace(name="xlsx", metadata={"file_extensions": (".xlsx", ".xlsm"), "verify": "scripts/verify.py"}),
    ))
    ctx = HookContext(turn=_turn(), sandbox=sandbox, skills=skills)  # type: ignore[arg-type]
    check = OpensCheck()

    problem = await check.check(ctx, "~/outputs/q3 report.xlsx", b"")
    assert await check.check(ctx, "~/outputs/q3.xlsx", b"") is None
    assert await check.check(ctx, "~/outputs/notes.md", b"") is None  # no skill declares .md

    assert sandbox.commands[0] == (
        "python /skills/xlsx/scripts/verify.py '/home/sandbox/outputs/q3 report.xlsx'",
    )
    assert len(sandbox.commands) == 2
    assert problem == (
        "~/outputs/q3 report.xlsx failed the xlsx skill's check (scripts/verify.py): "
        "File is not a zip file\nFix the file, verify it, then export it again."
    )


def _zip(members: dict[str, str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, text in members.items():
            archive.writestr(name, text)
    return buffer.getvalue()


def test_internal_ids_are_found_in_text_and_office_containers() -> None:
    xlsx = _zip({
        "[Content_Types].xml": "<Types/>",
        "xl/sharedStrings.xml": "<sst><si><t>Total per policy ref_12</t></si></sst>",
        "xl/media/image1.png": "ref_99 inside an image is not text",
    })
    docx = _zip({
        "word/document.xml": f"<w:t>[[cite:ref_1]] see {ITEM_PATH}</w:t>",
        "word/_rels/document.xml.rels": "<Relationships/>",
    })
    clean = _zip({"word/document.xml": "<w:t>Leave policy (https://app.test/doc/1)</w:t>"})

    assert internal_ids(b"see ref_3 and ref_3, not preref_4") == ("ref_3",)
    assert internal_ids(xlsx) == ("ref_12",)
    assert internal_ids(docx) == ("ref_1", "[[cite:", ITEM_PATH)
    assert internal_ids(clean) == ()
