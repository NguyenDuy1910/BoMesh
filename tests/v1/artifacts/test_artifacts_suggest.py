"""SuggestArtifactEdit: new text for one place of a document, streamed and never stored."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Sequence
from typing import Any
from uuid import uuid4

import anyio
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy import func, select

from artifacts_support import (
    Scene,
    draft,
    index,
    parsing_runtime,
    reason,
    review,
    state_of,
    stored,
)
from bomesh.db.models import AiUsageDay, AuditLog, Item, ItemRevision, Operation, TenantMembership
from bomesh.iam.authorizer import Principal
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts import report_writer
from bomesh.services.kernel.operations import Operations
from harness import ApiClient, Fakes, Sessions, World
from native_responses import ScriptedResponsesTransport, completed, created, incomplete, message
from quiz_model import request_text

pytestmark = pytest.mark.asyncio

NORMAL_FORMS = "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu vào khóa của lược đồ quan hệ."
KEYS = "Khóa của lược đồ quan hệ xác định duy nhất mọi thuộc tính."
PASSAGE = "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@slide]."
BEFORE = "## Dạng chuẩn\n\nMục này nói về các dạng chuẩn.\n\n"
USAGE = {
    "input_tokens": 50,
    "input_tokens_details": {"cached_tokens": 0, "cache_write_tokens": 0},
    "output_tokens": 10,
    "output_tokens_details": {"reasoning_tokens": 0},
    "total_tokens": 60,
}


def report_text(references: str = "  slide: {text: Slide bài giảng}\n") -> str:
    return (
        "---\nreport: 1\ntype: course\nlanguage: vi\nkind_label: Báo cáo môn học\n"
        f"title: Chuẩn hóa cơ sở dữ liệu\nreferences:\n{references}---\n\n"
        "# Cơ sở lý thuyết\n\n## Phụ thuộc hàm\n\nMột ràng buộc.\n\n"
        f"{BEFORE}{PASSAGE}\n\nBảng: Các khóa {{#cac-khoa}}\n\n| A | B |\n|---|---|\n| 1 | 2 |\n"
    )


@pytest_asyncio.fixture
async def runtime(sessions: Sessions, fakes: Fakes) -> AsyncIterator[AppRuntime]:
    async with parsing_runtime(sessions, fakes) as runtime:
        yield runtime


def answers(runtime: AppRuntime, *replies: Sequence[str]) -> ScriptedResponsesTransport:
    """The model streams each reply in its deltas, one reply per request."""
    transport = ScriptedResponsesTransport(
        [
            [*created(), *message(item_id=f"m{n}", output_index=0, deltas=deltas), *completed(usage=USAGE)]
            for n, deltas in enumerate(replies)
        ]
    )
    runtime._agent_transport = transport  # type: ignore[assignment]
    return transport


def url(artifact: dict[str, Any]) -> str:
    return f"/api/v1/{artifact['name']}:suggestEdit"


Events = list[tuple[str, dict[str, Any]]]


async def suggest(api: ApiClient, artifact: dict[str, Any], **body: Any) -> Events:
    """``(event, data)`` of every frame; ``id`` counts up from 1 on the connection."""
    response = await api.post(url(artifact), json=body)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    events: Events = []
    for frame in response.text.split("\n\n"):
        if not frame.strip() or frame.startswith(":"):
            continue
        fields = dict(line.split(": ", 1) for line in frame.splitlines())
        assert fields["id"] == str(len(events) + 1)
        events.append((fields["event"].removeprefix("suggestion."), json.loads(fields["data"])))
    return events


def deltas(events: Events) -> list[str]:
    return [data["text"] for name, data in events if name == "delta"]


def steps(events: Events) -> list[tuple[str, list[str]]]:
    return [(data["kind"], data["items"]) for name, data in events if name == "step"]


async def refused(api: ApiClient, artifact: dict[str, Any], **body: Any) -> tuple[int, str]:
    response = await api.post(url(artifact), json={"text": PASSAGE, "action": "IMPROVE", **body})
    assert response.status_code != 200, response.text
    return response.status_code, response.json()["error"]["status"]


async def indexed_report(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, references: str | None = None
) -> dict[str, Any]:
    """The owner's report whose one source, ``policy``, is indexed."""
    await index(runtime, sessions, scene.policy, [NORMAL_FORMS, KEYS])
    text = report_text() if references is None else report_text(references)
    return await draft(scene, runtime, text, sourceItems=[scene.item(scene.policy)])


# -- The stream -----------------------------------------------------------------------------------


async def test_markers_become_citations_and_a_new_document_comes_with_its_reference(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await indexed_report(scene, runtime, sessions)
    printed = {"documents": [{"number": 1, "authors": "Codd", "title": "Travel policy", "publisher": None, "year": "1999"}]}
    model = answers(
        runtime,
        ["Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu", " [", "@c", "1], [", "p", "1", "]. ", "Hết [p", "9][@bia].", " Xem [web](https://x.vn)."],
        [json.dumps(printed)],
    )

    events = await suggest(
        scene.as_owner, artifact, text=PASSAGE, before=BEFORE, after="\n\nHết.", instruction="Viết rõ hơn"
    )

    key = f"travel-policy-{scene.policy.id.hex[-6:]}"
    policy = scene.item(scene.policy)
    assert [name for name, _ in events][:2] == ["step", "step"] and events[-1][0] == "done"
    assert steps(events) == [("READ", [policy]), ("WRITE", [policy])]
    text = f"Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@slide], [@{key}]. Hết. Xem web."
    assert "".join(deltas(events)) == text
    assert any(f"[@{key}]" in delta for delta in deltas(events))  # whole in one delta
    assert events[-1][1] == {
        "text": text,
        # The document states neither the author nor the year the model gave.
        "references": [
            {
                "key": key,
                "text": "[CẦN BỔ SUNG: tác giả], “Travel policy,” [CẦN BỔ SUNG: năm xuất bản].",
                "source": f"/doc/{scene.policy.id}",
            }
        ],
    }
    asked = request_text(model.requests[0])
    assert "[p1] Travel policy" in asked and NORMAL_FORMS in asked
    assert "→   1.2 Dạng chuẩn" in asked  # the section the passage is in
    assert "[@slide]" not in asked and "[@c1]" in asked
    rules = model.requests[0]["instructions"]
    assert "## What stays a gap" in rules and "## Style" in rules and "Vietnamese" in rules
    assert model.requests[0]["reasoning"] == {"effort": "none"}
    assert model.requests[1]["instructions"] == report_writer._REFERENCES_SYSTEM


async def test_nothing_is_stored_and_the_use_counts_as_a_report(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await indexed_report(scene, runtime, sessions)
    await runtime.ai_usage_ledger().flush()

    async def rows() -> list[Any]:
        async with sessions() as session:
            return [
                await session.scalar(select(func.count()).select_from(table))
                for table in (ItemRevision, Operation, AuditLog, Item)
            ]

    before, shown = await rows(), await state_of(scene, artifact["name"])
    answers(runtime, ["Ngắn hơn."])

    events = await suggest(scene.as_owner, artifact, text="Một câu dài.", action="SHORTEN")

    assert steps(events) == [("WRITE", [])]  # wording alone: nothing is searched
    assert events[-1] == ("done", {"text": "Ngắn hơn.", "references": []})
    assert await rows() == before
    assert await state_of(scene, artifact["name"]) == shown
    await runtime.ai_usage_ledger().flush()
    async with sessions() as session:
        used = {row.purpose: row.input_tokens for row in await session.scalars(select(AiUsageDay))}
    assert used["report"] == 50


async def test_a_document_the_header_cites_keeps_its_key(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await indexed_report(
        scene, runtime, sessions, f"  codd: {{text: Codd, source: \"/doc/{scene.policy.id}?rev=1\"}}\n"
    )
    answers(runtime, ["Khóa xác định mọi thuộc tính. [p1]"])

    events = await suggest(scene.as_owner, artifact, text="Khóa xác định mọi thuộc tính.", action="CITE")

    assert events[-1][1] == {"text": "Khóa xác định mọi thuộc tính [@codd].", "references": []}


async def test_citing_changes_no_word_and_asks_for_a_source_when_there_is_none(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await indexed_report(
        scene, runtime, sessions, f"  codd: {{text: Codd, source: /doc/{scene.policy.id}}}\n"
    )
    answers(runtime, ["Khoá sẽ xác định mọi thuộc tính [p1]. Trời đẹp."], ["Trời đẹp."])
    text = "Khóa xác định mọi thuộc tính. Trời rất đẹp."

    cited = await suggest(scene.as_owner, artifact, text=text, action="CITE")
    missing = await suggest(scene.as_owner, artifact, text="Trời rất đẹp.", action="CITE")

    assert cited[-1][1]["text"] == "Khóa xác định mọi thuộc tính [@codd]. Trời rất đẹp."
    assert missing[-1][1]["text"] == "Trời rất đẹp. [CẦN BỔ SUNG: nguồn cho đoạn này]"


async def test_an_inline_answer_fits_into_its_sentence(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await indexed_report(scene, runtime, sessions)
    model = answers(runtime, ["## bắc cầu\n\n- và ", "bộ phận\n"])

    events = await suggest(
        scene.as_owner, artifact, text=" bắc cầu ", before="phụ thuộc", after="vào khóa", inline=True, action="IMPROVE"
    )

    assert "".join(deltas(events)) == " bắc cầu và bộ phận"
    assert events[-1][1]["text"] == " bắc cầu và bộ phận "
    assert "inside one paragraph" in model.requests[0]["instructions"]


async def test_new_text_is_written_in_an_empty_place(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await indexed_report(scene, runtime, sessions)
    table = "| A | B |\n|---|---|\n| 1 | 2 |"
    answers(
        runtime,
        [f"## 1.2 Dạng chuẩn\n\n# 1.2.1. So sánh\n\nHai dạng chuẩn khác nhau.\n\nBảng: Các khóa {{#cac-khoa}}\n\n{table}"],
        ["Rồi đến khóa."],
    )

    written = await suggest(scene.as_owner, artifact, before=BEFORE, instruction="Viết một mục con có bảng")
    gone_on = await suggest(scene.as_owner, artifact, text="Đã có.", before=BEFORE, action="CONTINUE")

    # The section's own heading is not repeated, none stands above it, and the table's name is free.
    assert written[-1][1]["text"] == (
        f"## So sánh\n\nHai dạng chuẩn khác nhau ([#cac-khoa-2]).\n\nBảng: Các khóa {{#cac-khoa-2}}\n\n{table}"
    )
    assert "".join(deltas(gone_on)) == gone_on[-1][1]["text"] == "Đã có.\n\nRồi đến khóa."


async def test_a_follow_up_changes_the_proposal(scene: Scene, runtime: AppRuntime, sessions: Sessions) -> None:
    artifact = await indexed_report(scene, runtime, sessions)
    proposal = "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@travel-policy-abc123]. Câu thừa."
    model = answers(runtime, ["Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@c2]."])

    events = await suggest(
        scene.as_owner, artifact, text=PASSAGE, before=BEFORE, draft=proposal, instruction="Bỏ câu thừa"
    )

    # The citation came with the proposal, and its reference too.
    assert events[-1][1] == {
        "text": "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@travel-policy-abc123].",
        "references": [],
    }
    asked = request_text(model.requests[0])
    assert "<proposal>\nDạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@c2]. Câu thừa.\n</proposal>" in asked
    assert "Bỏ câu thừa" in asked.partition("<request>")[2]


async def test_a_plain_draft_is_edited_without_citations(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    await index(runtime, sessions, scene.policy, ["Economy class is required for flights."])
    artifact = await draft(scene, runtime, "# Travel\n\nFly cheap.", sourceItems=[scene.item(scene.policy)])
    model = answers(runtime, ["Fly economy class [p1], see [#table]."])

    events = await suggest(scene.as_owner, artifact, text="Fly cheap.", before="# Travel\n\n", instruction="Name the class for flights")

    assert events[-1][1] == {"text": "Fly economy class, see.", "references": []}
    assert "English" in model.requests[0]["instructions"] and "[p3]" not in model.requests[0]["instructions"]
    assert await refused(scene.as_owner, artifact, text="Fly cheap.", action="CITE") == (400, "FAILED_PRECONDITION")


async def test_a_source_not_indexed_is_read_and_a_document_without_one_asks_the_library(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình.md", f"# Giáo trình\n\n{NORMAL_FORMS}\n")
    from_source = await draft(scene, runtime, report_text(), sourceItems=[scene.item(textbook)])
    model = answers(runtime, ["Rõ hơn."])

    read = await suggest(scene.as_owner, from_source, text=PASSAGE, action="EXPAND")

    assert steps(read) == [("READ", [scene.item(textbook)]), ("WRITE", [scene.item(textbook)])]
    assert NORMAL_FORMS in request_text(model.requests[0])

    await index(runtime, sessions, scene.policy, [NORMAL_FORMS])
    await index(runtime, sessions, scene.secret, ["Phụ thuộc bắc cầu trong biên bản."])
    by_topic = await draft(scene, runtime, report_text())
    model = answers(runtime, ["Rõ hơn."])

    searched = await suggest(scene.as_owner, by_topic, text=PASSAGE, action="EXPAND")

    assert steps(searched)[0] == ("SEARCH", [])
    assert set(steps(searched)[1][1]) == {scene.item(scene.policy), scene.item(scene.secret)}
    assert (await state_of(scene, by_topic["name"]))["sourceItems"] == []


# -- Refusals and failures ------------------------------------------------------------------------


async def test_a_refusal_is_the_response_and_never_asks_the_model(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World
) -> None:
    artifact = await indexed_report(scene, runtime, sessions)
    shared = await draft(scene, runtime, "# Chung", audience="SPACE", space=scene.space_name)
    matrix = await review(scene, runtime, sessions)
    deleted = await draft(scene, runtime, "# Cũ")
    await scene.as_owner.delete(f"/api/v1/{deleted['name']}")
    invalid = await draft(scene, runtime, "---\nreport: 1\ntype: course\nmau: do\n---\n\nX.")
    model = answers(runtime)

    assert await refused(scene.as_reader, artifact) == (404, "NOT_FOUND")
    assert await refused(scene.as_reader, shared) == (403, "PERMISSION_DENIED")
    assert await refused(scene.as_outsider, artifact) == (403, "PERMISSION_DENIED")
    assert await refused(scene.as_owner, {"name": f"{artifact['name'][:-36]}{uuid4()}"}) == (404, "NOT_FOUND")
    for wrong in (matrix, deleted, invalid):
        assert await refused(scene.as_owner, wrong) == (400, "FAILED_PRECONDITION")
    for body in (
        {"action": None},
        {"action": None, "instruction": "  "},
        {"action": "TRANSLATE"},
        {"text": " ", "action": "SHORTEN"},
        {"text": "x" * 20_001},
        {"before": "x" * 6_001},
        {"after": "x" * 3_001},
        {"instruction": "x" * 2_001},
    ):
        assert await refused(scene.as_owner, artifact, **body) == (400, "INVALID_ARGUMENT"), body

    async with sessions.begin() as session:
        await Operations(session).create(
            Principal(scene.owner.id),
            verb="reviseArtifact",
            target=artifact["name"],
            workspace_id=scene.workspace.id,
        )
    assert await refused(scene.as_owner, artifact) == (400, "FAILED_PRECONDITION")  # GENERATING
    assert model.requests == []


async def test_a_source_the_owner_lost_and_a_spent_quota_refuse(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World
) -> None:
    artifact = await draft(scene, runtime, report_text(), sourceItems=[scene.item(scene.secret)])
    own = await draft(scene, runtime, report_text())
    model = answers(runtime)
    await world.revoke(scene.owner, on=scene.board)

    assert await refused(scene.as_owner, artifact) == (403, "PERMISSION_DENIED")

    async with sessions.begin() as session:
        member = await session.get(TenantMembership, {"user_id": scene.owner.id, "tenant_id": scene.workspace.id})
        assert member is not None
        member.monthly_ai_token_limit = 0
    response = await scene.as_owner.post(url(own), json={"text": PASSAGE, "action": "IMPROVE"})
    assert (response.status_code, reason(response)) == (429, "AI_LIMIT_REACHED")
    assert model.requests == []


async def test_a_failure_after_the_start_is_an_event(scene: Scene, runtime: AppRuntime) -> None:
    artifact = await draft(scene, runtime, report_text())
    runtime._agent_transport = ScriptedResponsesTransport(  # type: ignore[assignment]
        [[*created(), *message(item_id="m", output_index=0, deltas=["Một nửa "]), *incomplete("max_output_tokens")]]
    )
    cut = await suggest(scene.as_owner, artifact, text=PASSAGE, action="IMPROVE")
    answers(runtime, ["  \n"])
    empty = await suggest(scene.as_owner, artifact, text=PASSAGE, action="IMPROVE")

    class Refusing(ScriptedResponsesTransport):
        async def stream_response(self, **_: Any) -> Any:
            raise ProviderUnavailableError("openrouter", "quota", status_code=402)

    runtime._agent_transport = Refusing([])  # type: ignore[assignment]
    limited = await suggest(scene.as_owner, artifact, text=PASSAGE, action="IMPROVE")

    assert [name for name, _ in cut] == ["step", "delta", "error"]
    assert [name for name, _ in empty] == [name for name, _ in limited] == ["step", "error"]
    assert cut[-1][1]["code"] == empty[-1][1]["code"] == 14
    assert limited[-1][1]["details"][0]["reason"] == "AI_PROVIDER_LIMIT_REACHED"


async def test_a_disconnect_ends_the_model_request_and_no_connection_is_held(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, app: FastAPI
) -> None:
    artifact = await draft(scene, runtime, report_text())
    transport = answers(runtime, ["Một ", "nửa ", "thôi"])
    replay = transport.stream_response
    ended: list[str] = []
    held: list[int] = []

    async def still_writing(**kwargs: Any) -> Any:
        events = await replay(**kwargs)

        async def iterator() -> Any:
            try:
                async for event in events:
                    yield event
                    if event.type == "response.output_text.delta":
                        held.append(sessions.kw["bind"].pool.checkedout())
                        await anyio.sleep_forever()  # the model is still writing when the client goes away
            except asyncio.CancelledError:
                ended.append("cancelled")
                raise

        return iterator()

    transport.stream_response = still_writing  # type: ignore[method-assign]
    body = json.dumps({"text": PASSAGE, "action": "IMPROVE"}).encode()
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
        if message["type"] == "http.response.body" and b"suggestion.delta" in message.get("body", b""):
            gone.set()
            await anyio.sleep_forever()

    path = url(artifact)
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
            (b"authorization", f"Bearer {scene.as_owner.token}".encode()),
        ],
        "client": ("test", 1),
        "server": ("test", 80),
        "state": {},
    }
    async with asyncio.timeout(10):
        await app(scope, receive, send)

    assert ended == ["cancelled"]  # before the request ended
    assert held == [0]


# -- Taking a suggestion ----------------------------------------------------------------------------


async def test_a_committed_reference_makes_its_document_a_source(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World
) -> None:
    artifact = await draft(scene, runtime, report_text(), audience="SPACE", space=scene.space_name)
    hidden = await world.make_document(
        await world.make_collection(scene.workspace, item_name="Hidden"), item_name="Hidden"
    )

    async def commit(references: str) -> dict[str, Any]:
        response = await scene.as_owner.post(
            f"/api/v1/{artifact['name']}:commit", json={"text": report_text(references)}
        )
        assert response.status_code == 200, response.text
        return response.json()

    assert (await commit("  slide: {text: Slide}\n"))["sourceItems"] == []
    media = f"/api/v1/{artifact['name']}?alt=media"
    assert "Dạng chuẩn" in (await scene.as_reader.get(media)).text

    saved = await commit(
        f"  bien-ban: {{text: Biên bản, source: /doc/{scene.secret.id}}}\n"
        f"  an: {{text: Ẩn, source: /doc/{hidden.id}}}\n"
        "  la: {text: Lạ, source: /doc/khong-phai-id}\n"
    )

    # What the owner cannot read is left out; the reader cannot open the minutes, so the text is withheld.
    assert (saved["sourceItems"], saved["hiddenSourceCount"]) == ([scene.item(scene.secret)], 0)
    assert (await scene.as_reader.get(f"/api/v1/{artifact['name']}")).json()["hiddenSourceCount"] == 1
    assert (await scene.as_reader.get(media)).status_code == 403
    assert (await commit(f"  bien-ban: {{text: Biên bản, source: /doc/{scene.secret.id}}}\n"))["sourceItems"] == saved["sourceItems"]
