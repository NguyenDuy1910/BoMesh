"""A report is a DRAFT written outline first, then chapter by chapter, from documents, a topic or the author's own file."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from sqlalchemy import select, update

from artifacts_support import (
    Scene,
    artifact_id,
    done,
    index,
    parsing_runtime,
    revise,
    script,
    state_of,
    stored,
    text_of,
    unreadable,
)
from bomesh.db.models import Item, ItemRevision, Operation, User
from bomesh.provider_gate import ProviderUnavailableError
from bomesh.runtime import AppRuntime
from bomesh.services import DocumentProcessingError
from bomesh.services.artifacts import report_writer
from bomesh.services.artifacts.report import (
    GAP,
    Layout,
    ReportText,
    Student,
    checks,
    is_report,
    numbering,
    parse,
    section_markdown,
    sections,
)
from bomesh.services.kernel.operations import Operations
from bomesh.storage.keys import content_key
from harness import Fakes, Sessions, World
from quiz_model import request_text
from report_model import REFUSAL, ReportModel, passages_of, report_model

pytestmark = pytest.mark.asyncio

CANCELLED, INVALID_ARGUMENT, FAILED_PRECONDITION, UNAVAILABLE = 1, 3, 9, 14
TEXTBOOK = (
    "# Giáo trình Cơ sở dữ liệu\n\n"
    "Tác giả: Nguyễn Văn An. Nhà xuất bản Giáo dục Việt Nam.\n\n"
    "## Phụ thuộc hàm\n\n"
    "Phụ thuộc hàm là ràng buộc giữa hai tập thuộc tính của một quan hệ: giá trị của tập thứ nhất "
    "xác định duy nhất giá trị của tập thứ hai.\n\n"
    "## Dạng chuẩn\n\n"
    "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu vào khóa; dạng chuẩn một yêu cầu mọi giá trị là nguyên tố.\n\n"
    "## Giao tác\n\n"
    "Giao tác bảo đảm tính nhất quán khi nhiều người dùng cùng cập nhật dữ liệu.\n"
)
#: What the textbook states about dependencies and about normal forms.
DEPENDENCY, TRANSITIVE = "ràng buộc giữa hai tập thuộc tính", "phụ thuộc bắc cầu"
NOTES = "# Ghi chú nội bộ\n\nDạng chuẩn Boyce-Codd là chuẩn nội bộ bí mật của hội đồng.\n"
OWN_DRAFT = (
    "# Mở đầu\n\n"
    "Bài toán quản lý thư viện cần một lược đồ không dư thừa.\n\n"
    "# Cơ sở lý thuyết\n\n"
    "## Phụ thuộc hàm\n\n"
    "Em định nghĩa phụ thuộc hàm theo **Armstrong**.\n\n"
    "- Phản xạ\n- Bắc cầu\n"
)
#: The model plans a course report; a request that names a type keeps its own.
OUTLINE: dict[str, Any] = {
    "type": "course",
    "language": "vi",
    "title": "Chuẩn hóa cơ sở dữ liệu quan hệ.",
    "course": "Cơ sở dữ liệu",
    "chapters": [
        {"title": "Mở đầu", "role": "introduction"},
        {
            "title": "Chương 1: Cơ sở lý thuyết",
            "role": "body",
            "sections": [
                {"title": "1.1. Phụ thuộc hàm", "keywords": ["ràng buộc", "thuộc tính"]},
                {"title": "Dạng chuẩn", "keywords": ["bắc cầu", "nguyên tố"]},
            ],
        },
        {"title": "Thực nghiệm", "role": "body", "sections": [{"title": "Kết quả đo", "own_data": True}]},
        {"title": "Kết luận", "role": "conclusion"},
    ],
}
#: The sections of that outline, by their position among the headings.
INTRODUCTION, THEORY, DEPENDENCIES, FORMS, EXPERIMENT, RESULTS, CONCLUSION = range(1, 8)
TITLES = ["Mở đầu", "Cơ sở lý thuyết", "Phụ thuộc hàm", "Dạng chuẩn", "Thực nghiệm", "Kết quả đo", "Kết luận"]
FORMULA = "Bao đóng của một tập thuộc tính là $X^+ = \\{A \\mid X \\to A\\}$."
BLOCKS: dict[str, list[dict[str, Any]]] = {
    "Phụ thuộc hàm": [
        {
            "type": "paragraph",
            # A link, a citation and a passage marker of the model's own.
            "text": "Theo [Wikipedia](https://vi.wikipedia.org/wiki/FD), phụ thuộc hàm [@bia-dat] là ràng buộc "
            "giữa hai tập thuộc tính [3].",
            "cites": DEPENDENCY,
        },
        {"type": "paragraph", "text": FORMULA},
    ],
    "Dạng chuẩn": [
        {"type": "paragraph", "text": "Điều kiện của từng dạng chuẩn được tổng hợp trong [[T1]].", "cites": TRANSITIVE},
        {
            "type": "table",
            "id": "T1",
            "caption": "Điều kiện của các dạng chuẩn",
            "header": ["Dạng chuẩn", "Điều kiện"],
            "rows": [["1NF", "Mọi giá trị là nguyên tố"], ["3NF", "Không có phụ thuộc bắc cầu"]],
            "cites": TRANSITIVE,
        },
    ],
    "Kết quả đo": [
        {"type": "paragraph", "text": "Mục này trình bày thời gian chạy của các truy vấn trên lược đồ đã chuẩn hóa."},
        {"type": "gap", "text": "thời gian chạy trung bình của từng truy vấn"},
        {"type": "gap", "text": "(CẦN BỔ SUNG: cấu hình máy thử nghiệm)"},
    ],
}
#: What the model reads off the textbook's opening; the year is not printed there.
REFERENCES = {
    "documents": [
        {
            "number": 1,
            "authors": "Nguyễn Văn An",
            "title": "Giáo trình Cơ sở dữ liệu",
            "publisher": "Nhà xuất bản Giáo dục Việt Nam",
            "year": "2019",
        }
    ]
}
THESIS = "Report: thesis\nViết về phụ thuộc hàm và các dạng chuẩn của cơ sở dữ liệu."


@pytest_asyncio.fixture
async def runtime(sessions: Sessions, fakes: Fakes) -> AsyncIterator[AppRuntime]:
    async with parsing_runtime(sessions, fakes) as runtime:
        yield runtime


def scripted(runtime: AppRuntime, outline: dict[str, Any] | str = OUTLINE) -> ReportModel:
    """The agent model plans ``outline``, writes ``BLOCKS`` and reads ``REFERENCES``."""
    model = report_model(runtime, outline)
    model.blocks.update(BLOCKS)
    model.references = REFERENCES
    return model


async def report(
    scene: Scene, sources: list[Item], instructions: str = THESIS, **fields: Any
) -> dict[str, Any]:
    """CreateArtifact of a report and its finished operation."""
    response = await scene.as_owner.post(
        scene.url,
        json={
            "kind": "DRAFT",
            "displayName": "Chuẩn hóa cơ sở dữ liệu",
            "sourceItems": [scene.item(source) for source in sources],
            "generationInstructions": instructions,
            **fields,
        },
    )
    assert response.status_code == 200, response.text
    return await done(scene.as_owner, response.json())


async def thesis(
    scene: Scene, runtime: AppRuntime, world: World, sessions: Sessions, fakes: Fakes
) -> tuple[Item, ReportModel, dict[str, Any], str]:
    """A thesis written from the textbook: the document, the model, the artifact and its text."""
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)
    finished = await report(scene, [textbook])
    assert "error" not in finished, finished
    return textbook, model, finished["response"], await text_of(scene, finished["response"])


async def revisions(scene: Scene, name: str) -> list[str]:
    """The text of every revision of the artifact, oldest first."""
    listed = (await scene.as_owner.get(f"/api/v1/{name}/revisions", params={"pageSize": 50})).json()
    return [revision["snapshot"]["text"] for revision in reversed(listed["revisions"])]


async def stored_text(scene: Scene, sessions: Sessions, fakes: Fakes, name: str) -> str:
    """The newest revision as it is stored (reads withhold a text whose source the reader lost)."""
    async with sessions() as session:
        newest = await session.scalar(
            select(ItemRevision)
            .where(ItemRevision.item_id == artifact_id(name))
            .order_by(ItemRevision.revision_number.desc())
        )
    assert newest is not None
    key = content_key(scene.workspace.code, newest.content_id)
    return (await fakes.storage.read(key, max_bytes=1 << 20)).decode()


def written(text: str) -> list[int]:
    """The sections of a report that have text of their own."""
    return [section.index for section in sections(parse(text)) if section.blocks]


def own(text: str, index: int) -> str:
    return section_markdown(parse(text), index)


def around(text: str, index: int) -> tuple[str, str]:
    """A report's text without the own text of section ``index``: everything up to the end of
    its heading, and everything from the next heading on."""
    report = parse(text)
    listed = sections(report)
    following = listed[index].heading.start if index < len(listed) else len(report.body)
    return report.header_source + report.body[: listed[index - 1].heading.end], report.body[following:]


def only_key(report: ReportText) -> str:
    (key,) = report.header.references
    return key


def needs_sources(text: str, index: int) -> bool:
    """Whether section ``index`` opens with the gap saying it rests on no document."""
    first = sections(parse(text))[index - 1].blocks[0].text
    return GAP.fullmatch(first) is not None and ("nguồn" in first or "sources" in first)


def recorded_progress(monkeypatch: pytest.MonkeyPatch, model: ReportModel) -> list[int | str]:
    """Every progressPercent written, with ``"request"`` where the model was asked."""
    recorded: list[int | str] = []
    progress = Operations.progress
    answer = model.stream_response

    async def recording(self: Operations, operation_id: UUID, percent: int) -> Operation:
        recorded.append(percent)
        return await progress(self, operation_id, percent)

    async def asked(**request: Any) -> Any:
        recorded.append("request")
        return await answer(**request)

    monkeypatch.setattr(Operations, "progress", recording)
    monkeypatch.setattr(model, "stream_response", asked)
    return recorded


# -- A new report from documents ------------------------------------------------------------------


async def test_a_report_is_saved_as_its_outline_then_chapter_by_chapter(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async with sessions.begin() as session:
        await session.execute(update(User).where(User.id == scene.owner.id).values(user_name="Trần Thị Bình"))
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)
    progress = recorded_progress(monkeypatch, model)

    finished = await report(scene, [textbook])

    assert "error" not in finished, finished
    artifact = finished["response"]
    assert (artifact["kind"], artifact["state"]) == ("DRAFT", "ACTIVE")
    saved = await revisions(scene, artifact["name"])
    # The first revision is the outline: the header and every heading, no text yet.
    outline = parse(saved[0])
    assert [(section.number, section.title) for section in sections(outline)] == [
        ("", "Mở đầu"),
        ("1", "Cơ sở lý thuyết"),
        ("1.1", "Phụ thuộc hàm"),
        ("1.2", "Dạng chuẩn"),
        ("2", "Thực nghiệm"),
        ("2.1", "Kết quả đo"),
        ("", "Kết luận"),
    ]
    assert written(saved[0]) == []
    header = outline.header
    assert saved[0].startswith("---\nreport: 1\ntype: thesis\n")
    assert (header.type, header.language) == ("thesis", "vi")  # the request named the type
    assert (header.title, header.kind_label) == ("Chuẩn hóa cơ sở dữ liệu quan hệ", "Khóa luận tốt nghiệp")
    # The cover holds what the server knows — the workspace and the owner — and gaps for the rest.
    assert header.school == scene.workspace.tenant_name
    assert header.students == (Student(name="Trần Thị Bình"),)
    assert (header.faculty, header.supervisor, header.place_date) == ("", "", "")
    assert (header.course, header.class_code, header.logo, header.draft) == (None, None, None, None)
    assert header.layout == Layout()
    assert header.front == ("declaration", "acknowledgements", "summary", "contents", "figures", "tables", "abbreviations")
    assert (header.declaration, header.acknowledgements, header.summary) == ("", "", "")
    assert header.references == {}
    # Then each chapter is saved once written, then the introduction and the conclusion.
    assert [written(text) for text in saved[1:4]] == [
        [THEORY, DEPENDENCIES, FORMS],
        [THEORY, DEPENDENCIES, FORMS, EXPERIMENT, RESULTS],
        list(range(INTRODUCTION, CONCLUSION + 1)),
    ]
    final = await text_of(scene, artifact)
    assert saved[-1] == final and written(final) == list(range(INTRODUCTION, CONCLUSION + 1))
    last = parse(final).header
    # What only the student can say stays a gap; the summary is written from the chapters.
    assert (last.declaration, last.acknowledgements) == ("", "")
    assert last.summary == "Báo cáo tổng hợp các nội dung chính của chủ đề."
    assert last.model_copy(update={"summary": "", "references": {}}) == header
    # The requests: the outline, one per chapter, the frame, the references.
    assert [len(kind) for kind in (model.planned, model.written, model.framed, model.referenced)] == [1, 2, 1, 1]
    assert [[section.title for section in asked] for asked in model.asked] == [
        ["Cơ sở lý thuyết", "Phụ thuộc hàm", "Dạng chuẩn"],
        ["Thực nghiệm", "Kết quả đo"],
    ]
    # Progress: sources read 10, outline saved 25, 25 + 70·k/7 once the k-th of the 7 sections is
    # written — each chapter, then the introduction and conclusion — so the writing ends at 95
    # before the references are read and the text stored; done is 100.
    percents = [event for event in progress if event != "request"]
    assert percents == sorted(percents) and percents[-1] == 95
    assert [event for event in progress if event == "request" or event >= 10] == [
        10,
        "request",  # the outline
        25,
        "request",  # chapter 1
        55,
        "request",  # chapter 2
        75,
        "request",  # the introduction, the conclusion and the summary
        95,
        "request",  # the references
    ]
    assert finished["metadata"]["progressPercent"] == 100


async def test_citations_and_references_are_the_servers_and_what_is_unknown_is_a_gap(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook, _, _, text = await thesis(scene, runtime, world, sessions, fakes)

    final = parse(text)
    key = only_key(final)
    # One reference, to the document, with only what its opening states: the year is a gap.
    reference = final.header.references[key]
    assert reference.source == f"/doc/{textbook.id}"
    assert reference.text == (
        "Nguyễn Văn An, “Giáo trình Cơ sở dữ liệu,” Nhà xuất bản Giáo dục Việt Nam, [CẦN BỔ SUNG: năm xuất bản]."
    )
    assert "2019" not in text
    assert numbering(final).citations == (key,)
    # The model's own link, citation and passage marker are gone; the server cited the passage used.
    assert own(text, DEPENDENCIES) == (
        f"Theo Wikipedia, phụ thuộc hàm là ràng buộc giữa hai tập thuộc tính [@{key}].\n\n"
        f"{FORMULA}"
    )
    assert "wikipedia.org" not in text and "bia-dat" not in text and "[3]" not in text
    # A table has a caption with a name, and the sentence that introduces it points to it.
    assert own(text, FORMS) == (
        f"Điều kiện của từng dạng chuẩn được tổng hợp trong [#dieu-kien-cua-cac-dang-chuan] [@{key}].\n\n"
        f"Bảng: Điều kiện của các dạng chuẩn [@{key}] {{#dieu-kien-cua-cac-dang-chuan}}\n\n"
        "| Dạng chuẩn | Điều kiện |\n|---|---|\n"
        "| 1NF | Mọi giá trị là nguyên tố |\n| 3NF | Không có phụ thuộc bắc cầu |"
    )
    assert numbering(final).captions == {"dieu-kien-cua-cac-dang-chuan": "Bảng 1.1"}
    # What only the student has is gap markers, and the section is not said to lack sources.
    assert own(text, RESULTS) == (
        "Mục này trình bày thời gian chạy của các truy vấn trên lược đồ đã chuẩn hóa.\n\n"
        "[CẦN BỔ SUNG: thời gian chạy trung bình của từng truy vấn]\n\n"
        "[CẦN BỔ SUNG: cấu hình máy thử nghiệm]"
    )
    # A chapter's opening and the frame state no fact: no citation, no gap.
    for index in (INTRODUCTION, THEORY, EXPERIMENT, CONCLUSION):
        assert "[" not in own(text, index), index
    found = {(check.code, check.section, check.key) for check in checks(final)}
    assert ("section_gap", RESULTS, None) in found and ("reference_incomplete", None, key) in found
    assert {code for code, _, _ in found} == {"cover_gap", "front_gap", "section_gap", "reference_incomplete"}


async def test_report_auto_takes_the_models_type_and_an_english_report_is_worded_in_english(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    english = "# Database textbook\n\n## Normal forms\n\nThird normal form removes transitive dependencies on the key.\n"
    textbook = await stored(world, sessions, fakes, scene.handbook, "Database textbook.md", english)
    outline = {
        "type": "course",
        "language": "en",
        "title": "Normalisation of relational databases",
        "course": "Database Systems",
        "chapters": [
            {"title": "Introduction", "role": "introduction"},
            {"title": "Chapter 1 - Theory", "role": "body", "sections": [{"title": "Normal forms"}]},
            {"title": "Evaluation", "role": "body", "sections": [{"title": "Measurements", "own_data": True}]},
            {"title": "Conclusion", "role": "conclusion"},
        ],
    }
    model = report_model(runtime, outline)
    model.blocks["Normal forms"] = [
        {"type": "paragraph", "text": "Third normal form removes transitive dependencies.", "cites": "on the key"},
        {"type": "paragraph", "text": "It handles [CẦN BỔ SUNG: số bảng] tables."},
    ]
    model.blocks["Measurements"] = [{"type": "gap", "text": "[TO ADD: run times]"}]

    finished = await report(scene, [textbook], "Report: auto\nA course report on normalisation.")

    assert "error" not in finished, finished
    text = await text_of(scene, finished["response"])
    final = parse(text)
    header = final.header
    assert (header.type, header.language, header.kind_label) == ("course", "en", "Course report")
    assert (header.course, header.class_code) == ("Database Systems", "")
    assert "summary" not in header.front and header.summary is None
    assert [(section.number, section.title) for section in sections(final)] == [
        ("", "Introduction"),
        ("1", "Theory"),
        ("1.1", "Normal forms"),
        ("2", "Evaluation"),
        ("2.1", "Measurements"),
        ("", "Conclusion"),
    ]
    key = only_key(final)
    assert own(text, 3) == (
        f"Third normal form removes transitive dependencies [@{key}].\n\nIt handles [TO ADD: số bảng] tables."
    )
    assert own(text, 5) == "[TO ADD: run times]"
    assert header.references[key].text == "[TO ADD: author], “Database textbook.md,” [TO ADD: year]."
    assert "CẦN BỔ SUNG" not in text


async def test_the_front_parts_follow_the_types_order_and_a_slip_into_another_script_is_taken_out(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    english = "# Company profile\n\n## History\n\nThe company was founded in 2015 and builds business software.\n"
    profile = await stored(world, sessions, fakes, scene.handbook, "Company profile.md", english)
    outline = {
        "type": "internship",
        "language": "en",
        "title": "Internship at a software company",
        "chapters": [
            {"title": "Introduction", "role": "introduction"},
            {"title": "The organisation", "role": "body", "sections": [{"title": "History"}]},
            {"title": "Conclusion", "role": "conclusion"},
        ],
    }
    model = report_model(runtime, outline)
    model.blocks["History"] = [
        {"type": "paragraph", "text": "The company was founded in เส2015.", "cites": "founded in 2015"},
    ]

    finished = await report(scene, [profile], "Report: auto\nMy internship report.")

    assert "error" not in finished, finished
    text = await text_of(scene, finished["response"])
    final = parse(text)
    # The internship profile puts the supervisor's comments before the contents.
    assert final.header.front == (
        "acknowledgements",
        "supervisor_comments",
        "contents",
        "figures",
        "tables",
        "abbreviations",
    )
    assert own(text, 3) == f"The company was founded in 2015 [@{only_key(final)}]."


@pytest.mark.parametrize(
    ("line", "layout"),
    [
        (
            '{"font": "Arial", "size": 12, "line": 1.15, "top": 2, "bottom": 2, "left": 3.5, "right": 2, '
            '"page_number": "top-right", "header": "none"}',
            Layout(font="Arial", size=12, line=1.15, top=2, bottom=2, left=3.5, right=2, page_number="top-right", header="none"),
        ),
        ('{"size": 14}', Layout(size=14)),
    ],
)
async def test_a_layout_line_reaches_the_reports_header(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, line: str, layout: Layout
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)

    finished = await report(scene, [textbook], f"Report: thesis\nlayout: {line}\nViết về chuẩn hóa.")

    assert "error" not in finished, finished
    saved = await revisions(scene, finished["response"]["name"])
    assert parse(saved[0]).header.layout == parse(saved[-1]).header.layout == layout
    # The line is the server's to read: the model is told the person's own words only.
    assert all("layout" not in request_text(request).casefold() for request in model.requests)


@pytest.mark.parametrize(
    "line",
    [
        '{"font": "Comic Sans MS"}',
        '{"size": 20}',
        '{"left": 0.5}',
        '{"page_number": "middle"}',
        '{"colour": "red"}',
        '{"size": "13"}',
        "[13, 1.5]",
        "Times New Roman 13",
    ],
)
async def test_a_layout_line_that_is_not_a_page_layout_is_refused_before_any_work(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, line: str
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)

    finished = await report(scene, [textbook], f"Report: thesis\nLayout: {line}")

    assert finished["error"]["code"] == INVALID_ARGUMENT, finished
    assert "Layout" in finished["error"]["message"]
    assert model.requests == []
    artifact = await state_of(scene, finished["metadata"]["artifact"])
    assert artifact["state"] == "FAILED" and "revision" not in artifact


async def test_sources_without_readable_text_fail_before_any_model_request(
    scene: Scene, runtime: AppRuntime
) -> None:
    model = scripted(runtime)

    finished = await report(scene, [scene.policy])  # its original is not stored

    assert finished["error"]["code"] == FAILED_PRECONDITION, finished
    assert "read" in finished["error"]["message"]
    assert model.requests == []
    artifact = await state_of(scene, finished["metadata"]["artifact"])
    assert artifact["state"] == "FAILED" and "revision" not in artifact


async def test_a_scanned_source_that_cannot_be_read_now_stops_the_report_with_that_reason(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    scan = await stored(world, sessions, fakes, scene.handbook, "Bản quét.md", NOTES)
    # The model that reads text in pictures cannot be reached: the scan's text is unknown.
    unreadable(monkeypatch, runtime, {scan.id: ProviderUnavailableError("openrouter", "quota")})
    model = scripted(runtime)

    finished = await report(scene, [textbook, scan])

    # Not a report written without the document: the run stops and says why.
    assert finished["error"]["code"] == FAILED_PRECONDITION, finished
    assert finished["error"]["message"].startswith("A scanned source cannot be read right now: ")
    assert "openrouter" not in finished["error"]["message"] and "limit" not in finished["error"]["message"]
    assert model.requests == []
    artifact = await state_of(scene, finished["metadata"]["artifact"])
    assert artifact["state"] == "FAILED" and "revision" not in artifact


async def test_a_source_that_cannot_be_parsed_is_left_out_and_the_report_is_written_from_the_others(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    damaged = await stored(world, sessions, fakes, scene.handbook, "Tệp hỏng.md", NOTES)
    unreadable(monkeypatch, runtime, {damaged.id: DocumentProcessingError("the file is damaged")})
    model = scripted(runtime)

    finished = await report(scene, [damaged, textbook])

    assert "error" not in finished, finished
    final = parse(await text_of(scene, finished["response"]))
    assert [reference.source for reference in final.header.references.values()] == [f"/doc/{textbook.id}"]
    assert all("Boyce-Codd" not in request_text(request) for request in model.requests)


@pytest.mark.parametrize(
    ("line", "language"),
    [("Language: en", "en"), ("language:  EN ", "en"), ("Language: vi", "vi"), ("Language: français", "vi")],
)
async def test_a_language_line_decides_the_language_the_report_is_worded_in(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, line: str, language: str
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)  # the outline says Vietnamese
    model.blocks["Dạng chuẩn"] = [{"type": "paragraph", "text": "Third normal form builds on the second."}]

    finished = await report(scene, [textbook], f"Report: thesis\n{line}\nViết về chuẩn hóa.")

    assert "error" not in finished, finished
    text = await text_of(scene, finished["response"])
    final = parse(text)
    key = only_key(final)
    english = language == "en"
    assert final.header.language == language
    assert final.header.kind_label == ("Graduation thesis" if english else "Khóa luận tốt nghiệp")
    # A section that rests on no document says so, and every gap carries the language's word.
    assert sections(final)[FORMS - 1].blocks[0].text == (
        "[TO ADD: sources for this section — the text below rests on no document yet]"
        if english
        else "[CẦN BỔ SUNG: tài liệu nguồn cho mục này — nội dung dưới đây chưa dựa trên tài liệu nào]"
    )
    assert own(text, RESULTS).split("\n\n")[1:] == (
        ["[TO ADD: thời gian chạy trung bình của từng truy vấn]", "[TO ADD: cấu hình máy thử nghiệm]"]
        if english
        else ["[CẦN BỔ SUNG: thời gian chạy trung bình của từng truy vấn]", "[CẦN BỔ SUNG: cấu hình máy thử nghiệm]"]
    )
    assert final.header.references[key].text.endswith("[TO ADD: year]." if english else "[CẦN BỔ SUNG: năm xuất bản].")
    assert ("CẦN BỔ SUNG" in text) is not english and ("TO ADD" in text) is english
    # The line is the server's to read: the person's own words reach the model without it.
    assert all(line.strip() not in request_text(request) for request in model.requests)


async def test_a_source_the_owner_can_no_longer_read_is_not_sent(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    notes = await stored(world, sessions, fakes, scene.board, "Ghi chú nội bộ.md", NOTES)
    model = scripted(runtime)
    forms = {"type": "paragraph", "text": "Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu.", "cites": [TRANSITIVE, "Boyce-Codd"]}
    model.blocks["Dạng chuẩn"] = [forms]
    finished = await report(scene, [textbook, notes])
    assert "error" not in finished, finished
    before = parse(await text_of(scene, finished["response"]))
    by_source = {reference.source: key for key, reference in before.header.references.items()}
    assert set(by_source) == {f"/doc/{textbook.id}", f"/doc/{notes.id}"}
    assert own(before.header_source + before.body, FORMS) == (
        f"Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@{by_source[f'/doc/{textbook.id}']}], "
        f"[@{by_source[f'/doc/{notes.id}']}]."
    )
    await world.revoke(scene.owner, on=scene.board)

    revised = await revise(scene, finished["response"], f"Write: {FORMS}")

    assert "error" not in revised, revised
    sent = request_text(model.written[-1])
    assert "Boyce-Codd" not in sent and "Ghi chú nội bộ" not in sent
    assert TRANSITIVE in sent
    after = await stored_text(scene, sessions, fakes, finished["response"]["name"])
    assert own(after, FORMS) == f"Dạng chuẩn ba loại bỏ phụ thuộc bắc cầu [@{by_source[f'/doc/{textbook.id}']}]."


# -- A new report from a topic --------------------------------------------------------------------


async def test_a_topic_without_documents_is_drafted_and_every_section_says_it_needs_sources(
    scene: Scene, runtime: AppRuntime, sessions: Sessions
) -> None:
    # The library holds a passage that shares words with the topic and is about something else.
    await index(runtime, sessions, scene.policy, ["Quy định công tác: cơ sở dữ liệu khách hàng do phòng kinh doanh quản lý."])
    model = scripted(runtime)

    finished = await report(scene, [])

    assert "error" not in finished, finished
    artifact = finished["response"]
    assert artifact["state"] == "ACTIVE" and artifact.get("sourceItems", []) == []
    # The passage was shown when the outline was planned, judged off topic, and never written from.
    assert "phòng kinh doanh" in request_text(model.planned[0])
    assert all(passages_of(request_text(request)) == {} for request in model.written)
    text = await text_of(scene, artifact)
    final = parse(text)
    assert final.header.references == {} and "[@" not in text
    assert written(text) == list(range(INTRODUCTION, CONCLUSION + 1))
    for index_ in (DEPENDENCIES, FORMS):
        assert needs_sources(text, index_), own(text, index_)
    assert own(text, DEPENDENCIES).endswith(f"Theo Wikipedia, phụ thuộc hàm là ràng buộc giữa hai tập thuộc tính.\n\n{FORMULA}")
    # Not the parts that state no fact of a document, nor what is the student's own.
    for index_ in (INTRODUCTION, THEORY, EXPERIMENT, RESULTS, CONCLUSION):
        assert not needs_sources(text, index_), own(text, index_)
    assert model.referenced == []
    gaps = {check.section for check in checks(final) if check.code == "section_gap"}
    assert gaps == {DEPENDENCIES, FORMS, RESULTS}


async def test_library_documents_about_the_topic_become_the_reports_sources(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    await runtime.ingestion_service().process_document(textbook.id, tenant_id=scene.workspace.id)
    await index(runtime, sessions, scene.policy, ["Quy định công tác: cơ sở dữ liệu khách hàng do phòng kinh doanh quản lý."])
    # The model names the passages whose document is about the topic.
    model = scripted(runtime, {**OUTLINE, "cites": DEPENDENCY})

    finished = await report(scene, [])

    assert "error" not in finished, finished
    artifact = finished["response"]
    assert artifact["sourceItems"] == [scene.item(textbook)]
    text = await text_of(scene, artifact)
    final = parse(text)
    key = only_key(final)
    assert final.header.references[key].source == f"/doc/{textbook.id}"
    # The adopted document is read whole, like a chosen one: a section cites what the search had not shown.
    assert own(text, DEPENDENCIES).startswith(f"Theo Wikipedia, phụ thuộc hàm là ràng buộc giữa hai tập thuộc tính [@{key}].")
    assert f"[@{key}]" in own(text, FORMS)
    assert all("phòng kinh doanh" not in request_text(request) for request in model.written)


async def test_citing_a_paragraph_of_a_report_without_sources_searches_the_library_and_takes_the_document(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    await runtime.ingestion_service().process_document(textbook.id, tenant_id=scene.workspace.id)
    model = scripted(runtime)  # the outline names no library passage as being about the topic
    finished = await report(scene, [])
    assert "error" not in finished, finished
    artifact = finished["response"]
    before = await text_of(scene, artifact)
    assert artifact.get("sourceItems", []) == [] and parse(before).header.references == {}
    paragraph = "Theo Wikipedia, phụ thuộc hàm là ràng buộc giữa hai tập thuộc tính."
    position = [block.text for block in sections(parse(before))[DEPENDENCIES - 1].blocks].index(paragraph) + 1
    model.paragraph = {"text": "Một cách diễn đạt khác hẳn.", "cites": DEPENDENCY}

    revised = await revise(scene, artifact, f"Paragraph: {DEPENDENCIES}.{position}\nAction: cite")

    assert "error" not in revised, revised
    assert revised["response"]["sourceItems"] == [scene.item(textbook)]
    after = await text_of(scene, revised["response"])
    final = parse(after)
    key = only_key(final)
    assert final.header.references[key].source == f"/doc/{textbook.id}"
    assert final.header.references[key].text.startswith("Nguyễn Văn An, “Giáo trình Cơ sở dữ liệu,”")
    assert final.body == parse(before).body.replace(paragraph, f"{paragraph[:-1]} [@{key}].")


# -- A run that stops -----------------------------------------------------------------------------


async def test_a_chapter_the_model_fails_to_write_stays_empty_and_write_empty_writes_only_it(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)
    model.refused = {"Kết quả đo"}

    finished = await report(scene, [textbook])

    assert "error" not in finished, finished
    artifact = finished["response"]
    before = await text_of(scene, artifact)
    assert written(before) == [INTRODUCTION, THEORY, DEPENDENCIES, FORMS, CONCLUSION]
    assert [check.section for check in checks(parse(before)) if check.code == "section_empty"] == [RESULTS]
    # The chapter was asked for twice, then left.
    assert [[section.title for section in asked] for asked in model.asked] == [
        ["Cơ sở lý thuyết", "Phụ thuộc hàm", "Dạng chuẩn"],
        ["Thực nghiệm", "Kết quả đo"],
        ["Thực nghiệm", "Kết quả đo"],
    ]
    model.refused.clear()
    # The plan that knew whose section this is has gone with the run; the model now says so itself.
    model.own = {"Kết quả đo"}

    revised = await revise(scene, artifact, "Write: empty")

    assert "error" not in revised, revised
    after = await text_of(scene, revised["response"])
    assert [section.title for section in model.asked[-1]] == ["Kết quả đo"]
    assert own(after, RESULTS) == (
        "Mục này trình bày thời gian chạy của các truy vấn trên lược đồ đã chuẩn hóa.\n\n"
        "[CẦN BỔ SUNG: thời gian chạy trung bình của từng truy vấn]\n\n"
        "[CẦN BỔ SUNG: cấu hình máy thử nghiệm]"
    )
    # Every other byte of the report is as it was.
    assert around(after, RESULTS) == around(before, RESULTS)
    assert not any(check.code == "section_empty" for check in checks(parse(after)))

    again = await revise(scene, revised["response"], "Write: empty")

    assert again["error"]["code"] == FAILED_PRECONDITION, again
    assert await text_of(scene, await state_of(scene, artifact["name"])) == after


async def test_a_frame_the_model_fails_to_write_is_written_by_write_empty_with_the_summary(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)
    frame, model.frame = model.frame, REFUSAL

    finished = await report(scene, [textbook])

    assert "error" not in finished, finished
    before = await text_of(scene, finished["response"])
    assert written(before) == [THEORY, DEPENDENCIES, FORMS, EXPERIMENT, RESULTS]
    assert parse(before).header.summary == ""
    model.frame = frame

    revised = await revise(scene, finished["response"], "Write: empty")

    assert "error" not in revised, revised
    after = await text_of(scene, revised["response"])
    assert written(after) == list(range(INTRODUCTION, CONCLUSION + 1))
    assert own(after, INTRODUCTION) == "Báo cáo này trình bày chủ đề theo từng chương."
    assert own(after, CONCLUSION) == "Báo cáo đã trình bày các nội dung chính của chủ đề."
    assert parse(after).header.summary == "Báo cáo tổng hợp các nội dung chính của chủ đề."
    # The chapters were written: they are not asked for again and keep every byte.
    assert len(model.written) == 2
    assert around(after, INTRODUCTION)[1].startswith(around(before, INTRODUCTION)[1].split("# Kết luận {-}")[0])
    assert parse(after).header.model_copy(update={"summary": ""}) == parse(before).header


async def test_write_empty_writes_a_summary_the_front_asks_for_and_write_n_never_does(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)
    frame = dict(model.frame)  # type: ignore[arg-type]
    model.frame = {**frame, "summary": "  "}
    finished = await report(scene, [textbook])
    assert "error" not in finished, finished
    artifact = finished["response"]
    created = await text_of(scene, artifact)
    assert written(created) == list(range(INTRODUCTION, CONCLUSION + 1))
    assert "summary" in parse(created).header.front and parse(created).header.summary == ""
    model.frame = frame

    # One section written again: the summary is not that section's.
    section = await revise(scene, artifact, f"Write: {THEORY}")

    assert "error" not in section, section
    before = await text_of(scene, section["response"])
    assert parse(before).header.summary == "" and len(model.framed) == 1

    # A summary the model does not write leaves the report as it was.
    model.frame = REFUSAL
    failed = await revise(scene, section["response"], "Write: empty")

    assert failed["error"]["code"] == UNAVAILABLE, failed
    now = await state_of(scene, artifact["name"])
    assert now["revision"] == section["response"]["revision"] and await text_of(scene, now) == before
    model.frame = frame

    summarised = await revise(scene, section["response"], "Write: empty")

    assert "error" not in summarised, summarised
    after = parse(await text_of(scene, summarised["response"]))
    assert after.header.summary == "Báo cáo tổng hợp các nội dung chính của chủ đề."
    assert after.body == parse(before).body
    assert after.header.model_copy(update={"summary": ""}) == parse(before).header
    assert len(model.written) == 3  # no section was asked for

    # Now nothing is missing.
    again = await revise(scene, summarised["response"], "Write: empty")

    assert again["error"]["code"] == FAILED_PRECONDITION, again


@pytest.mark.parametrize("failing", ["error", "raise"])
async def test_a_model_that_fails_after_the_outline_leaves_the_report_with_its_outline(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, failing: str
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)
    model.failing = failing

    finished = await report(scene, [textbook])

    assert finished["error"]["code"] == UNAVAILABLE, finished
    artifact = await state_of(scene, finished["metadata"]["artifact"])
    # Nothing is lost: the report is there with its outline, and can be continued.
    assert artifact["state"] == "ACTIVE" and artifact["revision"].endswith("/revisions/1")
    outline = await text_of(scene, artifact)
    assert [section.title for section in sections(parse(outline))] == TITLES and written(outline) == []
    model.failing = None

    continued = await revise(scene, artifact, "Write: empty")

    assert "error" not in continued, continued
    text = await text_of(scene, continued["response"])
    # The sections that had no text are written; a chapter that holds sections was not empty.
    assert written(text) == [INTRODUCTION, DEPENDENCIES, FORMS, RESULTS, CONCLUSION]


@pytest.mark.parametrize(
    "outline",
    [REFUSAL, {"type": "thesis", "chapters": [{"title": "Mở đầu", "role": "introduction"}]}],
    ids=["not JSON", "no chapter"],
)
async def test_a_report_the_model_cannot_plan_is_a_failed_generation(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, outline: Any
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime, outline)

    finished = await report(scene, [textbook])

    assert finished["error"]["code"] == UNAVAILABLE, finished
    assert len(model.planned) == 2 and model.written == []
    artifact = await state_of(scene, finished["metadata"]["artifact"])
    assert artifact["state"] == "FAILED" and "revision" not in artifact


async def test_cancel_keeps_the_revisions_saved_so_far(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    model = scripted(runtime)
    model.hanging = "Kết quả đo"
    operation = (
        await scene.as_owner.post(
            scene.url,
            json={"kind": "DRAFT", "sourceItems": [scene.item(textbook)], "generationInstructions": THESIS},
        )
    ).json()
    await asyncio.wait_for(model.waiting.wait(), timeout=60)

    cancelled = await scene.as_owner.post(f"/api/v1/{operation['name']}:cancel", json={})

    assert cancelled.status_code == 200, cancelled.text
    assert (await done(scene.as_owner, operation))["error"]["code"] == CANCELLED
    for _ in range(200):
        artifact = await state_of(scene, operation["metadata"]["artifact"])
        if artifact["state"] != "GENERATING":
            break
        await asyncio.sleep(0.01)
    assert artifact["state"] == "ACTIVE" and artifact["revision"].endswith("/revisions/2")
    saved = await revisions(scene, artifact["name"])
    assert [written(text) for text in saved] == [[], [THEORY, DEPENDENCIES, FORMS]]


# -- Continuing the author's own file -------------------------------------------------------------


async def test_continue_keeps_the_authors_text_and_writes_only_what_is_missing(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    mine = await stored(world, sessions, fakes, scene.handbook, "Khóa luận dở dang.md", OWN_DRAFT)
    model = scripted(runtime)

    finished = await report(scene, [textbook, mine], f"Report: thesis\nContinue: {mine.id}\nViết tiếp khóa luận.")

    assert "error" not in finished, finished
    artifact = finished["response"]
    saved = await revisions(scene, artifact["name"])
    text = saved[-1]
    final = parse(text)
    assert [(section.number, section.title) for section in sections(final)] == [
        ("", "Mở đầu"),
        ("1", "Cơ sở lý thuyết"),
        ("1.1", "Phụ thuộc hàm"),
        ("1.2", "Dạng chuẩn"),
        ("2", "Thực nghiệm"),
        ("2.1", "Kết quả đo"),
        ("", "Kết luận"),
    ]
    # The author's sections are theirs, word for word, from the first revision to the last.
    introduction = "Bài toán quản lý thư viện cần một lược đồ không dư thừa."
    dependencies = "Em định nghĩa phụ thuộc hàm theo **Armstrong**.\n\n- Phản xạ\n- Bắc cầu"
    for revision in saved:
        assert own(revision, INTRODUCTION) == introduction
        assert own(revision, DEPENDENCIES) == dependencies
    assert written(saved[0]) == [INTRODUCTION, DEPENDENCIES]
    # Only what was missing is written.
    assert [[section.title for section in asked] for asked in model.asked] == [
        ["Cơ sở lý thuyết", "Dạng chuẩn"],
        ["Thực nghiệm", "Kết quả đo"],
    ]
    assert written(text) == list(range(INTRODUCTION, CONCLUSION + 1))
    assert own(text, CONCLUSION) == "Báo cáo đã trình bày các nội dung chính của chủ đề."
    # The file is named as what the report continues, and is never evidence.
    assert final.header.draft == f"/doc/{mine.id}"
    assert [reference.source for reference in final.header.references.values()] == [f"/doc/{textbook.id}"]
    sent = [passage for request in model.requests for passage in passages_of(request_text(request)).values()]
    assert sent and not any("Armstrong" in passage or "thư viện" in passage for passage in sent)

    # A later change of the report still leaves the author's file out of the evidence.
    revised = await revise(scene, artifact, f"Write: {FORMS}")

    assert "error" not in revised, revised
    assert not any("Armstrong" in passage for passage in passages_of(request_text(model.written[-1])).values())
    assert own(await text_of(scene, revised["response"]), DEPENDENCIES) == dependencies


async def test_the_cover_takes_only_what_the_authors_title_page_states(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    """The school, faculty and supervisor printed on the author's own title page are theirs
    to keep; a detail the model offers that the page does not state is never taken."""
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    title_page = (
        "TRƯỜNG ĐẠI HỌC BÁCH KHOA\n\n"
        "KHOA CÔNG NGHỆ THÔNG TIN\n\n"
        "Giảng viên hướng dẫn: TS. Trần Văn Bình\n\n"
    )
    mine = await stored(world, sessions, fakes, scene.handbook, "Khóa luận dở dang.md", title_page + OWN_DRAFT)
    outline = {
        **OUTLINE,
        "cover": {
            "school": "Trường Đại học Bách Khoa",
            "faculty": "Khoa Công nghệ Thông tin",
            "supervisor": "TS. Trần Văn Bình",
            "student": "Nguyễn Văn Bịa",
            "student_id": "20110001",
            "place_date": ["not", "text"],
        },
    }
    scripted(runtime, outline)

    finished = await report(scene, [textbook, mine], f"Report: thesis\nContinue: {mine.id}")

    assert "error" not in finished, finished
    header = parse(await text_of(scene, finished["response"])).header
    assert (header.school, header.faculty, header.supervisor) == (
        "Trường Đại học Bách Khoa",
        "Khoa Công nghệ Thông tin",
        "TS. Trần Văn Bình",
    )
    # Not on the page: the student is still the owner (unnamed in this workspace), nothing more.
    assert [(student.name, student.student_id) for student in header.students] == [
        (scene.owner.user_name or "", "")
    ]
    assert "Bịa" not in header.model_dump_json() and "20110001" not in header.model_dump_json()
    assert header.place_date == ""

    # A report that continues no file is prefilled with the workspace's name only.
    scripted(runtime, {**outline, "cover": "Trường Đại học Bách Khoa"})
    plain = await report(scene, [textbook])
    assert "error" not in plain, plain
    assert parse(await text_of(scene, plain["response"])).header.school == scene.workspace.tenant_name


@pytest.mark.parametrize(
    ("draft", "outline", "conclusion"),
    [
        (
            # A chapter the plan leaves out and an appendix; the plan adds the conclusion.
            "# Mở đầu\n\nBài toán quản lý thư viện.\n\n"
            "# Cơ sở lý thuyết\n\n## Phụ thuộc hàm\n\nEm định nghĩa phụ thuộc hàm.\n\n"
            "# Ghi chú triển khai\n\nMáy chủ đặt tại phòng thí nghiệm.\n\n"
            "# Phụ lục A\n\nMã nguồn kèm theo.\n",
            [
                ("", "Mở đầu"),
                ("1", "Cơ sở lý thuyết"),
                ("1.1", "Phụ thuộc hàm"),
                ("1.2", "Dạng chuẩn"),
                ("2", "Thực nghiệm"),
                ("2.1", "Kết quả đo"),
                ("3", "Ghi chú triển khai"),
                ("", "Kết luận"),
                ("", "Phụ lục A"),
            ],
            "Kết luận",
        ),
        (
            # The author's own introduction and (still empty) conclusion, worded their way.
            "# Lời mở đầu\n\nBài toán quản lý thư viện.\n\n"
            "# Cơ sở lý thuyết\n\n## Phụ thuộc hàm\n\nEm định nghĩa phụ thuộc hàm.\n\n"
            "# Kết luận và kiến nghị\n",
            [
                ("", "Lời mở đầu"),
                ("1", "Cơ sở lý thuyết"),
                ("1.1", "Phụ thuộc hàm"),
                ("1.2", "Dạng chuẩn"),
                ("2", "Thực nghiệm"),
                ("2.1", "Kết quả đo"),
                ("", "Kết luận và kiến nghị"),
            ],
            "Kết luận và kiến nghị",
        ),
    ],
    ids=["the plan's conclusion", "the author's conclusion"],
)
async def test_a_continued_report_has_one_conclusion_and_it_closes_the_chapters(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    draft: str,
    outline: list[tuple[str, str]],
    conclusion: str,
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    mine = await stored(world, sessions, fakes, scene.handbook, "Khóa luận dở dang.md", draft)
    scripted(runtime)

    finished = await report(scene, [textbook, mine], f"Report: thesis\nContinue: {mine.id}")

    assert "error" not in finished, finished
    saved = await revisions(scene, finished["response"]["name"])
    final = parse(saved[-1])
    assert [(section.number, section.title) for section in sections(parse(saved[0]))] == outline
    assert [(section.number, section.title) for section in sections(final)] == outline
    # The conclusion is written last, from what the chapters hold: it is not a chapter that needs sources.
    index_ = [title for _, title in outline].index(conclusion) + 1
    assert own(saved[0], index_) == ""
    assert own(saved[-1], index_) == "Báo cáo đã trình bày các nội dung chính của chủ đề."
    assert own(saved[-1], 1) == "Bài toán quản lý thư viện."
    assert not any(check.code == "section_empty" for check in checks(final))


@pytest.mark.parametrize("target", ["{other}", "{unknown}", "bản nháp của tôi"])
async def test_continue_names_a_readable_source_of_the_report(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, target: str
) -> None:
    textbook = await stored(world, sessions, fakes, scene.handbook, "Giáo trình Cơ sở dữ liệu.md", TEXTBOOK)
    other = await stored(world, sessions, fakes, scene.handbook, "Khóa luận dở dang.md", OWN_DRAFT)
    model = scripted(runtime)

    finished = await report(
        scene, [textbook], f"Report: thesis\nContinue: {target.format(other=other.id, unknown=uuid4())}"
    )

    assert finished["error"]["code"] == INVALID_ARGUMENT, finished
    assert model.requests == []
    assert (await state_of(scene, finished["metadata"]["artifact"]))["state"] == "FAILED"


# -- Changing a report ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "instructions",
    [
        "Viết lại toàn bộ báo cáo cho hay hơn.",
        "Action: shorten",
        "Rewrite: 3",
    ],
)
async def test_a_report_is_never_rewritten_as_a_whole(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, instructions: str
) -> None:
    _, model, artifact, before = await thesis(scene, runtime, world, sessions, fakes)
    asked = len(model.requests)

    refused = await revise(scene, artifact, instructions)

    assert refused["error"]["code"] == INVALID_ARGUMENT, refused
    assert "Name what to write" in refused["error"]["message"]
    assert len(model.requests) == asked
    now = await state_of(scene, artifact["name"])
    assert (now["state"], now["revision"]) == ("ACTIVE", artifact["revision"])
    assert await text_of(scene, now) == before


@pytest.mark.parametrize(
    ("index", "title", "blocks", "text"),
    [
        (
            DEPENDENCIES,
            "Phụ thuộc hàm",
            [{"type": "paragraph", "text": "Bản viết lại: tập thứ nhất xác định duy nhất tập thứ hai.", "cites": DEPENDENCY}],
            "Bản viết lại: tập thứ nhất xác định duy nhất tập thứ hai [@{key}].",
        ),
        (
            # A chapter that holds sections: only its opening is its own text.
            THEORY,
            "Cơ sở lý thuyết",
            [{"type": "paragraph", "text": "Chương này trình bày hai khái niệm nền tảng."}],
            "Chương này trình bày hai khái niệm nền tảng.",
        ),
    ],
)
async def test_write_n_replaces_only_that_sections_own_text(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    index: int,
    title: str,
    blocks: list[dict[str, Any]],
    text: str,
) -> None:
    _, model, artifact, before = await thesis(scene, runtime, world, sessions, fakes)
    model.blocks[title] = blocks

    revised = await revise(scene, artifact, f"write: {index}\nViết gọn hơn, giọng học thuật.")

    assert "error" not in revised, revised
    assert revised["response"]["revision"].endswith(f"/revisions/{int(artifact['revision'].rsplit('/', 1)[1]) + 1}")
    after = await text_of(scene, revised["response"])
    assert own(after, index) == text.format(key=only_key(parse(before)))
    assert own(after, index) != own(before, index)
    assert around(after, index) == around(before, index)
    # One request, for that section, carrying what the person asked for.
    assert [section.title for section in model.asked[-1]] == [title] and len(model.written) == 3
    assert "Viết gọn hơn, giọng học thuật." in request_text(model.written[-1])


@pytest.mark.parametrize("target", ["0", "8", "-1", "1.5", "all", ""])
async def test_write_names_empty_or_a_section_the_report_has(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, target: str
) -> None:
    _, model, artifact, before = await thesis(scene, runtime, world, sessions, fakes)

    refused = await revise(scene, artifact, f"Write: {target}")

    assert refused["error"]["code"] == INVALID_ARGUMENT, refused
    assert len(model.written) == 2
    assert await text_of(scene, await state_of(scene, artifact["name"])) == before


OWN_PARAGRAPH = {"type": "paragraph", "text": "Mục này trình bày thời gian chạy của các truy vấn."}
OWN_GAP = {"type": "gap", "text": "thời gian chạy trung bình của từng truy vấn"}


@pytest.mark.parametrize(
    ("judged_own", "blocks", "needs"),
    [
        (True, [OWN_PARAGRAPH, OWN_GAP], False),
        # The model's word alone is not enough: the text must name what the student adds.
        (True, [OWN_PARAGRAPH], True),
        (False, [OWN_PARAGRAPH, OWN_GAP], True),
        (False, [OWN_PARAGRAPH], True),
    ],
)
async def test_in_a_later_run_a_section_is_the_students_own_when_the_model_says_so_and_names_a_gap(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    judged_own: bool,
    blocks: list[dict[str, Any]],
    needs: bool,
) -> None:
    _, model, artifact, _ = await thesis(scene, runtime, world, sessions, fakes)
    # While the plan was known the model was told whose each section is, and not asked to judge.
    assert not any(report_writer._OWN_OR in request_text(request) for request in model.written)
    model.blocks["Kết quả đo"] = blocks
    model.own = {"Kết quả đo"} if judged_own else set()

    revised = await revise(scene, artifact, f"Write: {RESULTS}")

    assert "error" not in revised, revised
    assert report_writer._OWN_OR in request_text(model.written[-1])
    after = await text_of(scene, revised["response"])
    text = "\n\n".join(
        f"[CẦN BỔ SUNG: {block['text']}]" if block["type"] == "gap" else block["text"] for block in blocks
    )
    assert needs_sources(after, RESULTS) is needs
    assert own(after, RESULTS).endswith(text)
    assert (own(after, RESULTS) == text) is not needs


@pytest.mark.parametrize(
    ("block", "action", "answer", "changed"),
    [
        (
            # The model copied the paragraph's mark and wrote marks of its own.
            1,
            "shorten",
            {"text": "Phụ thuộc hàm ràng buộc hai tập thuộc tính [@{key}] [@bia-dat] [#bang-la] [2]."},
            "Phụ thuộc hàm ràng buộc hai tập thuộc tính [@{key}].",
        ),
        (
            1,
            "Rewrite",
            {"text": "Phụ thuộc hàm, theo [@{key}], là một ràng buộc giữa các thuộc tính.", "cites": DEPENDENCY},
            "Phụ thuộc hàm, theo [@{key}], là một ràng buộc giữa các thuộc tính.",
        ),
        (
            # The model dropped the paragraph's citation: it is put back, before the closing period.
            1,
            "shorten",
            {"text": "Phụ thuộc hàm ràng buộc hai tập thuộc tính."},
            "Phụ thuộc hàm ràng buộc hai tập thuộc tính [@{key}].",
        ),
        (
            # Dropped, and the same document named again by its passage: cited once.
            1,
            "expand",
            {"text": "Phụ thuộc hàm ràng buộc hai tập thuộc tính của một quan hệ.", "cites": DEPENDENCY},
            "Phụ thuộc hàm ràng buộc hai tập thuộc tính của một quan hệ [@{key}].",
        ),
        (
            # A fact added from a passage is cited by the server.
            2,
            "expand",
            {"text": "Bao đóng $X^+ = \\{{A \\mid X \\to A\\}}$ gồm mọi thuộc tính mà $X$ xác định.", "cites": DEPENDENCY},
            "Bao đóng $X^+ = \\{{A \\mid X \\to A\\}}$ gồm mọi thuộc tính mà $X$ xác định [@{key}].",
        ),
        (
            # Citing leaves the wording alone, whatever the model wrote.
            2,
            "cite",
            {"text": "Một cách diễn đạt khác hẳn.", "cites": DEPENDENCY},
            FORMULA.replace("{", "{{").replace("}", "}}")[:-1] + " [@{key}].",
        ),
        (
            2,
            "cite",
            {"text": "Một cách diễn đạt khác hẳn.", "passages": []},
            FORMULA.replace("{", "{{").replace("}", "}}") + " [CẦN BỔ SUNG: nguồn cho đoạn này]",
        ),
    ],
)
async def test_a_paragraph_action_changes_that_paragraph_only(
    scene: Scene,
    runtime: AppRuntime,
    sessions: Sessions,
    world: World,
    fakes: Fakes,
    block: int,
    action: str,
    answer: dict[str, Any],
    changed: str,
) -> None:
    _, model, artifact, before = await thesis(scene, runtime, world, sessions, fakes)
    key = only_key(parse(before))
    old = sections(parse(before))[DEPENDENCIES - 1].blocks[block - 1].text
    assert before.count(old) == 1
    model.paragraph = {**answer, "text": answer["text"].format(key=key)}

    revised = await revise(scene, artifact, f"Paragraph: {DEPENDENCIES}.{block}\nAction: {action}")

    assert "error" not in revised, revised
    after = await text_of(scene, revised["response"])
    assert after == before.replace(old, changed.format(key=key))
    (request,) = model.changed
    assert old in request_text(request)


@pytest.mark.parametrize(
    "instructions",
    [
        f"Paragraph: {FORMS}.2\nAction: shorten",  # a table
        f"Paragraph: {DEPENDENCIES}.3\nAction: shorten",
        f"Paragraph: {DEPENDENCIES}.0\nAction: shorten",
        "Paragraph: 8.1\nAction: shorten",
        f"Paragraph: {DEPENDENCIES}\nAction: shorten",
        "Paragraph: đoạn đầu\nAction: shorten",
        f"Paragraph: {DEPENDENCIES}.1\nAction: translate",
        f"Paragraph: {DEPENDENCIES}.1",
    ],
)
async def test_a_paragraph_action_names_a_paragraph_and_a_known_action(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes, instructions: str
) -> None:
    _, model, artifact, before = await thesis(scene, runtime, world, sessions, fakes)
    model.paragraph = {"text": "Đoạn đã đổi."}

    refused = await revise(scene, artifact, instructions)

    assert refused["error"]["code"] == INVALID_ARGUMENT, refused
    assert model.changed == []
    assert await text_of(scene, await state_of(scene, artifact["name"])) == before


async def test_a_paragraph_the_model_does_not_return_leaves_the_report_as_it_was(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    _, model, artifact, before = await thesis(scene, runtime, world, sessions, fakes)
    model.paragraph = {"text": "[@bia-dat] https://example.com/a"}

    failed = await revise(scene, artifact, f"Paragraph: {DEPENDENCIES}.1\nAction: rewrite")

    assert failed["error"]["code"] == UNAVAILABLE, failed
    now = await state_of(scene, artifact["name"])
    assert (now["state"], now["revision"]) == ("ACTIVE", artifact["revision"])
    assert await text_of(scene, now) == before


async def test_a_citation_the_references_no_longer_hold_is_not_put_back_into_a_changed_paragraph(
    scene: Scene, runtime: AppRuntime, sessions: Sessions, world: World, fakes: Fakes
) -> None:
    _, model, artifact, text = await thesis(scene, runtime, world, sessions, fakes)
    key = only_key(parse(text))
    old = sections(parse(text))[DEPENDENCIES - 1].blocks[0].text
    # The author's own edit: the paragraph now cites a key no reference has.
    edited = text.replace(old, old.replace(f"[@{key}]", "[@da-xoa]"))
    committed = await scene.as_owner.post(f"/api/v1/{artifact['name']}:commit", json={"text": edited})
    assert committed.status_code == 200, committed.text
    model.paragraph = {"text": "Phụ thuộc hàm ràng buộc hai tập thuộc tính."}

    revised = await revise(scene, await state_of(scene, artifact["name"]), f"Paragraph: {DEPENDENCIES}.1\nAction: shorten")

    assert "error" not in revised, revised
    after = await text_of(scene, revised["response"])
    assert own(after, DEPENDENCIES).split("\n\n")[0] == "Phụ thuộc hàm ràng buộc hai tập thuộc tính."
    assert "da-xoa" not in after
    assert not any(check.code == "citation_unknown" for check in checks(parse(after)))


# -- Ordinary drafts ------------------------------------------------------------------------------


async def test_a_draft_that_asks_for_no_report_is_the_models_text_and_is_revised_as_before(
    scene: Scene, runtime: AppRuntime
) -> None:
    first, second = "# Travel\n\nBook economy. [1]", "# Travel\n\nEconomy only."
    model = script(runtime, first, second)
    instructions = "Please write a report: travel rules.\nReporting: weekly\nLayout: two columns"
    response = await scene.as_owner.post(
        scene.url, json={"kind": "DRAFT", "displayName": "Travel", "generationInstructions": instructions}
    )
    created = await done(scene.as_owner, response.json())

    assert "error" not in created, created
    assert await text_of(scene, created["response"]) == first
    assert not is_report(first) and instructions in request_text(model.requests[0])

    revised = await revise(scene, created["response"], "Make it shorter.")

    assert "error" not in revised, revised
    assert revised["response"]["revision"].endswith("/revisions/2")
    assert await text_of(scene, revised["response"]) == second
    assert len(model.requests) == 2
    sent = request_text(model.requests[1])
    assert "Make it shorter." in sent and first in sent
