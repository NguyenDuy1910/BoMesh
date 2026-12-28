"""Taking a QUIZ without its key: ReadQuizPaper, GradeQuiz, and the export a reader who may not edit it gets."""

from __future__ import annotations

import io
from typing import Any

import pytest
from docx import Document
from sqlalchemy import update

from artifacts_support import Scene, artifact_id, draft
from bomesh.db.models import Artifact
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts.quiz import QuizQuestion, QuizSource, render_quiz
from harness import ApiClient, Fakes, Sessions, World

pytestmark = pytest.mark.asyncio

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF = "application/pdf"
HREF = "/doc/3f2b6a8e-1c4d-4e5f-9a0b-123456789abc?rev=1&ver=ab"
ROOTS = QuizQuestion(
    topic="Đại số",
    text=r"Nghiệm của $x^2 = 4$ là?",
    options=(r"$x = \pm 2$", "$x = 2$", "$x = 4$", "$x = 0$"),
    answer=0,
    explanation=r"Vì $(\pm 2)^2 = 4$.",
    source=QuizSource(label="Giáo trình Đại số, tr. 14", href=HREF),
)
PRIME = QuizQuestion(
    topic="Đại số",
    text="Số nào là số nguyên tố?",
    options=("4", "6", "7", "9"),
    answer=2,
    explanation="Chỉ 7 không có ước nào khác 1 và chính nó.",
    source=None,
)
QUIZ = render_quiz([ROOTS, PRIME])


async def stored_quiz(scene: Scene, runtime: AppRuntime, sessions: Sessions, text: str = QUIZ, **fields: Any) -> dict[str, Any]:
    """An ACTIVE QUIZ of the owner whose stored text is ``text``."""
    artifact = await draft(scene, runtime, text, displayName="Đề kiểm tra", **fields)
    async with sessions.begin() as session:
        await session.execute(
            update(Artifact).where(Artifact.item_id == artifact_id(artifact["name"])).values(kind="quiz")
        )
    return artifact


async def shared_quiz(scene: Scene, runtime: AppRuntime, sessions: Sessions, text: str = QUIZ) -> dict[str, Any]:
    """A quiz of the owner shared with ``space`` (``reader`` is a member, ``stranger`` is not)."""
    return await stored_quiz(
        scene, runtime, sessions, text,
        sourceItems=[scene.item(scene.policy)], space=scene.space_name, audience="SPACE",
    )  # fmt: skip


async def paper(api: ApiClient, name: str) -> Any:
    return await api.get(f"/api/v1/{name}:readQuizPaper")


async def grade(api: ApiClient, name: str, revision: str, answers: list[dict[str, Any]]) -> Any:
    return await api.post(f"/api/v1/{name}:gradeQuiz", json={"revision": revision, "answers": answers})


async def export(api: ApiClient, name: str, mime_type: str) -> Any:
    return await api.get(f"/api/v1/{name}:export", params={"mimeType": mime_type})


def status(response: Any) -> str:
    return response.json()["error"]["status"]


def headings(data: bytes) -> list[str]:
    document = Document(io.BytesIO(data))
    return [p.text for p in document.paragraphs if p.style.name.startswith("Heading")]


def has_key_table(data: bytes) -> bool:
    return bool(Document(io.BytesIO(data)).tables)


# -- ReadQuizPaper ----------------------------------------------------------------------------------


async def test_the_owner_and_a_space_member_read_the_paper_without_its_key(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await shared_quiz(scene, runtime, sessions)

    for api in (scene.as_owner, scene.as_reader):
        response = await paper(api, artifact["name"])

        assert response.status_code == 200, response.text
        assert response.json() == {
            "revision": artifact["revision"],
            "questions": [
                {"number": 1, "topic": "Đại số", "text": ROOTS.text, "options": list(ROOTS.options), "cited": True},
                {"number": 2, "topic": "Đại số", "text": PRIME.text, "options": list(PRIME.options), "cited": False},
            ],
        }
        assert ROOTS.explanation not in response.text and "/doc/" not in response.text
        assert "Giáo trình" not in response.text


async def test_who_does_not_read_the_quiz_finds_no_paper_and_cannot_grade_it(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    shared = await shared_quiz(scene, runtime, sessions)
    private = await stored_quiz(scene, runtime, sessions)

    for api, artifact in ((scene.as_stranger, shared), (scene.as_reader, private)):
        read = await paper(api, artifact["name"])
        graded = await grade(api, artifact["name"], artifact["revision"], [{"question": 1, "choice": "A"}])
        assert (read.status_code, graded.status_code) == (404, 404), (read.text, graded.text)
        assert status(read) == status(graded) == "NOT_FOUND"
    assert (await paper(scene.as_outsider, shared["name"])).status_code in (403, 404)


async def test_only_a_canonical_quiz_with_readable_sources_is_taken(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World
) -> None:
    rewritten = await stored_quiz(scene, runtime, sessions, "Ghi chú: đề này đang viết dở.")
    other = await draft(scene, runtime, "# Draft\n\nBody.")
    shared = await shared_quiz(scene, runtime, sessions)
    await world.revoke(scene.reader, on=scene.handbook)

    for api, artifact in ((scene.as_owner, rewritten), (scene.as_owner, other)):
        response = await paper(api, artifact["name"])
        assert response.status_code == 400 and status(response) == "FAILED_PRECONDITION", response.text
    withheld = await paper(scene.as_reader, shared["name"])
    graded = await grade(scene.as_reader, shared["name"], shared["revision"], [{"question": 1, "choice": "A"}])
    assert (withheld.status_code, graded.status_code) == (403, 403)
    assert ROOTS.text not in withheld.text and ROOTS.text not in graded.text


# -- GradeQuiz --------------------------------------------------------------------------------------


async def test_grading_returns_the_key_of_the_submitted_questions_only(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await shared_quiz(scene, runtime, sessions)

    one = await grade(scene.as_reader, artifact["name"], artifact["revision"], [{"question": 2, "choice": "C"}])
    both = await grade(
        scene.as_reader, artifact["name"], artifact["revision"], [{"question": 1, "choice": "B"}, {"question": 2}]
    )

    assert one.status_code == 200, one.text
    assert one.json() == {
        "revision": artifact["revision"],
        "grades": [{"question": 2, "correct": True, "correctChoice": "C", "explanation": PRIME.explanation}],
    }
    assert ROOTS.explanation not in one.text and "/doc/" not in one.text
    assert both.status_code == 200, both.text
    assert both.json()["grades"] == [
        {
            "question": 1,
            "correct": False,
            "correctChoice": "A",
            "explanation": ROOTS.explanation,
            "source": {"label": "Giáo trình Đại số, tr. 14", "uri": HREF},
        },
        {"question": 2, "correct": False, "correctChoice": "C", "explanation": PRIME.explanation},
    ]
    # Grading stores nothing: the same answers grade the same, by revision name or number.
    number = artifact["revision"].rsplit("/", 1)[1]
    again = await grade(scene.as_owner, artifact["name"], number, [{"question": 2, "choice": "C"}])
    assert again.json() == one.json()


async def test_answers_the_paper_does_not_have_are_invalid(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await stored_quiz(scene, runtime, sessions)

    for answers in (
        [],
        [{"question": 3, "choice": "A"}],
        [{"question": 0, "choice": "A"}],
        [{"question": 1, "choice": "A"}, {"question": 1, "choice": "B"}],
        [{"question": 1, "choice": "E"}],
    ):
        response = await grade(scene.as_owner, artifact["name"], artifact["revision"], answers)
        assert response.status_code == 400 and status(response) == "INVALID_ARGUMENT", (answers, response.text)


async def test_a_new_revision_is_never_graded_against_the_paper_of_the_old_one(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await shared_quiz(scene, runtime, sessions)
    old = (await paper(scene.as_reader, artifact["name"])).json()["revision"]
    assert old == artifact["revision"]
    committed = await scene.as_owner.post(
        f"/api/v1/{artifact['name']}:commit", json={"text": render_quiz([PRIME, ROOTS])}
    )
    assert committed.status_code == 200, committed.text

    stale = await grade(scene.as_reader, artifact["name"], old, [{"question": 1, "choice": "C"}])
    fresh = (await paper(scene.as_reader, artifact["name"])).json()
    graded = await grade(scene.as_reader, artifact["name"], fresh["revision"], [{"question": 1, "choice": "C"}])

    assert stale.status_code == 400 and status(stale) == "FAILED_PRECONDITION", stale.text
    assert PRIME.explanation not in stale.text
    assert fresh["revision"] == committed.json()["revision"] != old
    assert fresh["questions"][0]["text"] == PRIME.text
    assert graded.json()["grades"][0]["correct"] is True


# -- ExportArtifact ---------------------------------------------------------------------------------


async def test_a_space_member_exports_the_paper_without_the_key_and_the_owner_with_it(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, fakes: Fakes
) -> None:
    artifact = await shared_quiz(scene, runtime, sessions)

    owner_docx = await export(scene.as_owner, artifact["name"], DOCX)
    owner_markdown = await export(scene.as_owner, artifact["name"], "text/markdown")
    reader_docx = await export(scene.as_reader, artifact["name"], DOCX)
    reader_pdf = await export(scene.as_reader, artifact["name"], PDF)
    reader_markdown = await export(scene.as_reader, artifact["name"], "text/markdown")

    assert owner_docx.status_code == 200 and "Đáp án" in headings(owner_docx.content)
    assert has_key_table(owner_docx.content)
    assert "## Answer key" in owner_markdown.text and "](/doc/" in owner_markdown.text
    assert reader_docx.status_code == 200, reader_docx.text
    assert headings(reader_docx.content) == ["Phần I. Đại số"]
    assert not has_key_table(reader_docx.content)
    reader_xml = Document(io.BytesIO(reader_docx.content)).element.xml
    assert PRIME.text in reader_xml and PRIME.explanation not in reader_xml and "Giáo trình" not in reader_xml
    assert reader_pdf.status_code == 200 and reader_pdf.content.startswith(b"%PDF")
    _, _, sent = fakes.gotenberg.conversions[-1]
    assert headings(sent) == ["Phần I. Đại số"]
    assert reader_markdown.status_code == 200, reader_markdown.text
    assert reader_markdown.text.startswith("## Questions\n") and PRIME.text in reader_markdown.text
    assert "Answer key" not in reader_markdown.text and "/doc/" not in reader_markdown.text
    assert PRIME.explanation not in reader_markdown.text


async def test_a_quiz_not_in_the_quiz_form_is_exported_only_by_its_owner(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    text = "1. Câu hỏi?\nĐáp án: B — vì vậy.\n"
    artifact = await shared_quiz(scene, runtime, sessions, text)

    owner = await export(scene.as_owner, artifact["name"], "text/markdown")
    reader = await export(scene.as_reader, artifact["name"], DOCX)

    assert owner.status_code == 200 and "Đáp án" in owner.text
    assert reader.status_code == 400 and status(reader) == "FAILED_PRECONDITION", reader.text
