"""Provider-neutral contracts for commands run in a conversation sandbox."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

#: Commands one ``run_shell`` call may carry.
MAX_SHELL_COMMANDS = 5

# The sandbox file contract. Home-relative names are below ``SANDBOX_HOME`` (``~``).
SANDBOX_HOME = "/home/sandbox"
#: Materialized uploads and resources; read-only for the sandbox user.
INPUTS_DIR = "inputs"
#: Scratch space and the working directory of every command.
WORK_DIR = "work"
#: Deliverables; only an explicit export turns one into an artifact.
OUTPUTS_DIR = "outputs"
#: Full stdout/stderr of commands whose output was cut (hidden from changed files).
TOOL_OUTPUT_DIR = "work/.tool-output"
#: Skills, read-only, outside the home directory.
SKILLS_ROOT = "/skills"
#: The sources manifest the agent cites from.
SOURCES_FILE = "sources.json"


@dataclass(frozen=True, slots=True)
class ShellCommandResult:
    """The bounded outcome of one command run in the sandbox shell."""

    command: str
    stdout: str
    stderr: str
    exit_code: int | None
    timed_out: bool = False
    # Home-relative spill files (``~/work/.tool-output/...``), set only when that
    # stream was cut; the omitted counts are the lines left out of the result.
    stdout_path: str | None = None
    stderr_path: str | None = None
    stdout_omitted_lines: int = 0
    stderr_omitted_lines: int = 0

    def __post_init__(self) -> None:
        if self.timed_out and self.exit_code is not None:
            raise ValueError("a timed-out command cannot have an exit code")
        if not self.timed_out and self.exit_code is None:
            raise ValueError("a finished command needs an exit code")
        if self.stdout_omitted_lines < 0 or self.stderr_omitted_lines < 0:
            raise ValueError("omitted line counts must not be negative")

    def payload(self) -> dict[str, Any]:
        # The command is already in the model's call; results align by index.
        payload: dict[str, Any] = {
            "exit_code": self.exit_code,
            "timed_out": self.timed_out,
            "stdout": self.stdout,
            "stderr": self.stderr,
        }
        if self.stdout_path is not None:
            payload["stdout_full"] = self.stdout_path
            payload["stdout_omitted_lines"] = self.stdout_omitted_lines
        if self.stderr_path is not None:
            payload["stderr_full"] = self.stderr_path
            payload["stderr_omitted_lines"] = self.stderr_omitted_lines
        return payload


@dataclass(frozen=True, slots=True)
class ShellRun:
    """One ``run_shell`` batch: every command result and the files it changed."""

    results: tuple[ShellCommandResult, ...]
    # Home-relative paths of regular files written during the batch.
    changed_files: tuple[str, ...] = ()

    @property
    def failed(self) -> bool:
        return any(result.timed_out or result.exit_code != 0 for result in self.results)

    def payload(self) -> dict[str, Any]:
        """The function-call output shared by the model and the clients."""

        return {
            "results": [result.payload() for result in self.results],
            "changed_files": list(self.changed_files),
        }


__all__ = [
    "INPUTS_DIR",
    "MAX_SHELL_COMMANDS",
    "OUTPUTS_DIR",
    "SANDBOX_HOME",
    "SKILLS_ROOT",
    "SOURCES_FILE",
    "TOOL_OUTPUT_DIR",
    "WORK_DIR",
    "ShellCommandResult",
    "ShellRun",
]
