"""ConverseConversation: SSE shape, server-held history, replaceFromMessage, scope and attachments."""

from __future__ import annotations

import asyncio
import json
from typing import Any
from unittest.mock import ANY
from uuid import UUID, uuid4

import anyio
import pytest
from fastapi import FastAPI
from native_responses import completed, created, function_call, incomplete, message
from sqlalchemy import select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import Conversation, Item, Message, MessageItem, SpaceMaterial
from bomesh.document_structure import Highlight
from bomesh.iam.authorizer import Principal, WorkspaceAccess
from bomesh.services.knowledge_items.item_store import ensure_personal_collection
from conftest import Chat
from conversations_support import (
    STRUCTURE_VERSION,
    answer,
    conversation_url,
    error_reason,
    failure,
    item_name,
    script_model,
    search,
    sse_events,
)

pytestmark = pytest.mark.asyncio


async def _converse(chat: Chat, code: str, user: Any = None, **body: Any):
    api = await chat.api(user)
    return await api.post(conversation_url(chat.workspace, code, ":converse"), json=body)


async def _messages(chat: Chat, code: str) -> list[dict[str, Any]]:
    response = await (await chat.api()).get(conversation_url(chat.workspace, code, "/messages"))
    assert response.status_code == 200, response.text
    return response.json()["messages"]


def _code(conversation: dict[str, Any]) -> str:
    return conversation["name"].rsplit("/", 1)[-1]


async def test_stream_is_one_openresponses_reply_with_block_citations(chat: Chat) -> None:
    await chat.index(
        chat.policy, "Up to five days of annual leave carry over.", highlights=(Highlight(page=4),)
    )
    script_model(
        chat.runtime,
        chat.fakes,
        search("annual leave carry over"),
        answer("Five days carry over ", "[[cite:ref_1]]."),
    )
    code = _code(await chat.conversation())

    response = await _converse(chat, code, message="How much leave carries over?")

    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    events = sse_events(response.text)
    names = [name for name, _ in events]
    assert names[0] == "response.created" and names[-1] == "response.completed"
    assert names.count("response.created") == 1 and names.count("response.completed") == 1
    assert "response.in_progress" not in names
    assert [data["sequence_number"] for _, data in events] == list(range(1, len(events) + 1))
    created = events[0][1]["response"]
    message_name = created["metadata"]["message"]
    assert message_name.startswith(f"workspaces/{chat.workspace.id}/conversations/{code}/messages/")
    assert created["status"] == "in_progress"
    # Output indexes continue across the search step and the answer step.
    added = [data for name, data in events if name == "response.output_item.added"]
    assert [item["item"]["type"] for item in added] == ["function_call", "function_call_output", "message"]
    assert [item["output_index"] for item in added] == [0, 1, 2]
    deltas = "".join(data["delta"] for name, data in events if name == "response.output_text.delta")
    assert deltas == "Five days carry over [1]."
    annotation = next(
        data["annotation"] for name, data in events if name == "response.output_text.annotation.added"
    )
    citation = annotation["citation"]
    revision = f"{item_name(chat.policy)}/revisions/1"
    assert (citation["item"], citation["revision"]) == (item_name(chat.policy), revision)
    assert (citation["structure_version"], citation["refs"]) == (STRUCTURE_VERSION, ["texts/0"])
    assert citation["quote"] == "Up to five days of annual leave carry over."
    assert citation["highlights"] == [{"pageNumber": 4, "boxes": []}]
    assert not {"passage", "excerpt", "source", "page_start"} & set(citation)
    completed = events[-1][1]["response"]
    assert completed["status"] == "completed" and completed["metadata"]["message"] == message_name
    assert completed["output"] == [], "items were streamed as they settled; the terminal event repeats none"

    stored = await _messages(chat, code)
    assert [(m["role"], m["state"]) for m in stored] == [("USER", "COMPLETED"), ("ASSISTANT", "COMPLETED")]
    assert stored[1]["name"] == message_name
    assert stored[1]["text"] == "Five days carry over [1]."
    assert stored[1]["citations"] == [
        {
            "item": item_name(chat.policy),
            "revision": revision,
            "structureVersion": STRUCTURE_VERSION,
            "refs": ["texts/0"],
            "quote": "Up to five days of annual leave carry over.",
            "location": "",
            "highlights": [{"pageNumber": 4, "boxes": []}],
            "displayName": "Leave policy",
            "available": True,
            "outdated": False,
            "updateTime": ANY,
            "markers": [21],
        }
    ]
    conversation = (await (await chat.api()).get(conversation_url(chat.workspace, code))).json()
    assert conversation["displayName"] == "How much leave carries over?"
    assert "lastMessageTime" in conversation
    assert conversation["outdatedSources"] == []


async def test_stored_citations_name_the_markers_of_the_stored_text(chat: Chat) -> None:
    """Each citation says which ``[n]`` of the stored (stripped) answer it stands behind, so a
    reader's marker opens what was cited there, not its document's first passage."""

    await chat.index(chat.policy, "Up to five days of annual leave carry over.")
    script_model(
        chat.runtime,
        chat.fakes,
        search("annual leave carry over"),
        answer("\n  Five days carry over ", "[[cite:ref_1]]. Leave carries over ", "[[cite:ref_1]]."),
    )
    code = _code(await chat.conversation())

    assert (await _converse(chat, code, message="How much leave carries over?")).status_code == 200

    stored = (await _messages(chat, code))[1]
    assert stored["text"] == "Five days carry over [1]. Leave carries over [1]."
    (citation,) = stored["citations"]
    assert [stored["text"][at : at + 3] for at in citation["markers"]] == ["[1]", "[1]"]


async def test_history_is_server_owned_and_replace_from_message_supersedes(chat: Chat) -> None:
    transport = script_model(
        chat.runtime,
        chat.fakes,
        answer("first answer"),
        answer("second answer"),
        answer("second answer again"),
    )
    code = _code(await chat.conversation())

    await _converse(chat, code, message="first question")
    await _converse(chat, code, message="second question")
    second = (await _messages(chat, code))[2]["name"]
    retried = await _converse(chat, code, message="second question edited", replaceFromMessage=second)

    assert retried.status_code == 200
    assert "first answer" in str(transport.requests[1]["input"])
    last_input = str(transport.requests[2]["input"])
    assert "first answer" in last_input and "second question edited" in last_input
    assert "second answer" not in last_input.replace("second question edited", "")
    texts = [(m["role"], m["text"]) for m in await _messages(chat, code)]
    assert texts == [
        ("USER", "first question"),
        ("ASSISTANT", "first answer"),
        ("USER", "second question edited"),
        ("ASSISTANT", "second answer again"),
    ]
    # Superseded messages are kept and still addressable.
    old = await (await chat.api()).get(f"/api/v1/{second}")
    assert old.status_code == 200 and old.json()["text"] == "second question"
    async with transaction_scope(chat.sessions) as session:
        superseded = list(
            await session.scalars(
                select(Message.superseded_at.is_not(None)).order_by(Message.sequence_number)
            )
        )
    assert superseded == [False, False, True, True, False, False]


async def test_replace_from_message_must_name_an_active_user_message(chat: Chat) -> None:
    script_model(chat.runtime, chat.fakes, answer("an answer"))
    code = _code(await chat.conversation())
    await _converse(chat, code, message="a question")
    answer_name = (await _messages(chat, code))[1]["name"]
    unknown = f"workspaces/{chat.workspace.id}/conversations/{code}/messages/{UUID(int=7)}"

    assistant = await _converse(chat, code, message="retry", replaceFromMessage=answer_name)
    missing = await _converse(chat, code, message="retry", replaceFromMessage=unknown)
    malformed = await _converse(chat, code, message="retry", replaceFromMessage="messages/1")
    blank = await _converse(chat, code, message="   ")

    for response in (assistant, missing, malformed, blank):
        assert response.status_code == 400
        assert response.json()["error"]["status"] == "INVALID_ARGUMENT"
    assert len(await _messages(chat, code)) == 2


async def test_scope_limits_retrieval_and_is_rechecked_every_turn(chat: Chat) -> None:
    finance = await chat.world.make_collection(
        chat.workspace, item_name="Finance", grants={chat.member: "roles/collectionViewer"}
    )
    budget = await chat.world.make_document(finance, item_name="Budget")
    await chat.index(chat.policy, "travel allowance is 50 euros per day")
    await chat.index(budget, "travel allowance budget is frozen")
    script_model(
        chat.runtime, chat.fakes, search("travel allowance"), answer("Fifty euros [[cite:ref_1]].")
    )
    code = _code(await chat.conversation(scope={"collections": [item_name(chat.handbook)]}))

    response = await _converse(chat, code, message="What is the travel allowance?")

    observations = [
        data["item"]
        for name, data in sse_events(response.text)
        if name == "response.output_item.done" and data["item"]["type"] == "function_call_output"
    ]
    assert "50 euros per day" in str(observations)
    assert "frozen" not in str(observations)

    await chat.world.revoke(chat.member, on=chat.handbook)
    revoked = await _converse(chat, code, message="And now?")
    assert revoked.status_code == 403


async def test_scope_documents_search_only_those_documents(chat: Chat) -> None:
    neighbour = await chat.world.make_document(chat.handbook, item_name="Neighbour")
    await chat.index(chat.policy, "travel allowance is 50 euros per day")
    await chat.index(neighbour, "travel allowance needs a receipt")
    script_model(
        chat.runtime, chat.fakes, search("travel allowance"), answer("Fifty euros [[cite:ref_1]].")
    )
    code = _code(await chat.conversation(scope={"documents": [item_name(chat.policy)]}))

    response = await _converse(chat, code, message="What is the travel allowance?")

    assert "50 euros per day" in response.text
    assert "needs a receipt" not in response.text

    await chat.world.revoke(chat.member, on=chat.handbook)
    revoked = await _converse(chat, code, message="And now?")
    assert revoked.status_code == 403


def _finding(**facts: Any) -> list[Any]:
    """One sampling request that calls ``find_resources``."""
    arguments = {
        "name": None, "types": None, "origin": None, "within": None, "added_from": None, "added_to": None,
        "order": "newest", "offset": None, "limit": None, **facts,
    }
    return [
        *created("resp_find"),
        *function_call(
            item_id="fc_find",
            output_index=0,
            call_id="call_find",
            name="find_resources",
            argument_deltas=[json.dumps(arguments)],
        ),
        *completed("resp_find"),
    ]


async def test_the_agent_finds_uploaded_files_no_index_holds(chat: Chat) -> None:
    async with transaction_scope(chat.sessions) as session:
        own_id = await ensure_personal_collection(session, chat.workspace.id, chat.member.id)
        own = await session.get_one(Item, own_id)
    upload = await chat.world.make_document(own, item_name="Routing.pptx", creator=chat.member)

    # The files are the conversation's scope; one without scope names them too.
    for body in ({"scope": {"collections": [item_name(own)]}}, {}):
        transport = script_model(chat.runtime, chat.fakes, _finding(origin="uploaded"), answer("One file."))
        code = _code(await chat.conversation(**body))
        response = await _converse(chat, code, message="Which files did I upload?")
        assert response.status_code == 200, response.text
        context = str(transport.requests[0]["input"])
        assert "<scope>" in context and str(own_id) in context
        assert f"- Routing.pptx (id {upload.id}) | " in str(transport.requests[1]["input"])

    # A conversation limited to another folder is told of that folder and finds what is in it, not the user's files.
    transport = script_model(chat.runtime, chat.fakes, _finding(), answer("One policy."))
    code = _code(await chat.conversation(scope={"collections": [item_name(chat.handbook)]}))
    await _converse(chat, code, message="Which files are here?")
    context = str(transport.requests[0]["input"])
    assert str(chat.handbook.id) in context and str(own_id) not in context
    found = str(transport.requests[1]["input"])
    assert "Leave policy" in found and "Routing.pptx" not in found


async def test_attachments_must_be_readable_documents(chat: Chat) -> None:
    secret = await chat.world.make_collection(chat.workspace, item_name="Secret")
    hidden = await chat.world.make_document(secret, item_name="Hidden")
    script_model(chat.runtime, chat.fakes, answer("I see the attachment."))
    code = _code(await chat.conversation())

    unreadable = await _converse(chat, code, message="Read this", attachments=[item_name(hidden)])
    collection = await _converse(chat, code, message="Read this", attachments=[item_name(chat.handbook)])
    malformed = await _converse(chat, code, message="Read this", attachments=["not-an-item"])
    readable = await _converse(chat, code, message="Read this", attachments=[item_name(chat.policy)])

    assert unreadable.status_code == 403
    assert collection.status_code == 400
    assert malformed.status_code == 400
    assert readable.status_code == 200, readable.text
    async with transaction_scope(chat.sessions) as session:
        links = (await session.execute(select(MessageItem.item_id, MessageItem.relation_type))).all()
    assert links == [(chat.policy.id, "attachment")]


async def test_a_reference_the_caller_can_no_longer_read_leaves_the_next_turn(chat: Chat) -> None:
    finance = await chat.world.make_collection(
        chat.workspace, item_name="Finance", grants={chat.member: "roles/collectionViewer"}
    )
    budget = await chat.world.make_document(finance, item_name="Budget")
    transport = script_model(chat.runtime, chat.fakes, answer("Noted."), answer("Noted again."), answer("Once more."))
    code = _code(await chat.conversation())

    await _converse(chat, code, message="Read these", attachments=[item_name(chat.policy), item_name(budget)])
    # A stored reference reaches the model again only when the question names it.
    await _converse(chat, code, message="Compare the leave policy with the budget")
    await chat.world.revoke(chat.member, on=finance)
    await _converse(chat, code, message="Compare the leave policy with the budget again")

    # Both references are offered to the second turn; after the revocation only the readable one remains.
    second, third = (str(transport.requests[i]["input"]) for i in (1, 2))
    assert "Leave policy" in second and "Budget" in second
    assert "Leave policy" in third and "Budget" not in third


async def test_a_burst_of_turns_larger_than_the_connection_pool_all_complete(chat: Chat) -> None:
    # A turn's transactions make permission lookups while they are open; were every connection taken by such a
    # transaction, each would wait for a lookup connection that never frees until the pool timeout.
    pool = chat.sessions.kw["bind"].sync_engine.pool
    turns = 10 * (pool.size() + pool._max_overflow)
    script_model(chat.runtime, chat.fakes, *(answer("Done.") for _ in range(turns)))
    codes = [_code(await chat.conversation()) for _ in range(turns)]
    clients = [await chat.api() for _ in range(turns)]

    with anyio.fail_after(30):
        replies = await asyncio.gather(
            *(
                api.post(conversation_url(chat.workspace, code, ":converse"), json={"message": "Hi"})
                for api, code in zip(clients, codes, strict=True)
            )
        )

    assert [reply.status_code for reply in replies] == [200] * turns
    assert {sse_events(reply.text)[-1][0] for reply in replies} == {"response.completed"}


async def test_edit_artifact_names_a_file_of_this_conversation_for_the_turn_to_change(chat: Chat) -> None:
    transport = script_model(chat.runtime, chat.fakes, answer("Added the column."))
    code = _code(await chat.conversation())
    other = _code(await chat.conversation())
    async with transaction_scope(chat.sessions) as session:
        ids = dict((await session.execute(select(Conversation.code, Conversation.id))).all())
    access = WorkspaceAccess(Principal(chat.member.id), chat.workspace.id, chat.runtime.authorizer_factory())
    sheet = await chat.runtime.artifact_service().record_generated(
        access,
        conversation_id=ids[code],
        file_name="theses.xlsx",
        mime_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        data=b"PK sheet",
        summary="First version",
    )

    elsewhere = await _converse(chat, other, message="Add a Notes column", editArtifact=sheet.name)
    malformed = await _converse(chat, code, message="Add a Notes column", editArtifact="theses.xlsx")
    edited = await _converse(chat, code, message="Add a Notes column", editArtifact=sheet.name)

    assert elsewhere.status_code == 400
    assert malformed.status_code == 400
    assert edited.status_code == 200, edited.text
    # The model is told which file to change and to write it back under its name (its next version);
    # the stored question is the user's text alone.
    model_input = str(transport.requests[-1]["input"])
    assert "changes to the file theses.xlsx" in model_input
    assert "same file name, theses.xlsx" in model_input
    assert [m["text"] for m in await _messages(chat, code) if m["role"] == "USER"] == ["Add a Notes column"]
    # A file is only changed by a turn: ReviseArtifact refuses it, whatever its format.
    revised = await (await chat.api()).post(f"/api/v1/{sheet.name}:revise", json={"instructions": "Add a Notes column"})
    assert (revised.status_code, revised.json()["error"]["status"]) == (400, "FAILED_PRECONDITION")


async def test_model_failure_is_streamed_and_stored_failed(chat: Chat) -> None:
    script_model(chat.runtime, chat.fakes, failure())
    code = _code(await chat.conversation())

    response = await _converse(chat, code, message="Anything?")

    events = sse_events(response.text)
    assert [name for name, _ in events][-1] == "response.failed"
    failed = events[-1][1]
    assert failed["response"]["status"] == "failed"
    assert failed["error"]["code"] == 13
    assert failed["error"]["details"][0]["reason"] == "SERVER_ERROR"
    assert [(m["role"], m["state"]) for m in await _messages(chat, code)] == [
        ("USER", "COMPLETED"),
        ("ASSISTANT", "FAILED"),
    ]


async def test_a_stopped_answer_stays_in_history_marked_cut_short(chat: Chat) -> None:
    # The model stops early (response.incomplete): the answer is stored INTERRUPTED with the text it had.
    cut_short = [*created(), *message(item_id="msg_answer", output_index=0, deltas=("Step one, then",), phase="final_answer"), *incomplete("max_output_tokens")]
    transport = script_model(chat.runtime, chat.fakes, cut_short, answer("step two."))
    code = _code(await chat.conversation())

    await _converse(chat, code, message="How do I apply?")
    await _converse(chat, code, message="Continue")

    assert [m["state"] for m in await _messages(chat, code)][:2] == ["COMPLETED", "INTERRUPTED"]
    follow_up = str(transport.requests[1]["input"])
    # The question and what was written reach the next turn, followed by the note that it was cut short.
    assert "How do I apply?" in follow_up and "Step one, then" in follow_up
    assert follow_up.index("Step one, then") < follow_up.index("stopped this answer") < follow_up.index("Continue")


def _held(chat: Chat, monkeypatch: pytest.MonkeyPatch, *answers: Any) -> tuple[anyio.Event, anyio.Event]:
    """Script ``answers``; the model waits after its first text until ``go`` is set (``writing`` says it got there)."""
    transport = script_model(chat.runtime, chat.fakes, *answers)
    replay = transport.stream_response
    writing, go = anyio.Event(), anyio.Event()

    async def held(**kwargs: Any) -> Any:
        events = await replay(**kwargs)

        async def iterator() -> Any:
            async for event in events:
                yield event
                if event.type == "response.output_text.delta":
                    writing.set()
                    await go.wait()

        return iterator()

    monkeypatch.setattr(transport, "stream_response", held)
    return writing, go


async def _leave_mid_answer(chat: Chat, app: FastAPI, code: str, question: UUID) -> None:
    """Send a question over HTTP and close the connection at the answer's first words (a page reload)."""
    api = await chat.api()
    path = conversation_url(chat.workspace, code, ":converse")
    body = json.dumps({"message": "Tell me", "clientMessageId": str(question)}).encode()
    gone = anyio.Event()
    requested = False

    async def receive() -> dict[str, Any]:
        nonlocal requested
        if not requested:
            requested = True
            return {"type": "http.request", "body": body, "more_body": False}
        await gone.wait()
        return {"type": "http.disconnect"}

    async def send(message: dict[str, Any]) -> None:
        if message["type"] == "http.response.body" and b"output_text.delta" in message.get("body", b""):
            gone.set()
            await anyio.sleep_forever()

    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "root_path": "",
        "headers": [
            (b"host", b"test"),
            (b"content-type", b"application/json"),
            (b"authorization", f"Bearer {api.token}".encode()),
        ],
        "client": ("127.0.0.1", 1),
        "server": ("test", 80),
    }
    await app(scope, receive, send)


async def test_leaving_does_not_stop_the_answer_and_coming_back_reads_all_of_it(
    chat: Chat, app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, go = _held(chat, monkeypatch, answer("The ", "whole ", "answer"))
    code, question = _code(await chat.conversation()), uuid4()
    api = await chat.api()
    watch = conversation_url(chat.workspace, code, f"/messages/{question}:watch")

    await _leave_mid_answer(chat, app, code, question)
    # Still being written: nothing is stored for it, and the conversation takes no second turn.
    assert [m["role"] for m in await _messages(chat, code)] == ["USER"]
    second = await _converse(chat, code, message="And?")
    assert (second.status_code, error_reason(second)) == (400, "TURN_RUNNING")

    go.set()
    whole = sse_events((await api.get(watch)).text)
    assert [whole[0][0], whole[-1][0]] == ["response.created", "response.completed"]
    assert "".join(e["delta"] for name, e in whole if name == "response.output_text.delta") == "The whole answer"
    assert [e["sequence_number"] for _, e in whole] == list(range(1, len(whole) + 1))
    # A client that already has some of it asks for the rest only.
    rest = sse_events((await api.get(watch, params={"afterSequence": len(whole) - 2})).text)
    assert rest == whole[-2:]

    stored = await _messages(chat, code)
    assert [(m["role"], m["state"], m["text"]) for m in stored][1:] == [("ASSISTANT", "COMPLETED", "The whole answer")]


async def test_interrupt_stops_the_answer_and_keeps_what_was_written(
    chat: Chat, app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    _held(chat, monkeypatch, answer("Partial ", "never sent"), answer("Next."))
    code, question = _code(await chat.conversation()), uuid4()
    api = await chat.api()
    message = conversation_url(chat.workspace, code, f"/messages/{question}")
    await _leave_mid_answer(chat, app, code, question)

    stopped = await api.post(f"{message}:interrupt", json={})

    assert stopped.status_code == 200, stopped.text
    # Stored by the time it answers, and whoever watches gets the end.
    assert [(m["state"], m["text"]) for m in await _messages(chat, code)][1:] == [("INTERRUPTED", "Partial")]
    ended = sse_events((await api.get(f"{message}:watch")).text)[-1]
    assert ended[0] == "response.incomplete"
    assert ended[1]["response"]["incomplete_details"] == {"reason": "interrupted"}
    # Stopping again changes nothing, and the conversation goes on.
    assert (await api.post(f"{message}:interrupt", json={})).status_code == 200
    assert (await _messages(chat, code))[1]["state"] == "INTERRUPTED"


async def test_only_the_owner_follows_or_stops_an_answer(
    chat: Chat, app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, go = _held(chat, monkeypatch, answer("Mine"))
    code, question = _code(await chat.conversation()), uuid4()
    await _leave_mid_answer(chat, app, code, question)
    other = await chat.api(await chat.world.add_member(chat.workspace))
    message = conversation_url(chat.workspace, code, f"/messages/{question}")

    assert (await other.get(f"{message}:watch")).status_code == 403
    assert (await other.post(f"{message}:interrupt", json={})).status_code == 403
    go.set()
    await (await chat.api()).get(f"{message}:watch")
    assert (await _messages(chat, code))[1]["state"] == "COMPLETED"


async def test_a_message_not_being_answered_cannot_be_watched(chat: Chat, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("bomesh.services.conversations.turns.RETENTION_SECONDS", 0)
    script_model(chat.runtime, chat.fakes, answer("Done."))
    code, question = _code(await chat.conversation()), uuid4()
    await _converse(chat, code, message="Hello", clientMessageId=str(question))
    await anyio.sleep(0.05)
    api = await chat.api()

    ended = await api.get(conversation_url(chat.workspace, code, f"/messages/{question}:watch"))
    unknown = await api.get(conversation_url(chat.workspace, code, f"/messages/{uuid4()}:watch"))

    assert (ended.status_code, error_reason(ended)) == (400, "TURN_NOT_RUNNING")
    assert unknown.status_code == 404


async def test_shutting_down_stores_what_was_written(
    chat: Chat, app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    _held(chat, monkeypatch, answer("Partial ", "never sent"))
    code = _code(await chat.conversation())
    await _leave_mid_answer(chat, app, code, uuid4())

    await chat.runtime.turns().aclose()

    assert [(m["state"], m["text"]) for m in await _messages(chat, code)][1:] == [("INTERRUPTED", "Partial")]


async def test_client_message_id_names_the_question_and_starts_one_turn(chat: Chat) -> None:
    script_model(chat.runtime, chat.fakes, answer("First."), answer("Second."))
    code = _code(await chat.conversation())
    question = uuid4()
    question_name = f"workspaces/{chat.workspace.id}/conversations/{code}/messages/{question}"

    first = await _converse(chat, code, message="Hello", clientMessageId=str(question))
    again = await _converse(chat, code, message="Hello", clientMessageId=str(question))

    assert sse_events(first.text)[0][1]["response"]["metadata"]["question"] == question_name
    assert again.status_code == 409, again.text
    assert again.json()["error"]["status"] == "ALREADY_EXISTS"
    stored = await _messages(chat, code)
    assert [(m["name"], m["role"]) for m in stored][:1] == [(question_name, "USER")]
    assert [m["role"] for m in stored] == ["USER", "ASSISTANT"]


async def test_deleted_or_foreign_conversations_cannot_converse(chat: Chat) -> None:
    other = await chat.world.add_member(chat.workspace)
    code = _code(await chat.conversation())
    foreign = await _converse(chat, code, other, message="hi")
    await (await chat.api()).delete(conversation_url(chat.workspace, code))

    deleted = await _converse(chat, code, message="hi")

    assert foreign.status_code == 403
    assert deleted.status_code == 400
    assert deleted.json()["error"]["status"] == "FAILED_PRECONDITION"
    assert error_reason(deleted) == "CONVERSATION_DELETED"


async def test_workspace_instructions_and_file_work_shape_the_request(chat: Chat) -> None:
    transport = script_model(chat.runtime, chat.fakes, answer("Ok."))
    admin_api = await chat.api(chat.admin)
    updated = await admin_api.patch(
        f"/api/v1/workspaces/{chat.workspace.id}/assistant",
        params={"updateMask": "instructions,answerLength"},
        json={"instructions": "Always answer in French.", "answerLength": "CONCISE"},
    )
    assert updated.status_code == 200, updated.text
    code = _code(await chat.conversation())

    await _converse(chat, code, message="Hello")

    instructions = transport.requests[0]["instructions"]
    assert "<workspace_instructions>Always answer in French." in instructions
    assert "Keep answers short" in instructions


async def test_scope_spaces_search_the_space_materials(chat: Chat) -> None:
    space = await chat.world.make_space(chat.workspace, chat.member, code="ops")
    team = await chat.world.make_collection(
        chat.workspace, item_name="Ops", grants={chat.member: "roles/collectionViewer"}
    )
    elsewhere = await chat.world.make_collection(
        chat.workspace, item_name="Elsewhere", grants={chat.member: "roles/collectionViewer"}
    )
    runbook = await chat.world.make_document(team, item_name="Runbook")
    checklist = await chat.world.make_document(elsewhere, item_name="Checklist")
    neighbour = await chat.world.make_document(elsewhere, item_name="Neighbour")
    async with transaction_scope(chat.sessions) as session:
        session.add_all(
            SpaceMaterial(space_id=space.id, item_id=item.id, added_by_user_id=chat.member.id)
            for item in (team, checklist)
        )
    await chat.index(runbook, "restart the ingest worker nightly")
    await chat.index(checklist, "restart the cache weekly")
    await chat.index(neighbour, "restart the printer daily")
    await chat.index(chat.policy, "restart requests need approval")
    script_model(chat.runtime, chat.fakes, search("restart"), answer("Nightly [[cite:ref_1]]."))
    code = _code(
        await chat.conversation(scope={"spaces": [f"workspaces/{chat.workspace.id}/spaces/ops"]})
    )

    response = await _converse(chat, code, message="When do we restart?")

    observations = str(
        [
            data["item"]
            for name, data in sse_events(response.text)
            if name == "response.output_item.done" and data["item"]["type"] == "function_call_output"
        ]
    )
    assert "ingest worker nightly" in observations
    assert "cache weekly" in observations
    assert "printer daily" not in observations
    assert "need approval" not in observations


async def test_a_phase_the_provider_sends_reaches_the_client(chat: Chat) -> None:
    await chat.index(chat.policy, "Up to five days of annual leave carry over.")
    commentary = [
        *created("resp_note"),
        *message(item_id="msg_note", output_index=0, deltas=["Let me check the policy."], phase="commentary"),
        *function_call(
            item_id="fc_search",
            output_index=1,
            call_id="call_search",
            name="knowledge_search",
            argument_deltas=[json.dumps({"queries": ["annual leave"]})],
        ),
        *completed("resp_note"),
    ]
    script_model(chat.runtime, chat.fakes, commentary, answer("Five days [[cite:ref_1]]."))
    code = _code(await chat.conversation())

    response = await _converse(chat, code, message="How much leave carries over?")

    phases = {
        data["output_index"]: data["item"].get("phase")
        for name, data in sse_events(response.text)
        if name == "response.output_item.done" and data["item"]["type"] == "message"
    }
    # The note keeps its phase; the answer, after the search's call and output, is the final one.
    assert phases == {0: "commentary", 3: "final_answer"}


async def test_a_silent_turn_sends_heartbeats_with_event_ids(chat: Chat, app: FastAPI, monkeypatch: pytest.MonkeyPatch) -> None:
    import api.v1.conversations as conversations_api

    monkeypatch.setattr(conversations_api, "HEARTBEAT_SECONDS", 0.05)
    slow = script_model(chat.runtime, chat.fakes, answer("Done."))
    stream = slow.stream_response

    async def slow_stream_response(**params: Any) -> Any:
        await anyio.sleep(0.2)
        return await stream(**params)

    slow.stream_response = slow_stream_response  # type: ignore[method-assign]
    code = _code(await chat.conversation())

    response = await _converse(chat, code, message="Take your time")

    frames = [f for f in response.text.split("\n\n") if f.strip()]
    assert frames.count(": ping") >= 2, frames[:4]
    assert all(f.startswith("id: ") for f in frames if not f.startswith(":"))
    assert sse_events(response.text)[-1][0] == "response.completed"
