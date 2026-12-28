"""create_quiz in a turn: a Work QUIZ made as the member, reported live and linked to the answer."""

from __future__ import annotations

import asyncio
import json
from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

import pytest
from native_responses import completed, created, function_call
from sqlalchemy import select, update

from bomesh.agent import QuizRequest
from bomesh.db.engine import transaction_scope
from bomesh.db.models import Artifact, ArtifactSourceItem, AuditLog, Item, Tenant, User
from bomesh.errors import FailedPrecondition
from bomesh.iam.authorizer import Principal
from bomesh.iam.catalog import _WORKSPACE_MEMBER
from bomesh.services.agent_runtime.work_creator import ArtifactWorkCreator
from bomesh.services.artifacts.artifacts import ArtifactResourceService
from bomesh.services.kernel.context import RequestContext
from conftest import Chat
from conversations_support import (
    answer,
    conversation_url,
    item_name,
    script_model,
    sse_events,
)

pytestmark = pytest.mark.asyncio


def _quiz_call(*documents: Item | str, **overrides: Any) -> list[Any]:
    arguments = {
        "document_ids": [value if isinstance(value, str) else str(value.id) for value in documents],
        "title": "Leave quiz",
        "template": None,
        "question_count": 5,
        "difficulty": "easy",
        "focus": None,
        **overrides,
    }
    return [
        *created("resp_quiz"),
        *function_call(
            item_id="fc_quiz",
            output_index=0,
            call_id="call_quiz",
            name="create_quiz",
            argument_deltas=[json.dumps(arguments)],
        ),
        *completed("resp_quiz"),
    ]


def _script(chat: Chat, *requests: list[Any]):
    # One spare answer: a quiz generation that reaches the model takes a request too, so the
    # turn's answer never depends on which of them asks first.
    return script_model(chat.runtime, chat.fakes, *requests, answer("Spare."))


#: Every event of a turn that starts a quiz and answers, in order.
EVENTS = [
    "response.created",
    "response.output_item.added:function_call",
    "response.function_call_arguments.delta",
    "response.function_call_arguments.done",
    "response.output_item.done:function_call",
    "tool_started",
    "tool_progress",
    "tool_completed",
    "response.output_item.added:function_call_output",
    "response.output_item.done:function_call_output",
    "response.output_item.added:message",
    "response.content_part.added",
    "response.output_text.delta",
    "response.output_text.done",
    "response.content_part.done",
    "response.output_item.done:message",
    "response.completed",
]


async def _turn(chat: Chat, user: User | None = None, **body: Any) -> tuple[str, list[tuple[str, dict[str, Any]]]]:
    api = await chat.api(user)
    created_ = await api.post(f"/api/v1/workspaces/{chat.workspace.id}/conversations", json={})
    code = created_.json()["name"].rsplit("/", 1)[-1]
    response = await api.post(
        conversation_url(chat.workspace, code, ":converse"), json={"message": "Quiz me on this", **body}
    )
    assert response.status_code == 200, response.text
    return code, sse_events(response.text)


async def _answer_artifacts(chat: Chat, code: str, user: User | None = None) -> list[str]:
    response = await (await chat.api(user)).get(conversation_url(chat.workspace, code, "/messages"))
    assert response.status_code == 200, response.text
    [assistant] = [m for m in response.json()["messages"] if m["role"] == "ASSISTANT"]
    return assistant.get("artifacts") or []


def _tool_output(events: list[tuple[str, dict[str, Any]]]) -> str:
    [output] = [
        data["item"]["output"]
        for name, data in events
        if name == "response.output_item.done" and data["item"]["type"] == "function_call_output"
    ]
    return output


async def _settled(chat: Chat, operation: str) -> dict[str, Any]:
    """The generation's finished operation; the test does not end while it runs."""
    api = await chat.api()
    for _ in range(3000):
        body = (await api.get(f"/api/v1/{operation}")).json()
        if body.get("done"):
            return body
        await asyncio.sleep(0.01)
    raise AssertionError(f"{operation} did not finish")


async def _quizzes(chat: Chat) -> list[Artifact]:
    async with transaction_scope(chat.sessions) as session:
        return list(
            (await session.scalars(select(Artifact).where(Artifact.kind == "quiz"))).all()
        )


async def _work_module(chat: Chat, on: bool) -> None:
    async with transaction_scope(chat.sessions) as session:
        await session.execute(
            update(Tenant).where(Tenant.id == chat.workspace.id).values(settings={"modules": {"work": on}})
        )


async def test_a_quiz_asked_for_in_chat_is_a_work_quiz_linked_to_the_answer(chat: Chat) -> None:
    transport = _script(chat, _quiz_call(chat.policy, focus="carry-over"), answer("Your quiz is on its way."))

    code, events = await _turn(chat, attachments=[item_name(chat.policy)])

    # Offered although the harness has no sandbox.
    assert "create_quiz" in [tool["name"] for tool in transport.requests[0]["tools"]]
    [progress] = [data for name, data in events if name == "tool_progress"]
    reported = progress["data"]["artifact"]
    assert (progress["tool_name"], reported["kind"], reported["title"]) == ("create_quiz", "QUIZ", "Leave quiz")
    assert reported["operation"].startswith("operations/")
    artifact_id = UUID(reported["id"])
    assert _tool_output(events).startswith("Started the quiz Leave quiz (5 questions, easy).")
    assert events[-1][0] == "response.completed"

    got = await (await chat.api()).get(f"/api/v1/workspaces/{chat.workspace.id}/artifacts/{artifact_id}")
    assert got.status_code == 200, got.text
    body = got.json()
    assert (body["kind"], body["displayName"], body["sourceItems"]) == ("QUIZ", "Leave quiz", [item_name(chat.policy)])
    assert body["owner"].endswith(f"/members/{chat.member.id}")
    # Its page leads back to the conversation that made it, where changes are asked for.
    assert body["conversation"] == f"workspaces/{chat.workspace.id}/conversations/{code}"
    assert await _answer_artifacts(chat, code) == [f"workspaces/{chat.workspace.id}/artifacts/{artifact_id}"]
    # Audited as the converse request, like a quiz made on the web: same actor, session and IP address.
    async with transaction_scope(chat.sessions) as session:
        rows = (
            await session.execute(
                select(
                    AuditLog.action, AuditLog.ip_address, AuditLog.actor_user_id, AuditLog.actor_session_id
                ).where(
                    AuditLog.tenant_id == chat.workspace.id,
                    AuditLog.action.in_(("CreateConversation", "CreateArtifact")),
                )
            )
        ).all()
    audited = {action: tuple(facts) for action, *facts in rows}
    assert audited["CreateArtifact"] == audited["CreateConversation"]
    assert audited["CreateArtifact"][0] is not None
    await _settled(chat, reported["operation"])


async def test_a_quiz_turn_streams_the_same_events_in_the_same_order(chat: Chat) -> None:
    """The chat stream of a quiz turn, pinned: what the live canvas shows is never sent here."""
    _script(chat, _quiz_call(chat.policy), answer("Your quiz is on its way."))

    _, events = await _turn(chat, attachments=[item_name(chat.policy)])

    assert [
        f"{name}:{data['item']['type']}" if name.startswith("response.output_item") else name for name, data in events
    ] == EVENTS
    [progress] = [data for name, data in events if name == "tool_progress"]
    assert set(progress["data"]) == {"artifact"}
    assert set(progress["data"]["artifact"]) == {"id", "kind", "title", "operation"}
    await _settled(chat, progress["data"]["artifact"]["operation"])


async def test_with_the_work_module_off_the_tool_is_not_offered(chat: Chat) -> None:
    await _work_module(chat, False)
    transport = _script(chat, answer("I can't make quizzes here."))

    code, _ = await _turn(chat, attachments=[item_name(chat.policy)])

    assert "create_quiz" not in [tool["name"] for tool in transport.requests[0]["tools"]]
    assert await _answer_artifacts(chat, code) == []


async def test_a_document_the_turn_does_not_have_creates_nothing(chat: Chat) -> None:
    _script(chat, _quiz_call(chat.policy), answer("Attach it first."))

    code, events = await _turn(chat)

    assert "is not a document of this conversation" in _tool_output(events)
    assert [name for name, _ in events if name == "tool_progress"] == []
    assert await _quizzes(chat) == []
    assert await _answer_artifacts(chat, code) == []


async def test_a_member_who_may_not_create_artifacts_is_refused_by_the_service(chat: Chat) -> None:
    chatting = await chat.world.make_role(
        chat.workspace, "chatOnly", sorted(_WORKSPACE_MEMBER - {"artifacts.create"})
    )
    reader = await chat.world.add_member(chat.workspace, role=chatting)
    await chat.world.grant(reader, "roles/collectionViewer", on=chat.handbook)
    _script(chat, _quiz_call(chat.policy), answer("You can't create quizzes here."))

    code, events = await _turn(chat, reader, attachments=[item_name(chat.policy)])

    output = _tool_output(events)
    assert output.startswith("Tool error: Permission 'artifacts.create' denied"), output
    assert [name for name, _ in events if name == "tool_progress"] == []
    assert await _quizzes(chat) == []
    assert await _answer_artifacts(chat, code, reader) == []


def _creator(chat: Chat) -> ArtifactWorkCreator:
    ctx = RequestContext(principal=Principal(chat.member.id), authorizer=chat.runtime.authorizer_factory())
    return ArtifactWorkCreator(
        ArtifactResourceService.from_runtime(chat.runtime), ctx=ctx, workspace_id=chat.workspace.id
    )


async def test_the_same_call_makes_one_quiz_and_the_service_owns_the_module_rule(chat: Chat) -> None:
    creator = _creator(chat)
    request = QuizRequest(
        request_id=uuid4(), source_ids=(str(chat.policy.id),), title="Leave quiz", question_count=10,
        difficulty="balanced",
    )

    first = await creator.create_quiz(request)
    again = await creator.create_quiz(request)

    assert first == again and creator.artifacts == (first,)
    [quiz] = await _quizzes(chat)
    assert str(quiz.item_id) == first.id
    async with transaction_scope(chat.sessions) as session:
        sources = (await session.scalars(select(ArtifactSourceItem.item_id))).all()
    assert sources == [chat.policy.id]
    await _settled(chat, first.operation)

    await _work_module(chat, False)
    off = _creator(chat)
    with pytest.raises(FailedPrecondition) as refused:
        await off.create_quiz(replace(request, request_id=uuid4()))
    assert refused.value.reason == "MODULE_DISABLED"
    assert len(await _quizzes(chat)) == 1
