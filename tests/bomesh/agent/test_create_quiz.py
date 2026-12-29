"""create_quiz: validates what the model sent, asks the Work port once per call, reports the artifact."""

from __future__ import annotations

import json
import sys
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest

_TESTS_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_TESTS_ROOT))
sys.path.insert(0, str(_TESTS_ROOT.parent / "backend"))

from native_responses import ScriptedResponsesTransport, completed, created, function_call, message

from bomesh.agent import (
    COLLECTION_MIME_TYPE,
    AttachmentInput,
    AttachmentRef,
    ContextManager,
    QuizRequest,
    ResolvedStepSettings,
    ResourceRef,
    ResourceText,
    Session,
    SessionConfiguration,
    SessionServices,
    StartedArtifact,
    TextInput,
    TurnContext,
    TurnEnvironmentSnapshot,
    UserTurn,
)
from bomesh.agent.models import AgentContext
from bomesh.agent.tools import ToolCallSource, ToolInvocation, ToolPayload, ToolRegistry
from bomesh.agent.tools.create_quiz import CreateQuiz
from bomesh.agent.turn import run_turn
from bomesh.errors import FailedPrecondition, InvalidArgument, PermissionDenied
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.iam.authorizer import Principal
from bomesh.services.agent_runtime.work_creator import ArtifactWorkCreator
from bomesh.services.artifacts.quiz import QuizSettings
from bomesh.services.kernel.context import RequestContext

pytestmark = pytest.mark.asyncio

HANDBOOK = ResourceRef(id="1a1d4c2a-0000-4000-8000-000000000001", name="Handbook.pdf", mime_type="application/pdf")
MINUTES = ResourceRef(id="2b1d4c2a-0000-4000-8000-000000000002", name="Minutes.pdf", mime_type="application/pdf")
FOLDER = ResourceRef(id="3c1d4c2a-0000-4000-8000-000000000003", name="Policies", mime_type=COLLECTION_MIME_TYPE)
ARTIFACT_ID = "6f1d4c2a-0000-4000-8000-0000000000aa"


class FakeWorkCreator:
    """The port: records each request; the same ``request_id`` returns the same artifact."""

    def __init__(self, error: Exception | None = None) -> None:
        self.requests: list[QuizRequest] = []
        self.error = error
        self._started: dict[UUID, StartedArtifact] = {}

    @property
    def artifacts(self) -> tuple[StartedArtifact, ...]:
        return tuple(self._started.values())

    async def create_quiz(self, request: QuizRequest) -> StartedArtifact:
        self.requests.append(request)
        if self.error is not None:
            raise self.error
        return self._started.setdefault(
            request.request_id,
            StartedArtifact(
                id=ARTIFACT_ID, kind="QUIZ", title=request.title, operation=f"operations/{len(self._started) + 1}"
            ),
        )


#: The quiz templates the runtime offers (``ListArtifactTemplates`` kind QUIZ), by key.
TEMPLATES = {"exam": "Mock exam", "quick": "Quick check", "deep": "Go deeper"}


def _arguments(**overrides: Any) -> dict[str, Any]:
    return {
        "document_ids": [HANDBOOK.id],
        "title": "Travel quiz",
        "template": None,
        "question_count": 10,
        "difficulty": "balanced",
        "focus": None,
        **overrides,
    }


def _call(arguments: dict[str, Any]) -> list[Any]:
    return [
        *created("resp_call"),
        *function_call(
            item_id="fc_quiz", output_index=0, call_id="call_quiz", name="create_quiz",
            argument_deltas=[json.dumps(arguments)],
        ),
        *completed("resp_call"),
    ]


def _answer() -> list[Any]:
    return [
        *created("resp_answer"),
        *message(item_id="msg_answer", output_index=0, deltas=["Your quiz is being written."], phase="final_answer"),
        *completed("resp_answer"),
    ]


def _turn(*resources: ResourceRef) -> TurnContext:
    settings = ResolvedStepSettings(model=None, temperature=None, max_output_tokens=None, parallel_tool_calls=True)
    attached = tuple(resource for resource in resources if not resource.is_collection)
    return TurnContext(
        user_turn=UserTurn(
            inputs=(
                TextInput(text="Quiz me on these"),
                *(AttachmentInput(attachment=AttachmentRef(resource=resource)) for resource in attached),
            )
        ),
        environment=TurnEnvironmentSnapshot(agent_context=AgentContext(user_id="user", tenant_id="tenant")),
        initial_settings=settings,
        current_settings=settings,
        resources=resources,
    )


def _session(
    transport: ScriptedResponsesTransport, creator: FakeWorkCreator | None, resolver: ScanResolver | None = None
) -> Session:
    registry = ToolRegistry()
    registry.register(CreateQuiz(templates=TEMPLATES))
    configuration = SessionConfiguration(max_model_turns=4, max_tool_rounds=2)
    # No sandbox: the tool does not need one.
    return Session(
        configuration,
        SessionServices(
            model=transport, tool_registry=registry, work_creator=creator, resource_resolver=resolver  # type: ignore[arg-type]
        ),
        ContextManager(configuration=configuration),
    )


class ScanResolver:
    """Reads every document but the scans, whose text only an unreachable service can read."""

    def __init__(self, *scans: ResourceRef) -> None:
        self.scans = scans

    async def read(self, resource: ResourceRef, **bounds: Any) -> ResourceText:
        if resource in self.scans:
            raise ProviderUnavailableError("openrouter", "quota")
        return ResourceText("text", 1, 1, 1)


async def _run(
    creator: FakeWorkCreator | None,
    arguments: dict[str, Any],
    *resources: ResourceRef,
    resolver: ScanResolver | None = None,
):
    transport = ScriptedResponsesTransport([_call(arguments), _answer()])
    session = _session(transport, creator, resolver)
    events = [event async for event in run_turn(session, _turn(*resources))]
    outputs = [item["output"] for item in transport.requests[1]["input"] if item.get("type") == "function_call_output"]
    return events, outputs, transport


async def test_a_quiz_is_asked_for_once_and_reported_as_an_artifact() -> None:
    creator = FakeWorkCreator()

    events, outputs, transport = await _run(
        creator,
        _arguments(document_ids=[HANDBOOK.id, MINUTES.id, HANDBOOK.id], focus="  hotel \n limits ", difficulty="hard"),
        HANDBOOK,
        MINUTES,
    )

    assert "create_quiz" in [tool["name"] for tool in transport.requests[0]["tools"]]
    [request] = creator.requests
    assert request.source_ids == (HANDBOOK.id, MINUTES.id)
    assert (request.title, request.question_count, request.difficulty, request.focus) == (
        "Travel quiz", 10, "hard", "hotel limits",
    )
    progress = [event.data for event in events if event.type == "tool_progress"]
    assert progress == [
        {"artifact": {"id": ARTIFACT_ID, "kind": "QUIZ", "title": "Travel quiz", "operation": "operations/1"}}
    ]
    [output] = outputs
    assert output.startswith("Started the quiz Travel quiz (10 questions, hard).")
    assert f"Its documents: {HANDBOOK.name}, {MINUTES.name}." in output
    assert "do not write the questions yourself" in output


async def test_a_document_the_turn_does_not_have_is_refused_before_the_port() -> None:
    creator = FakeWorkCreator()

    for document in ("6f1d4c2a-0000-4000-8000-0000000000ff", FOLDER.id, "~/outputs/quiz.docx"):
        _, outputs, _ = await _run(creator, _arguments(document_ids=[document]), HANDBOOK, FOLDER)
        assert outputs == [
            f"Tool error: {document} is not a document of this conversation. Use the resource id of an "
            "attached, referenced or found document."
        ]
    _, outputs, _ = await _run(creator, _arguments(title="   "), HANDBOOK)
    assert outputs == ["Tool error: title must not be blank."]
    assert creator.requests == []


async def test_a_scan_nothing_can_read_now_is_named_before_any_quiz_starts() -> None:
    creator = FakeWorkCreator()
    both = _arguments(document_ids=[HANDBOOK.id, MINUTES.id])

    _, refused, _ = await _run(creator, both, HANDBOOK, MINUTES, resolver=ScanResolver(MINUTES))
    assert creator.requests == []
    assert "Minutes.pdf" in refused[0] and "Handbook.pdf" not in refused[0]

    # Without the scan the quiz starts; a reader that works changes nothing.
    _, outputs, _ = await _run(creator, _arguments(), HANDBOOK, MINUTES, resolver=ScanResolver(MINUTES))
    await _run(creator, both, HANDBOOK, MINUTES, resolver=ScanResolver())
    assert outputs[0].startswith("Started the quiz")
    assert [request.source_ids for request in creator.requests] == [(HANDBOOK.id,), (HANDBOOK.id, MINUTES.id)]


async def test_a_topic_alone_is_a_quiz_without_documents() -> None:
    creator = FakeWorkCreator()

    events, outputs, _ = await _run(
        creator, _arguments(document_ids=[], title="Normal forms", focus=" third  normal form ")
    )

    [request] = creator.requests
    assert (request.source_ids, request.title, request.focus) == ((), "Normal forms", "third normal form")
    assert [event.data["artifact"]["title"] for event in events if event.type == "tool_progress"] == ["Normal forms"]
    assert outputs[0].startswith("Started the quiz Normal forms (10 questions, balanced).")


async def test_neither_a_document_nor_a_topic_is_refused_before_the_port() -> None:
    creator = FakeWorkCreator()

    for focus in (None, "", "  \n "):
        _, outputs, _ = await _run(creator, _arguments(document_ids=[], focus=focus), HANDBOOK)
        assert outputs == ["Tool error: Give at least one document id or a focus (the topic)."]
    assert creator.requests == []


async def test_the_count_is_the_number_the_user_names_from_1_to_40() -> None:
    creator = FakeWorkCreator()

    for count in (0, 41, -3):
        _, outputs, _ = await _run(creator, _arguments(question_count=count), HANDBOOK)
        assert outputs == ["Tool error: question_count must be a whole number from 1 to 40, or null."]
    assert creator.requests == []

    for count, said in ((1, "1 question"), (7, "7 questions"), (40, "40 questions")):
        _, outputs, _ = await _run(creator, _arguments(question_count=count), HANDBOOK)
        assert outputs[0].startswith(f"Started the quiz Travel quiz ({said}, balanced).")
    assert [request.question_count for request in creator.requests] == [1, 7, 40]


async def test_without_a_number_the_count_is_left_to_the_generator() -> None:
    creator = FakeWorkCreator()

    _, outputs, _ = await _run(creator, _arguments(question_count=None), HANDBOOK)

    [request] = creator.requests
    assert request.question_count is None
    assert outputs[0].startswith("Started the quiz Travel quiz (as many questions as the material supports, balanced).")


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (
            FailedPrecondition("The work module is turned off in this workspace.", reason="MODULE_DISABLED"),
            "Tool error: The work module is turned off in this workspace.",
        ),
        (
            PermissionDenied("Permission 'items.get' denied on resource 'workspaces/w/items/i' (or it might not exist)."),
            "Tool error: Permission 'items.get' denied on resource 'workspaces/w/items/i' (or it might not exist).",
        ),
        (InvalidArgument.for_field("displayName", "displayName exceeds 512 characters."), "Tool error: displayName exceeds 512 characters."),
    ],
)
async def test_a_service_refusal_reaches_the_model_and_reports_no_artifact(error: Exception, expected: str) -> None:
    creator = FakeWorkCreator(error)

    events, outputs, _ = await _run(creator, _arguments(), HANDBOOK)

    assert outputs == [expected]
    assert [event for event in events if event.type == "tool_progress"] == []


async def test_without_a_port_the_tool_says_so() -> None:
    _, outputs, _ = await _run(None, _arguments(), HANDBOOK)

    assert outputs == ["Tool error: Quizzes cannot be created here."]


def _invocation(
    session: Session, turn: TurnContext, call_id: str, *, resources: tuple[ResourceRef, ...], **arguments: Any
) -> ToolInvocation:
    return ToolInvocation(
        session=session, turn=turn, step_context=None,  # type: ignore[arg-type]
        call_id=call_id, tool_name="create_quiz", source=ToolCallSource.MODEL,
        payload=ToolPayload(arguments=_arguments(**arguments)), resources=resources,
    )


async def test_the_request_id_is_one_per_call_of_a_turn() -> None:
    """Running the same call again cannot make a second quiz; another call or turn is another request."""
    creator = FakeWorkCreator()
    session = _session(ScriptedResponsesTransport([]), creator)
    turn = _turn(HANDBOOK)
    tool = CreateQuiz(templates=TEMPLATES)

    for on, call_id in ((turn, "call_1"), (turn, "call_1"), (turn, "call_2"), (replace(turn, id="turn_other"), "call_1")):
        await tool.handle(_invocation(session, on, call_id, resources=(HANDBOOK,)))

    first, again, other_call, other_turn = (request.request_id for request in creator.requests)
    assert first == again
    assert len({first, other_call, other_turn}) == 3
    assert len(creator.artifacts) == 3


async def test_a_start_applies_only_when_the_message_names_it() -> None:
    """The model may pass a template for a plain request; the quiz then keeps its own size and level."""
    creator = FakeWorkCreator()
    session = _session(ScriptedResponsesTransport([]), creator)
    tool = CreateQuiz(templates={"quick": "Kiểm tra nhanh / Quick check — Five easy questions."})

    for number, message in enumerate(("Tạo câu hỏi trắc nghiệm từ file này", "kiểm tra  nhanh: chương 1", "A quick check, please")):
        turn = replace(_turn(HANDBOOK), user_turn=UserTurn(inputs=(TextInput(text=message),)))
        await tool.handle(
            _invocation(session, turn, f"call_{number}", resources=(HANDBOOK,), template="quick", question_count=None, difficulty=None)
        )

    assert [request.template for request in creator.requests] == [None, "quick", "quick"]


async def test_sources_come_from_the_steps_resources_not_the_live_turn() -> None:
    """Like read_resource: a document a search of the same batch adds to the turn is not yet a source."""
    creator = FakeWorkCreator()
    session = _session(ScriptedResponsesTransport([]), creator)
    turn = _turn(HANDBOOK)
    turn.add_resources((MINUTES,))
    tool = CreateQuiz(templates=TEMPLATES)

    later = await tool.handle(_invocation(session, turn, "call_1", resources=(HANDBOOK,), document_ids=[MINUTES.id]))
    folder = await tool.handle(
        _invocation(session, turn, "call_2", resources=(HANDBOOK, FOLDER), document_ids=[FOLDER.id])
    )
    snapshot = await tool.handle(_invocation(session, turn, "call_3", resources=(HANDBOOK, MINUTES), document_ids=[MINUTES.id]))

    assert (later.metadata["outcome"], folder.metadata["outcome"]) == ("invalid_input", "invalid_input")
    assert snapshot.metadata["outcome"] == "success"
    assert [request.source_ids for request in creator.requests] == [(MINUTES.id,)]


# -- The port ---------------------------------------------------------------------


class RecordingArtifacts:
    """ArtifactResourceService.create: records the call, returns its operation."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def create(self, ctx: Any, workspace_id: UUID, spec: Any, *, request_id: UUID | None) -> Any:
        self.calls.append({"ctx": ctx, "workspace_id": workspace_id, "spec": spec, "request_id": request_id})
        return SimpleNamespace(
            id=UUID("00000000-0000-4000-8000-0000000000bb"),
            target=f"workspaces/{workspace_id}/artifacts/{ARTIFACT_ID}",
        )


async def test_the_port_sends_the_web_quiz_request_as_the_converse_request() -> None:
    service = RecordingArtifacts()
    workspace = UUID("00000000-0000-4000-8000-0000000000cc")
    ctx = RequestContext(
        principal=Principal(UUID(int=7)), authorizer=object(),  # type: ignore[arg-type]
        request_id="req-1", ip_address="203.0.113.9",
    )
    creator = ArtifactWorkCreator(service, ctx=ctx, workspace_id=workspace)  # type: ignore[arg-type]
    request = QuizRequest(
        request_id=UUID("00000000-0000-4000-8000-0000000000dd"),
        source_ids=(HANDBOOK.id, MINUTES.id),
        title="Travel quiz",
        question_count=15,
        difficulty="easy",
        focus="hotel limits",
    )

    first = await creator.create_quiz(request)
    again = await creator.create_quiz(request)

    assert first == again == StartedArtifact(
        id=ARTIFACT_ID, kind="QUIZ", title="Travel quiz", operation="operations/00000000-0000-4000-8000-0000000000bb"
    )
    assert creator.artifacts == (first,)
    call = service.calls[0]
    assert (call["workspace_id"], call["request_id"]) == (workspace, request.request_id)
    # The converse request's own context: its audit event carries the same IP and request id.
    assert call["ctx"] is ctx
    spec = call["spec"]
    assert (spec.kind, spec.display_name, spec.audience, spec.conversation) == ("QUIZ", "Travel quiz", "PRIVATE", None)
    assert spec.source_items == (UUID(HANDBOOK.id), UUID(MINUTES.id))
    assert spec.instructions == "Questions: 15\nDifficulty: easy\nFocus: hotel limits"


async def test_without_a_focus_the_instructions_are_what_generation_reads_back() -> None:
    service = RecordingArtifacts()
    ctx = RequestContext(principal=Principal(UUID(int=7)), authorizer=object())  # type: ignore[arg-type]
    creator = ArtifactWorkCreator(service, ctx=ctx, workspace_id=UUID(int=9))  # type: ignore[arg-type]

    for count, expected in ((5, "Questions: 5\nDifficulty: balanced"), (None, "Difficulty: balanced")):
        service.calls.clear()
        await creator.create_quiz(
            QuizRequest(request_id=UUID(int=1), source_ids=(HANDBOOK.id,), title="Quiz", question_count=count, difficulty="balanced")
        )
        instructions = service.calls[0]["spec"].instructions
        assert instructions == expected
        assert QuizSettings.parse(instructions) == QuizSettings(questions=count, difficulty="balanced")


async def test_a_topic_only_quiz_has_no_source_items_and_its_focus_is_the_request() -> None:
    service = RecordingArtifacts()
    ctx = RequestContext(principal=Principal(UUID(int=7)), authorizer=object())  # type: ignore[arg-type]
    creator = ArtifactWorkCreator(service, ctx=ctx, workspace_id=UUID(int=9))  # type: ignore[arg-type]

    started = await creator.create_quiz(
        QuizRequest(
            request_id=UUID(int=1), source_ids=(), title="Normal forms", question_count=None,
            difficulty="hard", focus="third normal form",
        )
    )

    spec = service.calls[0]["spec"]
    assert (spec.kind, spec.display_name, spec.source_items) == ("QUIZ", "Normal forms", ())
    assert spec.instructions == "Difficulty: hard\nFocus: third normal form"
    assert (started.kind, started.title) == ("QUIZ", "Normal forms")
