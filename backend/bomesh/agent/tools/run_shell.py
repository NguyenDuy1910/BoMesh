"""Run shell commands in the conversation's private sandbox."""

from __future__ import annotations

import json
import posixpath
import re
import shlex

from bomesh.agent import ShellRun, TurnContext, sandbox_path
from bomesh.agent.execution import MAX_SHELL_COMMANDS, SANDBOX_HOME, WORK_DIR
from bomesh.agent.models import ToolResult
from bomesh.agent.protocol import RuntimeLimitKind
from bomesh.agent.skills import skill_names_in_command
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec

_MAX_COMMAND_CHARACTERS = 20_000
#: Skill scripts that only produce renditions: looking at them is the check, running them is not.
_RENDER_SCRIPTS = frozenset({"render.sh"})
_SKILL_SCRIPT = re.compile(r"^/skills/[^/]+/scripts/")
#: Exit status of a process the kernel killed (SIGKILL: memory or pids limit).
_KILLED = 137
_LIMIT_MESSAGES: dict[RuntimeLimitKind, str] = {
    "command_timeout": "A shell command ran past its time limit and was stopped.",
    "resources": (
        "A shell command was killed for exceeding the sandbox's resource limits (exit 137)."
    ),
}


class RunShell(Tool):
    """Execute a short command batch; results return as one JSON observation.

    The output is the canonical shell record for the model and the clients:
    ``{"results": [{"exit_code", "timed_out", "stdout", "stderr", ...}, ...],
    "changed_files": [...]}`` with ``results`` aligned to the call's
    ``commands``; a cut stream names its full output file (``stdout_full``)
    and how many lines it left out (``stdout_omitted_lines``).
    """

    def __init__(self, *, max_timeout_seconds: int, max_result_characters: int) -> None:
        if max_timeout_seconds < 1 or max_result_characters < 500:
            raise ValueError("run_shell limits are invalid")
        self._max_timeout_seconds = max_timeout_seconds
        self._max_result_characters = max_result_characters

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="run_shell",
            description=(
                "Run 1-5 bash commands, in order, in this conversation's private "
                "sandbox (working directory ~/work; inputs are read-only in "
                "~/inputs, deliverables go to ~/outputs). Use it to inspect, "
                "compute, transform, chart, build, render and check files. Each "
                "result reports exit_code, timed_out, stdout and stderr; a long "
                "stream is cut and its full text saved to the file named in "
                "stdout_full / stderr_full."
            ),
            input_schema={
                "type": "object",
                "properties": {
                    "commands": {
                        "type": "array",
                        "items": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": _MAX_COMMAND_CHARACTERS,
                        },
                        "minItems": 1,
                        "maxItems": MAX_SHELL_COMMANDS,
                    },
                    "timeout_seconds": {
                        "type": ["integer", "null"],
                        "description": (
                            "Per-command limit in seconds, at most "
                            f"{self._max_timeout_seconds}; null uses the default."
                        ),
                    },
                },
                "required": ["commands", "timeout_seconds"],
                "additionalProperties": False,
            },
            activity_label="Run code",
            requires_sandbox=True,
            # Commands run one after another; the batch may use every timeout.
            timeout_seconds=float(
                MAX_SHELL_COMMANDS * (self._max_timeout_seconds + 5) + 30
            ),
            repeatable=True,
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        sandbox = invocation.session.sandbox
        if sandbox is None:
            return ToolResult(
                content="",
                error="The sandbox is unavailable.",
                metadata={"outcome": "unavailable", "result_count": 0},
            )
        arguments = invocation.payload.arguments
        commands = tuple(str(command) for command in arguments["commands"])
        requested = arguments.get("timeout_seconds")
        timeout = (
            max(1, min(int(requested), self._max_timeout_seconds))
            if isinstance(requested, int) and not isinstance(requested, bool)
            else None
        )
        run = await sandbox.run_commands(commands, timeout_seconds=timeout)
        await _record(invocation, commands, run)
        return ToolResult(
            content=_render(run, self._max_result_characters),
            metadata={
                "outcome": "failed" if run.failed else "success",
                "result_count": len(run.results),
            },
        )


async def _record(invocation: ToolInvocation, commands: tuple[str, ...], run: ShellRun) -> None:
    """Note what the batch wrote, checked and read, and the limits it ran into."""

    turn = invocation.turn
    for path in run.changed_files:
        turn.files.record_write(path)
    for command in commands:
        for path in _checked_paths(command):
            turn.files.record_check(path)
        for name in skill_names_in_command(command):
            if turn.record_skill(name):
                await invocation.report_progress("skill", {"skill": name})
    for result in run.results:
        kind: RuntimeLimitKind | None = (
            "command_timeout"
            if result.timed_out
            else "resources"
            if result.exit_code == _KILLED
            else None
        )
        if kind is not None:
            await _report_limit(invocation, turn, kind)


async def _report_limit(invocation: ToolInvocation, turn: TurnContext, kind: RuntimeLimitKind) -> None:
    if turn.first_report(kind):
        await invocation.report_progress(
            "runtime_limit", {"limit": kind, "message": _LIMIT_MESSAGES[kind]}
        )


def _checked_paths(command: str) -> tuple[str, ...]:
    """Files a command runs a skill check script against (best effort).

    A command counts when one of its words is a ``/skills/<name>/scripts/...``
    script other than a renderer: rendering only produces pages, and the page
    the model then reads is what verifies the file. Every other word that
    looks like a file path (it has an extension) is a checked file. Relative
    paths resolve against the working directory ``~/work``.
    """

    try:
        words = shlex.split(command, comments=True)
    except ValueError:
        return ()
    checker = next(
        (
            word
            for word in words
            if _SKILL_SCRIPT.match(word) and posixpath.basename(word) not in _RENDER_SCRIPTS
        ),
        None,
    )
    if checker is None:
        return ()
    paths: list[str] = []
    for word in words:
        if word == checker or word.startswith("-") or "=" in word:
            continue
        if not posixpath.splitext(word)[1] or any(char in word for char in "|&;<>$`*"):
            continue
        if word.startswith("/") and not word.startswith(f"{SANDBOX_HOME}/"):
            continue  # outside home: /skills, /tmp, system files
        paths.append(sandbox_path(word if word.startswith(("/", "~")) else f"~/{WORK_DIR}/{word}"))
    return tuple(dict.fromkeys(paths))


def _render(run: ShellRun, max_characters: int) -> str:
    """Serialize the run, shrinking outputs until the JSON fits the budget."""

    payload = run.payload()
    rendered = json.dumps(payload, ensure_ascii=False)
    while len(rendered) > max_characters:
        streams = [
            (result, key)
            for result in payload["results"]
            for key in ("stdout", "stderr")
            if result[key]
        ]
        if not streams:
            break
        overflow = len(rendered) - max_characters
        cut = overflow // len(streams) + 64
        for result, key in streams:
            text = result[key]
            keep = max(0, len(text) - cut)
            marker = (
                f"…[truncated; full output in {result[f'{key}_full']}]…"
                if result.get(f"{key}_full")
                else "…[truncated]…"
            )
            result[key] = (
                f"{text[: keep // 2]}\n{marker}\n{text[len(text) - keep // 2 :]}"
                if keep
                else marker
            )
        shrunk = json.dumps(payload, ensure_ascii=False)
        if len(shrunk) >= len(rendered):
            break
        rendered = shrunk
    return rendered


__all__ = ["RunShell"]
