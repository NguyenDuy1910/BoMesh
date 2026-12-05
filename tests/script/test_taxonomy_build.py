"""The taxonomy build (``script.ingestion_prod.taxonomy_build``), the syllabus parser of the
library guidebook and the catalogue's course-code and Dewey matching."""

from __future__ import annotations

import asyncio
import csv
import json
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from script.ingestion_prod.catalogue import ConceptIndex, _Scheme, ddc_covers
from script.ingestion_prod.console import Console
from script.ingestion_prod.crawl.sources.libopac import parse_syllabus
from script.ingestion_prod.taxonomy_build import (
    CONCEPT_COLUMNS,
    Build,
    Course,
    Decision,
    Guidebook,
    Membership,
    build_courses,
    ddc_mappings,
    discipline_labels,
    first_sentence,
    moet_base,
    strip_course_name,
    unique_course_labels,
    validate,
)

VIETNAMESE_SYLLABUS = """1
TRƯỜNG ĐẠI HỌC SƯ PHẠM KỸ THUẬT
Đề Cương Chi Tiết Học Phần
1. Tên học phần: Nhập môn lập trình Mã học phần: INPR130285
2. Tên Tiếng Anh: Introduction to Programming
3. Số tín chỉ: 3 tín chỉ (2/1/8) (2 tín chỉ lý thuyết, 1 tín chỉ thực hành/thí nghiệm)
5. Điều kiện tham gia học tập học phần
Môn học tiên quyết: Không
Môn học trước: Tin học đại cương
6. Mô tả học phần (Course Description)
Học phần này trang bị cho người học những kiến thức cơ bản về cách biểu diễn dữ liệu trên
máy tính. Ngoài ra môn học này còn định hướng phương pháp tư duy.
7. Mục tiêu học phần (Course Goals)
G1 Kiến thức
"""

ENGLISH_SYLLABUS = """Course Syllabus
1. Course title: Mechanical Vibrations Course code: MEVI220820E
2. Credits: 2 (2/0/4) (2 theory, 0 execise/experiment)
4. Prerequisites
Prerequisite course: Physics 1 (PHYS130902)
Previous courses: None
5. Course description
This course provides student fundamental of mechanical vibrations.
6. Course goals
"""


def test_a_vietnamese_syllabus_gives_its_header_facts() -> None:
    facts = parse_syllabus(VIETNAMESE_SYLLABUS)
    assert facts == {
        "code": "INPR130285",
        "name_en": "Introduction to Programming",
        "credits": 3,
        "credits_raw": "3 (2/1/8)",
        "prior_courses": "Tin học đại cương",
        "description": "Học phần này trang bị cho người học những kiến thức cơ bản về cách biểu diễn dữ liệu "
        "trên máy tính. Ngoài ra môn học này còn định hướng phương pháp tư duy.",
    }


def test_an_english_syllabus_gives_its_header_facts_and_skips_bare_headings() -> None:
    facts = parse_syllabus(ENGLISH_SYLLABUS)
    assert facts["code"] == "MEVI220820E"
    assert facts["name_en"] == "Mechanical Vibrations"
    assert facts["credits_raw"] == "2 (2/0/4)"
    assert facts["prerequisite_courses"] == "Physics 1 (PHYS130902)"
    assert "prior_courses" not in facts
    assert facts["description"] == "This course provides student fundamental of mechanical vibrations."


# ---------------------------------------------------------------------------- catalogue matching


def _index() -> tuple[ConceptIndex, dict[str, object]]:
    ids = {name: uuid4() for name in ("course", "course-twin", "electrical", "machines", "it")}
    course = _Scheme(
        labels={"nhap mon lap trinh": ids["course"], "toan 1": ids["course"]},
        shared={"toan 1"},
        notations={"inpr130285": ids["course"], "math132401": ids["course-twin"]},
        names={ids["course"]: "Nhập môn lập trình", ids["course-twin"]: "Toán 1"},
    )
    domain = _Scheme(
        labels={"lap trinh": ids["it"]},
        ddc=[("621", ids["electrical"]), ("621.31", ids["machines"]), ("004-006", ids["it"])],
        names={ids["electrical"]: "Kỹ thuật điện", ids["machines"]: "Máy điện", ids["it"]: "CNTT"},
    )
    return ConceptIndex({"course": course, "domain": domain}, {}), ids


def test_a_course_category_matches_by_its_code_only() -> None:
    index, ids = _index()
    found = index.match(("course", "domain"), "Nhập môn lập trình", code="INPR130285")
    assert (found.concept_id, found.how) == (ids["course"], "notation")
    # Another code with the same name is another course: never matched by label.
    assert index.match(("course",), "Nhập môn lập trình", code="INPR999999") is None
    # Without a code the name may match, unless two courses share it.
    assert index.match(("course",), "Nhập môn lập trình").concept_id == ids["course"]
    assert index.match(("course",), "Toán 1") is None


def test_a_dewey_number_matches_the_narrowest_covering_mapping() -> None:
    index, ids = _index()
    assert index.match(("domain",), "621.314", code="621.314").concept_id == ids["machines"]
    assert index.match(("domain",), "621.3", code="621.3").concept_id == ids["electrical"]
    assert index.match(("domain",), "005.133", code="005.133").concept_id == ids["it"]
    assert index.match(("domain",), "620", code="620") is None
    assert ddc_covers("005.1-005.9", "005.133") is not None
    assert ddc_covers("005.1-005.9", "006.3") is None


# ---------------------------------------------------------------------------- the build


DOMAIN = [
    {"notation": "it", "prefVi": "Công nghệ thông tin", "definition": "CNTT."},
    {"notation": "it-lap-trinh", "broader": "it", "prefVi": "Lập trình", "definition": "Lập trình."},
    {"notation": "it-ai", "broader": "it", "prefVi": "Trí tuệ nhân tạo", "definition": "AI."},
    {"notation": "ee", "prefVi": "Điện", "definition": "Điện."},
]
PROGRAM = [{"notation": "p-7480201", "prefVi": "Công nghệ thông tin", "definition": "Ngành.",
            "mappings": "moet-program:7480201:exact", "domainMatch": "domain:it:close"}]


def _write(path: Path, rows: list[dict[str, str]], extra: tuple[str, ...] = ()) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=[*CONCEPT_COLUMNS, *extra])
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def _build(tmp_path: Path) -> Build:
    _write(tmp_path / "domain.csv", DOMAIN)
    _write(tmp_path / "org-unit.csv", [{"notation": "khoa-cntt", "prefVi": "Khoa CNTT", "definition": "Khoa."}])
    _write(tmp_path / "program.csv", PROGRAM, ("faculty", "domainMatch"))
    return Build(SimpleNamespace(name="test"), tmp_path, Console())


def _course(code: str, name: str, *, reading: list[tuple[str, int, str]] = (), description: str = "") -> Course:
    course = Course(code)
    course.names[name] += 1
    course.memberships.append(Membership("11", "Công nghệ thông tin", "7480201", "2023", "3", "Khoa CNTT"))
    course.reading.extend(reading)
    if description:
        course.descriptions.append(description)
    course.credits[3] += 1
    return course


def test_courses_become_flat_authority_concepts_with_their_mappings(tmp_path: Path) -> None:
    build = _build(tmp_path)
    book = Guidebook(courses={
        "INPR130285": _course("INPR130285", "Nhập môn lập trình", reading=[("005.133", 2, "C")],
                              description="Học phần trang bị kiến thức lập trình C. Ngoài ra còn tư duy."),
        "ENGL130137": _course("ENGL130137", "Anh văn 1", description="This course teaches English."),
    })
    build.decisions["INPR130285"] = Decision("INPR130285", "it-lap-trinh", "model (high)")
    build_courses(build, book)
    rows = build.fixtures["course"].rows
    assert rows["inpr130285"]["definition"] == "Học phần trang bị kiến thức lập trình C."
    assert rows["inpr130285"]["mappings"] == (
        "program:p-7480201:broad|domain:it-lap-trinh:close|ddc:005.1:related"
    )
    # An English description never becomes the definition: the factual template does.
    assert rows["engl130137"]["definition"] == "Học phần Anh văn 1, 3 tín chỉ, thuộc CTĐT Công nghệ thông tin."
    assert validate(build).violations == []


class _Model:
    """The model's verdicts: every Dewey class kept, only "Học máy" a synonym."""

    available = True

    def __init__(self) -> None:
        self.prompts: list[str] = []

    async def ask(self, _client: object, system: str, user: str) -> dict[str, object]:
        self.prompts.append(user)
        rows = [json.loads(line) for line in user.splitlines()[1:]]
        if "Dewey" in system:
            return {"mappings": [{"id": row["id"], "keep": True} for row in rows]}
        return {"labels": [{"id": row["id"], "synonym": row["label"] == "Học máy"} for row in rows]}


def test_dewey_classes_go_to_the_concept_whose_courses_dominate_them(tmp_path: Path) -> None:
    build = _build(tmp_path)
    courses = {}
    for number, (code, concept) in enumerate([("A1", "it-lap-trinh"), ("A2", "it-lap-trinh"), ("A3", "it-ai")]):
        full = f"ABCD{number}00000"
        reading = [("005.133", 2, "t"), ("005.133", 2, "t")] if concept == "it-lap-trinh" else [("006.31", 2, "t")] * 3
        courses[full] = _course(full, code, reading=reading)
        build.decisions[full] = Decision(full, concept, "model")
    model = _Model()
    asyncio.run(ddc_mappings(build, Guidebook(courses=courses), model, None))
    rows = build.fixtures["domain"].rows
    assert rows["it-lap-trinh"]["mappings"] == "ddc:005:close"
    # One course only: below the two-course floor, never even asked.
    assert "ddc:" not in rows["it-ai"].get("mappings", "")
    assert len(model.prompts) == 1 and "006" not in model.prompts[0]


def test_only_course_names_the_model_confirms_as_synonyms_become_labels(tmp_path: Path) -> None:
    build = _build(tmp_path)
    book = Guidebook(courses={
        "MALE431984": _course("MALE431984", "Học máy"),
        "PRPR330285": _course("PRPR330285", "Đồ án lập trình"),
        "ARIN330585": _course("ARIN330585", "Trí tuệ nhân tạo"),
        "NLPR431984": _course("NLPR431984", "Xử lý ngôn ngữ"),
    })
    for code in book.courses:
        build.decisions[code] = Decision(code, "it-ai", "model", discipline_name=True)
    model = _Model()
    asyncio.run(discipline_labels(build, book, model, None))
    assert build.fixtures["domain"].rows["it-ai"]["altVi"] == "học máy"
    # Course-title words and existing labels never reach the model.
    asked = [json.loads(line)["label"] for line in model.prompts[0].splitlines()[1:]]
    assert asked == ["Học máy", "Xử lý ngôn ngữ"]


def test_validation_blocks_a_fourth_level_and_a_label_twice_in_a_concept(tmp_path: Path) -> None:
    build = _build(tmp_path)
    rows = build.fixtures["domain"].rows
    rows["it-ai-x"] = {"notation": "it-ai-x", "broader": "it-ai", "prefVi": "X", "definition": "X."}
    rows["it-ai-x-y"] = {"notation": "it-ai-x-y", "broader": "it-ai-x", "prefVi": "Y", "altVi": "y",
                         "definition": "Y."}
    problems = validate(build)
    assert any("level 4" in v for v in problems.violations)
    assert any("twice" in v for v in problems.violations)


def test_helpers_read_codes_names_and_sentences() -> None:
    assert moet_base("7310403V") == "7310403"
    assert moet_base("7510201TA") == "7510201"
    assert moet_base("") == ""
    assert strip_course_name("Toán 1") == "Toán"
    assert strip_course_name("Sức bền vật liệu (Cơ khí)") == "Sức bền vật liệu"
    assert first_sentence("Học phần A. Học phần B.") == "Học phần A."
    assert first_sentence("Đặt tại TP. Hồ Chí Minh. Khác.") == "Đặt tại TP. Hồ Chí Minh."
    assert first_sentence("Không có dấu chấm") == "Không có dấu chấm."


def test_courses_sharing_a_name_get_their_code_and_the_main_one_keeps_the_name(tmp_path: Path) -> None:
    build = _build(tmp_path)
    main = _course("ENGL230137", "Anh văn 2")
    main.memberships.append(Membership("12", "An toàn thông tin", "7480202", "2023", "3", "Khoa CNTT"))
    book = Guidebook(courses={"ENGL230137": main, "EHQT230237": _course("EHQT230237", "Anh văn 2"),
                              "PHYS130902": _course("PHYS130902", "Vật lý 1"),
                              "PHYS130902E": _course("PHYS130902E", "Physics 1")})
    book.courses["PHYS130902"].names_en["Physics 1"] += 1
    build_courses(build, book)
    unique_course_labels(build, book)
    rows = build.fixtures["course"].rows
    assert rows["engl230137"]["prefVi"] == "Anh văn 2 (ENGL230137)"
    assert rows["engl230137"]["altVi"] == "Anh văn 2"
    assert (rows["ehqt230237"]["prefVi"], rows["ehqt230237"]["altVi"]) == ("Anh văn 2 (EHQT230237)", "")
    # Across languages: the English variant's name is the Vietnamese course's English label.
    assert rows["phys130902e"]["prefVi"] == "Physics 1 (PHYS130902E)"
    assert rows["phys130902"]["altEn"] == "Physics 1"
    assert not [w for w in validate(build).warnings if w.startswith("W1 course")]
