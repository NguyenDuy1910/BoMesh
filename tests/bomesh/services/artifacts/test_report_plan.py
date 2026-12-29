"""What a report is planned and assembled from: profiles, the outline, written blocks, the author's own file."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from bomesh.agent.skills import BUILTIN_SKILLS_DIR
from bomesh.document_structure import ContentCell, ContentNode, ContentRun, NodeKind
from bomesh.services.artifacts.report import (
    FRONT_PARTS,
    GAP,
    Header,
    Reference,
    checks,
    new_report,
    numbering,
    replace_section_text,
    sections,
    with_body,
)
from bomesh.services.artifacts.report.header import COVER_KEYS
from bomesh.services.artifacts.report_plan import (
    MAX_CHAPTERS,
    MAX_GAPS,
    MAX_SECTIONS,
    MAX_SUBSECTIONS,
    TONES,
    Corpus,
    Entry,
    Wording,
    WrittenBlock,
    cited,
    clean_title,
    entries,
    frame_part,
    gap,
    imported,
    merged,
    plan_of,
    prose,
    read_profiles,
    reference_key,
    reference_text,
    section_text,
    stated,
    title_key,
    written_sections,
)

TYPES = BUILTIN_SKILLS_DIR / "student-report" / "references" / "types"
KEYS = ["course", "thesis"]


# -- Type profiles --------------------------------------------------------------------------------


def test_every_type_file_of_the_skill_is_a_profile_the_report_header_can_hold() -> None:
    profiles = read_profiles(TYPES)

    assert set(profiles) == {path.stem for path in TYPES.glob("*.md")}
    assert {"course", "project", "thesis", "internship"} <= set(profiles)
    for key, profile in profiles.items():
        assert profile.key == key
        assert profile.cover and set(profile.cover) <= set(COVER_KEYS), key
        assert set(profile.front) <= set(FRONT_PARTS), key
        assert len(set(profile.cover)) == len(profile.cover) and len(set(profile.front)) == len(profile.front)
        low, high = profile.chapters
        assert 1 <= low <= high <= MAX_CHAPTERS, key
        assert profile.name("vi") and profile.name("en") and profile.name("vi") != profile.name("en"), key
        assert profile.guidance, key
        # What the app shows as the type's template: one sentence and three topics, in both languages.
        assert profile.description["vi"] and profile.description["en"], key
        assert len(profile.examples) == 3, key
        assert all(example["vi"] and example["en"] for example in profile.examples), key
        # The look of the tile: an icon name and one of the tones the client defines.
        assert profile.icon and profile.tone in TONES, key
        # A header made for the type is one the report accepts.
        header = Header(type=key, front=profile.front)
        assert header.type == key


SHOWN = "description: {vi: Mô tả, en: Description}\nexamples: [{vi: Đề tài, en: Topic}]\n"


@pytest.mark.parametrize(
    ("name", "text", "reason"),
    [
        ("essay.md", "# Essay\n\nNo header.\n", "no profile header"),
        (
            "essay.md",
            f"---\nkey: thesis\nlabel: {{vi: Tiểu luận}}\n{SHOWN}cover: [title]\nfront: []\nchapters: [2, 3]\n---\nGuidance.\n",
            "declares the key",
        ),
        (
            "essay.md",
            f"---\nkey: essay\nlabel: {{vi: Tiểu luận}}\n{SHOWN}cover: [title]\nfront: []\nchapters: [2, 3]\npages: 20\n---\nx\n",
            "pages",
        ),
        (
            "Essay.md",
            f"---\nkey: Essay\nlabel: {{vi: x}}\n{SHOWN}cover: []\nfront: []\nchapters: [2, 3]\n---\nx\n",
            "key",
        ),
        (
            "essay.md",
            "---\nkey: essay\nlabel: {vi: Tiểu luận}\nexamples: [{vi: Đề tài}]\ncover: [title]\nfront: []\nchapters: [2, 3]\n---\nx\n",
            r"(?s)essay\.md is not a valid profile: .*description",
        ),
        (
            "essay.md",
            "---\nkey: essay\nlabel: {vi: Tiểu luận}\ndescription: {vi: Mô tả}\ncover: [title]\nfront: []\nchapters: [2, 3]\n---\nx\n",
            r"(?s)essay\.md is not a valid profile: .*examples",
        ),
        (
            "essay.md",
            "---\nkey: essay\nlabel: {vi: Tiểu luận}\ndescription: {vi: Mô tả}\nexamples: [{}]\ncover: [title]\nfront: []\nchapters: [2, 3]\n---\nx\n",
            "every example names a topic",
        ),
        (
            "essay.md",
            f"---\nkey: essay\nlabel: {{vi: Tiểu luận}}\n{SHOWN}cover: [title]\nfront: []\nchapters: [2, 3]\ntone: navy\n---\nx\n",
            r"(?s)essay\.md is not a valid profile: .*tone.*'blue', 'orange', 'green', 'purple', 'red', 'pink', 'teal' or 'amber'",
        ),
        (
            "essay.md",
            f"---\nkey: essay\nlabel: {{vi: Tiểu luận}}\n{SHOWN}cover: [title]\nfront: []\nchapters: [2, 3]\nicon: Graduation Cap\n---\nx\n",
            r"(?s)essay\.md is not a valid profile: .*icon",
        ),
    ],
)
def test_a_type_file_that_is_not_a_valid_profile_is_an_error(tmp_path: Path, name: str, text: str, reason: str) -> None:
    (tmp_path / name).write_text(text, encoding="utf-8")

    with pytest.raises(ValueError, match=reason):
        read_profiles(tmp_path)


def test_a_folder_without_profiles_is_an_error_and_a_label_falls_back_to_vietnamese(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="no type profile"):
        read_profiles(tmp_path)
    (tmp_path / "essay.md").write_text(
        f"---\nkey: essay\nlabel: {{vi: Tiểu luận}}\n{SHOWN}cover: [title]\nfront: [contents]\nchapters: [2, 3]\n---\n\nGuidance.\n",
        encoding="utf-8",
    )

    profile = read_profiles(tmp_path)["essay"]

    assert (profile.name("vi"), profile.name("en"), profile.guidance) == ("Tiểu luận", "Tiểu luận", "Guidance.")


# -- The outline ----------------------------------------------------------------------------------


def _chapter(title: str, role: str = "body", sections: list[dict[str, Any]] | None = None, **fields: Any) -> dict[str, Any]:
    return {"title": title, "role": role, "sections": sections or [], **fields}


def _plan(*chapters: dict[str, Any], **fields: Any) -> dict[str, Any]:
    return {"type": "thesis", "language": "vi", "title": "Chuẩn hóa cơ sở dữ liệu", "chapters": list(chapters), **fields}


def _of(data: Any, *, fixed: str | None = None, title: str = "Chủ đề") -> Any:
    return plan_of(data, types=KEYS, fixed_type=fixed, title=title)


def test_a_plan_keeps_its_structure_with_titles_cleaned_of_typed_numbers() -> None:
    plan = _of(
        _plan(
            _chapter("Mở đầu", "introduction"),
            _chapter(
                "CHƯƠNG 1: Cơ sở lý thuyết.",
                keywords=["phụ thuộc hàm", "  dạng   chuẩn "],
                sections=[
                    {
                        "title": "1.1. [Phụ thuộc hàm](https://example.com/fd)",
                        "keywords": ["khóa"],
                        "sections": [{"title": "1.1.1 Bao đóng", "own_data": False}],
                    },
                    {"title": "## Kết quả đo", "own_data": True, "sections": [{"title": "Thời gian chạy"}]},
                ],
            ),
            _chapter("Kết luận", "conclusion"),
            title="  Chuẩn hóa   cơ sở dữ liệu.  ",
            course="Cơ sở\ndữ liệu",
            sources=[2, 5],
        )
    )

    assert plan is not None
    assert (plan.type, plan.language, plan.title, plan.course) == ("thesis", "vi", "Chuẩn hóa cơ sở dữ liệu", "Cơ sở dữ liệu")
    assert plan.sources == [2, 5]
    assert entries(plan) == [
        Entry(1, "Mở đầu", False, "introduction"),
        Entry(1, "Cơ sở lý thuyết", True, "body", ("phụ thuộc hàm", "dạng chuẩn")),
        Entry(2, "Phụ thuộc hàm", True, "body", ("khóa",)),
        Entry(3, "Bao đóng", True, "body"),
        Entry(2, "Kết quả đo", True, "body", (), True),
        # What only the student has stays theirs one level down.
        Entry(3, "Thời gian chạy", True, "body", (), True),
        Entry(1, "Kết luận", False, "conclusion"),
    ]


def test_a_plan_that_runs_on_is_cut_to_its_limits() -> None:
    deep = [{"title": f"Tiểu mục {n}", "sections": [{"title": "Cấp bốn"}]} for n in range(1, MAX_SUBSECTIONS + 3)]
    wide = [{"title": f"Mục {n}", "sections": deep} for n in range(1, MAX_SECTIONS + 3)]

    plan = _of(_plan(*(_chapter(f"Nội dung {n}", sections=wide) for n in range(1, MAX_CHAPTERS + 3))))

    assert plan is not None
    assert [chapter.title for chapter in plan.chapters] == [f"Nội dung {n}" for n in range(1, MAX_CHAPTERS + 1)]
    first = plan.chapters[0]
    assert [section.title for section in first.sections] == [f"Mục {n}" for n in range(1, MAX_SECTIONS + 1)]
    assert [deeper.title for deeper in first.sections[0].sections] == [
        f"Tiểu mục {n}" for n in range(1, MAX_SUBSECTIONS + 1)
    ]
    # A report has three levels of headings.
    assert all(deeper.sections == [] for deeper in first.sections[0].sections)
    assert max(entry.level for entry in entries(plan)) == 3


def test_the_introduction_and_the_conclusion_have_no_sections_and_an_untitled_part_is_left_out() -> None:
    plan = _of(
        _plan(
            _chapter("Mở đầu", "introduction", [{"title": "Lý do chọn đề tài"}]),
            _chapter("Chương 2"),  # a number and no title
            _chapter("Phân tích", sections=[{"title": " \n "}, {"title": "Yêu cầu"}]),
            _chapter("Kết luận", "conclusion", [{"title": "Hướng phát triển"}]),
        )
    )

    assert plan is not None
    assert [(entry.level, entry.title) for entry in entries(plan)] == [
        (1, "Mở đầu"),
        (1, "Phân tích"),
        (2, "Yêu cầu"),
        (1, "Kết luận"),
    ]


@pytest.mark.parametrize(
    ("written", "fixed", "kept"),
    [
        ("thesis", None, "thesis"),
        ("course", "thesis", "thesis"),  # the request named the type
        ("novel", None, "course"),  # unknown: the first type
        ("", None, "course"),
        ("novel", "thesis", "thesis"),
    ],
)
def test_the_type_is_the_requests_then_the_models_then_the_first(written: str, fixed: str | None, kept: str) -> None:
    plan = _of(_plan(_chapter("Nội dung"), type=written), fixed=fixed)

    assert plan is not None and plan.type == kept


@pytest.mark.parametrize(
    "data",
    [
        None,
        "Sorry.",
        [],
        {"type": "thesis"},
        {"chapters": "none"},
        _plan(),
        _plan(_chapter("Mở đầu", "introduction"), _chapter("Kết luận", "conclusion")),
        _plan(_chapter("Chương 1"), _chapter("  ")),
        _plan(_chapter("Nội dung", "appendix")),
    ],
)
def test_an_answer_without_a_titled_body_chapter_is_no_plan(data: Any) -> None:
    assert _of(data) is None


def test_a_plan_without_a_title_takes_the_requests() -> None:
    assert _of(_plan(_chapter("Nội dung"), title=""), title="  Báo cáo môn Cơ sở dữ liệu.  ").title == (
        "Báo cáo môn Cơ sở dữ liệu"
    )


@pytest.mark.parametrize(
    ("typed", "title"),
    [
        ("CHƯƠNG 2: Cơ sở lý thuyết.", "Cơ sở lý thuyết"),
        ("Chương II. Phân tích yêu cầu", "Phân tích yêu cầu"),
        ("2.1. Tổng quan", "Tổng quan"),
        ("2.1.3 Mô hình dữ liệu", "Mô hình dữ liệu"),
        ("Chapter 3 - Design", "Design"),
        ("Chapter 3 — Design:", "Design"),
        ("Phần 1: Giới thiệu", "Giới thiệu"),
        ("## Kết luận {-}", "Kết luận"),
        ("Tổng   quan\nvề hệ thống", "Tổng quan về hệ thống"),
        ("[Phụ thuộc hàm](https://example.com/fd)", "Phụ thuộc hàm"),
        ("5G và ứng dụng", "5G và ứng dụng"),
        ("Chương trình đào tạo", "Chương trình đào tạo"),
        ("Chương 4", ""),
    ],
)
def test_a_heading_is_stored_without_the_number_it_was_typed_with(typed: str, title: str) -> None:
    assert clean_title(typed) == title


def test_two_headings_are_the_same_whatever_their_case_number_or_accents_are_typed_like() -> None:
    assert (
        title_key("CHƯƠNG 2: Cơ sở lý thuyết.")
        == title_key("cơ sở lý thuyết")
        == title_key("2.1 Co so  ly-thuyet")
        == "cosolythuyet"
    )
    assert title_key("Đánh giá") == title_key("ĐÁNH GIÁ:") == "danhgia"
    assert title_key("Cơ sở lý thuyết") != title_key("Cơ sở thực tiễn")
    assert title_key("Chapter 3 - Design") == title_key("design")


def _entries(*titles: tuple[int, str] | tuple[int, str, str]) -> list[Entry]:
    return [
        Entry(level, title, not role, role[0] if role else "body", (f"từ khóa {title}",))
        for level, title, *role in titles
    ]


def test_a_continued_report_keeps_every_heading_of_the_author_in_order_and_adds_the_planned_ones() -> None:
    existing = [(1, "MỞ ĐẦU"), (1, "Cơ sở lý thuyết"), (2, "Khái niệm"), (2, "Ghi chú riêng"), (1, "Phụ lục A")]
    planned = _entries(
        (1, "Mở đầu", "introduction"),
        (1, "Tổng quan"),
        (1, "CHƯƠNG 2: CƠ SỞ LÝ THUYẾT"),
        (2, "Khái niệm"),
        (2, "Dạng chuẩn"),
        (1, "Thực nghiệm"),
        (1, "Kết luận", "conclusion"),
    )

    outline = merged(existing, planned)

    assert [(entry.level, entry.title, own) for entry, own in outline] == [
        (1, "MỞ ĐẦU", True),
        (1, "Tổng quan", False),
        (1, "Cơ sở lý thuyết", True),  # the author's wording, not the plan's
        (2, "Khái niệm", True),
        (2, "Ghi chú riêng", True),  # the author's section stays in the author's chapter
        (2, "Dạng chuẩn", False),
        (1, "Thực nghiệm", False),
        (1, "Kết luận", False),
        (1, "Phụ lục A", True),
    ]
    assert [(entry.level, entry.title) for entry, own in outline if own] == existing
    by_title = {entry.title: entry for entry, _ in outline}
    # A heading the plan knows is written from the plan's brief; one it does not know is a body part.
    assert by_title["Cơ sở lý thuyết"].keywords == ("từ khóa CHƯƠNG 2: CƠ SỞ LÝ THUYẾT",)
    assert (by_title["MỞ ĐẦU"].numbered, by_title["MỞ ĐẦU"].role) == (False, "introduction")
    assert (by_title["Ghi chú riêng"].numbered, by_title["Phụ lục A"].numbered) == (True, False)


def test_a_plan_that_reorders_or_repeats_the_authors_headings_does_not_move_or_double_them() -> None:
    existing = [(1, "Thiết kế"), (1, "Phân tích"), (1, "Kết luận")]
    planned = _entries((1, "Phân tích"), (1, "Thiết kế"), (1, "Phân tích"), (1, "Kết luận", "conclusion"))

    outline = merged(existing, planned)

    assert [(entry.title, own) for entry, own in outline] == [("Thiết kế", True), ("Phân tích", True), ("Kết luận", True)]
    assert merged([], planned[:2]) == [(planned[0], False), (planned[1], False)]
    assert [entry.title for entry, _ in merged(existing, [])] == ["Thiết kế", "Phân tích", "Kết luận"]


def test_the_authors_own_introduction_and_conclusion_are_the_reports() -> None:
    existing = [(1, "Lời mở đầu"), (1, "Phân tích"), (1, "KẾT LUẬN VÀ KIẾN NGHỊ")]
    planned = _entries(
        (1, "Mở đầu", "introduction"), (1, "Phân tích"), (1, "Thiết kế"), (1, "Kết luận", "conclusion")
    )

    outline = merged(existing, planned)

    # The plan's own wording of the two parts is not added beside the author's.
    assert [(entry.title, own) for entry, own in outline] == [
        ("Lời mở đầu", True),
        ("Phân tích", True),
        ("Thiết kế", False),
        ("KẾT LUẬN VÀ KIẾN NGHỊ", True),
    ]
    by_title = {entry.title: entry for entry, _ in outline}
    assert (by_title["Lời mở đầu"].role, by_title["Lời mở đầu"].numbered) == ("introduction", False)
    assert (by_title["KẾT LUẬN VÀ KIẾN NGHỊ"].role, by_title["KẾT LUẬN VÀ KIẾN NGHỊ"].numbered) == ("conclusion", False)
    # Only the part the author has is theirs: the other one is still the plan's to add.
    assert [entry.title for entry, _ in merged(existing[:2], planned)] == [
        "Lời mở đầu",
        "Phân tích",
        "Thiết kế",
        "Kết luận",
    ]


def test_a_chapter_the_plan_left_out_stays_ahead_of_the_conclusion_and_an_appendix_behind_it() -> None:
    existing = [
        (1, "Mở đầu"),
        (1, "Phân tích"),
        (1, "Ghi chú triển khai"),
        (2, "Máy chủ"),
        (1, "Phụ lục A: Mã nguồn"),
        (2, "Tệp cấu hình"),
    ]
    planned = _entries(
        (1, "Mở đầu", "introduction"), (1, "Phân tích"), (1, "Thiết kế"), (1, "Kết luận", "conclusion")
    )

    outline = merged(existing, planned)

    assert [(entry.level, entry.title, own) for entry, own in outline] == [
        (1, "Mở đầu", True),
        (1, "Phân tích", True),
        (1, "Thiết kế", False),
        (1, "Ghi chú triển khai", True),
        (2, "Máy chủ", True),
        (1, "Kết luận", False),
        (1, "Phụ lục A: Mã nguồn", True),
        (2, "Tệp cấu hình", True),
    ]
    conclusion = outline[5][0]
    assert (conclusion.role, conclusion.numbered) == ("conclusion", False)
    # With the author's own conclusion in place nothing is moved: their order is the report's.
    own = [*existing[:4], (1, "Kết luận"), *existing[4:]]
    assert [(entry.level, entry.title) for entry, kept in merged(own, planned) if kept] == own
    assert [entry.title for entry, kept in merged(own, planned) if not kept] == ["Thiết kế"]


def test_a_section_named_like_the_conclusion_inside_a_chapter_is_that_chapters() -> None:
    existing = [(1, "Phân tích"), (2, "Yêu cầu"), (2, "Kết luận")]
    planned = _entries(
        (1, "Mở đầu", "introduction"),
        (1, "Phân tích"),
        (2, "Yêu cầu"),
        (1, "Thiết kế"),
        (1, "Kết luận", "conclusion"),
    )

    outline = merged(existing, planned)

    assert [(entry.level, entry.title, own) for entry, own in outline] == [
        (1, "Mở đầu", False),
        (1, "Phân tích", True),
        (2, "Yêu cầu", True),
        (2, "Kết luận", True),  # the chapter's own closing section stays in the chapter
        (1, "Thiết kế", False),
        (1, "Kết luận", False),  # and the report still gets its conclusion
    ]


@pytest.mark.parametrize(
    ("title", "part"),
    [
        ("Mở đầu", "introduction"),
        ("LỜI MỞ ĐẦU", "introduction"),
        ("Introduction", "introduction"),
        ("Kết luận", "conclusion"),
        ("CHƯƠNG 5: KẾT LUẬN VÀ KIẾN NGHỊ.", "conclusion"),
        ("Conclusions", "conclusion"),
        ("Kết luận chương 1", None),
        ("Giới thiệu bài toán", None),
        ("Phụ lục A", None),
        ("", None),
    ],
)
def test_a_heading_names_the_reports_introduction_or_conclusion(title: str, part: str | None) -> None:
    assert frame_part(title) == part


# -- Text the model wrote -------------------------------------------------------------------------


def _wording(*taken: str) -> Wording:
    return Wording(gap="CẦN BỔ SUNG", table="Bảng", names=set(taken))


def _cite(number: int) -> str | None:
    return {1: "codd", 2: "date", 3: "codd"}.get(number)


def _blocks(*blocks: dict[str, Any]) -> list[WrittenBlock]:
    return [WrittenBlock.model_validate(block) for block in blocks]


@pytest.mark.parametrize(
    ("text", "passages", "stored"),
    [
        ("Phụ thuộc hàm là một ràng buộc.", [1], "Phụ thuộc hàm là một ràng buộc [@codd]."),
        ("Hai nguồn cùng nêu điều này.", [1, 2, 3, 1], "Hai nguồn cùng nêu điều này [@codd], [@date]."),
        ("Vì sao cần chuẩn hóa?", [2], "Vì sao cần chuẩn hóa [@date]?"),
        ("Ông viết: “dữ liệu là độc lập.”", [1], "Ông viết: “dữ liệu là độc lập [@codd].”"),
        ("Không có dấu kết", [1], "Không có dấu kết [@codd]"),
        ("Đoạn không dựa trên đoạn trích nào.", [], "Đoạn không dựa trên đoạn trích nào."),
        ("Số đoạn trích không có thật.", [9, 0, -1], "Số đoạn trích không có thật."),
    ],
)
def test_a_paragraph_is_cited_before_its_closing_punctuation(text: str, passages: list[int], stored: str) -> None:
    assert section_text(_blocks({"text": text, "passages": passages}), _wording(), _cite) == stored


def test_a_section_is_assembled_from_its_blocks_into_text_the_report_reads() -> None:
    wording = _wording("dieu-kien")
    text = section_text(
        _blocks(
            {"type": "paragraph", "text": "Các điều kiện được tổng hợp trong [[T1]] và [[T9]].", "passages": [1]},
            {
                "type": "table",
                "id": "T1",
                "caption": "Điều kiện.",
                "header": ["Dạng chuẩn", "Điều kiện"],
                "rows": [["1NF", "Giá trị nguyên tố"], ["2NF", "Không phụ thuộc | bộ phận", "thừa"], ["3NF"]],
                "passages": [2],
            },
            {"type": "list", "items": ["Bước một [1]", "  ", "Bước hai."], "passages": [1]},
            {"type": "gap", "text": "số bản ghi thử nghiệm."},
            {"type": "table", "id": "T2", "caption": "Thiếu cột", "header": ["Một cột"], "rows": [["x"]]},
            {"type": "table", "id": "T3", "caption": "Không có dòng", "header": ["a", "b"], "rows": []},
            {"type": "paragraph", "text": "   "},
        ),
        wording,
        _cite,
    )

    assert text == (
        "Các điều kiện được tổng hợp trong [#dieu-kien-2] và [@codd].\n\n"
        "Bảng: Điều kiện [@date] {#dieu-kien-2}\n\n"
        "| Dạng chuẩn | Điều kiện |\n|---|---|\n"
        "| 1NF | Giá trị nguyên tố |\n| 2NF | Không phụ thuộc \\| bộ phận |\n| 3NF |  |\n\n"
        "- Bước một\n- Bước hai [@codd].\n\n"
        "[CẦN BỔ SUNG: số bản ghi thử nghiệm]"
    )
    assert wording.names == {"dieu-kien", "dieu-kien-2"}
    # What was assembled is what the report's own reader sees.
    header = Header(type="thesis", references={"codd": Reference(text="Codd."), "date": Reference(text="Date.")})
    report = replace_section_text(new_report(header, [(1, "Cơ sở lý thuyết", True)]), 1, text)
    (section,) = sections(report)
    assert [block.kind for block in section.blocks] == ["paragraph", "table", "list", "paragraph"]
    assert (section.blocks[1].caption, section.blocks[1].name) == ("Điều kiện [@date]", "dieu-kien-2")
    assert section.has_gap
    assert numbering(report).citations == ("codd", "date")
    assert {check.code for check in checks(report)} <= {"section_gap", "cover_gap"}


def test_two_tables_with_one_caption_get_two_names_and_each_mark_its_own() -> None:
    table = {"type": "table", "caption": "Kết quả", "header": ["a", "b"], "rows": [["1", "2"]]}

    text = section_text(
        _blocks({"text": "Xem [[t1]] rồi [[T2]]."}, {**table, "id": "T1"}, {**table, "id": "T2"}, {**table, "id": ""}),
        _wording(),
        _cite,
    )

    assert text.startswith("Xem [#ket-qua] rồi [#ket-qua-2].")
    assert [line for line in text.splitlines() if line.startswith("Bảng:")] == [
        "Bảng: Kết quả {#ket-qua}",
        "Bảng: Kết quả {#ket-qua-2}",
        "Bảng: Kết quả {#ket-qua-3}",
    ]


@pytest.mark.parametrize(
    ("written", "marker"),
    [
        ("số bản ghi thử nghiệm", "[CẦN BỔ SUNG: số bản ghi thử nghiệm]"),
        ("(CẦN BỔ SUNG: kết quả khảo sát)", "[CẦN BỔ SUNG: kết quả khảo sát]"),
        ("[TO ADD: survey results]", "[CẦN BỔ SUNG: survey results]"),
        ("cần bổ sung: ảnh chụp màn hình [hình 3].", "[CẦN BỔ SUNG: ảnh chụp màn hình (hình 3)]"),
        ("xem [bảng giá](https://example.com/gia)", "[CẦN BỔ SUNG: xem bảng giá]"),
        ("", "[CẦN BỔ SUNG]"),
    ],
)
def test_a_gap_is_one_marker_that_names_what_is_missing(written: str, marker: str) -> None:
    assert gap("CẦN BỔ SUNG", written) == marker
    assert GAP.fullmatch(marker)
    assert section_text(_blocks({"type": "gap", "text": written}), _wording(), _cite) == marker


def test_a_gap_marker_inside_a_paragraph_carries_the_reports_own_word() -> None:
    blocks = _blocks(
        {"text": "Hệ thống xử lý [TO ADD: số giao tác mỗi giây] giao tác, xem [cần bổ sung: hình]."},
        {"type": "list", "items": ["Thời gian: [TO ADD]"]},
    )

    assert section_text(blocks, _wording(), _cite) == (
        "Hệ thống xử lý [CẦN BỔ SUNG: số giao tác mỗi giây] giao tác, xem [CẦN BỔ SUNG: hình].\n\n"
        "- Thời gian: [CẦN BỔ SUNG]"
    )
    assert section_text(blocks[:1], Wording(gap="TO ADD", table="Table"), _cite) == (
        "Hệ thống xử lý [TO ADD: số giao tác mỗi giây] giao tác, xem [TO ADD: hình]."
    )


def test_a_section_keeps_a_handful_of_gaps_at_most() -> None:
    blocks = _blocks(
        {"text": "Mục này trình bày kết quả đo."},
        *({"type": "gap", "text": f"số liệu {n}"} for n in range(1, MAX_GAPS + 4)),
    )

    text = section_text(blocks, _wording(), _cite)

    assert text.split("\n\n") == [
        "Mục này trình bày kết quả đo.",
        *(f"[CẦN BỔ SUNG: số liệu {n}]" for n in range(1, MAX_GAPS + 1)),
    ]


@pytest.mark.parametrize(
    ("written", "stored"),
    [
        ("Xem [bài giảng](https://example.com/a) và ![sơ đồ](/doc/abc).", "Xem bài giảng và sơ đồ."),
        ("Nguồn: https://example.com/a?b=1 hoặc www.example.com.", "Nguồn: hoặc"),
        ("Theo <https://example.com/a> và /doc/3f2b?rev=1 thì đúng.", "Theo và thì đúng."),
        ("Codd nêu điều này [@codd] và [@khac], xem [#bang-1].", "Codd nêu điều này và, xem."),
        ("Đã nêu ở trên [3], [1, 2] và [4-6].", "Đã nêu ở trên, và."),
        ("Công thức $a_{[1]} + \\frac{x}{y}$ và mã `rows[0]` giữ nguyên [2].", "Công thức $a_{[1]} + \\frac{x}{y}$ và mã `rows[0]` giữ nguyên."),
        ("Thiếu [CẦN BỔ SUNG: số liệu] ở đây.", "Thiếu [CẦN BỔ SUNG: số liệu] ở đây."),
        ("# Tiêu đề giả", "Tiêu đề giả"),
        ("### 2.1 Không phải tiêu đề", "2.1 Không phải tiêu đề"),
        ("> trích dẫn", "trích dẫn"),
        ("| ô | bảng |", "ô | bảng |"),
        ("Dòng một\n\n# Dòng hai\n```\nmã\n```", "Dòng một # Dòng hai mã"),
        ("Xem [[T1]] không có bảng.", "Xem không có bảng."),
        ("Giá trị $\x0crac{1}{2}$ đúng.", "Giá trị $\\frac{1}{2}$ đúng."),
    ],
)
def test_a_paragraph_is_stored_without_what_only_the_server_may_write(written: str, stored: str) -> None:
    text = prose(written)

    assert text == stored
    assert not text.startswith("#") and "\n" not in text


def test_a_rewritten_paragraph_keeps_only_the_marks_it_had() -> None:
    written = "Codd định nghĩa quan hệ [@codd], xem [#bang-1] [@bia-dat] và [#hinh-la] [2]."

    assert prose(written, keep=["[@codd]", "[#bang-1]"]) == "Codd định nghĩa quan hệ [@codd], xem [#bang-1] và."
    assert prose(written) == "Codd định nghĩa quan hệ, xem và."


def test_citations_are_added_once_and_nothing_is_added_to_nothing() -> None:
    assert cited("Một câu.", []) == "Một câu."
    assert cited("", ["codd"]) == ""
    assert cited("Một câu…", ["codd", "date"]) == "Một câu [@codd], [@date]…"


def test_the_valid_sections_of_an_answer_are_read_by_the_id_asked() -> None:
    data = {
        "sections": [
            {"id": " S1 ", "blocks": [{"text": "Một."}], "summary": "Đã nêu một."},
            {"id": "S1", "blocks": [{"text": "Trùng."}]},
            {"blocks": [{"text": "Không có id."}]},
            {"id": "S2", "blocks": [{"type": "poem", "text": "x"}]},
            "S3",
            {"id": "S4"},
        ]
    }

    found = written_sections(data)

    assert sorted(found) == ["S1", "S4"]
    assert (found["S1"].blocks[0].text, found["S1"].summary, found["S4"].blocks) == ("Một.", "Đã nêu một.", [])
    assert written_sections(data["sections"]) == found
    assert written_sections("Sorry.") == {} and written_sections({"sections": None}) == {}


# -- References -----------------------------------------------------------------------------------

OPENING = "GIÁO TRÌNH CƠ SỞ DỮ LIỆU\nTS.  Nguyễn Văn An, ThS. Trần Thị Bình\nNhà xuất bản Giáo dục Việt Nam\nHà Nội, 2021"


@pytest.mark.parametrize(
    ("value", "kept"),
    [
        ("Nguyễn Văn An", "Nguyễn Văn An"),
        ("nguyễn văn an,  ThS. Trần Thị Bình", "nguyễn văn an, ThS. Trần Thị Bình"),
        ("Nhà xuất bản Giáo dục Việt Nam", "Nhà xuất bản Giáo dục Việt Nam"),
        ("2021", "2021"),
        (2021, "2021"),
        ("Nguyễn Văn Anh", ""),  # close is not stated
        ("2019", ""),
        ("Springer", ""),
        ("N", ""),
        ("", ""),
        (None, ""),
        (True, ""),
        (["Nguyễn Văn An"], ""),
        ("Nguyễn Văn An " * 30, ""),
    ],
)
def test_a_detail_is_kept_only_when_the_document_states_it(value: Any, kept: str) -> None:
    assert stated(value, OPENING) == kept


def test_a_reference_names_what_the_document_states_and_marks_the_rest_as_gaps() -> None:
    whole = reference_text(
        authors="Nguyễn Văn An", title="Giáo trình Cơ sở dữ liệu", publisher="NXB Giáo dục", year="2021",
        gap_word="CẦN BỔ SUNG", language="vi",
    )  # fmt: skip
    bare_vi = reference_text(authors="", title="Bài giảng", publisher="", year="", gap_word="CẦN BỔ SUNG", language="vi")
    bare_en = reference_text(authors="", title="Lecture notes", publisher="", year="", gap_word="TO ADD", language="en")

    assert whole == "Nguyễn Văn An, “Giáo trình Cơ sở dữ liệu,” NXB Giáo dục, 2021."
    assert bare_vi == "[CẦN BỔ SUNG: tác giả], “Bài giảng,” [CẦN BỔ SUNG: năm xuất bản]."
    assert bare_en == "[TO ADD: author], “Lecture notes,” [TO ADD: year]."
    assert GAP.search(whole) is None
    # The report's own check finds the incomplete entries.
    header = Header(type="thesis", references={"day-du": Reference(text=whole), "thieu": Reference(text=bare_vi)})
    incomplete = [check.key for check in checks(new_report(header, [])) if check.code == "reference_incomplete"]
    assert incomplete == ["thieu"]


def test_a_reference_key_is_the_title_in_ascii_and_free() -> None:
    assert reference_key("Giáo trình Cơ sở dữ liệu (2021).pdf", {}) == "giao-trinh-co-so-du-lieu"
    assert reference_key("Giáo trình Cơ sở dữ liệu", {"giao-trinh-co-so-du-lieu"}) == "giao-trinh-co-so-du-l-2"
    assert reference_key("Đề cương", {"de-cuong", "de-cuong-2"}) == "de-cuong-3"
    assert reference_key("《》", {}) == "nguon"
    header = Header(type="thesis", references={reference_key("Giáo trình Cơ sở dữ liệu (2021).pdf", {}): Reference()})
    assert list(header.references) == ["giao-trinh-co-so-du-lieu"]


# -- Passages for a section -----------------------------------------------------------------------

PASSAGES = [
    "Giao tác bảo đảm tính nhất quán của cơ sở dữ liệu khi nhiều người dùng cùng cập nhật.",
    "Phụ thuộc hàm là ràng buộc giữa hai tập thuộc tính; dạng chuẩn ba loại bỏ phụ thuộc bắc cầu.",
    "Chỉ mục B-cây tăng tốc truy vấn theo khoảng trên một cột.",
    "Dạng chuẩn một yêu cầu mỗi giá trị là nguyên tố.",
]


def test_the_passages_that_share_a_sections_words_are_ranked_first() -> None:
    corpus = Corpus(PASSAGES)

    assert corpus.best("Phụ thuộc hàm và dạng chuẩn ba", 5)[:2] == [1, 3]
    assert corpus.best("chỉ mục truy vấn", 5) == [2]
    assert corpus.best("GIAO TÁC", 1) == [0]
    assert corpus.best("Phụ thuộc hàm và dạng chuẩn ba", 1) == [1]


def test_a_section_that_shares_no_word_with_the_sources_gets_no_passage() -> None:
    corpus = Corpus(PASSAGES)

    assert corpus.best("mạng nơ-ron tích chập", 5) == []
    assert corpus.best("", 5) == [] and corpus.best("2021 3 a", 5) == []
    assert Corpus([]).best("giao tác", 5) == []


# -- The author's own file ------------------------------------------------------------------------


def _node(kind: NodeKind, text: str = "", **fields: Any) -> ContentNode:
    return ContentNode(id=f"n{id(text)}", kind=kind, runs=(ContentRun(text),) if text else (), **fields)


def _heading(text: str, level: int = 1) -> ContentNode:
    return _node(NodeKind.HEADING, text, level=level)


def _paragraph(text: str) -> ContentNode:
    return _node(NodeKind.PARAGRAPH, text)


def _list(*items: str, ordered: bool = False) -> ContentNode:
    return _node(NodeKind.LIST, ordered=ordered, children=tuple(_node(NodeKind.LIST_ITEM, item) for item in items))


def _table(*rows: tuple[str, ...], caption: str | None = None) -> ContentNode:
    return _node(NodeKind.TABLE, rows=tuple(tuple(ContentCell(cell) for cell in row) for row in rows), caption=caption)


def _imported(*nodes: ContentNode) -> Any:
    return imported(nodes, table_word="Bảng", existing_word="Phần đã viết")


THESIS = (
    _paragraph("TRƯỜNG ĐẠI HỌC BÁCH KHOA"),
    _paragraph("KHÓA LUẬN TỐT NGHIỆP: CHUẨN HÓA CƠ SỞ DỮ LIỆU"),
    _paragraph("Sinh viên: Trần Thị Bình"),
    _heading("LỜI CẢM ƠN"),
    _paragraph("Em xin cảm ơn thầy hướng dẫn."),
    _paragraph("Em cảm ơn gia đình."),
    _heading("MỤC LỤC"),
    _paragraph("Chương 1. Cơ sở lý thuyết ........ 3"),
    _list("1.1 Phụ thuộc hàm ........ 4"),
    _heading("DANH MỤC TỪ VIẾT TẮT"),
    _table(("Từ viết tắt", "Nghĩa"), ("CSDL", "Cơ sở dữ liệu"), ("FD", "Functional dependency", "Phụ thuộc hàm")),
    _heading("TÓM TẮT"),
    _paragraph("Khóa luận nghiên cứu chuẩn hóa."),
    _heading("MỞ ĐẦU"),
    _paragraph("Chuẩn hóa giúp giảm dư thừa."),
    _heading("CHƯƠNG 1: CƠ SỞ LÝ THUYẾT"),
    _heading("1.1. Phụ thuộc hàm", level=2),
    ContentNode(
        id="runs",
        kind=NodeKind.PARAGRAPH,
        runs=(ContentRun("Một "), ContentRun("phụ thuộc hàm", bold=True), ContentRun(" là ràng buộc "), ContentRun("X → Y", italic=True), ContentRun(".")),
    ),
    _list("Phản xạ", "Tăng trưởng", "Bắc cầu"),
    _list("Tìm khóa", "Tách quan hệ", ordered=True),
    _table(("Dạng", "Điều kiện"), ("1NF", "Nguyên tố | đơn trị"), caption="Các dạng chuẩn"),
    _node(NodeKind.FORMULA, "X^+ = \\{A \\mid X \\to A\\}"),
    _node(NodeKind.CODE, "SELECT *\nFROM sv;\n"),
    _node(NodeKind.PICTURE, caption="Sơ đồ ERD"),
    _heading("1.1.1 Bao đóng", level=3),
    _heading("Chi tiết cấp bốn", level=4),
    _paragraph("Bao đóng của một tập thuộc tính."),
    _heading("KẾT LUẬN"),
    _paragraph("Khóa luận đã trình bày chuẩn hóa."),
    _heading("TÀI LIỆU THAM KHẢO"),
    _list("[1] E. F. Codd, “A relational model of data,” 1970.", "[2] C. J. Date, An Introduction to Database Systems."),
    _paragraph("3. Nguyễn Văn An, Giáo trình Cơ sở dữ liệu, 2021."),
)


def test_a_file_with_heading_styles_becomes_report_sections_and_header_parts() -> None:
    author = _imported(*THESIS)

    assert [(segment.level, segment.title) for segment in author.segments] == [
        (1, "MỞ ĐẦU"),
        (1, "CƠ SỞ LÝ THUYẾT"),
        (2, "Phụ thuộc hàm"),
        (3, "Bao đóng"),
        (3, "Chi tiết cấp bốn"),
        (1, "KẾT LUẬN"),
    ]
    by_title = {segment.title: segment.text for segment in author.segments}
    assert by_title["MỞ ĐẦU"] == "# MỞ ĐẦU {-}\n\nChuẩn hóa giúp giảm dư thừa."
    assert by_title["CƠ SỞ LÝ THUYẾT"] == "# CƠ SỞ LÝ THUYẾT"
    assert by_title["Phụ thuộc hàm"] == (
        "## Phụ thuộc hàm\n\n"
        "Một **phụ thuộc hàm** là ràng buộc *X → Y*.\n\n"
        "- Phản xạ\n- Tăng trưởng\n- Bắc cầu\n\n"
        "1. Tìm khóa\n1. Tách quan hệ\n\n"
        "Bảng: Các dạng chuẩn\n\n| Dạng | Điều kiện |\n|---|---|\n| 1NF | Nguyên tố \\| đơn trị |\n\n"
        "$X^+ = \\{A \\mid X \\to A\\}$\n\n"
        "```\nSELECT *\nFROM sv;\n```\n\n"
        "![Sơ đồ ERD]()"
    )
    assert by_title["Chi tiết cấp bốn"] == "### Chi tiết cấp bốn\n\nBao đóng của một tập thuộc tính."
    assert by_title["KẾT LUẬN"] == "# KẾT LUẬN {-}\n\nKhóa luận đã trình bày chuẩn hóa."
    # What the report keeps in its header went there, and the lists the export builds are gone.
    assert author.front == {
        "acknowledgements": "Em xin cảm ơn thầy hướng dẫn.\n\nEm cảm ơn gia đình.",
        "summary": "Khóa luận nghiên cứu chuẩn hóa.",
    }
    assert author.abbreviations == {"CSDL": "Cơ sở dữ liệu", "FD": "Phụ thuộc hàm"}
    assert author.references == (
        "E. F. Codd, “A relational model of data,” 1970.",
        "C. J. Date, An Introduction to Database Systems.",
        "Nguyễn Văn An, Giáo trình Cơ sở dữ liệu, 2021.",
    )
    body = "\n\n".join(segment.text for segment in author.segments)
    assert "........" not in body and "TRƯỜNG ĐẠI HỌC" not in body and "cảm ơn" not in body
    assert "CHUẨN HÓA CƠ SỞ DỮ LIỆU" in author.title_page and "Trần Thị Bình" in author.title_page
    # The text is a report body as it stands: same headings, numbered as a report numbers them.
    report = with_body(new_report(Header(type="thesis"), []), f"\n{body}\n")
    assert [(section.number, section.title) for section in sections(report)] == [
        ("", "MỞ ĐẦU"),
        ("1", "CƠ SỞ LÝ THUYẾT"),
        ("1.1", "Phụ thuộc hàm"),
        ("1.1.1", "Bao đóng"),
        ("1.1.2", "Chi tiết cấp bốn"),
        ("", "KẾT LUẬN"),
    ]
    kinds = [block.kind for block in sections(report)[2].blocks]
    assert kinds == ["paragraph", "list", "list", "table", "paragraph", "code", "figure"]
    assert sections(report)[2].blocks[3].caption == "Các dạng chuẩn"


def test_a_file_without_heading_styles_is_split_at_the_lines_typed_as_headings() -> None:
    author = _imported(
        _paragraph("BÁO CÁO MÔN HỌC"),
        _paragraph("Lời cảm ơn"),
        _paragraph("Em cảm ơn cô."),
        _paragraph("Chương 1: Tổng quan"),
        _paragraph("Hệ thống quản lý thư viện phục vụ 1.2 triệu lượt mượn mỗi năm."),
        _paragraph("1.1 Bối cảnh"),
        _paragraph("1.2 triệu lượt mượn là con số của năm 2023."),
        _paragraph("1.1.1 Phạm vi:"),
        _paragraph("Chỉ xét thư viện trường."),
        _paragraph("Chương 2 - Thiết kế"),
        _paragraph("2.1. Mô hình dữ liệu"),
        _paragraph("Kết luận"),
        _paragraph("Hệ thống đáp ứng yêu cầu."),
    )

    assert [(segment.level, segment.title) for segment in author.segments] == [
        (1, "Tổng quan"),
        (2, "Bối cảnh"),
        (3, "Phạm vi"),
        (1, "Thiết kế"),
        (2, "Mô hình dữ liệu"),
        (1, "Kết luận"),
    ]
    by_title = {segment.title: segment.text for segment in author.segments}
    assert by_title["Tổng quan"] == "# Tổng quan\n\nHệ thống quản lý thư viện phục vụ 1.2 triệu lượt mượn mỗi năm."
    assert by_title["Bối cảnh"] == "## Bối cảnh\n\n1.2 triệu lượt mượn là con số của năm 2023."
    assert by_title["Kết luận"] == "# Kết luận {-}\n\nHệ thống đáp ứng yêu cầu."
    assert author.front == {"acknowledgements": "Em cảm ơn cô."}
    assert author.title_page == "BÁO CÁO MÔN HỌC"


def test_text_without_any_heading_is_kept_whole_under_one_section() -> None:
    author = _imported(_paragraph("Đoạn mở đầu của bản nháp."), _list("Ý một", "Ý hai"), _paragraph("Đoạn cuối."))

    (segment,) = author.segments
    assert (segment.level, segment.title) == (1, "Phần đã viết")
    assert segment.text == "# Phần đã viết {-}\n\nĐoạn mở đầu của bản nháp.\n\n- Ý một\n- Ý hai\n\nĐoạn cuối."
    assert author.title_page == "" and author.front == {} and author.references == ()
    assert _imported().segments == ()


def test_a_long_text_before_the_first_heading_is_the_authors_and_not_a_title_page() -> None:
    long = "Phần viết trước tiêu đề đầu tiên. " * 100

    author = _imported(_paragraph(long), _heading("Phân tích"), _paragraph("Nội dung."))

    assert [segment.title for segment in author.segments] == ["Phần đã viết", "Phân tích"]
    assert author.segments[0].text == f"# Phần đã viết {{-}}\n\n{long.strip()}"
    assert author.title_page == ""


def test_a_file_whose_chapters_are_second_level_headings_under_its_title_starts_at_chapters() -> None:
    author = _imported(
        _heading("Quản lý thư viện bằng mã QR", level=1),
        _paragraph("Sinh viên: Trần Thị Bình"),
        _heading("Giới thiệu", level=2),
        _paragraph("Bài toán."),
        _heading("Bối cảnh", level=3),
        _heading("Thiết kế", level=2),
        _paragraph("Kiến trúc."),
    )

    assert [(segment.level, segment.title) for segment in author.segments] == [
        (1, "Giới thiệu"),
        (2, "Bối cảnh"),
        (1, "Thiết kế"),
    ]
    assert author.title_page == "Quản lý thư viện bằng mã QR\nSinh viên: Trần Thị Bình"

    # Several top headings are chapters, and a level the file skips leaves no hole.
    chapters = _imported(_heading("Phân tích", 2), _heading("Yêu cầu", 4), _heading("Thiết kế", 2))
    assert [(segment.level, segment.title) for segment in chapters.segments] == [
        (1, "Phân tích"),
        (2, "Yêu cầu"),
        (1, "Thiết kế"),
    ]
