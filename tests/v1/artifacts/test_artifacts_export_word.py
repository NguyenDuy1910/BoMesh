"""ExportArtifact as Word and PDF: a document laid out by kind, the PDF made by the converter.

The converter is the harness's recording fake (``fakes.gotenberg`` behind
``runtime.gotenberg()``): it answers a one-page PDF and keeps the Word file
it was sent, which is read back here like any exported document.
"""

from __future__ import annotations

import io
from typing import Any

import pytest
from docx import Document
from docx.oxml.ns import qn
from sqlalchemy import update

from artifacts_support import Scene, artifact_id, create, draft, review, script
from bomesh.db.models import Artifact
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts.quiz import QuizQuestion, QuizSource, render_quiz
from harness import ApiClient, Fakes, Sessions, World

pytestmark = pytest.mark.asyncio

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF = "application/pdf"
LIBREOFFICE = "/forms/libreoffice/convert"
PLACEHOLDER = "[Unavailable: this part cites sources you cannot open now.]"
DRAFT = (
    "Đoạn mở đầu **đậm** với $E = mc^2$ và giá $5.\n\n"
    "## Lịch học\n\n"
    "| Tuần | Nội dung |\n|---|---|\n| 1 | Giới hạn và liên tục |\n\n"
    "- Ôn tập chương một\n"
)
QUIZ = render_quiz(
    [
        QuizQuestion(
            topic="Đại số",
            text=r"Nghiệm của $x^2 = 4$ là?",
            options=(r"$x = \pm 2$", "$x = 2$", "$x = 4$", "$x = 0$"),
            answer=0,
            explanation=r"Vì $(\pm 2)^2 = 4$.",
            source=QuizSource(label="Giáo trình Đại số, tr. 14", href="/doc/3f2b6a8e-1c4d-4e5f-9a0b-123456789abc?rev=1&ver=ab"),
        ),
        QuizQuestion(
            topic="Đại số",
            text="Số nào là số nguyên tố?",
            options=("4", "6", "7", "9"),
            answer=2,
            explanation="Chỉ 7 không có ước nào khác 1 và chính nó.",
            source=None,
        ),
    ]
)


async def export(api: ApiClient, name: str, mime_type: str) -> Any:
    return await api.get(f"/api/v1/{name}:export", params={"mimeType": mime_type})


def word(data: bytes) -> Any:
    return Document(io.BytesIO(data))


def converted(fakes: Fakes) -> Any:
    """The Word file the converter received last."""
    route, name, data = fakes.gotenberg.conversions[-1]
    assert (route, name) == (LIBREOFFICE, "document.docx")
    return word(data)


def styles(document: Any) -> list[str]:
    return [paragraph.style.name for paragraph in document.paragraphs]


def texts(document: Any, style: str | None = None) -> list[str]:
    return [p.text for p in document.paragraphs if style is None or p.style.name == style]


def formulas(document: Any) -> list[str]:
    return ["".join(node.text or "" for node in equation.iter(qn("m:t"))) for equation in document.element.body.iter(qn("m:oMath"))]


async def stored_quiz(scene: Scene, runtime: AppRuntime, sessions: Sessions, text: str, **fields: Any) -> dict[str, Any]:
    """An ACTIVE QUIZ of the owner whose stored text is ``text`` (however quizzes are written)."""
    artifact = await draft(scene, runtime, text, **fields)
    async with sessions.begin() as session:
        await session.execute(
            update(Artifact).where(Artifact.item_id == artifact_id(artifact["name"])).values(kind="quiz")
        )
    return artifact


# -- Word ---------------------------------------------------------------------------------------


async def test_a_draft_exports_as_a_word_document_without_the_converter(
    scene: Scene, runtime: AppRuntime, fakes: Fakes
) -> None:
    artifact = await draft(scene, runtime, DRAFT, displayName="Kế hoạch ôn tập")
    fakes.gotenberg.unreachable = True  # Word is written here: the converter takes no part

    response = await export(scene.as_owner, artifact["name"], DOCX)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == DOCX
    assert ".docx" in response.headers["content-disposition"]
    document = word(response.content)
    assert styles(document) == ["Title", "Body Text", "Heading 2", "List Bullet"]
    assert texts(document) == ["Kế hoạch ôn tập", "Đoạn mở đầu đậm với  và giá $5.", "Lịch học", "Ôn tập chương một"]
    assert formulas(document) == ["E=mc2"]
    assert [[cell.text for cell in row.cells] for row in document.tables[0].rows] == [["Tuần", "Nội dung"], ["1", "Giới hạn và liên tục"]]
    fonts = document.styles["Body Text"].element.rPr.rFonts
    assert {fonts.get(qn(f"w:{slot}")) for slot in ("ascii", "hAnsi", "eastAsia", "cs")} == {"Times New Roman"}
    assert fakes.gotenberg.conversions == []


async def test_a_study_guide_keeps_its_own_title(scene: Scene, runtime: AppRuntime, fakes: Fakes) -> None:
    script(runtime, "# Ôn thi giữa kỳ\n\n1. Đạo hàm\n2. Tích phân $\\int_0^1 x\\,dx$\n")
    done = await create(scene, {"kind": "STUDY_GUIDE", "displayName": "Hướng dẫn", "generationInstructions": "x"})
    name = done["response"]["name"]

    docx = await export(scene.as_owner, name, DOCX)
    pdf = await export(scene.as_owner, name, PDF)

    document = word(docx.content)
    assert styles(document) == ["Heading 1", "List Number", "List Number"]
    assert texts(document) == ["Ôn thi giữa kỳ", "Đạo hàm", "Tích phân "] and formulas(document) == ["01x\u2009dx"]
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert texts(converted(fakes)) == texts(document)


async def test_a_quiz_exports_as_an_exam_paper_with_its_key_on_a_new_page(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, fakes: Fakes
) -> None:
    artifact = await stored_quiz(scene, runtime, sessions, QUIZ, displayName="Đề kiểm tra 15 phút")

    docx = await export(scene.as_owner, artifact["name"], DOCX)
    pdf = await export(scene.as_owner, artifact["name"], PDF)
    markdown = await export(scene.as_owner, artifact["name"], "text/markdown")

    document = word(docx.content)
    assert texts(document)[:3] == ["Đề kiểm tra 15 phút", "Họ và tên: \t Lớp: \t Ngày: \t", "Số câu hỏi: 2"]
    assert texts(document, "Heading 2") == ["Phần I. Đại số", "Lời giải"]
    assert texts(document, "Quiz Question") == ["Câu 1. Nghiệm của  là?", "Câu 2. Số nào là số nguyên tố?"]
    assert texts(document, "Quiz Option")[4:] == ["A.\t4", "B.\t6", "C.\t7", "D.\t9"]
    key = next(p for p in document.paragraphs if p.style.name == "Heading 1")
    assert key.text == "Đáp án" and key.paragraph_format.page_break_before is True
    assert [[cell.text for cell in row.cells] for row in document.tables[0].rows] == [["Câu", "1", "2"], ["Đáp án", "A", "C"]]
    assert texts(document, "Quiz Source") == ["Nguồn: Giáo trình Đại số, tr. 14", "Nguồn: Kiến thức chung"]
    assert "/doc/" not in document.element.xml and "x=±2" in formulas(document)
    assert "](/doc/" in markdown.text  # the text itself keeps its links
    assert pdf.status_code == 200 and pdf.headers["content-type"] == PDF and pdf.content.startswith(b"%PDF")
    assert ".pdf" in pdf.headers["content-disposition"]
    assert texts(converted(fakes)) == texts(document)  # the PDF is that paper, converted
    assert len(fakes.gotenberg.conversions) == 1


async def test_a_quiz_a_person_rewrote_exports_as_an_ordinary_document(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    artifact = await stored_quiz(scene, runtime, sessions, "Ghi chú: đề này đang viết dở.", displayName="Đề nháp")

    document = word((await export(scene.as_owner, artifact["name"], DOCX)).content)

    assert styles(document) == ["Title", "Body Text"]
    assert texts(document) == ["Đề nháp", "Ghi chú: đề này đang viết dở."]


async def test_an_evidence_review_exports_as_word_pdf_and_csv(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, fakes: Fakes
) -> None:
    artifact = await review(scene, runtime, sessions)

    docx = await export(scene.as_owner, artifact["name"], DOCX)
    pdf = await export(scene.as_owner, artifact["name"], PDF)
    csv = await export(scene.as_owner, artifact["name"], "text/csv")

    document = word(docx.content)
    assert styles(document) == ["Heading 1", "Heading 2", "List Bullet", "Heading 2", "Body Text"]
    assert texts(document)[:2] == ["Vendors", "Plan A"] and texts(document)[-1] == "Plan A fits."
    assert texts(document)[2].startswith("Travel class: SUPPORTED — Economy only.")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert texts(converted(fakes)) == texts(document)
    assert csv.content.decode().splitlines()[1].startswith("plan-a,travel,SUPPORTED,Economy only.")


# -- PDF ----------------------------------------------------------------------------------------


async def test_the_pdf_of_a_draft_is_its_word_file_converted(scene: Scene, runtime: AppRuntime, fakes: Fakes) -> None:
    artifact = await draft(scene, runtime, DRAFT, displayName="Kế hoạch ôn tập")

    pdf = await export(scene.as_owner, artifact["name"], PDF)
    docx = await export(scene.as_owner, artifact["name"], DOCX)

    assert pdf.status_code == 200, pdf.text
    assert pdf.headers["content-type"] == PDF and pdf.content.startswith(b"%PDF")
    sent = converted(fakes)
    assert texts(sent) == texts(word(docx.content)) and formulas(sent) == ["E=mc2"]
    assert len(fakes.gotenberg.conversions) == 1


async def test_without_the_converter_a_pdf_export_is_unavailable_and_says_so(
    scene: Scene, runtime: AppRuntime, fakes: Fakes
) -> None:
    artifact = await draft(scene, runtime, DRAFT)
    fakes.gotenberg.unreachable = True

    refused = await export(scene.as_owner, artifact["name"], PDF)
    fakes.gotenberg.unreachable, fakes.gotenberg.statuses = False, [503]
    overloaded = await export(scene.as_owner, artifact["name"], PDF)
    again = await export(scene.as_owner, artifact["name"], PDF)

    for response in (refused, overloaded):
        assert response.status_code == 503, response.text
        error = response.json()["error"]
        assert error["status"] == "UNAVAILABLE"
        assert error["message"] == "The document converter is not available; try again later."
    assert again.status_code == 200 and again.content.startswith(b"%PDF")  # nothing was remembered
    # The other formats never needed it.
    assert (await export(scene.as_owner, artifact["name"], "text/markdown")).status_code == 200


async def test_a_file_the_converter_cannot_convert_is_a_clear_error_never_another_file(
    scene: Scene, runtime: AppRuntime, fakes: Fakes
) -> None:
    artifact = await draft(scene, runtime, DRAFT)
    fakes.gotenberg.statuses = [400]

    response = await export(scene.as_owner, artifact["name"], PDF)

    assert response.status_code == 400, response.text
    error = response.json()["error"]
    assert error["status"] == "FAILED_PRECONDITION"
    assert error["message"] == "The document could not be converted to PDF; export it as Word instead."
    assert not response.content.startswith(b"%PDF")


# -- What stays as it was -----------------------------------------------------------------------


async def test_a_withheld_text_exports_its_placeholder_in_every_format(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    artifact = await stored_quiz(
        scene, runtime, sessions, QUIZ,
        displayName="Đề kiểm tra", sourceItems=[scene.item(scene.policy)], space=scene.space_name, audience="SPACE",
    )  # fmt: skip
    readable = word((await export(scene.as_reader, artifact["name"], DOCX)).content)
    await world.revoke(scene.reader, on=scene.handbook)

    docx = await export(scene.as_reader, artifact["name"], DOCX)
    pdf = await export(scene.as_reader, artifact["name"], PDF)
    markdown = await export(scene.as_reader, artifact["name"], "text/markdown")

    assert "Quiz Question" in styles(readable)
    assert docx.status_code == 200 and pdf.status_code == 200
    for document in (word(docx.content), converted(fakes)):
        assert styles(document) == ["Title", "Body Text"]
        assert texts(document) == ["Đề kiểm tra", PLACEHOLDER]
        assert "nguyên tố" not in document.element.xml
    assert markdown.text == PLACEHOLDER


async def test_markdown_and_csv_exports_are_unchanged(scene: Scene, runtime: AppRuntime, fakes: Fakes) -> None:
    artifact = await draft(scene, runtime, DRAFT)

    markdown = await export(scene.as_owner, artifact["name"], "text/markdown")
    csv = await export(scene.as_owner, artifact["name"], "text/csv")
    picture = await export(scene.as_owner, artifact["name"], "image/png")

    assert markdown.status_code == 200 and markdown.content == DRAFT.rstrip("\n").encode()
    assert markdown.headers["content-type"].startswith("text/markdown")
    assert csv.status_code == 400 and csv.json()["error"]["status"] == "INVALID_ARGUMENT"
    assert picture.status_code == 400
    assert fakes.gotenberg.conversions == []
