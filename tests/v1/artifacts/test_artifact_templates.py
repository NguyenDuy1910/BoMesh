"""ListArtifactTemplates: the ready starts of the Report and Practice tabs, from the skills' files."""

from __future__ import annotations

import pytest

from artifacts_support import Scene

pytestmark = pytest.mark.asyncio


def url(scene: Scene) -> str:
    return f"/api/v1/workspaces/{scene.workspace.id}/artifactTemplates"


async def test_every_template_of_the_skills_is_listed_in_the_documented_shape(scene: Scene) -> None:
    response = await scene.as_owner.get(url(scene))

    assert response.status_code == 200
    body = response.json()
    assert "nextPageToken" not in body and "totalSize" not in body
    templates = {template["name"].rsplit("/", 1)[1]: template for template in body["artifactTemplates"]}
    assert set(templates) == {
        "draft-course",
        "draft-internship",
        "draft-project",
        "draft-thesis",
        "quiz-exam",
        "quiz-quick",
        "quiz-deep",
    }
    thesis = templates["draft-thesis"]
    assert thesis["name"] == f"workspaces/{scene.workspace.id}/artifactTemplates/draft-thesis"
    assert (thesis["kind"], thesis["key"], thesis["instructions"]) == ("DRAFT", "thesis", "Report: thesis")
    assert thesis["title"] == {"vi": "Khóa luận tốt nghiệp", "en": "Graduation thesis"}
    assert set(thesis["description"]) == {"vi", "en"} and all(thesis["description"].values())
    assert len(thesis["examples"]) == 3 and all(set(example) == {"vi", "en"} for example in thesis["examples"])
    assert thesis["outline"] == {
        "cover": ["school", "faculty", "title", "supervisor", "students", "place_date"],
        "front": ["declaration", "acknowledgements", "summary", "contents", "figures", "tables", "abbreviations"],
        "chapters": {"min": 4, "max": 6},
    }
    assert "options" not in thesis
    assert (thesis["icon"], thesis["tone"]) == ("graduation-cap", "purple")
    assert thesis["assists"][0] == {
        "label": {"vi": "Nêu rõ khoảng trống nghiên cứu", "en": "State the research gap"},
        "instruction": thesis["assists"][0]["instruction"],
        "scope": "SECTION",
    }
    for key, template in templates.items():
        if template["kind"] == "QUIZ":
            assert "assists" not in template, key
            continue
        assert 3 <= len(template["assists"]) <= 5, key
        for assist in template["assists"]:
            assert assist["scope"] in ("SECTION", "PASSAGE"), key
            assert all(set(assist[texts]) == {"vi", "en"} for texts in ("label", "instruction")), key
    exam = templates["quiz-exam"]
    assert (exam["kind"], exam["key"]) == ("QUIZ", "exam")
    assert exam["instructions"] == "Questions: 15\nDifficulty: balanced"
    assert exam["options"] == {"questions": "15", "difficulty": "balanced", "minutes": "30"}
    assert "outline" not in exam
    assert (exam["icon"], exam["tone"]) == ("clock", "red")
    assert set(templates["quiz-quick"]["options"]) == {"questions", "difficulty"}
    assert all(len(template["examples"]) == 3 for template in templates.values())
    assert {(t["icon"], t["tone"]) for t in templates.values()} == {
        ("book-open", "blue"),
        ("layers", "orange"),
        ("graduation-cap", "purple"),
        ("briefcase", "teal"),
        ("clock", "red"),
        ("zap", "amber"),
        ("trending-up", "green"),
    }


async def test_the_filter_narrows_to_one_kind_and_rejects_anything_else(scene: Scene) -> None:
    drafts = (await scene.as_owner.get(url(scene), params={"filter": "kind = DRAFT"})).json()
    quizzes = (await scene.as_owner.get(url(scene), params={"filter": 'kind = "QUIZ"'})).json()

    assert [t["key"] for t in quizzes["artifactTemplates"]] == ["exam", "quick", "deep"]
    for bad in ("kind = FILE", "key = thesis", "kind != DRAFT", "kind = DRAFT OR kind = QUIZ"):
        response = await scene.as_owner.get(url(scene), params={"filter": bad})
        assert response.status_code == 400, bad
        assert response.json()["error"]["status"] == "INVALID_ARGUMENT", bad


async def test_pages_follow_the_token(scene: Scene) -> None:
    first = (await scene.as_owner.get(url(scene), params={"pageSize": 5})).json()
    second = (
        await scene.as_owner.get(url(scene), params={"pageSize": 5, "pageToken": first["nextPageToken"]})
    ).json()

    assert len(first["artifactTemplates"]) == 5 and len(second["artifactTemplates"]) == 2
    assert "nextPageToken" not in second
    assert (await scene.as_owner.get(url(scene), params={"pageSize": 5, "filter": "kind = QUIZ", "pageToken": first["nextPageToken"]})).status_code == 400


async def test_members_who_may_create_artifacts_read_them_and_others_are_denied(scene: Scene) -> None:
    assert (await scene.as_stranger.get(url(scene))).status_code == 200
    assert (await scene.as_outsider.get(url(scene))).status_code == 403
