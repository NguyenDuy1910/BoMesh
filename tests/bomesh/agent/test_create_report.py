"""create_report: validates what the model sent, asks the Work port once per call, reports the artifact."""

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
    ReportRequest,
    ResolvedStepSettings,
    ResourceRef,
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
from bomesh.agent.tools.create_report import CreateReport
from bomesh.agent.turn import run_turn
from bomesh.errors import FailedPrecondition, InvalidArgument, PermissionDenied
from bomesh.iam.authorizer import Principal
from bomesh.services.agent_runtime.work_creator import ArtifactWorkCreator
from bomesh.services.artifacts.report import layout_schema
from bomesh.services.kernel.context import RequestContext

pytestmark = pytest.mark.asyncio

LECTURE = ResourceRef(id="1a1d4c2a-0000-4000-8000-000000000001", name="Lecture 5.pdf", mime_type="application/pdf")
PAPER = ResourceRef(id="2b1d4c2a-0000-4000-8000-000000000002", name="Codd 1970.pdf", mime_type="application/pdf")
FOLDER = ResourceRef(id="3c1d4c2a-0000-4000-8000-000000000003", name="Databases", mime_type=COLLECTION_MIME_TYPE)
DRAFT = ResourceRef(
    id="4d1d4c2a-0000-4000-8000-000000000004",
    name="My thesis so far.docx",
    mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
)
ARTIFACT_ID = "6f1d4c2a-0000-4000-8000-0000000000aa"
NOT_A_DOCUMENT = (
    "Tool error: {id} is not a document of this conversation. Use the resource id of an "
    "attached, referenced or found document."
)


class FakeWorkCreator:
    """The port: records each request; the same ``request_id`` returns the same artifact."""

    def __init__(self, error: Exception | None = None) -> None:
        self.requests: list[ReportRequest] = []
        self.error = error
        self._started: dict[UUID, StartedArtifact] = {}

    @property
    def artifacts(self) -> tuple[StartedArtifact, ...]:
        return tuple(self._started.values())

    async def create_report(self, request: ReportRequest) -> StartedArtifact:
        self.requests.append(request)
        if self.error is not None:
            raise self.error
        return self._started.setdefault(
            request.request_id,
            StartedArtifact(
                id=ARTIFACT_ID, kind="DRAFT", title=request.title, operation=f"operations/{len(self._started) + 1}"
            ),
        )


#: The report templates the runtime offers (``ListArtifactTemplates`` kind DRAFT), by key.
TEMPLATES = {"course": "Course report", "project": "Project report", "thesis": "Thesis", "internship": "Internship"}


def _tool() -> CreateReport:
    return CreateReport(templates=TEMPLATES, layout_schema=layout_schema())


def _arguments(**overrides: Any) -> dict[str, Any]:
    return {
        "title": "Normal forms in relational design",
        "type": "auto",
        "document_ids": [LECTURE.id],
        "draft_document_id": None,
        "layout": None,
        "requirements": None,
        **overrides,
    }


def _call(arguments: dict[str, Any]) -> list[Any]:
    return [
        *created("resp_call"),
        *function_call(
            item_id="fc_report", output_index=0, call_id="call_report", name="create_report",
            argument_deltas=[json.dumps(arguments)],
        ),
        *completed("resp_call"),
    ]


def _answer() -> list[Any]:
    return [
        *created("resp_answer"),
        *message(item_id="msg_answer", output_index=0, deltas=["Your report is being written."], phase="final_answer"),
        *completed("resp_answer"),
    ]


def _turn(*resources: ResourceRef) -> TurnContext:
    settings = ResolvedStepSettings(model=None, temperature=None, max_output_tokens=None, parallel_tool_calls=True)
    attached = tuple(resource for resource in resources if not resource.is_collection)
    return TurnContext(
        user_turn=UserTurn(
            inputs=(
                TextInput(text="Write my course report on normal forms"),
                *(AttachmentInput(attachment=AttachmentRef(resource=resource)) for resource in attached),
            )
        ),
        environment=TurnEnvironmentSnapshot(agent_context=AgentContext(user_id="user", tenant_id="tenant")),
        initial_settings=settings,
        current_settings=settings,
        resources=resources,
    )


def _session(transport: ScriptedResponsesTransport, creator: FakeWorkCreator | None) -> Session:
    registry = ToolRegistry()
    registry.register(_tool())
    configuration = SessionConfiguration(max_model_turns=4, max_tool_rounds=2)
    # No sandbox: the tool does not need one.
    return Session(
        configuration,
        SessionServices(model=transport, tool_registry=registry, work_creator=creator),
        ContextManager(configuration=configuration),
    )


async def _run(creator: FakeWorkCreator | None, arguments: dict[str, Any], *resources: ResourceRef):
    transport = ScriptedResponsesTransport([_call(arguments), _answer()])
    events = [event async for event in run_turn(_session(transport, creator), _turn(*resources))]
    outputs = [item["output"] for item in transport.requests[1]["input"] if item.get("type") == "function_call_output"]
    return events, outputs, transport


async def test_a_report_is_asked_for_once_and_reported_as_an_artifact() -> None:
    creator = FakeWorkCreator()
    requirements = "  Tối thiểu 20 trang.\n\nReport: thesis\n- Có chương thực nghiệm  "

    events, outputs, transport = await _run(
        creator,
        _arguments(
            title="  Normal forms \n in relational design ",
            type="course",
            document_ids=[LECTURE.id, PAPER.id, LECTURE.id],
            draft_document_id=DRAFT.id,
            requirements=requirements,
        ),
        LECTURE,
        PAPER,
        DRAFT,
    )

    assert "create_report" in [tool["name"] for tool in transport.requests[0]["tools"]]
    [request] = creator.requests
    assert (request.title, request.type) == ("Normal forms in relational design", "course")
    assert (request.source_ids, request.draft_id) == ((LECTURE.id, PAPER.id), DRAFT.id)
    # The person's words reach the generator as written: only the ends are trimmed.
    assert request.requirements == requirements.strip()
    progress = [event.data for event in events if event.type == "tool_progress"]
    assert progress == [
        {
            "artifact": {
                "id": ARTIFACT_ID, "kind": "DRAFT", "title": "Normal forms in relational design",
                "operation": "operations/1",
            }
        }
    ]
    [output] = outputs
    assert output.startswith("Started the report Normal forms in relational design.")
    assert "opened from its card, without a link" in output
    assert "do not write the report yourself" in output


async def test_a_topic_alone_is_enough() -> None:
    creator = FakeWorkCreator()

    _, outputs, _ = await _run(creator, _arguments(document_ids=[], requirements="   "))

    [request] = creator.requests
    assert (request.type, request.source_ids, request.draft_id, request.requirements) == ("auto", (), None, None)
    assert outputs[0].startswith("Started the report Normal forms in relational design.")


async def test_a_resource_that_is_not_a_document_of_the_turn_is_refused_before_the_port() -> None:
    creator = FakeWorkCreator()

    for document in ("6f1d4c2a-0000-4000-8000-0000000000ff", FOLDER.id, "~/outputs/report.docx"):
        _, outputs, _ = await _run(creator, _arguments(document_ids=[LECTURE.id, document]), LECTURE, FOLDER)
        assert outputs == [NOT_A_DOCUMENT.format(id=document)]
    _, outputs, _ = await _run(creator, _arguments(title="   "), LECTURE)
    assert outputs == ["Tool error: title must not be blank."]
    assert creator.requests == []


async def test_a_draft_that_is_not_a_document_of_the_turn_is_refused_before_the_port() -> None:
    creator = FakeWorkCreator()

    for draft in (DRAFT.id, FOLDER.id, "~/work/draft.docx"):
        # DRAFT is not among this turn's resources.
        _, outputs, _ = await _run(creator, _arguments(draft_document_id=draft), LECTURE, FOLDER)
        assert outputs == [NOT_A_DOCUMENT.format(id=draft)]
    assert creator.requests == []


async def test_the_type_is_auto_or_a_template_key() -> None:
    creator = FakeWorkCreator()

    for type_ in ("Thesis", "khóa luận", "lesson_plan", "", "course report"):
        _, outputs, _ = await _run(creator, _arguments(type=type_), LECTURE)
        assert outputs[0].startswith("Tool error:"), outputs
    assert creator.requests == []

    for type_ in ("auto", *TEMPLATES):
        await _run(creator, _arguments(type=type_), LECTURE)
    assert [request.type for request in creator.requests] == ["auto", *TEMPLATES]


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

    events, outputs, _ = await _run(creator, _arguments(), LECTURE)

    assert outputs == [expected]
    assert [event for event in events if event.type == "tool_progress"] == []


async def test_without_a_port_the_tool_says_so() -> None:
    _, outputs, _ = await _run(None, _arguments(), LECTURE)

    assert outputs == ["Tool error: Reports cannot be created here."]


def _invocation(
    session: Session, turn: TurnContext, call_id: str, *, resources: tuple[ResourceRef, ...], **arguments: Any
) -> ToolInvocation:
    return ToolInvocation(
        session=session, turn=turn, step_context=None,  # type: ignore[arg-type]
        call_id=call_id, tool_name="create_report", source=ToolCallSource.MODEL,
        payload=ToolPayload(arguments=_arguments(**arguments)), resources=resources,
    )


async def test_the_request_id_is_one_per_call_of_a_turn() -> None:
    """Running the same call again cannot make a second report; another call or turn is another request."""
    creator = FakeWorkCreator()
    session = _session(ScriptedResponsesTransport([]), creator)
    turn = _turn(LECTURE)
    tool = _tool()

    for on, call_id in ((turn, "call_1"), (turn, "call_1"), (turn, "call_2"), (replace(turn, id="turn_other"), "call_1")):
        await tool.handle(_invocation(session, on, call_id, resources=(LECTURE,)))

    first, again, other_call, other_turn = (request.request_id for request in creator.requests)
    assert first == again
    assert len({first, other_call, other_turn}) == 3
    assert len(creator.artifacts) == 3


async def test_a_report_and_a_quiz_of_the_same_call_are_different_requests() -> None:
    """Each tool derives its ``requestId`` in its own namespace."""
    from bomesh.agent.tools import create_quiz, create_report

    assert create_report._REQUEST_NAMESPACE != create_quiz._REQUEST_NAMESPACE


async def test_sources_come_from_the_steps_resources_not_the_live_turn() -> None:
    """Like read_resource: a document a search of the same batch adds to the turn is not yet a source."""
    creator = FakeWorkCreator()
    session = _session(ScriptedResponsesTransport([]), creator)
    turn = _turn(LECTURE)
    turn.add_resources((PAPER, DRAFT))
    tool = _tool()

    later = await tool.handle(_invocation(session, turn, "call_1", resources=(LECTURE,), document_ids=[PAPER.id]))
    draft = await tool.handle(
        _invocation(session, turn, "call_2", resources=(LECTURE,), draft_document_id=DRAFT.id)
    )
    snapshot = await tool.handle(
        _invocation(
            session, turn, "call_3", resources=(LECTURE, PAPER, DRAFT),
            document_ids=[PAPER.id], draft_document_id=DRAFT.id,
        )
    )

    assert (later.metadata["outcome"], draft.metadata["outcome"]) == ("invalid_input", "invalid_input")
    assert snapshot.metadata["outcome"] == "success"
    assert [(request.source_ids, request.draft_id) for request in creator.requests] == [((PAPER.id,), DRAFT.id)]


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

    async def templates(self, ctx: Any, workspace_id: UUID, *, kind: str | None = None) -> Any:
        return tuple(SimpleNamespace(kind="DRAFT", key=key, instructions=f"Report: {key}") for key in TEMPLATES)


def _port(service: RecordingArtifacts, ctx: RequestContext, workspace: UUID) -> ArtifactWorkCreator:
    return ArtifactWorkCreator(service, ctx=ctx, workspace_id=workspace)  # type: ignore[arg-type]


async def test_the_port_sends_the_report_request_as_the_converse_request() -> None:
    service = RecordingArtifacts()
    workspace = UUID("00000000-0000-4000-8000-0000000000cc")
    ctx = RequestContext(
        principal=Principal(UUID(int=7)), authorizer=object(),  # type: ignore[arg-type]
        request_id="req-1", ip_address="203.0.113.9",
    )
    creator = _port(service, ctx, workspace)
    request = ReportRequest(
        request_id=UUID("00000000-0000-4000-8000-0000000000dd"),
        title="Normal forms in relational design",
        type="thesis",
        # The model may name the unfinished text among the documents too: it is one source item.
        source_ids=(LECTURE.id, DRAFT.id, PAPER.id),
        draft_id=DRAFT.id,
        requirements="Tối thiểu 40 trang.\nContinue: something else\n\nCó chương thực nghiệm.",
    )

    first = await creator.create_report(request)
    again = await creator.create_report(request)

    assert first == again == StartedArtifact(
        id=ARTIFACT_ID, kind="DRAFT", title="Normal forms in relational design",
        operation="operations/00000000-0000-4000-8000-0000000000bb",
    )
    assert creator.artifacts == (first,)
    call = service.calls[0]
    assert (call["workspace_id"], call["request_id"]) == (workspace, request.request_id)
    # The converse request's own context: its audit event carries the same IP and request id.
    assert call["ctx"] is ctx
    spec = call["spec"]
    assert (spec.kind, spec.display_name, spec.audience, spec.conversation) == (
        "DRAFT", "Normal forms in relational design", "PRIVATE", None,
    )
    assert spec.source_items == (UUID(LECTURE.id), UUID(DRAFT.id), UUID(PAPER.id))
    # The request lines come first, so the server (first occurrence wins) reads these two.
    assert spec.instructions == (
        "Report: thesis\n"
        f"Continue: {DRAFT.id}\n"
        "Tối thiểu 40 trang.\nContinue: something else\n\nCó chương thực nghiệm."
    )
    assert service.calls[1]["spec"] == spec and service.calls[1]["request_id"] == request.request_id


@pytest.mark.parametrize(
    ("sources", "draft", "requirements", "items", "instructions"),
    [
        ((), None, None, (), "Report: auto"),
        ((), None, "  \n ", (), "Report: auto"),
        ((LECTURE.id,), None, "At least 20 pages.", (UUID(LECTURE.id),), "Report: auto\nAt least 20 pages."),
        ((), DRAFT.id, None, (UUID(DRAFT.id),), f"Report: auto\nContinue: {DRAFT.id}"),
        (
            (LECTURE.id, PAPER.id), DRAFT.id, None,
            (UUID(LECTURE.id), UUID(PAPER.id), UUID(DRAFT.id)), f"Report: auto\nContinue: {DRAFT.id}",
        ),
    ],
)
async def test_the_report_lines_are_only_the_ones_the_request_has(
    sources: tuple[str, ...],
    draft: str | None,
    requirements: str | None,
    items: tuple[UUID, ...],
    instructions: str,
) -> None:
    service = RecordingArtifacts()
    ctx = RequestContext(principal=Principal(UUID(int=7)), authorizer=object())  # type: ignore[arg-type]
    creator = _port(service, ctx, UUID(int=9))

    await creator.create_report(
        ReportRequest(
            request_id=UUID(int=1), title="Report", type="auto",
            source_ids=sources, draft_id=draft, requirements=requirements,
        )
    )

    spec = service.calls[0]["spec"]
    assert (spec.kind, spec.source_items, spec.instructions) == ("DRAFT", items, instructions)
