"""Promote a sandbox file into a durable conversation artifact (the "present" action)."""

from __future__ import annotations

from collections.abc import Sequence

from bomesh.agent import PRESENT_TOOL_NAME, sandbox_path
from bomesh.agent.hooks import (
    HookContext,
    PresentCheck,
    default_present_checks,
    present_problems,
)
from bomesh.agent.models import ToolResult
from bomesh.agent.tools import Tool, ToolInvocation, ToolSpec
from bomesh.services import ArtifactValidationError

#: Largest file the pre-present checks read; a larger one is exported unchecked.
_MAX_CHECKED_BYTES = 64 * 1024 * 1024


class ExportSandboxFile(Tool):
    """Export a sandbox output only when the agent deliberately requests it.

    Pre-present checks run first. A failing check refuses a file once, with
    the checks' messages, while the turn has nudges left; after that the file
    is exported and the result carries the messages as a warning.
    """

    def __init__(self, *, checks: Sequence[PresentCheck] | None = None) -> None:
        self._checks = tuple(default_present_checks() if checks is None else checks)

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name=PRESENT_TOOL_NAME,
            description=(
                "Present one finished file to the user: save it from the sandbox "
                "as a durable conversation artifact they can download. Use it for "
                "verified deliverables (normally under ~/outputs/), not drafts. "
                "file_name is the file's path, for example ~/outputs/report.xlsx."
            ),
            input_schema={
                "type": "object",
                "properties": {"file_name": {"type": "string", "minLength": 1}},
                "required": ["file_name"],
                "additionalProperties": False,
            },
            activity_label="Save workspace file",
            requires_sandbox=True,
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
        file_name = str(invocation.payload.arguments["file_name"])
        path = sandbox_path(file_name)
        turn = invocation.turn
        warning = ""
        if self._checks:
            ctx = HookContext(
                turn=turn, sandbox=sandbox, skills=invocation.session.services.skills
            )
            try:
                data = await sandbox.read_file(file_name, max_bytes=_MAX_CHECKED_BYTES)
            except ArtifactValidationError:
                # Missing or oversized: promote_file reports the real problem.
                data = None
            problems = (
                await present_problems(self._checks, ctx, path, data) if data is not None else ()
            )
            if problems:
                message = "\n".join(problems)
                if path not in turn.refused_exports and ctx.take_nudge():
                    turn.refused_exports.add(path)
                    return ToolResult(
                        content="",
                        error=f"Not exported yet. {message}",
                        metadata={"outcome": "refused", "result_count": 0},
                    )
                warning = f"\nWarning: {message}"
        try:
            artifact = await sandbox.promote_file(
                file_name,
                summary="Exported from the conversation sandbox.",
                # The file may hold anything the turn retrieved or was given:
                # those documents are its sources (the audience check uses them).
                source_ids=(
                    *invocation.references.document_ids(),
                    *(resource.id for resource in turn.user_turn.resources),
                ),
            )
        except ArtifactValidationError as exc:
            return ToolResult(
                content="",
                error=str(exc),
                metadata={"outcome": "invalid_input", "result_count": 0},
            )
        turn.exported_files[path] = turn.files.sequence
        await invocation.report_progress("artifact", {"artifact": artifact.reference()})
        return ToolResult(
            content=(
                f"Saved {artifact.name} as a conversation artifact (revision "
                f"{artifact.revision}). The user already sees it as a download "
                "card in this chat; refer to it by name, without a link or path."
                f"{warning}"
            ),
            metadata={"outcome": "success", "result_count": 1},
        )


__all__ = ["ExportSandboxFile"]
