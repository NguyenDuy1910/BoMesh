"""Assistant modes as data: the registry, the turn's tools per mode, the port's template expansion
and how an artifact reads to the model."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest

from bomesh.agent import QuizRequest, ReportRequest
from bomesh.agent.modes import (
    BUILTIN_MODES_DIR,
    DEFAULT_MODE,
    FilesystemModeSource,
    ModeRegistry,
    ModeValidationError,
    parse_mode,
)
from bomesh.errors import InvalidArgument
from bomesh.iam.authorizer import Principal
from bomesh.services.agent_runtime.work_creator import ArtifactWorkCreator
from bomesh.services.artifacts.quiz import QuizQuestion, QuizSource, render_quiz
from bomesh.services.artifacts.reading import artifact_text
from bomesh.services.conversations.chat import ChatService
from bomesh.services.kernel.context import RequestContext

pytestmark = pytest.mark.asyncio

_ALL_TOOLS = (
    "knowledge_search",
    "find_resources",
    "inspect_resource",
    "read_resource",
    "create_quiz",
    "create_report",
    "revise_artifact",
    "run_shell",
    "materialize_sandbox_resource",
    "export_sandbox_file",
)


def _builtin() -> ModeRegistry:
    return ModeRegistry([FilesystemModeSource(BUILTIN_MODES_DIR)])


def _write(root: Path, name: str, frontmatter: str, body: str = "Be helpful.") -> Path:
    path = root / f"{name}.md"
    path.write_text(f"---\n{frontmatter}\n---\n{body}\n", encoding="utf-8")
    return path


async def test_the_builtin_modes_load_in_order_and_validate() -> None:
    registry = _builtin()

    assert [mode.name for mode in registry.modes()] == ["ask", "practice", "report"]
    registry.validate(tools=_ALL_TOOLS, skills={"quiz-writing", "student-report"})
    ask, practice, report = registry.modes()
    # Ask: every tool, what it made can be changed there too; no instructions, nothing preloaded.
    assert (ask.instructions, ask.skills, ask.requires, ask.templates) == ("", (), (), None)
    assert "revise_artifact" in ask.tools
    assert (practice.templates, practice.skills, practice.requires) == ("QUIZ", ("quiz-writing",), ("work",))
    assert (report.templates, report.skills, report.requires) == ("DRAFT", ("student-report",), ("work",))
    # What waits under the composer: Ask's example questions, the others' templates.
    assert ask.examples and not practice.examples and not report.examples
    assert len({e.prompt for e in ask.examples}) == len(ask.examples)
    assert {"create_quiz", "revise_artifact"} <= set(practice.tools)
    assert {"create_report", "revise_artifact"} <= set(report.tools)
    assert "CẦN BỔ SUNG" in practice.instructions and "CẦN BỔ SUNG" in report.instructions


async def test_a_registry_naming_an_unknown_tool_or_skill_or_without_ask_is_refused() -> None:
    registry = _builtin()
    with pytest.raises(ModeValidationError, match="unknown tools"):
        registry.validate(tools=set(_ALL_TOOLS) - {"revise_artifact"}, skills={"quiz-writing", "student-report"})
    with pytest.raises(ModeValidationError, match="unknown skills"):
        registry.validate(tools=_ALL_TOOLS, skills={"quiz-writing"})
    with pytest.raises(ModeValidationError, match="default mode"):
        ModeRegistry([]).validate(tools=_ALL_TOOLS, skills=())


async def test_malformed_mode_files_are_refused_and_skipped(tmp_path: Path) -> None:
    good = "name: {name}\ntitle: T\ndescription: D\nplaceholder: P\norder: 1\ntools: [read_resource]"
    _write(tmp_path, DEFAULT_MODE, good.format(name=DEFAULT_MODE))
    cases = {
        "renamed": good.format(name="other"),
        "badkey": good.format(name="badkey") + "\nextra: 1",
        "notools": good.format(name="notools").replace("tools: [read_resource]", "tools: []"),
        "badkind": good.format(name="badkind") + "\ntemplates: STUDY_GUIDE",
        "notitle": good.format(name="notitle").replace("title: T", "title: ''"),
        "noprompt": good.format(name="noprompt") + "\nexamples: [{title: A}]",
        "badicon": good.format(name="badicon") + "\nexamples: [{title: A, prompt: B, icon: 'Not a key'}]",
        "toomany": good.format(name="toomany") + f"\nexamples: [{', '.join(['{title: A, prompt: B}'] * 7)}]",
        "bothkinds": good.format(name="bothkinds") + "\ntemplates: QUIZ\nexamples: [{title: A, prompt: B}]",
    }
    for name, frontmatter in cases.items():
        with pytest.raises(ModeValidationError):
            parse_mode(_write(tmp_path, name, frontmatter), source="test")

    registry = ModeRegistry([FilesystemModeSource(tmp_path)])
    assert [mode.name for mode in registry.modes()] == [DEFAULT_MODE]


async def test_the_turn_offers_the_modes_tools_narrowed_by_the_gates() -> None:
    chat = object.__new__(ChatService)
    chat._agent = SimpleNamespace(tools=SimpleNamespace(executors=lambda: [(name, None) for name in _ALL_TOOLS]))
    ask, practice, report = _builtin().modes()

    def offered(mode: Any, *, file_work: bool = True, work_module: bool = True) -> tuple[str, ...]:
        return chat._tool_names(file_work=file_work, work_module=work_module, mode=mode)

    assert offered(ask) == _ALL_TOOLS
    assert offered(practice) == (
        "knowledge_search", "find_resources", "inspect_resource", "read_resource", "create_quiz", "revise_artifact",
    )
    assert offered(report) == (
        "knowledge_search", "find_resources", "inspect_resource", "read_resource", "create_report", "revise_artifact",
        "run_shell", "materialize_sandbox_resource",
    )
    assert offered(report, file_work=False, work_module=False) == (
        "knowledge_search", "find_resources", "inspect_resource", "read_resource",
    )


class _Templates:
    """ArtifactResourceService: the templates of the built-in skills, and the create it records."""

    def __init__(self) -> None:
        self.specs: list[Any] = []

    async def templates(self, ctx: Any, workspace_id: UUID, *, kind: str | None = None) -> Any:
        return {
            "QUIZ": (SimpleNamespace(key="exam", instructions="Questions: 15\nDifficulty: balanced"),),
            "DRAFT": (SimpleNamespace(key="thesis", instructions="Report: thesis"),),
        }[kind or "QUIZ"]

    async def create(self, ctx: Any, workspace_id: UUID, spec: Any, *, request_id: UUID | None) -> Any:
        self.specs.append(spec)
        return SimpleNamespace(id=UUID(int=len(self.specs)), target=f"workspaces/w/artifacts/{UUID(int=99)}")


def _port(service: _Templates, *, space: str | None = None) -> ArtifactWorkCreator:
    ctx = RequestContext(principal=Principal(UUID(int=7)), authorizer=object())  # type: ignore[arg-type]
    return ArtifactWorkCreator(service, ctx=ctx, workspace_id=UUID(int=1), space=space)  # type: ignore[arg-type]


async def test_a_template_is_expanded_as_its_tile_did_and_the_request_wins() -> None:
    service = _Templates()
    port = _port(service, space="cs101")

    def quiz(**fields: Any) -> QuizRequest:
        return QuizRequest(
            request_id=UUID(int=len(service.specs) + 10), source_ids=(), title="Ôn thi", focus="Chuẩn hóa",
            **{"question_count": None, "difficulty": None, "template": None, **fields},
        )

    await port.create_quiz(quiz(template="exam"))
    await port.create_quiz(quiz(template="exam", question_count=40, difficulty="hard"))
    await port.create_quiz(quiz())
    assert [spec.instructions for spec in service.specs] == [
        "Questions: 15\nDifficulty: balanced\nFocus: Chuẩn hóa",
        "Questions: 40\nDifficulty: hard\nFocus: Chuẩn hóa",
        "Difficulty: balanced\nFocus: Chuẩn hóa",
    ]
    # The conversation's one space the caller belongs to.
    assert {spec.space for spec in service.specs} == {"cs101"}
    with pytest.raises(InvalidArgument):
        await port.create_quiz(quiz(template="nope"))


async def test_a_report_request_is_written_as_the_web_wrote_it_with_its_layout() -> None:
    service = _Templates()
    layout = {
        "font": "Arial", "size": 13, "line": 1.5, "top": 2, "bottom": 2, "left": 3, "right": 2,
        "page_number": "bottom-right", "header": "none",
    }
    request = ReportRequest(
        request_id=UUID(int=3), title="Khóa luận", type="thesis", source_ids=(), draft_id=None,
        requirements="Chương 2 là thực nghiệm.", layout=layout,
    )

    await _port(service).create_report(request)

    [spec] = service.specs
    lines = spec.instructions.split("\n")
    assert lines[0] == "Report: thesis"
    assert lines[1].startswith('Layout: {"font":"Arial","size":13.0') and '"header":"none"' in lines[1]
    assert lines[2] == "Chương 2 là thực nghiệm."
    assert spec.space is None
    with pytest.raises(InvalidArgument, match="layout.size"):
        await _port(service).create_report(
            ReportRequest(
                request_id=UUID(int=4), title="X", type="auto", source_ids=(), draft_id=None,
                requirements=None, layout={**layout, "size": 20},
            )
        )


async def test_an_artifact_reads_with_the_numbers_its_revisions_name() -> None:
    quiz = render_quiz(
        [
            QuizQuestion(
                topic="Normal forms",
                text="Which normal form removes partial dependencies?",
                options=("1NF", "2NF", "3NF", "BCNF"),
                answer=1,
                explanation="2NF removes partial dependencies.",
                source=QuizSource(label="Lecture 5, p. 3", href="/doc/x?rev=1"),
            )
        ]
    )
    text = artifact_text("QUIZ", quiz, max_characters=5_000)
    assert "`Replace: N`" in text
    assert "1. [Normal forms] Which normal form removes partial dependencies?" in text
    assert "   Answer: B — 2NF removes partial dependencies." in text
    assert "   Source: Lecture 5, p. 3" in text

    report = (
        "---\nreport: 1\ntype: course\nlanguage: vi\ntitle: Chuẩn hóa\n---\n\n"
        "# Mở đầu {-}\n\nĐoạn mở đầu.\n\n# Cơ sở lý thuyết\n\n## Phụ thuộc hàm\n\n"
        "Đoạn một [CẦN BỔ SUNG: số liệu].\n\nĐoạn hai.\n\n# Kết luận {-}\n"
    )
    text = artifact_text("DRAFT", report, max_characters=5_000)
    assert "Report type: course; language: vi; title: Chuẩn hóa." in text
    assert "§4 # Kết luận — empty" in text
    assert "§3 ## 1.1 Phụ thuộc hàm — 2 blocks, has a gap to fill" in text
    assert "3.2 [paragraph] Đoạn hai." in text
    assert artifact_text("DRAFT", "A plain [draft](/doc/y).", max_characters=8) == "A plain…"
