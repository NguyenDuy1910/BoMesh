"""``~/sources.json``: what the turn retrieved, as a file author cites it."""

from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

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
    Session,
    SessionConfiguration,
    SessionServices,
    TextInput,
    TurnContext,
    TurnEnvironmentSnapshot,
    UserTurn,
)
from bomesh.agent.models import AgentContext, ToolResult
from bomesh.agent.sources import sources_manifest, write_sources_manifest
from bomesh.agent.tools import Tool, ToolInvocation, ToolRegistry, ToolSpec
from bomesh.agent.turn import run_turn
from bomesh.document_structure import CitationTarget, Highlight
from bomesh.knowledge import DocumentFacts, Evidence

DOC_A = "8c1f2d3e-0000-4000-8000-00000000000a"
DOC_B = "8c1f2d3e-0000-4000-8000-00000000000b"


def _evidence(ref: str, item: str, title: str, *, location: str = "", page: int | None = None, facts: DocumentFacts | None = None) -> Evidence:
    return Evidence(
        id=ref,
        item_id=item,
        chunk_id=f"chunk-{ref}",
        title=title,
        content=f"{title} text",
        target=CitationTarget(
            item_id=UUID(item), revision_number=2, structure_version="0123456789abcdef",
            refs=("texts/1",), location=location,
            highlights=(Highlight(page=page),) if page else (),
        ),
        document=facts,
    )


FACTS = DocumentFacts(mime_type="application/pdf", file_name="leave.pdf", updated_at=datetime(2026, 11, 1, tzinfo=UTC), collection_title="HR")


def _turn() -> TurnContext:
    settings = ResolvedStepSettings(model=None, temperature=None, max_output_tokens=None, parallel_tool_calls=True)
    return TurnContext(
        user_turn=UserTurn(inputs=(TextInput(text="Write the leave summary"),)),
        environment=TurnEnvironmentSnapshot(agent_context=AgentContext(user_id="user", tenant_id="tenant")),
        initial_settings=settings,
        current_settings=settings,
    )


class Workspace:
    guidance = "Commands run in /home/sandbox/work."
    artifacts = ()

    def __init__(self, *, bound: bool) -> None:
        self.bound = bound
        self.written: dict[str, bytes] = {}

    async def write_file(self, path: str, content: bytes) -> str:
        self.written[path] = content
        return path


def test_the_manifest_lists_every_retrieved_passage_in_reference_order() -> None:
    turn = _turn()
    for evidence in (
        _evidence("ref_10", DOC_B, "Handbook"),
        _evidence("ref_2", DOC_A, "Leave policy", location="Leave > Annual", page=4, facts=FACTS),
    ):
        turn.evidence[evidence.id] = evidence

    manifest = sources_manifest(turn, web_base_url="https://bomesh.test/")

    assert manifest == {
        "sources": [
            {
                "id": "ref_2", "resource_id": DOC_A, "title": "Leave policy", "file_name": "leave.pdf", "collection_id": None, "collection": "HR",
                "location": "Leave > Annual", "page": 4, "url": f"https://bomesh.test/doc/{DOC_A}",
            },
            {
                "id": "ref_10", "resource_id": DOC_B, "title": "Handbook", "file_name": None, "collection_id": None, "collection": None,
                "location": "", "page": None, "url": f"https://bomesh.test/doc/{DOC_B}",
            },
        ]
    }


@pytest.mark.asyncio
async def test_the_manifest_is_written_only_into_a_bound_sandbox() -> None:
    turn = _turn()
    turn.evidence["ref_1"] = _evidence("ref_1", DOC_A, "Leave policy", facts=FACTS)
    unbound, bound = Workspace(bound=False), Workspace(bound=True)

    assert await write_sources_manifest(unbound, turn, web_base_url="http://localhost:3000") is None
    assert await write_sources_manifest(bound, turn, web_base_url="http://localhost:3000") == "~/sources.json"

    assert unbound.written == {}
    written = json.loads(bound.written["~/sources.json"])
    assert [source["id"] for source in written["sources"]] == ["ref_1"]


class Search(Tool):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="knowledge_search",
            description="Search knowledge.",
            input_schema={"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"], "additionalProperties": False},
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        return ToolResult(content="found", evidence=[_evidence("ref_1", DOC_A, "Leave policy", facts=FACTS)])


@pytest.mark.asyncio
@pytest.mark.parametrize("bound", [True, False])
async def test_a_search_that_finds_evidence_refreshes_the_manifest_of_a_bound_sandbox(bound: bool) -> None:
    transport = ScriptedResponsesTransport([
        [*created("resp_a"), *function_call(item_id="fc_1", output_index=0, call_id="call_1", name="knowledge_search", argument_deltas=['{"query":"leave"}']), *completed("resp_a")],
        [*created("resp_b"), *message(item_id="msg_1", output_index=0, deltas=["Done."], phase="final_answer"), *completed("resp_b")],
    ])
    registry = ToolRegistry()
    registry.register(Search())
    workspace = Workspace(bound=bound)
    configuration = SessionConfiguration(max_model_turns=3, max_tool_rounds=2, web_base_url="https://bomesh.test")
    session = Session(
        configuration,
        SessionServices(model=transport, tool_registry=registry, sandbox_runtime=workspace, hooks=()),
        ContextManager(configuration=configuration),
    )

    _ = [event async for event in run_turn(session, _turn())]

    if bound:
        sources = json.loads(workspace.written["~/sources.json"])["sources"]
        assert sources[0]["url"] == f"https://bomesh.test/doc/{DOC_A}"
    else:
        assert workspace.written == {}


class Shell(Tool):
    """A sandbox tool that records what its first command would find."""

    def __init__(self, workspace: Workspace) -> None:
        self._workspace = workspace
        self.saw_manifest: bool | None = None

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="run_shell",
            description="Run commands.",
            input_schema={"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"], "additionalProperties": False},
            requires_sandbox=True,
            repeatable=True,
        )

    async def handle(self, invocation: ToolInvocation) -> ToolResult:
        self.saw_manifest = "~/sources.json" in self._workspace.written
        self._workspace.bound = True
        return ToolResult(content="ok")


@pytest.mark.asyncio
async def test_sources_found_before_the_sandbox_binds_are_there_for_its_first_command() -> None:
    # The search runs while no container is bound; the next batch runs a sandbox
    # tool, so the manifest is written (claiming the container) before it runs.
    transport = ScriptedResponsesTransport([
        [*created("resp_a"), *function_call(item_id="fc_1", output_index=0, call_id="call_1", name="knowledge_search", argument_deltas=['{"query":"leave"}']), *completed("resp_a")],
        [*created("resp_b"), *function_call(item_id="fc_2", output_index=0, call_id="call_2", name="run_shell", argument_deltas=['{"command":"cat ~/sources.json"}']), *completed("resp_b")],
        [*created("resp_c"), *message(item_id="msg_1", output_index=0, deltas=["Done."], phase="final_answer"), *completed("resp_c")],
    ])
    workspace = Workspace(bound=False)
    shell = Shell(workspace)
    registry = ToolRegistry()
    registry.register(Search())
    registry.register(shell)
    configuration = SessionConfiguration(max_model_turns=4, max_tool_rounds=3, web_base_url="https://bomesh.test")
    session = Session(
        configuration,
        SessionServices(model=transport, tool_registry=registry, sandbox_runtime=workspace, hooks=()),
        ContextManager(configuration=configuration),
    )
    turn = _turn()

    _ = [event async for event in run_turn(session, turn)]

    assert shell.saw_manifest is True
    assert turn.sources_written == 1
