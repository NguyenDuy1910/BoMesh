"""Assistant modes on the API: Conversation.mode, WorkspaceAssistant.modes, a practice turn's
tools and artifacts, and the Work port's revise and read of an artifact."""

from __future__ import annotations

import asyncio
import json
from typing import Any
from uuid import UUID, uuid4

import pytest
from native_responses import completed, created, function_call
from sqlalchemy import update

from bomesh.agent import ReviseRequest
from bomesh.db.engine import transaction_scope
from bomesh.db.models import Tenant
from bomesh.errors import FailedPrecondition, NotFound, PermissionDenied
from bomesh.iam.authorizer import Principal
from bomesh.services.agent_runtime.work_creator import ArtifactWorkCreator
from bomesh.services.artifacts.artifacts import ArtifactResourceService
from bomesh.services.kernel.context import RequestContext
from conftest import Chat
from conversations_support import answer, conversation_url, conversations_url, item_name, script_model, sse_events

pytestmark = pytest.mark.asyncio


async def _settings(chat: Chat, settings: dict[str, Any]) -> None:
    async with transaction_scope(chat.sessions) as session:
        await session.execute(update(Tenant).where(Tenant.id == chat.workspace.id).values(settings=settings))


def _reason(response: Any) -> str | None:
    return next((d["reason"] for d in response.json()["error"].get("details", []) if "reason" in d), None)


async def _settled(chat: Chat, operation: str) -> dict[str, Any]:
    api = await chat.api()
    for _ in range(3000):
        body = (await api.get(f"/api/v1/{operation}")).json()
        if body.get("done"):
            return body
        await asyncio.sleep(0.01)
    raise AssertionError(f"{operation} did not finish")


async def test_a_conversation_keeps_the_mode_it_was_created_with(chat: Chat) -> None:
    api = await chat.api()

    assert (await chat.conversation())["mode"] == "ask"
    practice = await chat.conversation(mode="practice")
    assert practice["mode"] == "practice"
    code = practice["name"].rsplit("/", 1)[-1]
    assert (await api.get(conversation_url(chat.workspace, code))).json()["mode"] == "practice"
    listed = await api.get(conversations_url(chat.workspace), params={"filter": 'mode = "practice"'})
    assert [c["name"] for c in listed.json()["conversations"]] == [practice["name"]]
    changed = await api.patch(
        conversation_url(chat.workspace, code), params={"updateMask": "mode"}, json={"mode": "ask"}
    )
    assert changed.status_code == 400

    unknown = await api.post(conversations_url(chat.workspace), json={"mode": "lecture"})
    assert unknown.status_code == 400 and _reason(unknown) is None
    assert (await api.post(conversations_url(chat.workspace), json={"mode": "Not a key"})).status_code == 400


async def test_a_mode_whose_module_or_workflow_is_off_is_not_offered(chat: Chat) -> None:
    api = await chat.api()
    modes = (await api.get(f"/api/v1/workspaces/{chat.workspace.id}/assistant")).json()["modes"]
    assert [(m["key"], m.get("templateKind")) for m in modes] == [
        ("ask", None), ("practice", "QUIZ"), ("report", "DRAFT"),
    ]
    assert all(m["title"] and m["description"] and m["placeholder"] for m in modes)
    assert ["examples" in m for m in modes] == [True, False, False]
    code = (await chat.conversation(mode="practice"))["name"].rsplit("/", 1)[-1]

    await _settings(chat, {"workflows": [{"key": "draft", "enabled": True}, {"key": "quiz", "enabled": False}]})
    modes = (await api.get(f"/api/v1/workspaces/{chat.workspace.id}/assistant")).json()["modes"]
    assert [m["key"] for m in modes] == ["ask", "report"]

    await _settings(chat, {"modules": {"work": False}})
    modes = (await api.get(f"/api/v1/workspaces/{chat.workspace.id}/assistant")).json()["modes"]
    assert [m["key"] for m in modes] == ["ask"]
    refused = await api.post(conversations_url(chat.workspace), json={"mode": "report"})
    assert (refused.status_code, _reason(refused)) == (400, "MODE_UNAVAILABLE")
    turn = await api.post(conversation_url(chat.workspace, code, ":converse"), json={"message": "Hi"})
    assert (turn.status_code, _reason(turn)) == (400, "MODE_UNAVAILABLE")


def _quiz_call(document: str) -> list[Any]:
    arguments = {
        "document_ids": [document], "title": "Leave quiz", "template": "quick",
        "question_count": None, "difficulty": None, "focus": None,
    }
    return [
        *created("resp_quiz"),
        *function_call(
            item_id="fc_quiz", output_index=0, call_id="call_quiz", name="create_quiz",
            argument_deltas=[json.dumps(arguments)],
        ),
        *completed("resp_quiz"),
    ]


async def test_a_practice_turn_has_its_mode_tools_and_instructions_and_sees_its_quizzes(chat: Chat) -> None:
    api = await chat.api()
    code = (await chat.conversation(mode="practice"))["name"].rsplit("/", 1)[-1]
    transport = script_model(
        chat.runtime, chat.fakes, _quiz_call(str(chat.policy.id)), answer("Your quiz is on its way."),
        answer("Spare."),
    )
    first = await api.post(
        conversation_url(chat.workspace, code, ":converse"),
        json={"message": "Kiểm tra nhanh: quy định nghỉ phép", "attachments": [item_name(chat.policy)]},
    )
    events = sse_events(first.text)
    reported = next(data for name, data in events if name == "tool_progress")["data"]["artifact"]
    await _settled(chat, reported["operation"])
    request = transport.requests[0]
    assert [tool["name"] for tool in request["tools"]] == [
        "knowledge_search", "find_resources", "inspect_resource", "read_resource", "create_quiz", "revise_artifact",
    ]
    assert "<mode>This conversation is practice" in request["instructions"]
    assert '<skill name="quiz-writing">' in request["instructions"]
    # The template set the number and the level, as the Practice tile did.
    got = (await api.get(f"/api/v1/workspaces/{chat.workspace.id}/artifacts/{reported['id']}")).json()
    assert got["kind"] == "QUIZ"

    transport = script_model(chat.runtime, chat.fakes, answer("It is ready."))
    second = await api.post(conversation_url(chat.workspace, code, ":converse"), json={"message": "Xong chưa?"})
    assert second.status_code == 200, second.text
    developer = [
        json.dumps(item, ensure_ascii=False)
        for item in transport.requests[0]["input"]
        if item.get("role") == "developer"
    ]
    assert any(f"<artifact_id>{reported['id']}</artifact_id>" in text and "<kind>QUIZ</kind>" in text for text in developer)
    # The prefix is the same in every turn of the conversation.
    assert transport.requests[0]["instructions"] == request["instructions"]


def _port(chat: Chat, user_id: UUID) -> ArtifactWorkCreator:
    ctx = RequestContext(principal=Principal(user_id), authorizer=chat.runtime.authorizer_factory())
    return ArtifactWorkCreator(
        ArtifactResourceService.from_runtime(chat.runtime), ctx=ctx, workspace_id=chat.workspace.id
    )


async def test_revise_through_the_port_is_idempotent_owner_only_and_refused_while_generating(
    chat: Chat, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = await chat.api()
    script_model(chat.runtime, chat.fakes, answer("# Draft\n\nBody."))
    created_ = await api.post(
        f"/api/v1/workspaces/{chat.workspace.id}/artifacts",
        json={"kind": "DRAFT", "displayName": "Notes", "generationInstructions": "Write."},
    )
    artifact = (await _settled(chat, created_.json()["name"]))["response"]["name"].rsplit("/", 1)[-1]
    port = _port(chat, chat.member.id)

    content = await port.read(artifact, max_characters=1_000)
    assert (content.artifact.kind, content.artifact.state, content.text) == ("DRAFT", "ACTIVE", "# Draft\n\nBody.")

    # The revision never runs here, so the artifact stays GENERATING behind its operation.
    engine = type(chat.runtime.artifact_service())
    monkeypatch.setattr(engine, "start", lambda self, operation_id, work: work.close())
    request = ReviseRequest(request_id=uuid4(), artifact_id=artifact, instructions="Shorter.")
    first = await port.revise(request)
    again = await port.revise(request)
    assert first == again and port.artifacts == (first,)
    assert (first.kind, first.title) == ("DRAFT", "Notes")
    with pytest.raises(FailedPrecondition, match="GENERATING"):
        await port.revise(ReviseRequest(request_id=uuid4(), artifact_id=artifact, instructions="Longer."))

    stranger = await chat.world.add_member(chat.workspace)
    with pytest.raises((NotFound, PermissionDenied)):
        await _port(chat, stranger.id).revise(
            ReviseRequest(request_id=uuid4(), artifact_id=artifact, instructions="Mine now.")
        )
    with pytest.raises((NotFound, PermissionDenied)):
        await _port(chat, stranger.id).read(artifact, max_characters=1_000)
