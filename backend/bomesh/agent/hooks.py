"""Generic pre-present checks and pre-finish hooks that nudge the model to finish file work well."""

from __future__ import annotations

import logging
import posixpath
import shlex
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Protocol

from bomesh.agent import SandboxRuntime, TurnContext, sandbox_path
from bomesh.agent.execution import OUTPUTS_DIR, SANDBOX_HOME, SKILLS_ROOT
from bomesh.agent.sources import internal_ids

if TYPE_CHECKING:
    from bomesh.agent.skills import SkillMeta, SkillRegistry

_log = logging.getLogger(__name__)

#: Corrective developer messages one turn may receive, pre-present and pre-finish together.
MAX_NUDGES_PER_TURN = 2
#: How much of a failing verify script's output a nudge quotes.
_MAX_PROBLEM_CHARACTERS = 1_500


@dataclass(frozen=True, slots=True)
class HookContext:
    """What a hook may look at: the turn's record, the sandbox and the skills."""

    turn: TurnContext
    sandbox: SandboxRuntime | None = None
    skills: SkillRegistry | None = None

    @property
    def nudges_left(self) -> int:
        return max(0, MAX_NUDGES_PER_TURN - self.turn.nudges)

    def take_nudge(self) -> bool:
        """Spend one of the turn's nudges; False once they are used up."""

        if self.nudges_left == 0:
            return False
        self.turn.nudges += 1
        return True


class TurnHook(Protocol):
    """Asked when the model returns a final answer; a message sends it back to work."""

    name: str

    async def before_finish(self, ctx: HookContext) -> str | None: ...


class PresentCheck(Protocol):
    """Asked before a file is presented (exported); a message names what is wrong."""

    name: str

    async def check(self, ctx: HookContext, path: str, data: bytes) -> str | None: ...


class OutputsNotPresented:
    """Deliverables written under ``~/outputs/`` this turn but never exported since."""

    name = "outputs_not_presented"

    async def before_finish(self, ctx: HookContext) -> str | None:
        files = ctx.turn.files
        pending = [
            path
            for path in files.written_under(f"~/{OUTPUTS_DIR}")
            if ctx.turn.exported_files.get(path, 0) < (files.last_write(path) or 0)
        ]
        if not pending:
            return None
        return (
            f"These files were written under ~/{OUTPUTS_DIR}/ in this turn but not "
            f"presented: {', '.join(pending)}. Export each finished deliverable with "
            "export_sandbox_file (delete drafts you do not want to deliver). "
            f"{_ANSWER_AGAIN}"
        )


class UnverifiedOutputs:
    """Files exported this turn without a look or a check after their last write."""

    name = "unverified_outputs"

    async def before_finish(self, ctx: HookContext) -> str | None:
        files = ctx.turn.files
        unverified = [
            path
            for path in ctx.turn.exported_files
            if files.last_write(path) is not None and not files.verified_since_write(path)
        ]
        if not unverified:
            return None
        return (
            f"You presented {', '.join(unverified)} without reading the result back after "
            f"its last change. {_LOOK} Fix what is wrong and export it again if it "
            f"changed. {_ANSWER_AGAIN}"
        )


class InternalIdCheck:
    """Internal identifiers (``ref_3``, ``[[cite:``, item paths) never reach a reader."""

    name = "internal_ids"

    async def check(self, ctx: HookContext, path: str, data: bytes) -> str | None:
        found = internal_ids(data)
        if not found:
            return None
        return (
            f"{path} contains internal identifiers ({', '.join(found)}) that mean nothing "
            "to a reader. Replace each with the source's title and link from "
            "~/sources.json, then export the file again."
        )


class OpensCheck:
    """The file opens: the verify script of the skill declaring its extension passes.

    Runs ``python /skills/<name>/<verify> <file>`` in the sandbox; only when a
    skill declares ``metadata.verify`` for the file's extension.
    """

    name = "opens"

    async def check(self, ctx: HookContext, path: str, data: bytes) -> str | None:
        if ctx.sandbox is None or ctx.skills is None:
            return None
        found = _verifier(ctx.skills.skills(), path)
        if found is None:
            return None
        skill, script = found
        target = sandbox_path(path)
        absolute = f"{SANDBOX_HOME}{target[1:]}" if target.startswith("~") else target
        command = f"python {shlex.quote(f'{SKILLS_ROOT}/{skill}/{script}')} {shlex.quote(absolute)}"
        run = await ctx.sandbox.run_commands((command,), timeout_seconds=None)
        result = run.results[0] if run.results else None
        if result is not None and result.exit_code == 0:
            return None
        if result is None:
            problem = "the check did not run"
        elif result.timed_out:
            problem = "the check timed out"
        else:
            problem = (result.stderr.strip() or result.stdout.strip() or f"exit code {result.exit_code}")
        if len(problem) > _MAX_PROBLEM_CHARACTERS:
            problem = f"…{problem[-_MAX_PROBLEM_CHARACTERS:]}"
        return (
            f"{path} failed the {skill} skill's check ({script}): {problem}\n"
            "Fix the file, verify it, then export it again."
        )


class VerifiedBeforePresent:
    """A file written this turn was looked at or checked after its last write."""

    name = "verified_before_present"

    async def check(self, ctx: HookContext, path: str, data: bytes) -> str | None:
        files = ctx.turn.files
        if files.last_write(path) is None or files.verified_since_write(path):
            return None
        return f"{path} changed after you last read it back. {_LOOK} Fix what you find, then export it again."


#: How to verify, for any format: reading the result back is what counts, not running a script.
_LOOK = (
    "Verify it by reading it back with read_resource: render it to page images (the "
    "skill for its format has a render script) and read a page of each part, or read "
    "a text file itself. Running a check or render script alone does not count."
)

#: A finish nudge comes after an answer the reader will see only as a passing note: the next one must stand alone.
_ANSWER_AGAIN = (
    "Then write your complete answer again, as if for the first time: it replaces "
    "the earlier one, so say what the file holds, not what you checked or fixed."
)


def default_finish_hooks() -> tuple[TurnHook, ...]:
    return (OutputsNotPresented(), UnverifiedOutputs())


def default_present_checks() -> tuple[PresentCheck, ...]:
    return (OpensCheck(), InternalIdCheck(), VerifiedBeforePresent())


async def finish_nudge(hooks: Sequence[TurnHook], ctx: HookContext) -> str | None:
    """The first finishing hook's message, spending a nudge; ``None`` lets the turn end."""

    if ctx.nudges_left == 0:
        return None
    for hook in hooks:
        try:
            message = await hook.before_finish(ctx)
        except Exception:  # noqa: BLE001 - a broken hook never breaks a turn
            _log.exception("turn_hook_failed hook=%s turn_id=%s", hook.name, ctx.turn.id)
            continue
        if message and ctx.take_nudge():
            _log.info("turn_hook_nudge hook=%s turn_id=%s", hook.name, ctx.turn.id)
            return message
    return None


async def present_problems(
    checks: Sequence[PresentCheck], ctx: HookContext, path: str, data: bytes
) -> tuple[str, ...]:
    """Every failing check's message for one file about to be presented."""

    problems: list[str] = []
    for check in checks:
        try:
            message = await check.check(ctx, path, data)
        except Exception:  # noqa: BLE001 - a broken check never blocks a file
            _log.exception("present_check_failed check=%s path=%s", check.name, path)
            continue
        if message:
            problems.append(message)
    return tuple(problems)


def _verifier(skills: Sequence[SkillMeta], path: str) -> tuple[str, str] | None:
    """(skill name, verify script) of the first skill declaring this file's extension."""

    extension = posixpath.splitext(path)[1].lstrip(".").casefold()
    if not extension:
        return None
    for skill in skills:
        metadata: Mapping[str, Any] = skill.metadata or {}
        script = metadata.get("verify")
        extensions = metadata.get("file_extensions") or ()
        if not isinstance(script, str) or not isinstance(extensions, (list, tuple)):
            continue
        script = script.strip()
        if not script or script.startswith("/") or ".." in script.split("/"):
            continue
        if extension in {str(value).lstrip(".").casefold() for value in extensions}:
            return skill.name, script
    return None


__all__ = [
    "MAX_NUDGES_PER_TURN",
    "HookContext",
    "InternalIdCheck",
    "OpensCheck",
    "OutputsNotPresented",
    "PresentCheck",
    "TurnHook",
    "UnverifiedOutputs",
    "VerifiedBeforePresent",
    "default_finish_hooks",
    "default_present_checks",
    "finish_nudge",
    "present_problems",
]
