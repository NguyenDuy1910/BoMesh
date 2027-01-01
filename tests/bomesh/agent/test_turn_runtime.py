"""Focused contracts for the session / turn / step runtime."""

from __future__ import annotations

import asyncio
import json
import sys
from dataclasses import fields
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest

_TESTS_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_TESTS_ROOT))
sys.path.insert(0, str(_TESTS_ROOT.parent / "backend"))

from native_responses import ScriptedResponsesTransport, completed, created, function_call, message

from bomesh.agent import (
    FILE_WORK_LIMITS,
    ContextManager,
    ConversationState,
    AttachmentInput,
    AttachmentRef,
    ImageInput,
    ResourceRef,
    ResourceText,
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
    TurnLimits,
    UserTurn,
)
from bomesh.agent.models import AgentContext, ConversationMessage, ToolOutput
from bomesh.document_structure import CitationTarget, Highlight
from bomesh.agent.protocol import (
    FunctionCallItem,
    FunctionCallOutputItem,
    InputImage,
    InputText,
    ReasoningItem,
)
from bomesh.agent.tools import (
    ToolExecutor,
    ToolInvocation,
    ToolOrchestrator,
    ToolRegistry,
    ToolSpec,
)
from bomesh.agent.tools.export_sandbox_file import ExportSandboxFile
from bomesh.agent.tools.read_resource import ReadResource
from bomesh.agent.tools.run_shell import RunShell
from bomesh.agent.transports import RESPONSES_PROVIDERS
from bomesh.agent.turn import run_turn
from bomesh.knowledge import DocumentFacts, Evidence

_READ_FILE_1 = '{"resource_id":"file-1","offset":null,"limit":null,"pages":null}'


class Lookup(ToolExecutor):
    def __init__(self) -> None:
        self.invocations: list[ToolInvocation] = []

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="knowledge_search",
            description="Search knowledge.",
            input_schema={
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
                "additionalProperties": False,
            },
        )

    async def handle(self, invocation: ToolInvocation) -> ToolOutput:
        self.invocations.append(invocation)
        return ToolOutput(content=f"found {invocation.payload.arguments['query']}")


class RecordingSession(Session):
    def __init__(self, *args: Any) -> None:
        super().__init__(*args)
        self.steps = []
        self.model_inputs = []

    async def capture_step_context(self, turn: TurnContext):
        step = await super().capture_step_context(turn)
        self.steps.append(step)
        return step

    def build_model_input(self, step_context):  # type: ignore[no-untyped-def]
        model_input = super().build_model_input(step_context)
        self.model_inputs.append(model_input)
        return model_input


def _context(*, allowed: tuple[str, ...] | None = ("knowledge_search",)) -> AgentContext:
    return AgentContext(user_id="user", tenant_id="tenant", allowed_tool_names=allowed)


def _turn(context: AgentContext, user_turn: UserTurn | None = None) -> TurnContext:
    settings = ResolvedStepSettings(
        model=None,
        temperature=None,
        max_output_tokens=None,
        parallel_tool_calls=True,
    )
    captured_input = user_turn or UserTurn(
        inputs=(TextInput(text="What is the leave policy?"),)
    )
    resources = list(captured_input.resources)
    known_ids = {resource.id for resource in resources}
    for resource in context.resources:
        if resource.id not in known_ids:
            known_ids.add(resource.id)
            resources.append(resource)
    return TurnContext(
        user_turn=captured_input,
        environment=TurnEnvironmentSnapshot(agent_context=context),
        initial_settings=settings,
        current_settings=settings,
        resources=tuple(resources),
    )


def _session(
    transport: ScriptedResponsesTransport,
    registry: ToolRegistry,
    resource_resolver: RecordingResourceResolver | None = None,
) -> RecordingSession:
    configuration = SessionConfiguration(max_model_turns=3, max_tool_rounds=2)
    return RecordingSession(
        configuration,
        SessionServices(
            model=transport,
            tool_registry=registry,
            resource_resolver=resource_resolver,
        ),
        ContextManager(configuration=configuration),
    )


class RecordingResourceResolver:
    def __init__(self) -> None:
        self.materialized: list[ResourceRef] = []
        self.read_resources: list[ResourceRef] = []

    async def inspect(self, resource: ResourceRef) -> dict[str, object]:
        return {"id": resource.id}

    async def read(
        self, resource: ResourceRef, *, offset: int, limit: int | None, max_characters: int
    ) -> ResourceText:
        self.read_resources.append(resource)
        return ResourceText("resource text", 1, 1, 1)

    async def materialize(self, resource: ResourceRef):  # type: ignore[no-untyped-def]
        self.materialized.append(resource)
        return (InputImage(image_url=f"https://resource.test/{resource.id}"),)


@pytest.mark.asyncio
async def test_generic_attachment_stays_lazy_until_a_resource_tool_reads_it() -> None:
    configuration = SessionConfiguration()
    manager = ContextManager(configuration=configuration)
    resolver = RecordingResourceResolver()
    file = ResourceRef(
        id="file-1", name="plan.pdf", mime_type="application/pdf", size_bytes=12
    )

    turn = _turn(
        _context(),
        UserTurn(
            inputs=(
                TextInput(text="Review this plan"),
                AttachmentInput(attachment=AttachmentRef(resource=file)),
            )
        ),
    )
    conversation = ConversationState()
    await manager.start_turn(conversation, turn, resolver)

    assert resolver.materialized == []
    assert conversation.items[-1].content == (InputText(text="Review this plan"),)


@pytest.mark.asyncio
async def test_image_input_materializes_as_native_model_content() -> None:
    configuration = SessionConfiguration()
    manager = ContextManager(configuration=configuration)
    resolver = RecordingResourceResolver()
    image = ResourceRef(id="image-1", name="chart.png", mime_type="image/png")

    turn = _turn(
        _context(),
        UserTurn(inputs=(TextInput(text="What does this chart show?"), ImageInput(image))),
    )
    conversation = ConversationState()
    await manager.start_turn(conversation, turn, resolver)

    assert resolver.materialized == [image]
    assert conversation.items[-1].content == (
        InputText(text="What does this chart show?"),
        InputImage(image_url="https://resource.test/image-1"),
    )


@pytest.mark.asyncio
async def test_context_manager_replays_a_plain_recency_window_in_order() -> None:
    """No relevance filter: a follow-up keeps what "it" refers to."""

    configuration = SessionConfiguration(max_history_messages=5)
    manager = ContextManager(configuration=configuration)
    context = AgentContext(
        user_id="user",
        tenant_id="tenant",
        history=(
            ConversationMessage(role="user", content="Oldest question."),
            ConversationMessage(role="assistant", content="Oldest answer."),
            ConversationMessage(role="user", content="Chính sách nghỉ phép là gì?"),
            ConversationMessage(role="assistant", content="Nhân viên có 20 ngày phép."),
            ConversationMessage(role="user", content="Discuss the office party."),
            ConversationMessage(role="assistant", content="The party is on Friday."),
        ),
    )

    turn = _turn(context, UserTurn(inputs=(TextInput(text="Can it carry over?"),)))
    conversation = ConversationState()
    await manager.start_turn(conversation, turn, RecordingResourceResolver())

    assert [
        (item.role, item.content[0].text) for item in conversation.items
    ] == [
        # The window starts at a user message; the orphaned answer is dropped.
        ("user", "Chính sách nghỉ phép là gì?"),
        ("assistant", "Nhân viên có 20 ngày phép."),
        ("user", "Discuss the office party."),
        ("assistant", "The party is on Friday."),
        ("user", "Can it carry over?"),
    ]


@pytest.mark.asyncio
async def test_generic_resource_is_read_only_after_the_model_calls_a_tool() -> None:
    file = ResourceRef(id="file-1", name="plan.txt", mime_type="text/plain")
    resolver = RecordingResourceResolver()
    transport = ScriptedResponsesTransport(
        [
            [
                *created("resp_a"),
                *function_call(
                    item_id="fc_1",
                    output_index=0,
                    call_id="call_1",
                    name="read_resource",
                    argument_deltas=[_READ_FILE_1],
                ),
                *completed("resp_a"),
            ],
            [
                *created("resp_b"),
                *message(item_id="msg_1", output_index=0, deltas=["Reviewed."], phase="final_answer"),
                *completed("resp_b"),
            ],
        ]
    )
    registry = ToolRegistry()
    registry.register(ReadResource())
    session = _session(transport, registry, resolver)
    turn = _turn(
        _context(allowed=("read_resource",)),
        UserTurn(
            inputs=(
                TextInput(text="Review the plan"),
                AttachmentInput(attachment=AttachmentRef(resource=file)),
            )
        ),
    )

    events = [event async for event in run_turn(session, turn)]

    assert resolver.read_resources == [file]
    # Resources are per-turn context: a developer message right before the
    # user's message, never part of the static instructions.
    assert "<resource_id>" not in transport.requests[0]["instructions"]
    assert transport.requests[0]["input"][-2]["role"] == "developer"
    assert "<resource_id>file-1</resource_id>" in transport.requests[0]["input"][-2]["content"]
    output = next(
        event.item
        for event in events
        if event.type == "response.output_item.done"
        and event.item.type == "function_call_output"
    )
    assert output.output == "resource text"


@pytest.mark.asyncio
async def test_turn_recaptures_step_and_returns_to_model_after_a_tool() -> None:
    transport = ScriptedResponsesTransport(
        [
            [
                *created("resp_a"),
                *function_call(
                    item_id="fc_1",
                    output_index=0,
                    call_id="call_1",
                    name="knowledge_search",
                    argument_deltas=['{"query":"leave"}'],
                ),
                *completed("resp_a"),
            ],
            [
                *created("resp_b"),
                *message(item_id="msg_1", output_index=0, deltas=["Leave is 20 days."], phase="final_answer"),
                *completed("resp_b"),
            ],
        ]
    )
    lookup = Lookup()
    registry = ToolRegistry()
    registry.register(lookup)
    session = _session(transport, registry)

    events = [event async for event in run_turn(session, _turn(_context()))]

    assert len(session.steps) == 2
    assert session.steps[0] is not session.steps[1]
    assert lookup.invocations[0].step_context is session.steps[0]
    assert transport.requests[1]["input"][-1]["type"] == "function_call_output"
    tool_output = next(
        event.item
        for event in events
        if event.type == "response.output_item.done"
        and event.item.type == "function_call_output"
    )
    assert tool_output.output == "found leave"
    activities = [
        event for event in events if event.type in {"tool_started", "tool_completed"}
    ]
    assert [event.type for event in activities] == ["tool_started", "tool_completed"]
    assert activities[0].call_id == "call_1"
    assert activities[0].tool_name == "knowledge_search"
    assert activities[1].status == "completed"
    assert events[-1].type == "response.completed"


DOC_A = "8c1f2d3e-0000-4000-8000-00000000000a"
DOC_B = "8c1f2d3e-0000-4000-8000-00000000000b"


class FindingLookup(Lookup):
    """A search whose evidence spans documents, one of them twice (its best passage first)."""

    async def handle(self, invocation: ToolInvocation) -> ToolOutput:
        facts = DocumentFacts(mime_type="application/pdf", file_name="leave.pdf", updated_at=datetime(2026, 11, 1, tzinfo=UTC), collection_title="HR")
        hits = [
            (DOC_A, "c1", "Leave policy", ("texts/4",), "Leave > Annual", 4),
            (DOC_B, "c2", "Handbook", ("texts/0",), "", None),
            (DOC_A, "c3", "Leave policy", ("tables/1",), "Leave > Carry-over", 9),
        ]
        return ToolOutput(
            content="found",
            evidence=[
                Evidence(
                    id=chunk,
                    item_id=item,
                    chunk_id=chunk,
                    title=title,
                    content=f"{title} text",
                    target=CitationTarget(item_id=UUID(item), revision_number=3, structure_version="0123456789abcdef", refs=refs, quote=f"{title} quote", location=location, highlights=(Highlight(page=page),) if page else ()),
                    document=facts if item == DOC_A else None,
                )
                for item, chunk, title, refs, location, page in hits
            ],
        )


@pytest.mark.asyncio
async def test_a_finished_search_reports_the_documents_it_found_before_the_answer() -> None:
    transport = ScriptedResponsesTransport(
        [
            [*created("resp_a"), *function_call(item_id="fc_1", output_index=0, call_id="call_1", name="knowledge_search", argument_deltas=['{"query":"leave"}']), *completed("resp_a")],
            [*created("resp_b"), *message(item_id="msg_1", output_index=0, deltas=["Leave is 20 days."], phase="final_answer"), *completed("resp_b")],
        ]
    )
    registry = ToolRegistry()
    registry.register(FindingLookup())

    events = [event async for event in run_turn(_session(transport, registry), _turn(_context()))]

    done = next(event for event in events if event.type == "tool_completed")
    a, b = done.sources
    assert (a.item, a.title, a.mime_type, a.file_name, a.collection, a.update_time) == (
        f"workspaces/tenant/items/{DOC_A}", "Leave policy", "application/pdf", "leave.pdf", "HR", "2026-11-01T00:00:00+00:00",
    )
    # The best match of the document: the first of its evidence.
    assert (a.revision, a.structure_version, a.refs, a.quote, a.location, a.highlights) == (
        f"workspaces/tenant/items/{DOC_A}/revisions/3", "0123456789abcdef", ["texts/4"], "Leave policy quote", "Leave > Annual", [{"pageNumber": 4, "boxes": []}],
    )
    assert (b.item, b.refs, b.location, b.highlights, b.collection) == (f"workspaces/tenant/items/{DOC_B}", ["texts/0"], "", [], None)
    # Facts, not metrics.
    assert set(done.model_dump(exclude_none=True)) == {"type", "sequence_number", "call_id", "tool_name", "status", "sources"}
    first_text = next(i for i, event in enumerate(events) if event.type == "response.output_text.delta")
    assert events.index(done) < first_text


@pytest.mark.asyncio
async def test_step_context_is_immutable_and_model_input_is_materialized_per_step() -> None:
    file = ResourceRef(id="file-1", name="plan.txt", mime_type="text/plain")
    transport = ScriptedResponsesTransport(
        [
            [
                *created("resp_a"),
                *function_call(
                    item_id="fc_1",
                    output_index=0,
                    call_id="call_1",
                    name="read_resource",
                    argument_deltas=[_READ_FILE_1],
                ),
                *completed("resp_a"),
            ],
            [
                *created("resp_b"),
                *message(item_id="msg_1", output_index=0, deltas=["Done."], phase="final_answer"),
                *completed("resp_b"),
            ],
        ]
    )
    registry = ToolRegistry()
    registry.register(ReadResource())
    session = _session(transport, registry, RecordingResourceResolver())
    turn = _turn(
        _context(allowed=("read_resource",)),
        UserTurn(
            inputs=(
                TextInput(text="Review this plan"),
                AttachmentInput(attachment=AttachmentRef(resource=file)),
            )
        ),
    )

    _ = [event async for event in run_turn(session, turn)]

    first, second = session.steps
    assert tuple(field.name for field in fields(first)) == (
        "turn_id",
        "step_index",
        "settings",
        "sandbox_guidance",
        "resources",
        "tool_names",
        "workspace_instructions",
        "mode_instructions",
        "mode_skills",
        "tools_enabled",
        "tool_required",
        "limit",
    )
    assert first.turn_id == turn.id
    assert first.step_index == 1
    assert first.resources == (file,)
    assert first.tool_names == ("read_resource",)
    assert first.sandbox_guidance is None
    assert first.tools_enabled is True
    first_input, second_input = session.model_inputs
    assert first_input.input_items[-1].role == "user"
    assert first_input.input_items[-2].role == "developer"
    assert "<resource_id>file-1</resource_id>" in first_input.input_items[-2].content[0].text
    assert first_input.instructions == second_input.instructions
    assert "<resource_id>" not in first_input.instructions
    assert len(second_input.input_items) > len(first_input.input_items)
    assert second_input.input_items[-1].type == "function_call_output"


@pytest.mark.asyncio
async def test_step_router_is_captured_from_current_turn_visibility() -> None:
    transport = ScriptedResponsesTransport([])
    registry = ToolRegistry()
    registry.register(Lookup())
    session = _session(transport, registry)
    turn = _turn(_context())

    first = await session.capture_step_context(turn)
    turn.environment = TurnEnvironmentSnapshot(agent_context=_context(allowed=()))
    second = await session.capture_step_context(turn)

    assert first.tool_names == ("knowledge_search",)
    assert second.tool_names == ()


@pytest.mark.asyncio
async def test_the_model_is_told_which_files_came_with_the_message_and_which_came_before() -> None:
    """A question rarely names its file, and a follow-up hardly ever does."""
    attached = ResourceRef(id="rules", name="Rules.pdf", mime_type="application/pdf")
    earlier = ResourceRef(id="travel-policy", name="Travel policy.pdf", mime_type="application/pdf")
    context = AgentContext(user_id="user", tenant_id="tenant", resources=(earlier, attached))
    session = _session(ScriptedResponsesTransport([]), ToolRegistry())
    turn = _turn(
        context,
        UserTurn(
            inputs=(
                TextInput(text="When is a student warned?"),
                AttachmentInput(attachment=AttachmentRef(resource=attached)),
            )
        ),
    )

    step = await session.capture_step_context(turn)

    model_input = session.build_model_input(step)
    told = model_input.input_items[-2].content[0].text
    with_message = told[told.index("<attached_to_this_message>") : told.index("</attached_to_this_message>")]
    before = told[told.index("<from_earlier_messages>") : told.index("</from_earlier_messages>")]
    assert "<resource_id>rules</resource_id>" in with_message
    assert "<resource_id>travel-policy</resource_id>" in before
    # Each once: a file attached again is the message's own.
    assert told.count("<resource_id>") == 2
    assert "<resource_id>" not in model_input.instructions
    assert step.resources == (attached, earlier)


@pytest.mark.asyncio
async def test_a_message_with_a_file_is_not_answered_before_something_is_opened() -> None:
    registry = ToolRegistry()
    registry.register(Lookup())
    session = _session(ScriptedResponsesTransport([]), registry)
    document = ResourceRef(id="rules", name="Rules.pdf", mime_type="application/pdf")
    picture = ResourceRef(id="photo", name="Photo.png", mime_type="image/png")

    async def choice(*files: ResourceRef, calls: int = 0) -> object:
        inputs = (TextInput(text="When?"), *(AttachmentInput(attachment=AttachmentRef(resource=file)) for file in files))
        turn = _turn(_context(allowed=None), UserTurn(inputs=inputs))
        turn.tool_call_count = calls
        step = await session.capture_step_context(turn)
        return session.build_model_input(step).prompt(previous_response_id=None).tool_choice

    assert await choice(document) == "required"
    # Once it has been opened, and for a message of words or pictures, the model decides.
    assert await choice(document, calls=1) == "auto"
    assert await choice() == "auto"
    assert await choice(picture) == "auto"


@pytest.mark.asyncio
async def test_model_input_keeps_reasoning_required_by_a_retained_function_call() -> None:
    session = _session(ScriptedResponsesTransport([]), ToolRegistry())
    turn = _turn(_context())
    await session.capture_step_context(turn)
    reasoning = ReasoningItem(id="rs_1", encrypted_content="x" * 20_000)
    call = FunctionCallItem(
        id="fc_1",
        call_id="call_1",
        name="knowledge_search",
        arguments='{"query":"leave"}',
    )
    output = FunctionCallOutputItem(call_id="call_1", output="found leave")
    session.record((reasoning, call, output))

    step = await session.capture_step_context(turn)
    model_input = session.build_model_input(step)

    assert model_input.input_items[-3:] == (reasoning, call, output)


class _ExportedFiles:
    """A request workspace that already exported one file in this turn."""

    guidance = "Commands run in /home/sandbox."

    def __init__(self, *artifacts: SandboxArtifact) -> None:
        self.artifacts = artifacts


@pytest.mark.asyncio
async def test_sandbox_guidance_is_static_and_run_shell_needs_a_sandbox() -> None:
    registry = ToolRegistry()
    registry.register(Lookup())
    registry.register(RunShell(max_timeout_seconds=60, max_result_characters=12_000))
    context = _context(allowed=None)
    without = _session(ScriptedResponsesTransport([]), registry)
    configuration = SessionConfiguration(max_model_turns=3, max_tool_rounds=2)
    with_sandbox = RecordingSession(
        configuration,
        SessionServices(
            model=ScriptedResponsesTransport([]),
            tool_registry=registry,
            sandbox_runtime=_ExportedFiles(),
        ),
        ContextManager(configuration=configuration),
    )

    plain = await without.capture_step_context(_turn(context))
    turn = _turn(context)
    first = await with_sandbox.capture_step_context(turn)
    second = await with_sandbox.capture_step_context(turn)

    assert plain.tool_names == ("knowledge_search",)
    assert plain.sandbox_guidance is None
    # The prompt's own <sandbox> guidance is static; the runtime's facts come only with a sandbox.
    assert "Commands run in /home/sandbox." not in without.build_model_input(plain).instructions
    assert set(first.tool_names) == {"knowledge_search", "run_shell"}
    instructions = with_sandbox.build_model_input(first).instructions
    assert "<sandbox>Commands run in /home/sandbox.</sandbox>" in instructions
    # A cache-stable prefix: the same instructions on every step.
    assert with_sandbox.build_model_input(second).instructions == instructions


@pytest.mark.asyncio
async def test_a_saved_file_is_attached_once_to_the_answer_that_presents_it() -> None:
    """Restored conversations rebuild file cards from this annotation alone."""

    report = SandboxArtifact(
        id=str(UUID(int=44)), title="report.xlsx", name="report.xlsx",
        mime_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        revision=2, size_bytes=1900, updated_at="2026-10-04T00:00:00Z",
    )
    transport = ScriptedResponsesTransport(
        [
            [
                *created("resp_a"),
                *message(item_id="msg_1", output_index=0, deltas=["Saved the report."], phase="commentary"),
                *function_call(
                    item_id="fc_1", output_index=1, call_id="call_1",
                    name="knowledge_search", argument_deltas=['{"query":"leave"}'],
                ),
                *completed("resp_a"),
            ],
            [
                *created("resp_b"),
                *message(item_id="msg_2", output_index=0, deltas=["Here it is."], phase="final_answer"),
                *completed("resp_b"),
            ],
        ]
    )
    registry = ToolRegistry()
    registry.register(Lookup())
    configuration = SessionConfiguration(max_model_turns=3, max_tool_rounds=2)
    session = RecordingSession(
        configuration,
        SessionServices(model=transport, tool_registry=registry, sandbox_runtime=_ExportedFiles(report)),
        ContextManager(configuration=configuration),
    )

    events = [event async for event in run_turn(session, _turn(_context()))]

    messages = [
        event.item for event in events
        if event.type == "response.output_item.done" and event.item.type == "message"
    ]
    artifact_annotations = [
        [annotation for annotation in item.content[0].annotations if annotation["type"] == "bomesh:artifact"]
        for item in messages
    ]
    end = len("Saved the report.")
    assert artifact_annotations == [
        [{
            "type": "bomesh:artifact",
            "start_index": end,
            "end_index": end,
            "artifact": report.reference(),
        }],
        [],
    ]


class SlowTool(Lookup):
    """A tool that outruns the session budget but declares its own."""

    def __init__(self, *, declared: float | None) -> None:
        super().__init__()
        self._declared = declared

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="knowledge_search",
            description="Search knowledge.",
            input_schema={
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
                "additionalProperties": False,
            },
            timeout_seconds=self._declared,
        )

    async def handle(self, invocation: ToolInvocation) -> ToolOutput:
        await asyncio.sleep(0.15)
        return await super().handle(invocation)


async def _run_slow_tool(declared: float | None) -> str:
    transport = ScriptedResponsesTransport([])
    registry = ToolRegistry()
    registry.register(SlowTool(declared=declared))
    session = _session(transport, registry)
    turn = _turn(_context())
    step = await session.capture_step_context(turn)
    batch = await ToolOrchestrator(
        timeout_seconds=0.05,
        max_output_characters=1_000,
    ).execute(
        (FunctionCallItem(call_id="call_1", name="knowledge_search", arguments='{"query":"leave"}'),),
        session=session,
        turn=turn,
        step_context=step,
        tool_router=session.tool_router(step),
        resources=step.resources,
        remaining_calls=1,
    )
    return batch.output_items[0].output


@pytest.mark.asyncio
async def test_a_tool_declaring_its_own_budget_outlives_the_session_timeout() -> None:
    """A slow tool with its own budget must not be cancelled by the shared budget."""

    assert await _run_slow_tool(declared=5.0) == "found leave"


@pytest.mark.asyncio
async def test_a_tool_without_its_own_budget_still_uses_the_session_timeout() -> None:
    assert await _run_slow_tool(declared=None) == "Tool error: Tool execution timed out."


@pytest.mark.asyncio
async def test_hidden_tool_call_is_rejected_by_the_originating_step_router() -> None:
    transport = ScriptedResponsesTransport([])
    lookup = Lookup()
    registry = ToolRegistry()
    registry.register(lookup)
    session = _session(transport, registry)
    turn = _turn(_context(allowed=()))
    step = await session.capture_step_context(turn)

    batch = await ToolOrchestrator(
        timeout_seconds=1,
        max_output_characters=1_000,
    ).execute(
        (FunctionCallItem(call_id="call_1", name="knowledge_search", arguments='{"query":"leave"}'),),
        session=session,
        turn=turn,
        step_context=step,
        tool_router=session.tool_router(step),
        resources=step.resources,
        remaining_calls=1,
    )

    assert lookup.invocations == []
    assert batch.executed_call_count == 0
    assert batch.output_items[0].output == "Tool error: Tool is not exposed for this sampling step."


class Workspace:
    """A bound request workspace: scripted shell runs, written files, exports."""

    guidance = "Commands run in /home/sandbox/work."

    def __init__(self, *, bound: bool = True, runs: tuple[ShellRun, ...] = ()) -> None:
        self.bound = bound
        self.runs = list(runs)
        self.written: dict[str, bytes] = {}
        self.exports: list[str] = []
        self.artifacts: tuple[SandboxArtifact, ...] = ()

    async def run_commands(self, commands: tuple[str, ...], *, timeout_seconds: int | None) -> ShellRun:
        return self.runs.pop(0)

    async def write_file(self, path: str, content: bytes) -> str:
        self.written[path] = content
        return path

    async def read_file(self, path: str, *, max_bytes: int) -> bytes:
        return b"clean"

    async def promote_file(self, file_name: str, *, summary: str, source_ids: tuple[str, ...]) -> SandboxArtifact:
        self.exports.append(file_name)
        artifact = SandboxArtifact(
            id=str(UUID(int=len(self.exports))), title=file_name, name=file_name.rsplit("/", 1)[-1],
            mime_type="text/plain", revision=1, size_bytes=5, updated_at=None,
        )
        self.artifacts = (*self.artifacts, artifact)
        return artifact


def _workspace_session(
    transport: ScriptedResponsesTransport,
    registry: ToolRegistry,
    workspace: Workspace,
    configuration: SessionConfiguration | None = None,
) -> RecordingSession:
    configuration = configuration or SessionConfiguration(max_model_turns=3, max_tool_rounds=2)
    return RecordingSession(
        configuration,
        SessionServices(model=transport, tool_registry=registry, sandbox_runtime=workspace),
        ContextManager(configuration=configuration),
    )


class Verbose(Lookup):
    """A tool whose result is far longer than one observation may be."""

    def __init__(self, *, name: str = "knowledge_search", repeatable: bool = False) -> None:
        super().__init__()
        self._name = name
        self._repeatable = repeatable

    def spec(self) -> ToolSpec:
        return ToolSpec(
            name=self._name,
            description="Produce output.",
            input_schema={"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"], "additionalProperties": False},
            repeatable=self._repeatable,
        )

    async def handle(self, invocation: ToolInvocation) -> ToolOutput:
        self.invocations.append(invocation)
        return ToolOutput(content="\n".join(f"line {index}" for index in range(500)))


async def _execute(session: Session, turn: TurnContext, *calls: FunctionCallItem, max_output_characters: int = 1_000):  # type: ignore[no-untyped-def]
    step = await session.capture_step_context(turn)
    return await ToolOrchestrator(timeout_seconds=1, max_output_characters=max_output_characters).execute(
        calls,
        session=session,
        turn=turn,
        step_context=step,
        tool_router=session.tool_router(step),
        resources=step.resources,
        remaining_calls=len(calls),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("bound", [True, False])
async def test_a_long_result_is_cut_and_spilled_into_a_bound_sandbox(bound: bool) -> None:
    registry = ToolRegistry()
    registry.register(Verbose())
    workspace = Workspace(bound=bound)
    session = _workspace_session(ScriptedResponsesTransport([]), registry, workspace)
    call = FunctionCallItem(call_id="call_1", name="knowledge_search", arguments='{"query":"all"}')

    batch = await _execute(session, _turn(_context()), call)

    output = batch.output_items[0].output
    head, notice = output.rsplit("\n", 1)
    omitted = 500 - len(head.splitlines())
    assert len(output) <= 1_000
    assert head.endswith(f"line {499 - omitted}")
    if bound:
        assert notice == f"[output truncated: {omitted} more lines; full output in ~/work/.tool-output/call_1.txt]"
        assert workspace.written["~/work/.tool-output/call_1.txt"].decode() == "\n".join(f"line {index}" for index in range(500))
    else:
        assert notice == f"[output truncated: {omitted} more lines; the rest was omitted]"
        assert workspace.written == {}


@pytest.mark.asyncio
async def test_repeatable_tools_are_exempt_from_the_duplicate_call_guard() -> None:
    once, again = Verbose(name="search"), Verbose(name="check", repeatable=True)
    registry = ToolRegistry()
    registry.register(once)
    registry.register(again)
    session = _workspace_session(ScriptedResponsesTransport([]), registry, Workspace())
    turn = _turn(_context(allowed=None))
    calls = (
        FunctionCallItem(call_id="call_1", name="search", arguments='{"query":"q"}'),
        FunctionCallItem(call_id="call_2", name="check", arguments='{"query":"q"}'),
    )

    await _execute(session, turn, *calls, max_output_characters=50_000)
    repeated = await _execute(session, turn, *calls, max_output_characters=50_000)

    assert (len(once.invocations), len(again.invocations)) == (1, 2)
    assert repeated.output_items[0].output == "Tool error: This exact tool request was already executed in this run."
    assert repeated.executed_call_count == 1


def _shell_call(call_id: str, *commands: str) -> list[Any]:
    return function_call(
        item_id=f"fc_{call_id}", output_index=0, call_id=call_id, name="run_shell",
        argument_deltas=[json.dumps({"commands": list(commands), "timeout_seconds": None})],
    )


def _result(command: str, *, exit_code: int | None = 0) -> ShellCommandResult:
    return ShellCommandResult(command=command, stdout="", stderr="", exit_code=exit_code, timed_out=exit_code is None)


@pytest.mark.asyncio
async def test_run_shell_records_writes_checks_skills_and_sandbox_limits_once() -> None:
    commands = (
        "python build.py",
        "soffice --headless --convert-to pdf --outdir ~/work ../outputs/report.xlsx",
        "cat /skills/xlsx/SKILL.md",
        "sleep 999",
        "python huge.py",
    )
    transport = ScriptedResponsesTransport([
        [*created("resp_a"), *_shell_call("call_1", *commands), *completed("resp_a")],
        [*created("resp_b"), *_shell_call("call_2", "sleep 1000"), *completed("resp_b")],
        [*created("resp_c"), *message(item_id="msg_1", output_index=0, deltas=["Done."], phase="final_answer"), *completed("resp_c")],
    ])
    workspace = Workspace(runs=(
        ShellRun(
            results=(_result(commands[0]), _result(commands[1]), _result(commands[2]), _result(commands[3], exit_code=None), _result(commands[4], exit_code=137)),
            changed_files=("outputs/report.xlsx", "work/report.pdf"),
        ),
        ShellRun(results=(_result("sleep 1000", exit_code=None),)),
    ))
    registry = ToolRegistry()
    registry.register(RunShell(max_timeout_seconds=60, max_result_characters=12_000))
    session = _workspace_session(
        transport, registry, workspace, SessionConfiguration(max_model_turns=4, max_tool_rounds=3)
    )
    turn = _turn(_context(allowed=None))

    events = [event async for event in run_turn(session, turn)]

    assert turn.files.written_under("~/outputs") == ("~/outputs/report.xlsx",)
    # Rendering produced a page; only reading it back would verify the file.
    assert not turn.files.verified_since_write("~/outputs/report.xlsx")
    assert turn.skills_read == ["xlsx"]
    assert [event.data for event in events if event.type == "tool_progress"] == [{"skill": "xlsx"}]
    assert [event.limit for event in events if event.type == "runtime_limit"] == ["command_timeout", "resources"]
    assert events[-1].type == "response.completed"


@pytest.mark.asyncio
async def test_a_spent_budget_still_presents_the_outputs_and_answers() -> None:
    transport = ScriptedResponsesTransport([
        [*created("resp_a"), *_shell_call("call_1", "python build.py"), *completed("resp_a")],
        [
            *created("resp_b"),
            *_shell_call("call_2", "python more.py"),
            *function_call(item_id="fc_3", output_index=1, call_id="call_3", name="export_sandbox_file", argument_deltas=['{"file_name":"~/outputs/r.txt"}']),
            *completed("resp_b"),
        ],
        [*created("resp_c"), *message(item_id="msg_1", output_index=0, deltas=["Saved r.txt; the chart is unfinished."], phase="final_answer"), *completed("resp_c")],
    ])
    workspace = Workspace(runs=(ShellRun(results=(_result("python build.py"),), changed_files=("outputs/r.txt",)),))
    registry = ToolRegistry()
    registry.register(RunShell(max_timeout_seconds=60, max_result_characters=12_000))
    registry.register(ExportSandboxFile(checks=()))
    session = _workspace_session(
        transport, registry, workspace, SessionConfiguration(max_model_turns=3, max_tool_rounds=1)
    )

    events = [event async for event in run_turn(session, _turn(_context(allowed=None)))]

    limits = [event for event in events if event.type == "runtime_limit"]
    assert [event.limit for event in limits] == ["steps"]
    wrap_up = transport.requests[1]
    assert wrap_up["tool_choice"] == "auto"
    assert "Present the valid output files you already have with export_sandbox_file" in wrap_up["input"][-1]["content"]
    refused, saved = [item["output"] for item in transport.requests[2]["input"][-2:]]
    assert refused == "Tool error: Tool is not exposed for this sampling step."
    assert saved.startswith("Saved r.txt as a conversation artifact")
    assert workspace.exports == ["~/outputs/r.txt"]
    assert events[-1].type == "response.completed"


@pytest.mark.asyncio
async def test_a_turn_past_its_deadline_answers_without_tools() -> None:
    transport = ScriptedResponsesTransport([
        [*created("resp_a"), *function_call(item_id="fc_1", output_index=0, call_id="call_1", name="knowledge_search", argument_deltas=['{"query":"leave"}']), *completed("resp_a")],
        [*created("resp_b"), *message(item_id="msg_1", output_index=0, deltas=["Partly done."], phase="final_answer"), *completed("resp_b")],
    ])
    registry = ToolRegistry()
    registry.register(SlowTool(declared=5.0))
    configuration = SessionConfiguration(max_model_turns=3, max_tool_rounds=2, max_turn_seconds=0.05)
    session = _workspace_session(transport, registry, Workspace(), configuration)

    events = [event async for event in run_turn(session, _turn(_context()))]

    assert [(event.limit, event.message) for event in events if event.type == "runtime_limit"] == [
        ("deadline", "The turn reached its time limit (0.05 seconds).")
    ]
    assert transport.requests[1]["tool_choice"] == "none"
    assert "Answer now with what you have" in transport.requests[1]["input"][-1]["content"]
    assert events[-1].type == "response.completed"


def test_a_file_work_turn_gets_the_file_work_budget() -> None:
    configuration = SessionConfiguration()

    assert configuration.limits(file_work=True) == FILE_WORK_LIMITS == TurnLimits(
        max_model_turns=40, max_tool_rounds=36, max_tool_calls=60, max_turn_seconds=600.0
    )
    assert configuration.limits(file_work=False) == TurnLimits(
        max_model_turns=12, max_tool_rounds=8, max_tool_calls=6, max_turn_seconds=None
    )


class PageImage(Lookup):
    async def handle(self, invocation: ToolInvocation) -> ToolOutput:
        return ToolOutput(
            content="Page 1 of ~/work/r.pdf",
            model_content=(InputImage(image_url="data:image/png;base64,iVBORw0KGgo="),),
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", sorted(RESPONSES_PROVIDERS))
async def test_image_results_reach_every_provider_as_one_user_message(provider: str) -> None:
    transport = ScriptedResponsesTransport(
        [
            [*created("resp_a"), *function_call(item_id="fc_1", output_index=0, call_id="call_1", name="knowledge_search", argument_deltas=['{"query":"page"}']), *completed("resp_a")],
            [*created("resp_b"), *message(item_id="msg_1", output_index=0, deltas=["It shows a chart."], phase="final_answer"), *completed("resp_b")],
        ],
        provider=provider,
    )
    registry = ToolRegistry()
    registry.register(PageImage())

    _ = [event async for event in run_turn(_session(transport, registry), _turn(_context()))]

    output, image = transport.requests[1]["input"][-2:]
    assert (output["type"], output["output"]) == ("function_call_output", "Page 1 of ~/work/r.pdf")
    assert image == {
        "type": "message",
        "role": "user",
        "content": [{"type": "input_image", "detail": "auto", "image_url": "data:image/png;base64,iVBORw0KGgo="}],
    }
