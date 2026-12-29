"""Links to Work, and answers written from a document that was read but not cited."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import func, select, update

from artifacts_support import VIEWER, Scene, done, revise, stored, text_of
from bomesh.db.engine import release_before_waiting, transaction_scope
from bomesh.db.models import MessageItem
from bomesh.runtime import AppRuntime
from harness import WORKSPACE_MEMBERS, ApiClient, Fakes, Sessions, World
from native_responses import (
    ScriptedResponsesTransport,
    completed,
    created,
    function_call,
    message,
)
from test_artifacts_quiz import HANDBOOK, HOTELS, QUESTION, question, quiz, quiz_model

pytestmark = pytest.mark.asyncio


async def _link(scene: Scene, target: str) -> Any:
    return await scene.as_owner.post(
        f"/api/v1/workspaces/{scene.workspace.id}/shares",
        json={"kind": "SHARE", "target": target, "audience": "PUBLIC"},
    )


async def _opened(client: ApiClient, share: Any, method: str = "read") -> Any:
    assert share.status_code == 200, share.text
    return await client.post(f"/api/v1/shares:{method}", json={"token": share.json()["uri"].removeprefix("/s/")})


async def test_a_shared_quiz_can_be_taken_without_questions_from_restricted_documents(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, client: ApiClient
) -> None:
    await world.grant(WORKSPACE_MEMBERS, VIEWER, on=scene.handbook)
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    minutes = await stored(world, sessions, fakes, scene.board, "Board minutes.md", "The board sold the office.")
    model = quiz_model(runtime, [question("What did the board sell?", passage=1), question(passage=2)])
    artifact = (await quiz(scene, [minutes, handbook]))["response"]
    assert "sold the office" in str(model.requests[0])

    share = await _link(scene, artifact["name"])
    response = await _opened(client, share)

    shown = response.json()["quiz"]
    assert [q["question"] for q in shown["questions"]] == [QUESTION]
    assert shown["withheldCount"] == 1
    (only,) = shown["questions"]
    assert only["options"][only["correctOption"]] == "Economy"
    assert only["sourceDisplayName"].startswith("Travel handbook")
    assert "board" not in response.text.lower() and str(handbook.id) not in response.text
    assert (await _opened(client, share, "readFile")).status_code == 400

    # A later version is not shown until the link is refreshed.
    quiz_model(runtime, [question(HOTELS, answer=1)])
    await revise(scene, artifact, "Ask about hotels instead.")
    assert [q["question"] for q in (await _opened(client, share)).json()["quiz"]["questions"]] == [QUESTION]


async def test_a_question_without_a_source_is_judged_by_all_the_quiz_was_made_from(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, client: ApiClient
) -> None:
    await world.grant(WORKSPACE_MEMBERS, VIEWER, on=scene.handbook)
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    minutes = await stored(world, sessions, fakes, scene.board, "Board minutes.md", "The board sold the office.")

    async def without_links(*sources: Any, first: str) -> Any:
        quiz_model(runtime, [question(first, passage=1), question(passage=len(sources))])
        artifact = (await quiz(scene, list(sources)))["response"]
        text = (await text_of(scene, artifact)).split("## Answer key")
        key = re.sub(r" \[[^\]]*\]\(/doc/[^)]*\)", "", text[1], count=1)
        edited = await scene.as_owner.post(
            f"/api/v1/{artifact['name']}:commit", json={"text": f"{text[0]}## Answer key{key}"}
        )
        assert edited.status_code == 200, edited.text
        return (await _opened(client, await _link(scene, artifact["name"]))).json()["quiz"]

    mixed = await without_links(minutes, handbook, first="What did the board sell?")
    assert [q["question"] for q in mixed["questions"]] == [QUESTION] and mixed["withheldCount"] == 1
    assert len((await without_links(handbook, first=HOTELS))["questions"]) == 2


async def test_opening_one_link_many_times_at_once_prints_once_and_holds_no_connection(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, client: ApiClient
) -> None:
    await world.grant(WORKSPACE_MEMBERS, VIEWER, on=scene.handbook)
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)
    runtime._agent_transport = ScriptedResponsesTransport(  # type: ignore[assignment]
        [[*created(), *message(item_id="m", output_index=0, deltas=["## Flights\n\nEconomy only."]), *completed()]]
    )
    made = await scene.as_owner.post(
        scene.url, json={"kind": "STUDY_GUIDE", "displayName": "Guide", "sourceItems": [scene.item(handbook)]}
    )
    share = await _link(scene, (await done(scene.as_owner, made.json()))["response"]["name"])
    fakes.gotenberg.conversions.clear()
    released: list[None] = []

    async def release() -> None:
        released.append(None)

    opened = await asyncio.gather(*(_opened(client, share, "readFile") for _ in range(6)))

    assert [response.status_code for response in opened] == [200] * 6
    assert len(fakes.gotenberg.conversions) == 1

    # The converter's queue is entered without the request's kept connection.
    release_before_waiting(release)
    await runtime.gotenberg().html_to_pdf(b"<p>x</p>")
    assert released == [None]


async def test_a_document_is_shown_as_pages_or_not_at_all(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, client: ApiClient
) -> None:
    await world.grant(WORKSPACE_MEMBERS, VIEWER, on=scene.handbook)
    handbook = await stored(world, sessions, fakes, scene.handbook, "Travel handbook.md", HANDBOOK)

    async def guide(*sources: Any) -> str:
        runtime._agent_transport = ScriptedResponsesTransport(  # type: ignore[assignment]
            [[*created(), *message(item_id="m", output_index=0, deltas=["## Flights\n\nEconomy only."]), *completed()]]
        )
        response = await scene.as_owner.post(
            scene.url,
            json={"kind": "STUDY_GUIDE", "displayName": "Guide", "sourceItems": [scene.item(s) for s in sources]},
        )
        assert response.status_code == 200, response.text
        return (await done(scene.as_owner, response.json()))["response"]["name"]

    share = await _link(scene, await guide(handbook))
    assert (await _opened(client, share)).json()["document"] == {"available": True}
    pages = await _opened(client, share, "readFile")
    assert pages.status_code == 200 and pages.content.startswith(b"%PDF")

    await world.revoke(WORKSPACE_MEMBERS, on=scene.handbook)
    assert (await _opened(client, share)).json()["document"] == {"available": False}
    assert (await _opened(client, share, "readFile")).status_code == 401

    minutes = await stored(world, sessions, fakes, scene.board, "Board minutes.md", HANDBOOK)
    refused = await _link(scene, await guide(minutes))
    assert refused.status_code == 400 and "SOURCES_RESTRICTED" in refused.text


async def test_an_answer_from_a_restricted_document_it_read_but_never_cited_is_withheld(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, client: ApiClient
) -> None:
    minutes = await stored(world, sessions, fakes, scene.board, "Board minutes.md", "The board sold the office.")
    created_as = await scene.as_owner.post(f"/api/v1/workspaces/{scene.workspace.id}/conversations", json={})
    name = created_as.json()["name"]

    def says(text: str) -> list[Any]:
        return [*created(), *message(item_id="m", output_index=0, deltas=[text], phase="final_answer"), *completed()]

    arguments = {"resource_id": str(minutes.id), "offset": None, "limit": None, "pages": None}
    reads = [
        *created("resp_read"),
        *function_call(
            item_id="fc", output_index=0, call_id="call", name="read_resource",
            argument_deltas=[json.dumps(arguments)],
        ),
        *completed("resp_read"),
    ]
    for asked, turn, body in (
        ("Hello", [says("Hello to you.")], {}),
        ("What was decided?", [reads, says("They sold it.")], {"attachments": [scene.item(minutes)]}),
    ):
        runtime._agent_transport = ScriptedResponsesTransport(turn)  # type: ignore[assignment]
        runtime._agent = None
        answered = await scene.as_owner.post(f"/api/v1/{name}:converse", json={"message": asked, **body})
        assert answered.status_code == 200, answered.text

    async with transaction_scope(sessions) as session:
        read: list[UUID] = list(
            await session.scalars(select(MessageItem.item_id).where(MessageItem.relation_type == "read"))
        )
    assert read == [minutes.id]
    async with transaction_scope(sessions) as session:
        # Withheld for having been read, whatever the question attached.
        await session.execute(
            update(MessageItem).where(MessageItem.relation_type == "attachment").values(deleted_at=func.now())
        )
    response = await _opened(client, await _link(scene, name))
    assert "They sold it" not in response.text and "Hello to you." in response.text
