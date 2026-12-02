"""The value gate: assessments recorded by ANALYZE, PublishItem's soft block and acknowledgement."""

from __future__ import annotations

import pytest
from sqlalchemy import select

from bomesh.connector.protocol import Chunk
from bomesh.db.engine import transaction_scope
from bomesh.db.models import AuditLog, DocumentProfile, Item
from bomesh.services.taxonomy.assessment import needs_acknowledgement, record_assessment
from knowledge_support import Knowledge, error_reason, item_name, item_url, ws_url

pytestmark = pytest.mark.asyncio

GRADE_LIST = "\n".join(
    f"STT = {i}; MSSV = 2011{i:04d}; Họ đệm = Nguyễn Văn; Tên = Sinh Viên; "
    f"Số CCCD = 0792020{i:05d}; Điện thoại = 09{i:08d}; Điểm thi = 7.0"
    for i in range(1, 7)
)
REGULATION = " ".join(
    f"Điều {n}. Sinh viên đăng ký tối thiểu {12 + n} tín chỉ trong học kỳ chính, "
    f"trừ học kỳ cuối khóa; phòng đào tạo xét duyệt đơn xin điều chỉnh số tín chỉ lần {n}."
    for n in range(1, 30)
)


def _chunks(document: Item, text: str) -> list[Chunk]:
    return [
        Chunk(
            id=f"{document.id}:{index}",
            item_id=str(document.id),
            chunk_index=index,
            chunk_text=line,
            content_type="text",
            refs=(f"#/texts/{index}",),
        )
        for index, line in enumerate(text.splitlines())
    ]


async def _assess(sessions, document: Item, text: str, revision: int = 1) -> DocumentProfile:
    async with transaction_scope(sessions) as session:
        row = await session.get(Item, document.id)
        assert row is not None
        return await record_assessment(
            session, row, revision_number=revision, chunks=_chunks(document, text), outcome=None
        )


async def _profile(sessions, document: Item) -> DocumentProfile:
    async with transaction_scope(sessions) as session:
        profile = await session.get(DocumentProfile, document.id)
        assert profile is not None
        return profile


async def _scene(world):
    admin = await world.make_user()
    ws = await world.make_workspace(admin)
    editor = await world.add_member(ws)
    root = await world.make_collection(ws, grants={editor: "roles/collectionEditor"})
    return ws, editor, root


async def test_near_duplicate_of_an_analyzed_document_is_flagged(world, sessions) -> None:
    _, _, root = await _scene(world)
    original = await world.make_document(root)
    copy = await world.make_document(root, published=False)

    first = await _assess(sessions, original, REGULATION)
    second = await _assess(sessions, copy, REGULATION.replace("lần 7.", "lần thứ 7."))

    assert first.assessment_verdict == "ok" and first.assessment_flags == []
    assert second.assessment_flags == ["duplicate"]
    assert second.assessment_verdict == "review"
    assert second.assessment["duplicates"] == [str(original.id)]


async def test_publish_flagged_document_needs_acknowledgement(
    client, world, sessions, knowledge: Knowledge
) -> None:
    ws, editor, root = await _scene(world)
    doc = await world.make_document(root, published=False)
    await _assess(sessions, doc, GRADE_LIST)
    api = await client.as_(editor)

    blocked = await api.post(item_url(doc, ":publish"), json={})

    assert blocked.status_code == 400, blocked.text
    assert blocked.json()["error"]["status"] == "FAILED_PRECONDITION"
    assert error_reason(blocked) == "ASSESSMENT_REVIEW_REQUIRED"
    info = blocked.json()["error"]["details"][0]["metadata"]
    assert info == {"verdict": "REVIEW", "flags": "PERSONAL_DATA", "revisionNumber": "1"}
    assert (await knowledge.row(doc)).is_published is False

    missing_note = await api.post(item_url(doc, ":publish"), json={"acknowledgeAssessment": True})
    assert missing_note.status_code == 400, missing_note.text
    assert missing_note.json()["error"]["status"] == "INVALID_ARGUMENT"

    published = await api.post(
        item_url(doc, ":publish"),
        json={"acknowledgeAssessment": True, "assessmentNote": "Danh sách công khai theo quy chế"},
    )

    assert published.status_code == 200, published.text
    assessment = published.json()["document"]["assessment"]
    assert assessment["verdict"] == "REVIEW"
    assert assessment["flags"] == ["PERSONAL_DATA"]
    assert assessment["acknowledged"]["note"] == "Danh sách công khai theo quy chế"
    assert assessment["acknowledged"]["by"] == f"workspaces/{ws.id}/members/{editor.id}"
    assert (await knowledge.row(doc)).is_published is True
    profile = await _profile(sessions, doc)
    assert profile.assessment_acknowledged_revision == 1
    assert profile.assessment_acknowledged_by_user_id == editor.id
    async with transaction_scope(sessions) as session:
        audit = await session.scalar(
            select(AuditLog).where(
                AuditLog.action == "AcknowledgeAssessment",
                AuditLog.target_name == item_name(doc),
            )
        )
    assert audit is not None
    assert audit.details["flags"] == ["PERSONAL_DATA"]
    assert audit.details["revisionNumber"] == 1

    listed = await api.get(
        f"{ws_url(ws)}/items",
        params={"filter": 'document.assessment.flags:PERSONAL_DATA AND document.assessment.acknowledged:*'},
    )
    assert listed.status_code == 200, listed.text
    assert [item["name"] for item in listed.json().get("items", [])] == [item_name(doc)]


async def test_new_revision_invalidates_the_acknowledgement(
    client, world, sessions, knowledge: Knowledge
) -> None:
    _, editor, root = await _scene(world)
    doc = await world.make_document(root, published=False)
    await _assess(sessions, doc, GRADE_LIST)
    api = await client.as_(editor)
    published = await api.post(
        item_url(doc, ":publish"),
        json={"acknowledgeAssessment": True, "assessmentNote": "Đã che thông tin"},
    )
    assert published.status_code == 200, published.text

    revision = await knowledge.add_revision(doc)
    profile = await _assess(sessions, doc, GRADE_LIST, revision=revision)

    assert needs_acknowledgement(profile, revision)
    shown = await api.get(item_url(doc))
    assert shown.status_code == 200, shown.text
    assessment = shown.json()["document"]["assessment"]
    assert assessment["revisionNumber"] == revision
    assert "acknowledged" not in assessment


async def test_assessment_is_hidden_from_readers(client, world, sessions) -> None:
    admin = await world.make_user()
    ws = await world.make_workspace(admin)
    viewer = await world.add_member(ws)
    root = await world.make_collection(ws, grants={viewer: "roles/collectionViewer"})
    doc = await world.make_document(root)
    await _assess(sessions, doc, GRADE_LIST)

    response = await (await client.as_(viewer)).get(item_url(doc))

    assert response.status_code == 200, response.text
    assert "assessment" not in response.json()["document"]


async def test_assessment_filters_match_only_what_the_caller_may_see(client, world, sessions) -> None:
    admin = await world.make_user()
    ws = await world.make_workspace(admin)
    viewer = await world.add_member(ws)
    editor = await world.add_member(ws)
    root = await world.make_collection(
        ws, grants={viewer: "roles/collectionViewer", editor: "roles/collectionEditor"}
    )
    doc = await world.make_document(root)
    await _assess(sessions, doc, GRADE_LIST)
    query = 'document.assessment.flags:PERSONAL_DATA'

    async def listed(user, filter_text: str) -> list[str]:
        response = await (await client.as_(user)).get(
            f"{ws_url(ws)}/items", params={"filter": filter_text}
        )
        assert response.status_code == 200, response.text
        return [item["name"] for item in response.json().get("items", [])]

    async def searched(user) -> list[str]:
        response = await (await client.as_(user)).post(
            f"{ws_url(ws)}/items:search", json={"filter": query}
        )
        assert response.status_code == 200, response.text
        return [result["item"]["name"] for result in response.json().get("results", [])]

    assert await listed(viewer, query) == []
    assert await listed(viewer, 'document.assessment.verdict = REVIEW') == []
    assert await searched(viewer) == []
    assert await listed(editor, query) == [item_name(doc)]
    assert await listed(editor, 'document.assessment.verdict = REVIEW') == [item_name(doc)]
    assert await searched(editor) == [item_name(doc)]
