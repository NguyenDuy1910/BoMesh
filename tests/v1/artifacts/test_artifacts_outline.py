"""``Artifact.outline``: what a list says about a quiz or a report without opening it."""

from __future__ import annotations

from typing import Any

import pytest

from artifacts_support import Scene, draft
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts.outline import work_outline
from harness import Sessions, World
from test_artifacts_quiz_paper import QUIZ, stored_quiz

pytestmark = pytest.mark.asyncio

REPORT = (
    "---\nreport: 1\ntype: course\nkind_label: Báo cáo môn học\ntitle: Triển khai dịch vụ DHCP\n---\n\n"
    "# Mở đầu {-}\n\nLời mở đầu.\n\n# Cơ sở lý thuyết\n\n## Tổng quan\n\nNội dung.\n\n# Triển khai\n\nNội dung.\n"
)


def url(name: str, suffix: str = "") -> str:
    return f"/api/v1/{name}{suffix}"


async def listed(scene: Scene, name: str, **params: Any) -> dict[str, Any]:
    page = (await scene.as_owner.get(scene.url, params=params)).json()
    return next(a for a in page["artifacts"] if a["name"] == name)


async def commit(scene: Scene, artifact: dict[str, Any], text: str) -> None:
    response = await scene.as_owner.post(url(artifact["name"], ":commit"), json={"text": text})
    assert response.status_code == 200, response.text


async def test_lists_say_what_a_quiz_and_a_report_hold_and_follow_the_current_revision(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    quiz = await stored_quiz(scene, runtime, sessions)
    await commit(scene, quiz, QUIZ)
    report = await draft(scene, runtime, REPORT)
    plain = await draft(scene, runtime)

    assert (await listed(scene, quiz["name"]))["outline"] == {"questionCount": 2, "topics": ["Đại số"]}
    assert (await listed(scene, report["name"]))["outline"] == {
        "title": "Triển khai dịch vụ DHCP",
        "typeLabel": "Báo cáo môn học",
        "chapterCount": 2,
    }
    assert "outline" not in await listed(scene, plain["name"])

    await commit(scene, report, REPORT.replace("title: Triển khai dịch vụ DHCP", 'title: "[CẦN BỔ SUNG: tên đề tài]"'))
    assert "title" not in (await listed(scene, report["name"]))["outline"]
    first = await scene.as_owner.post(url(report["name"], "/revisions/1:rollback"), json={})
    assert first.status_code == 200, first.text
    assert (await listed(scene, report["name"]))["outline"]["title"] == "Triển khai dịch vụ DHCP"


async def test_the_outline_is_withheld_with_the_text(scene: Scene, runtime: AppRuntime, world: World) -> None:
    report = await draft(
        scene, runtime, REPORT, sourceItems=[scene.item(scene.policy)], space=scene.space_name, audience="SPACE"
    )
    assert (await scene.as_reader.get(url(report["name"]))).json()["outline"]["chapterCount"] == 2

    await world.revoke(scene.reader, on=scene.handbook)

    assert "outline" not in (await scene.as_reader.get(url(report["name"]))).json()
    assert "outline" in (await scene.as_owner.get(url(report["name"]))).json()


async def test_text_that_is_neither_has_no_outline() -> None:
    assert work_outline("quiz", b"# Notes") is None
    assert work_outline("draft", b"# Draft\n\nBody.") is None
    assert work_outline("study_guide", REPORT.encode()) is None
