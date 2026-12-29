"""A report's text: header, body blocks, numbers, checks and the edits that keep every other byte.

The ``tests/fixtures/report`` files are shared with the web client's model
(``apps/web/tests/work-report-model.test.mts``): each ``<name>.json`` is what
this package reads from ``<name>.md``. Regenerate them after an intended
change with ``UPDATE_REPORT_FIXTURES=1`` and review the diff.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from random import Random
from typing import Any

import pytest
import yaml

from bomesh.services.artifacts import report as package
from bomesh.services.artifacts.report import (
    FRONT_PARTS,
    GAP,
    Block,
    Header,
    Layout,
    Reference,
    ReportError,
    ReportText,
    Student,
    blocks,
    checks,
    is_report,
    labels,
    new_report,
    numbering,
    parse,
    replace_block,
    replace_section_text,
    section_markdown,
    sections,
    serialize,
    with_body,
    with_header,
)
from bomesh.services.artifacts.report.inline import marks, prose

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures" / "report"
NAMES = ("standard", "thesis-gaps", "english", "handwritten")
UPDATE = os.environ.get("UPDATE_REPORT_FIXTURES") == "1"

HEAD = "---\nreport: 1\ntype: course\n"
REFERENCES = 'references:\n  codd: {text: "E. F. Codd, 1970."}\n  date: {text: "C. J. Date, 2003."}\n'


def _report(body: str, header: str = "") -> ReportText:
    return parse(f"{HEAD}{header}---\n{body}")


def _refusal(header_lines: str) -> str:
    with pytest.raises(ReportError) as refused:
        parse(f"{HEAD}{header_lines}---\n")
    return refused.value.message


def _codes(report: ReportText) -> list[str]:
    return [check.code for check in checks(report)]


# -- shared fixtures ----------------------------------------------------------------------------------


def _block_json(block: Block) -> dict[str, Any]:
    out: dict[str, Any] = {"kind": block.kind, "start": block.start, "end": block.end}
    if block.kind == "heading":
        out |= {"level": block.level, "title": block.title, "numbered": block.numbered, "appendix": block.appendix}
    if block.kind in ("table", "figure"):
        out |= {"caption": block.caption, "name": block.name}
    if block.kind == "figure":
        out["src"] = block.src
    return out


def _snapshot(text: str) -> dict[str, Any]:
    """What the package reads from a report text, in the JSON both test suites assert."""
    report = parse(text)
    position = {block.start: index for index, block in enumerate(blocks(report))}
    numbers = numbering(report)
    return {
        "header": report.header.model_dump(mode="json", exclude_none=True),
        "canonicalHeader": with_header(report, report.header).header_source,
        "blocks": [_block_json(block) for block in blocks(report)],
        "sections": [
            {
                "index": section.index,
                "level": section.level,
                "title": section.title,
                "numbered": section.numbered,
                "appendix": section.appendix,
                "number": section.number,
                "empty": section.empty,
                "hasGap": section.has_gap,
                "blocks": [position[block.start] for block in section.blocks],
            }
            for section in sections(report)
        ],
        "numbering": {
            "captions": numbers.captions,
            "captionLabels": [list(entry) for entry in numbers.caption_labels],
            "citations": list(numbers.citations),
        },
        "checks": [
            {"code": c.code, "section": c.section, "block": c.block, "key": c.key, "detail": c.detail}
            for c in checks(report)
        ],
    }


def _camel(key: str) -> str:
    head, *rest = key.split("_")
    return head + "".join(part.capitalize() for part in rest)


def _labels_snapshot() -> dict[str, Any]:
    """The fixed words in both languages; only the table's own keys are renamed, never a header key."""
    return {
        language: {_camel(key): list(value) if isinstance(value, tuple) else value for key, value in labels(language).items()}
        for language in ("vi", "en")
    }


def _assert_fixture(path: Path, expected: dict[str, Any]) -> None:
    if UPDATE:
        path.write_text(json.dumps(expected, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    assert json.loads(path.read_text(encoding="utf-8")) == expected


@pytest.mark.parametrize("name", NAMES)
def test_fixture_reads_as_recorded(name: str) -> None:
    text = (FIXTURES / f"{name}.md").read_text(encoding="utf-8")
    # Offsets are shared with JavaScript, whose strings count UTF-16 units: equal only inside the BMP.
    assert all(ord(char) <= 0xFFFF for char in text)
    assert "\r" not in text
    _assert_fixture(FIXTURES / f"{name}.json", _snapshot(text))


def test_labels_are_recorded_for_the_clients() -> None:
    _assert_fixture(FIXTURES / "labels.json", _labels_snapshot())


@pytest.mark.parametrize("name", NAMES)
def test_fixture_round_trips_byte_for_byte(name: str) -> None:
    text = (FIXTURES / f"{name}.md").read_text(encoding="utf-8")
    assert serialize(parse(text)) == text


@pytest.mark.parametrize("name", ("thesis-gaps", "english"))
def test_fixture_written_by_the_server_is_already_canonical(name: str) -> None:
    text = (FIXTURES / f"{name}.md").read_text(encoding="utf-8")
    report = parse(text)
    assert serialize(with_header(report, report.header)) == text


@pytest.mark.parametrize("name", NAMES)
def test_block_offsets_slice_the_body(name: str) -> None:
    report = parse((FIXTURES / f"{name}.md").read_text(encoding="utf-8"))
    found = blocks(report)
    assert all(block.text == report.body[block.start : block.end] for block in found)
    assert all(before.end < after.start for before, after in zip(found, found[1:], strict=False))
    between = "".join(report.body[a.end : b.start] for a, b in zip(found, found[1:], strict=False))
    assert not between.strip(" \t\n")


def test_fixtures_show_every_check_code() -> None:
    seen = {check.code for name in NAMES for check in checks(parse((FIXTURES / f"{name}.md").read_text("utf-8")))}
    assert seen == {
        "cover_gap",
        "front_gap",
        "section_empty",
        "section_gap",
        "reference_incomplete",
        "citation_unknown",
        "crossref_unknown",
        "caption_unmentioned",
        "figure_missing_file",
        "name_duplicate",
    }


# -- what is a report ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "",
        "# Bản nháp\n\nMột đoạn văn.\n",
        "---\ntitle: Ghi chú\n---\n\n# Bản nháp\n",
        "---\nreport: 2\n---\n",
        "---\nreport: 1\n",
        "---\n  report: 1\n---\n",
        "\n---\nreport: 1\n---\n",
        "----\nreport: 1\n----\n",
        "Trước tiên\n---\nreport: 1\n---\n",
        "---\ntitle: x\n---\n\nreport: 1\n\n---\n",
    ],
)
def test_an_ordinary_draft_is_not_a_report(text: str) -> None:
    assert not is_report(text)
    with pytest.raises(ReportError, match="not a report"):
        parse(text)


@pytest.mark.parametrize("value", [None, 7, b"---\nreport: 1\n---\n", ["---"]])
def test_is_report_never_raises(value: object) -> None:
    assert is_report(value) is False


def test_a_report_is_told_by_its_header_alone() -> None:
    assert is_report("---\nreport: 1\ntype: course\n---\n")
    assert is_report("---  \ntype: course\nreport: 1   # ghi chú\n---\t\nThân bài")
    # The line makes it a report even when the rest of the header cannot be read: the author is told why.
    assert is_report("---\nreport: 1\nlayout: {size: 99}\n---\n")


# -- round trip ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "---\nreport: 1\ntype: course\n---",
        "---\nreport: 1\ntype: course\n---\n",
        "---   \nreport:   1\ntype:    course   \n\n# ghi chú\n---  \n\n\n   \n# Một  \n\n\nhai   \n\t\n",
        "---\nreport: 1\ntype: course\n---\nKhông có dòng trống, không xuống dòng cuối",
        '---\n"type": course\nreport: 1\nstudents: [{name: "Hoa"}]\n---\n\n# Mở đầu {-}\n',
        "---\r\nreport: 1\r\ntype: course\r\n---\r\n\r\n# Mở đầu\r\n\r\nĐoạn văn.\r\n",
    ],
)
def test_parse_then_serialize_changes_no_byte(text: str) -> None:
    report = parse(text)
    assert serialize(report) == text
    assert report.header_source + report.body == text
    assert report.header.type == "course"


def test_a_new_header_is_written_in_the_fixed_order_and_the_body_is_untouched() -> None:
    body = "\n#  Mở đầu {-}  \n\n\nĐoạn văn   \n"
    report = parse(f"---\ntitle: Đề tài\ntype: thesis\nlanguage: en\nreport: 1\n---\n{body}")
    header = report.header.model_copy(update={"supervisor": "TS. Lê Văn An", "course": ""})

    changed = with_header(report, header)

    assert changed.body == body
    assert serialize(changed) == (
        "---\nreport: 1\ntype: thesis\nlanguage: en\n"
        'course: ""\ntitle: Đề tài\nsupervisor: TS. Lê Văn An\n'
        "layout: {font: Times New Roman, size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3.0, right: 2.0, "
        "page_number: bottom-center, header: chapter}\n"
        f"front: []\n---\n{body}"
    )
    assert parse(serialize(changed)).header == header


def test_every_key_is_written_in_the_contract_order() -> None:
    header = Header(
        report=1,
        type="thesis",
        language="vi",
        school="TRƯỜNG A | THÀNH PHỐ B",
        faculty="KHOA C",
        kind_label="Khóa luận tốt nghiệp",
        course="",
        title="Đề tài: thử nghiệm",
        supervisor="",
        class_code="221101",
        students=(Student(name="Nguyễn Văn A", student_id="22110101"),),
        place_date="",
        logo="/doc/abc",
        draft="/doc/def?rev=2",
        layout=Layout(size=13.5, left=3),
        front=("declaration", "contents"),
        declaration="Dòng một.\n\nDòng hai.",
        acknowledgements="",
        summary="",
        abbreviations={"CSDL": "Cơ sở dữ liệu"},
        references={"codd": Reference(text="E. F. Codd, 1970."), "bai": Reference(text="Bài giảng", source="/doc/x?rev=1")},
        ai_statement="",
    )

    source = with_header(_report(""), header).header_source

    assert source == (
        "---\n"
        "report: 1\n"
        "type: thesis\n"
        "language: vi\n"
        "school: TRƯỜNG A | THÀNH PHỐ B\n"
        "faculty: KHOA C\n"
        "kind_label: Khóa luận tốt nghiệp\n"
        'course: ""\n'
        'title: "Đề tài: thử nghiệm"\n'
        'supervisor: ""\n'
        'class_code: "221101"\n'
        "students:\n"
        '  - {name: Nguyễn Văn A, student_id: "22110101", work: "", share: ""}\n'
        'place_date: ""\n'
        "logo: /doc/abc\n"
        'draft: "/doc/def?rev=2"\n'
        "layout: {font: Times New Roman, size: 13.5, line: 1.5, top: 2.5, bottom: 2.5, left: 3.0, right: 2.0, "
        "page_number: bottom-center, header: chapter}\n"
        "front: [declaration, contents]\n"
        'declaration: "Dòng một.\\n\\nDòng hai."\n'
        'acknowledgements: ""\n'
        'summary: ""\n'
        "abbreviations:\n"
        "  CSDL: Cơ sở dữ liệu\n"
        "references:\n"
        '  codd: {text: "E. F. Codd, 1970."}\n'
        '  bai: {text: Bài giảng, source: "/doc/x?rev=1"}\n'
        'ai_statement: ""\n'
        "---\n"
    )
    assert list(yaml.safe_load(source[4:-4])) == list(Header.model_fields)


TRICKY = [
    "",
    " ",
    " đầu và cuối ",
    "yes",
    "No",
    "NULL",
    "~",
    "y",
    "true",
    "0123",
    "22110101",
    "1.50",
    "1e3",
    "0x1F",
    "1_000",
    "12:30:00",
    "2026-12-25",
    ".inf",
    "50%",
    "- gạch đầu",
    "? hỏi",
    "a ? b",
    "/doc/x?rev=3&ver=abc",
    "khóa: giá trị",
    "kết thúc:",
    "có #thăng",
    "a, b",
    "[CẦN BỔ SUNG: họ tên]",
    "{ngoặc}",
    '"nháy kép"',
    "It's",
    "'nháy đơn'",
    "dấu \\ chéo ngược",
    "tab\tgiữa",
    "& neo",
    "*sao*",
    "!thẻ",
    "|",
    ">",
    "@a",
    "`mã`",
    "%phần trăm",
    "<<",
    "=",
    "Ünïcödé – “ngoặc” … ×",
    "Kí tự\u00a0không ngắt",
    "x" * 500,
]


@pytest.mark.parametrize("text", TRICKY)
def test_any_text_survives_the_header_and_reads_the_same_with_plain_yaml(text: str) -> None:
    header = Header(
        report=1,
        type="course",
        title=text,
        students=(Student(name=text, share=text),),
        abbreviations={text or "k": text},
        references={"k": Reference(text=text)},
    )

    written = with_header(_report("\nThân bài\n"), header)

    assert parse(serialize(written)).header == header
    # Any YAML reader gets the same texts: nothing relies on how this package reads scalars.
    loaded = yaml.safe_load(written.header_source[4:-4])
    assert loaded["title"] == text
    assert loaded["students"] == [{"name": text, "student_id": "", "work": "", "share": text}]
    assert loaded["abbreviations"] == {text or "k": text}
    assert loaded["references"] == {"k": {"text": text}}
    assert all("\n" not in line or line.endswith("\n") for line in written.header_source.splitlines(keepends=True))


def test_texts_made_of_yaml_punctuation_survive_the_header() -> None:
    # Seeded, so a failure names a text that fails again.
    random = Random(20261225)
    alphabet = "aBệ0 1.-_:#,?[]{}\"'\\|>&*!%@`~=<+/\t\u00a0"
    texts = ["".join(random.choice(alphabet) for _ in range(random.randint(1, 9))) for _ in range(300)]
    header = Header(
        type="course",
        students=tuple(Student(name=text) for text in texts[:10]),
        abbreviations={text: text for text in texts},
        references={f"r{index}": Reference(text=text) for index, text in enumerate(texts[:300])},
    )

    written = with_header(_report(""), header)

    assert parse(serialize(written)).header == header
    loaded = yaml.safe_load(written.header_source[4:-4])
    assert loaded["abbreviations"] == header.abbreviations
    assert [student["name"] for student in loaded["students"]] == texts[:10]
    assert [reference["text"] for reference in loaded["references"].values()] == texts[:300]


def test_long_texts_keep_their_line_breaks_on_one_line() -> None:
    text = "Đoạn một.\n\nĐoạn hai có \"nháy\" và \\ và\ttab.\n"
    header = Header(report=1, type="thesis", declaration=text, ai_statement=text)

    written = with_header(_report(""), header)

    assert written.header_source.count("\n") == 9
    assert parse(serialize(written)).header.declaration == text
    assert yaml.safe_load(written.header_source[4:-4])["ai_statement"] == text


def test_with_header_checks_a_header_copied_without_validation() -> None:
    report = _report("")
    broken = report.header.model_copy(update={"layout": report.header.layout.model_copy(update={"size": 40})})

    with pytest.raises(ReportError, match=r"^layout\.size: "):
        with_header(report, broken)


def test_with_body_keeps_the_header_bytes() -> None:
    report = parse("---\ntype:   course\nreport: 1\n---\ncũ")

    assert serialize(with_body(report, "\n# Mới\n")) == "---\ntype:   course\nreport: 1\n---\n\n# Mới\n"


# -- header: what is refused --------------------------------------------------------------------------


def test_defaults_of_a_minimal_header() -> None:
    header = _report("").header

    assert header.language == "vi"
    assert header.layout == Layout()
    assert (header.layout.font, header.layout.size, header.layout.line) == ("Times New Roman", 13.0, 1.5)
    assert (header.layout.top, header.layout.bottom, header.layout.left, header.layout.right) == (2.5, 2.5, 3.0, 2.0)
    assert (header.layout.page_number, header.layout.header) == ("bottom-center", "chapter")
    assert header.title is None and header.course is None and header.logo is None and header.draft is None
    assert header.students == () and header.front == () and header.references == {} and header.abbreviations == {}


def test_an_empty_value_is_a_present_empty_key() -> None:
    header = _report(
        "",
        "course:\nsupervisor: ~\nstudents:\n  - {name: , student_id: }\nreferences:\n  a: {text: , source: }\n"
        "abbreviations:\nfront:\nlogo: ''\ndraft: ''\n",
    ).header

    assert header.course == "" and header.supervisor == "" and header.logo == ""
    assert header.title is None
    assert header.students == (Student(),)
    assert header.references == {"a": Reference(text="", source=None)}
    assert header.abbreviations == {} and header.front == ()
    assert header.draft is None


@pytest.mark.parametrize(
    ("lines", "message"),
    [
        ("title: [a, b\n", "header: not valid YAML (line 5: "),
        ("title: 'chưa đóng\n", "header: not valid YAML (line "),
        ("\ttitle: x\n", "header: not valid YAML (line 4: "),
        ("title: x\n  y: z\n", "header: not valid YAML (line 5: "),
    ],
)
def test_malformed_yaml_is_refused_with_its_line(lines: str, message: str) -> None:
    assert _refusal(lines).startswith(message)


def test_a_header_that_is_not_a_map_is_refused() -> None:
    # The line is there, so the text claims to be a report, but the header is a list around it.
    text = "---\n[\nreport: 1\n]\n---\n"

    assert is_report(text)
    with pytest.raises(ReportError, match="^header: must be a map of keys$"):
        parse(text)


def test_an_oversized_header_is_refused_before_it_is_read() -> None:
    padding = "# " + "x" * 1000 + "\n"
    text = f"{HEAD}{padding * 70}---\n"

    assert is_report(text)
    with pytest.raises(ReportError, match="^header: is larger than 64 KiB$"):
        parse(text)


def test_a_header_grown_past_the_limit_is_not_written() -> None:
    references = {f"r{n}": Reference(text="ệ" * 500) for n in range(300)}

    with pytest.raises(ReportError, match="^header: is larger than 64 KiB$"):
        with_header(_report(""), Header(report=1, type="thesis", references=references))


@pytest.mark.parametrize(
    ("lines", "message"),
    [
        ("a: &x [lol, lol]\nb: [*x, *x]\n", "header: anchors and aliases (& and *) are not accepted"),
        ("title: &t Đề tài\nkind_label: *t\n", "header: anchors and aliases (& and *) are not accepted"),
        ("title: !!python/object/apply:os.system ['true']\n", "header: tags (!) are not accepted"),
        ("title: !!python/name:os.system\n", "header: tags (!) are not accepted"),
        ("title: !!str 12\n", "header: tags (!) are not accepted"),
        ("students: !!set {a, b}\n", "header: tags (!) are not accepted"),
        ("declaration: !!binary aGVsbG8=\n", "header: tags (!) are not accepted"),
        ("? [a, b]\n: c\n", "header: a key must be text"),
        ("{a: b}: c\n", "header: a key must be text"),
        ("1: một\n", "header: the key 1 must be text (put it in quotes)"),
        ("true: có\n", "header: the key True must be text (put it in quotes)"),
        ("references:\n  2020: {text: x}\n", "references: the key 2020 must be text (put it in quotes)"),
        ("title: a\ntitle: b\n", "header: the key title is written twice"),
        ("layout: {size: 13, size: 14}\n", "header: the key size is written twice"),
        ("references: {a: {text: {b: {c: d}}}}\n", "header: values are nested too deep"),
        ("<<: {title: x}\n", "header: merge keys (<<) are not accepted"),
        ("title: x\n--- kind_label\n", "header: must be one plain YAML document"),
        ("%YAML 1.1\n--- # một tài liệu\ntitle: x\n", "header: must be one plain YAML document"),
    ],
)
def test_unsafe_yaml_is_refused(lines: str, message: str) -> None:
    assert _refusal(lines) == message


def test_a_billion_laughs_header_is_refused_without_being_built() -> None:
    bomb = "a: &a [x, x, x, x, x, x, x, x, x]\n" + "".join(
        f"{chr(98 + n)}: &{chr(98 + n)} [{', '.join([f'*{chr(97 + n)}'] * 9)}]\n" for n in range(12)
    )

    assert _refusal(bomb) == "header: anchors and aliases (& and *) are not accepted"


@pytest.mark.parametrize(
    ("lines", "message"),
    [
        ("layout: {colour: red}\n", "layout.colour: unknown key"),
        ("layout: {size: 11}\n", "layout.size: must be greater than or equal to 12"),
        ("layout: {size: 14.5}\n", "layout.size: must be less than or equal to 14"),
        ("layout: {line: 2.5}\n", "layout.line: must be less than or equal to 2"),
        ("layout: {top: 0.5}\n", "layout.top: must be greater than or equal to 1"),
        ("layout: {right: 5.1}\n", "layout.right: must be less than or equal to 5"),
        ("layout: {left: .inf}\n", "layout.left: must be a number"),
        ("layout: {bottom: .nan}\n", "layout.bottom: must be a number"),
        ('layout: {size: "13"}\n', "layout.size: must be a number"),
        ("layout: {size: yes}\n", "layout.size: must be a number"),
        ("layout: {font: Comic Sans MS}\n", "layout.font: must be 'Times New Roman' or 'Arial'"),
        ("layout: {page_number: middle}\n", "layout.page_number: must be 'bottom-center', 'bottom-right', 'top-center' or 'top-right'"),
        ("layout: {header: logo}\n", "layout.header: must be 'chapter', 'title' or 'none'"),
        ("layout: [13]\n", "layout: must be a map of keys"),
        ("colour: red\n", "colour: unknown key"),
        ("language: fr\n", "language: must be 'vi' or 'en'"),
        ("front: [contents, index]\n", "front[1]: must be " + ", ".join(repr(part) for part in FRONT_PARTS[:-1]) + f" or {FRONT_PARTS[-1]!r}"),
        ("front: [contents, figures, contents]\n", "front: lists contents twice"),
        ("front: contents\n", "front: must be a list"),
        ("title: 2026\n", "title: must be text (put the value in quotes)"),
        ("title: yes\n", "title: must be text (put the value in quotes)"),
        ("place_date: 2026-12-25\n", "place_date: must be text (put the value in quotes)"),
        ("students:\n  - {name: A, student_id: 22110101}\n", "students[0].student_id: must be text (put the value in quotes)"),
        ("students:\n  - {name: A, age: '20'}\n", "students[0].age: unknown key"),
        ("students:\n  - Nguyễn Văn A\n", "students[0]: must be a map of keys"),
        ("students:\n" + "  - {name: A}\n" * 11, "students: must have at most 10 items"),
        ("title: " + "x" * 501 + "\n", "title: must have at most 500 characters"),
        ("summary: " + "x" * 20_001 + "\n", "summary: must have at most 20000 characters"),
        ('title: "hai\\ndòng"\n', "title: must be one line"),
        ('title: "chuông \\a"\n', "title: holds a control character"),
        ('summary: "dấu \\L ngắt dòng"\n', "summary: holds a control character"),
        ("references:\n  bad key: {text: x}\n", 'references: the key "bad key" must be 1 to 40 letters, digits, - or _'),
        ("references:\n  " + "k" * 41 + ": {text: x}\n", f'references: the key "{"k" * 41}" must be 1 to 40 letters, digits, - or _'),
        ("references:\n  a: {text: x, source: https://example.com/a}\n", "references.a.source: must be a /doc/… address"),
        ("references:\n  a: {text: x, url: /doc/a}\n", "references.a.url: unknown key"),
        ("references:\n  a: chỉ là chữ\n", "references.a: must be a map of keys"),
        ("references:\n" + "".join(f"  r{n}: {{text: x}}\n" for n in range(301)), "references: must have at most 300 items"),
        ("abbreviations:\n" + "".join(f"  A{n}: x\n" for n in range(301)), "abbreviations: must have at most 300 items"),
        ("abbreviations: {CSDL: 12}\n", "abbreviations.CSDL: must be text (put the value in quotes)"),
        ('abbreviations: {"": rỗng}\n', 'abbreviations: the key "" must have at least 1 character'),
        ("logo: erd.png\n", "logo: must be a /doc/… address"),
        ("draft: C:/bai-lam.docx\n", "draft: must be a /doc/… address"),
        ("draft: /doc/" + "a" * 500 + "\n", "draft: must have at most 500 characters"),
    ],
)
def test_an_invalid_header_is_refused_with_a_message_naming_the_key(lines: str, message: str) -> None:
    assert _refusal(lines) == message


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("---\nreport: 1\n---\n", "type: is required"),
        ("---\nreport: 1\ntype: Khóa luận\n---\n", "type: must be a lowercase key such as course or thesis"),
        ("---\nreport: 1\ntype: on\n---\n", "type: must be text (put the value in quotes)"),
        ("---\nreport: 1 # một\nreport: 2\ntype: course\n---\n", "header: the key report is written twice"),
        ("---\nreport: 1\n---\nThân bài\n---\n", "type: is required"),
    ],
)
def test_the_required_keys(text: str, message: str) -> None:
    with pytest.raises(ReportError) as refused:
        parse(text)
    assert refused.value.message == message
    assert str(refused.value) == message


def test_the_format_version_is_the_integer_one() -> None:
    for value in (True, 1.0, "1", 2):
        with pytest.raises(ReportError, match="^report: must be 1$"):
            with_header(_report(""), Header.model_construct(report=value, type="course"))


def test_the_draft_address_is_kept_and_written_after_the_logo() -> None:
    report = _report("", "draft: /doc/00000000-0000-0000-0000-000000000009\nlogo: /doc/logo\n")

    assert report.header.draft == "/doc/00000000-0000-0000-0000-000000000009"
    written = with_header(report, report.header).header_source
    assert "logo: /doc/logo\ndraft: /doc/00000000-0000-0000-0000-000000000009\nlayout:" in written
    assert "draft" not in with_header(report, report.header.model_copy(update={"draft": None})).header_source
    # Where the report came from is not a place the author still has to fill in.
    assert not any(check.key == "draft" for check in checks(report))


# -- body: blocks -------------------------------------------------------------------------------------


def _kinds(body: str) -> list[str]:
    return [block.kind for block in blocks(_report(body))]


def test_headings_levels_marks_and_appendices() -> None:
    body = "# Mở đầu {-}\n## Hai\n### Ba\n#### Bốn\n###### Sáu {-}\n# PHỤ LỤC A\n# Appendix B {-}\n## Phụ lục con\n#\n#x\n"
    found = [(b.level, b.title, b.numbered, b.appendix) for b in blocks(_report(body)) if b.kind == "heading"]

    assert found == [
        (1, "Mở đầu", False, False),
        (2, "Hai", True, False),
        (3, "Ba", True, False),
        (3, "Bốn", True, False),
        (3, "Sáu", False, False),
        (1, "PHỤ LỤC A", False, True),
        (1, "Appendix B", False, True),
        (2, "Phụ lục con", True, False),
        (1, "", True, False),
    ]
    assert _kinds(body)[-1] == "paragraph"


def test_a_title_typed_with_combining_marks_still_opens_an_appendix() -> None:
    decomposed = "Phu\u0323 lu\u0323c A"

    assert blocks(_report(f"# {decomposed}\n"))[0].appendix is True


def test_blocks_of_every_kind() -> None:
    body = (
        "Đoạn mở\ncó hai dòng\n\n"
        "- một\n- hai\n\n"
        "1) một\n2) hai\n\n"
        "```\n# mã\n\n```\n\n"
        "| a | b |\n|---|---|\n| 1 | 2 |\n\n"
        "![Chú thích {#ten}](/doc/abc)\n\n"
        "![Chưa có tệp]()\n"
    )
    found = blocks(_report(body))

    assert [block.kind for block in found] == ["paragraph", "list", "list", "code", "table", "figure", "figure"]
    assert (found[4].caption, found[4].name) == (None, None)
    assert (found[5].caption, found[5].name, found[5].src) == ("Chú thích", "ten", "/doc/abc")
    assert (found[6].caption, found[6].name, found[6].src) == ("Chưa có tệp", None, "")
    assert found[3].text == "```\n# mã\n\n```"


@pytest.mark.parametrize(
    ("body", "caption", "name", "kinds"),
    [
        ("Bảng: Điều kiện {#dk}\n\n| a | b |\n|---|---|\n", "Điều kiện", "dk", ["table"]),
        ("Table: Conditions\n| a | b |\n|:-:|--:|\n| 1 | 2 |\n", "Conditions", None, ["table"]),
        ("Bảng:Sát dấu hai chấm {#a-b_1}  \n\n\n| a |\n|---|\n", "Sát dấu hai chấm", "a-b_1", ["table"]),
        ("Dẫn vào:\nBảng: Tên\na | b\n--|--\n", "Tên", None, ["paragraph", "table"]),
        ("Bảng: Không có bảng\n\nĐoạn văn.\n", None, None, ["paragraph", "paragraph"]),
        ("Bảng: A\n\nBảng: B\n| a |\n|---|\n", "B", None, ["paragraph", "table"]),
        ("Hai dòng\nBảng: không phải chú thích riêng\n\n| a |\n|---|\n", None, None, ["paragraph", "table"]),
        ("| a | b |\n|---|\n", None, None, ["paragraph"]),
        ("a | b\n---\n", None, None, ["paragraph"]),
        ("- | a |\n  |---|\n", None, None, ["list"]),
    ],
)
def test_tables_and_their_captions(body: str, caption: str | None, name: str | None, kinds: list[str]) -> None:
    found = blocks(_report(body))

    assert [block.kind for block in found] == kinds
    assert (found[-1].caption, found[-1].name) == (caption, name)


def test_a_code_block_hides_everything_inside_it() -> None:
    body = "# Một\n\n````md\n```\n# không phải tiêu đề\n[@x] [#y] [CẦN BỔ SUNG]\n```\n````\n\n~~~\n# vẫn là mã\n"
    report = _report(body)

    assert [section.title for section in sections(report)] == ["Một"]
    assert [block.kind for block in blocks(report)] == ["heading", "code", "code"]
    assert blocks(report)[-1].text == "~~~\n# vẫn là mã"
    assert _codes(report) == ["cover_gap"]


def test_inline_code_on_a_line_is_not_a_fence() -> None:
    assert _kinds("```print(1)``` là mã trong dòng\n# Tiêu đề\n") == ["paragraph", "heading"]


# -- body: marks in prose -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "marker",
    ["[CẦN BỔ SUNG]", "[CẦN BỔ SUNG: số liệu khảo sát]", "[TO ADD]", "[TO ADD: survey data]", "[CẦN BỔ SUNG : có dấu cách]"],
)
def test_gap_markers(marker: str) -> None:
    assert GAP.fullmatch(marker)
    assert GAP.split(f"trước {marker} sau") == ["trước ", marker, " sau"]


@pytest.mark.parametrize(
    "text", ["[cần bổ sung]", "[CẦN BỔ SUNG", "[Họ tên giảng viên]", "[TODO]", "[TO ADD: hai\ndòng]", "CẦN BỔ SUNG"]
)
def test_what_is_not_a_gap(text: str) -> None:
    assert not GAP.search(text)


def test_formulas_and_inline_code_are_not_read_for_marks() -> None:
    text = (
        "Trước [@a] $x_{[#b]} + [@c]$ giữa `[@d]` rồi ``[#e] ` [CẦN BỔ SUNG]`` và $$\n[@f]\n$$ sau [#g], "
        "giá $5 [@h] và $6, thoát \\$[@i]\\$ và \\`[#j]` cuối [TO ADD: x [@k] y]."
    )

    assert [(mark.kind, mark.value) for mark in marks(text)] == [
        ("citation", "a"),
        ("crossref", "g"),
        ("citation", "h"),
        ("citation", "i"),
        ("crossref", "j"),
        ("gap", "[TO ADD: x [@k]"),
    ]
    assert len(prose(text)) == len(text)
    assert [text[mark.start] for mark in marks(text)] == ["["] * 6


def test_a_formula_stays_on_its_line_and_a_lone_dollar_is_a_dollar() -> None:
    assert [mark.value for mark in marks("$a\n[@x]\nb$")] == ["x"]
    assert [mark.value for mark in marks("giá 5$ [@x] và 6$")] == ["x"]
    assert [mark.value for mark in marks("`chưa đóng [@x]")] == ["x"]
    assert marks("$a$[@x]$b$")[0].value == "x"


# -- sections and numbers -----------------------------------------------------------------------------

OUTLINE = (
    "\n# Mở đầu {-}\n\nĐoạn mở đầu.\n\n# Tổng quan\n\n## Bối cảnh\n\nA\n\n## Phạm vi {-}\n\n### Ngoài phạm vi\n\nB\n\n"
    "## Phương pháp\n\n### Thu thập\n\nC\n\n### Phân tích\n\n#### Chi tiết\n\nD\n\n# Kết quả\n\n### Lạc cấp\n\n"
    "## Thảo luận\n\nE\n\n# Kết luận {-}\n\n## Hướng phát triển\n\nF\n\n# Phụ lục A\n\n## Bảng hỏi\n\nG\n"
)


def test_unnumbered_chapters_take_no_number_and_give_none_below() -> None:
    found = [(s.index, s.level, s.number, s.title) for s in sections(_report(OUTLINE))]

    assert found == [
        (1, 1, "", "Mở đầu"),
        (2, 1, "1", "Tổng quan"),
        (3, 2, "1.1", "Bối cảnh"),
        (4, 2, "", "Phạm vi"),
        (5, 3, "", "Ngoài phạm vi"),
        (6, 2, "1.2", "Phương pháp"),
        (7, 3, "1.2.1", "Thu thập"),
        (8, 3, "1.2.2", "Phân tích"),
        (9, 3, "1.2.3", "Chi tiết"),
        (10, 1, "2", "Kết quả"),
        (11, 3, "", "Lạc cấp"),
        (12, 2, "2.1", "Thảo luận"),
        (13, 1, "", "Kết luận"),
        (14, 2, "", "Hướng phát triển"),
        (15, 1, "", "Phụ lục A"),
        (16, 2, "", "Bảng hỏi"),
    ]


def test_numbered_says_what_the_heading_asks_and_appendix_where_it_lies() -> None:
    found = {s.title: (s.numbered, s.appendix) for s in sections(_report(OUTLINE))}

    assert found["Mở đầu"] == (False, False)
    assert found["Ngoài phạm vi"] == (True, False)
    assert found["Hướng phát triển"] == (True, False)
    assert found["Phụ lục A"] == (False, True)
    assert found["Bảng hỏi"] == (True, True)


def test_a_section_is_empty_without_own_text_and_without_a_deeper_heading_under_it() -> None:
    body = "# Một\n\n## Hai\n\n## Ba\n\nChữ\n\n### Bốn\n\n# Năm\n\n# Sáu\n\n[CẦN BỔ SUNG]\n\n## Bảy\n"
    found = {s.title: (s.empty, s.has_gap, len(s.blocks)) for s in sections(_report(body))}

    assert found == {
        "Một": (False, False, 0),
        "Hai": (True, False, 0),
        "Ba": (False, False, 1),
        "Bốn": (True, False, 0),
        "Năm": (True, False, 0),
        "Sáu": (False, True, 1),
        "Bảy": (True, False, 0),
    }


def test_a_section_owns_the_blocks_up_to_the_next_heading() -> None:
    report = _report("Lời dẫn\n\n# Một\n\nA\n\n- b\n\n## Hai\n\nC\n")
    one, two = sections(report)

    assert [block.text for block in one.blocks] == ["A", "- b"]
    assert one.heading.text == "# Một"
    assert [block.text for block in two.blocks] == ["C"]
    assert section_markdown(report, 1) == "A\n\n- b"
    assert section_markdown(report, 2) == "C"


CAPTIONED = (
    "\n# Mở đầu {-}\n\n![Trước chương]()\n\n# Một\n\n![A {#a}](/doc/a)\n\nBảng: B {#b}\n\n| x |\n|---|\n\n"
    "![C](/doc/c)\n\n| không chú thích |\n|---|\n\n# Hai\n\nBảng: D {#d}\n\n| x |\n|---|\n\n"
    "# Kết luận {-}\n\n![E {#e}](/doc/e)\n\n# Phụ lục\n\nBảng: F {#f}\n\n| x |\n|---|\n"
)


def test_captions_count_per_kind_within_the_last_numbered_chapter() -> None:
    numbers = numbering(_report(CAPTIONED))

    assert numbers.captions == {"a": "Hình 1.1", "b": "Bảng 1.1", "d": "Bảng 2.1", "e": "Hình 2.1", "f": "Bảng 2.2"}
    assert [label for _, label in numbers.caption_labels] == [
        "Hình 1",
        "Hình 1.1",
        "Bảng 1.1",
        "Hình 1.2",
        "Bảng 2.1",
        "Hình 2.1",
        "Bảng 2.2",
    ]
    report = _report(CAPTIONED)
    starts = [block.start for block in blocks(report) if block.kind == "figure" or block.caption is not None]
    assert [start for start, _ in numbers.caption_labels] == starts


def test_english_reports_use_english_words() -> None:
    numbers = numbering(_report(CAPTIONED, "language: en\n"))

    assert numbers.captions["a"] == "Figure 1.1"
    assert numbers.captions["b"] == "Table 1.1"


def test_numbers_follow_the_order_after_sections_are_moved() -> None:
    first = "# Một\n\nXem [#h] và [@codd].\n\n![H {#h}](/doc/h)\n\n## Một-một\n\nA\n\n"
    second = "# Hai\n\n[@date] rồi [@codd].\n\nBảng: T {#t}\n\n| x |\n|---|\n\n## Hai-một\n\nB\n\n"
    before = _report(first + second, REFERENCES)

    after = with_body(before, second + first)

    assert [(s.number, s.title) for s in sections(before)] == [("1", "Một"), ("1.1", "Một-một"), ("2", "Hai"), ("2.1", "Hai-một")]
    assert [(s.number, s.title) for s in sections(after)] == [("1", "Hai"), ("1.1", "Hai-một"), ("2", "Một"), ("2.1", "Một-một")]
    assert numbering(before).captions == {"h": "Hình 1.1", "t": "Bảng 2.1"}
    assert numbering(after).captions == {"t": "Bảng 1.1", "h": "Hình 2.1"}
    assert numbering(before).citations == ("codd", "date")
    assert numbering(after).citations == ("date", "codd")
    assert after.header_source == before.header_source


def test_citations_are_numbered_in_the_order_first_cited_and_only_when_known() -> None:
    body = "# Một [@date]\n\nA [@la] [@codd], lại [@date].\n\n```\n[@codd]\n```\n\n![Chú thích [@codd]]()\n"

    assert numbering(_report(body, REFERENCES)).citations == ("date", "codd")
    assert numbering(_report(body)).citations == ()


def test_vietnamese_text_is_kept_and_counted_by_character() -> None:
    body = "\n# Phương pháp nghiên cứu\n\nĐộ trễ trung bình là 2,5 giây [@nguyễn]. Xem [#sơ-đồ].\n\n![Sơ đồ khối {#sơ-đồ}](/doc/a)\n"
    report = _report(body, 'title: "Ứng dụng “học máy” trong giáo dục"\n')
    figure = blocks(report)[-1]

    assert report.header.title == "Ứng dụng “học máy” trong giáo dục"
    assert sections(report)[0].title == "Phương pháp nghiên cứu"
    assert (figure.caption, figure.name) == ("Sơ đồ khối", "sơ-đồ")
    assert report.body[figure.start : figure.end] == "![Sơ đồ khối {#sơ-đồ}](/doc/a)"
    assert numbering(report).captions == {"sơ-đồ": "Hình 1.1"}
    assert [(c.code, c.key) for c in checks(report) if c.section] == [("citation_unknown", "nguyễn")]


# -- checks -------------------------------------------------------------------------------------------

COMPLETE = (
    "school: TRƯỜNG A\ntitle: Đề tài\nsupervisor: TS. An\nstudents:\n  - {name: Hoa, student_id: '1'}\n"
    "front: [declaration, contents]\ndeclaration: Tôi xin cam đoan.\n" + REFERENCES
)


def test_a_complete_report_has_no_check() -> None:
    body = "# Một\n\nA [@codd], xem [#h] và [#t].\n\n![H {#h}](/doc/h)\n\nBảng: T {#t}\n\n| x |\n|---|\n"

    assert checks(_report(body, COMPLETE)) == ()


def test_cover_checks_follow_the_cover() -> None:
    header = (
        "logo: ''\nplace_date: '[CẦN BỔ SUNG: tháng năm]'\nstudents:\n  - {name: '[CẦN BỔ SUNG]'}\n  - {student_id: '2'}\n"
        "class_code: '  '\ntitle: Đề tài\nschool: ''\n"
    )

    found = [(c.code, c.section, c.block, c.key, c.detail) for c in checks(_report("# Một\n\nA\n", header))]

    assert found == [
        ("cover_gap", None, None, "school", ""),
        ("cover_gap", None, None, "class_code", ""),
        ("cover_gap", None, None, "students", ""),
        ("cover_gap", None, None, "place_date", "[CẦN BỔ SUNG: tháng năm]"),
        ("cover_gap", None, None, "logo", ""),
    ]


def test_an_absent_cover_key_is_not_on_the_cover_but_an_author_always_is() -> None:
    assert [(c.code, c.key) for c in checks(_report("# Một\n\nA\n"))] == [("cover_gap", "students")]
    named = "students:\n  - {name: ''}\n  - {name: Hoa}\n"
    assert checks(_report("# Một\n\nA\n", named)) == ()


def test_front_texts_are_checked_only_when_listed() -> None:
    header = COMPLETE.replace("front: [declaration, contents]", "front: [summary, abbreviations, acknowledgements, declaration]")
    header += "acknowledgements: 'Cảm ơn [TO ADD: tên]'\nai_statement: ''\n"

    found = [(c.code, c.key, c.detail) for c in checks(_report("# Một\n\nA\n", header))]

    assert found == [("front_gap", "summary", ""), ("front_gap", "acknowledgements", "[TO ADD: tên]")]
    assert checks(_report("# Một\n\nA\n", COMPLETE + "summary: ''\nacknowledgements: ''\n")) == ()


def test_body_checks_say_where_they_are_in_the_order_written() -> None:
    body = (
        "Lời dẫn [CẦN BỔ SUNG: a]\n\n"
        "# Một [CẦN BỔ SUNG: tên chương]\n\n"
        "A [@codd] [@la] [#h] [#khong] [CẦN BỔ SUNG] và [TO ADD: b].\n\n"
        "![H {#h}]()\n\n"
        "![H2 {#h}](/doc/h2)\n\n"
        "![Ngoài thư viện {#ngoai}](https://example.com/a.png)\n\n"
        "Bảng: Không tên\n\n| x |\n|---|\n\n"
        "## Hai\n\n"
        "## Ba\n\n- mục [@la]\n\nXem [#ngoai].\n"
    )

    found = [(c.code, c.section, c.block, c.key, c.detail) for c in checks(_report(body, COMPLETE))]

    assert found == [
        ("section_gap", None, 1, None, "[CẦN BỔ SUNG: a]"),
        ("section_gap", 1, None, None, "[CẦN BỔ SUNG: tên chương]"),
        ("citation_unknown", 1, 1, "la", ""),
        ("crossref_unknown", 1, 1, "khong", ""),
        ("section_gap", 1, 1, None, "[CẦN BỔ SUNG]"),
        ("section_gap", 1, 1, None, "[TO ADD: b]"),
        ("figure_missing_file", 1, 2, "h", "Hình 1.1"),
        ("name_duplicate", 1, 3, "h", "Hình 1.2"),
        ("figure_missing_file", 1, 4, "ngoai", "Hình 1.3"),
        ("caption_unmentioned", 1, 5, None, "Bảng 1.1"),
        ("section_empty", 2, None, None, ""),
        ("citation_unknown", 3, 1, "la", ""),
    ]


def test_references_are_checked_last_in_the_order_written() -> None:
    header = 'references:\n  a: {text: "Đủ"}\n  b: {text: ""}\n  c: {text: "[CẦN BỔ SUNG: tác giả], 2020."}\n  d: {}\nstudents:\n  - {name: Hoa}\n'

    found = [(c.code, c.key, c.detail) for c in checks(_report("# Một\n\n[CẦN BỔ SUNG]\n", header))]

    assert found == [
        ("section_gap", None, "[CẦN BỔ SUNG]"),
        ("reference_incomplete", "b", ""),
        ("reference_incomplete", "c", "[CẦN BỔ SUNG: tác giả]"),
        ("reference_incomplete", "d", ""),
    ]


def test_a_duplicate_name_points_to_its_first_holder() -> None:
    body = "# Một\n\nXem [#x].\n\nBảng: A {#x}\n\n| a |\n|---|\n\n![B {#x}](/doc/b)\n\n![C {#x}](/doc/c)\n"
    report = _report(body, COMPLETE)

    assert numbering(report).captions == {"x": "Bảng 1.1"}
    assert [(c.code, c.block, c.key, c.detail) for c in checks(report)] == [
        ("name_duplicate", 3, "x", "Hình 1.1"),
        ("name_duplicate", 4, "x", "Hình 1.2"),
    ]


def test_a_mention_counts_wherever_prose_is_read_but_not_in_code() -> None:
    mentioned = "# Một\n\n- xem [#h]\n\n![H {#h}](/doc/h)\n"
    in_code = "# Một\n\nMã `[#h]` và $[#h]$.\n\n![H {#h}](/doc/h)\n"

    assert checks(_report(mentioned, COMPLETE)) == ()
    assert [(c.code, c.key) for c in checks(_report(in_code, COMPLETE))] == [("caption_unmentioned", "h")]


# -- edits --------------------------------------------------------------------------------------------

EDITED = (
    "\nLời dẫn  \n\n#  Một  \nA một\ntiếp\n\n\n- b\n\n## Hai\n\n## Ba\n\n\n\n### Bốn {-}\n\nC\n\n```\n# mã\n```\n\n# Năm\n"
)


def _around(report: ReportText, index: int) -> tuple[str, str]:
    """The body before a section's own text and from the next heading on: what an edit of it must keep."""
    found = sections(report)
    after = found[index].heading.start if index < len(found) else len(report.body)
    return report.body[: found[index - 1].heading.end], report.body[after:]


@pytest.mark.parametrize("index", [1, 2, 3, 4, 5])
@pytest.mark.parametrize("markdown", ["Mới.", "\n\n  Mới một.\n\n- hai\n- ba\n\n\n", "Dòng\r\nhai\r\n", "```py\n# chú thích\n```", ""])
def test_replacing_a_section_text_keeps_every_other_byte(index: int, markdown: str) -> None:
    report = parse(f"{HEAD}title: 'x'   \n---{EDITED}")
    before, after = _around(report, index)

    changed = replace_section_text(report, index, markdown)

    assert changed.header_source == report.header_source
    assert changed.body.startswith(before)
    assert changed.body.endswith(after)
    assert _around(changed, index) == (before, after)
    assert [(s.level, s.title, s.numbered) for s in sections(changed)] == [(s.level, s.title, s.numbered) for s in sections(report)]
    expected = "\n".join(line for line in markdown.replace("\r\n", "\n").split("\n")).strip("\n")
    assert section_markdown(changed, index) == expected.rstrip()
    assert [section_markdown(changed, n) for n in range(1, 6) if n != index] == [
        section_markdown(report, n) for n in range(1, 6) if n != index
    ]


def test_replaced_section_text_exactly() -> None:
    report = _report(EDITED)

    assert replace_section_text(report, 1, "Mới").body == EDITED.replace("A một\ntiếp\n\n\n- b", "Mới")
    assert replace_section_text(report, 1, "").body == EDITED.replace("#  Một  \nA một\ntiếp\n\n\n- b\n\n", "#  Một  \n\n")
    assert replace_section_text(report, 2, "Mới").body == EDITED.replace("## Hai\n\n", "## Hai\n\nMới\n\n")
    assert replace_section_text(report, 3, "Mới").body == EDITED.replace("## Ba\n\n\n\n", "## Ba\n\nMới\n\n")
    assert replace_section_text(report, 5, "Mới").body == EDITED + "\nMới\n"
    assert replace_section_text(report, 5, "") is report
    assert replace_section_text(_report("# Một"), 1, "Mới").body == "# Một\n\nMới\n"


def test_replacing_a_block_keeps_every_other_byte() -> None:
    report = _report(EDITED)

    assert replace_block(report, 1, 1, "Mới\n").body == EDITED.replace("A một\ntiếp", "Mới")
    assert replace_block(report, 1, 2, "- c\n- d").body == EDITED.replace("- b", "- c\n- d")
    assert replace_block(report, 4, 2, "Hai đoạn.\n\nThay cho mã.").body == EDITED.replace("```\n# mã\n```", "Hai đoạn.\n\nThay cho mã.")
    assert replace_block(report, 1, 1, "").body == EDITED.replace("A một\ntiếp\n\n\n", "")
    assert replace_block(report, 4, 2, "").body == EDITED.replace("```\n# mã\n```\n\n", "")
    assert replace_block(_report("# Một\n\nA\n\nB\n"), 1, 2, "").body == "# Một\n\nA\n"
    assert replace_block(report, 1, 1, "Mới").header_source == report.header_source


@pytest.mark.parametrize("markdown", ["# Chương lạ", "Chữ\n\n## Mục lạ\n\nChữ", "```\nmã chưa đóng", "Chữ\n#### sâu"])
def test_new_text_cannot_change_the_outline(markdown: str) -> None:
    report = _report(EDITED)

    with pytest.raises(ReportError, match="would change the outline"):
        replace_section_text(report, 1, markdown)
    with pytest.raises(ReportError, match="would change the outline"):
        replace_block(report, 1, 1, markdown)


def test_text_that_only_looks_like_a_heading_is_accepted() -> None:
    report = _report(EDITED)

    changed = replace_section_text(report, 2, "```sh\n# cài đặt\n```\n\n#hashtag và `# mã`")

    assert [block.kind for block in sections(changed)[1].blocks] == ["code", "paragraph"]


def test_a_place_that_does_not_exist_is_refused() -> None:
    report = _report(EDITED)

    for index in (0, 6, -1):
        with pytest.raises(ReportError, match="there is no section"):
            replace_section_text(report, index, "x")
        with pytest.raises(ReportError, match="there is no section"):
            section_markdown(report, index)
    for block in (0, 3):
        with pytest.raises(ReportError, match="section 1 has 2 blocks: there is no block"):
            replace_block(report, 1, block, "x")


# -- a new report -------------------------------------------------------------------------------------


def test_a_new_report_gives_its_outline_back() -> None:
    outline = [
        (1, "Mở đầu", False),
        (1, "Cơ sở lý thuyết", True),
        (2, "Phụ thuộc hàm", True),
        (3, "Bao đóng", True),
        (2, "Ghi chú", False),
        (1, "Kết luận", False),
        (1, "Phụ lục A. Mã nguồn", False),
    ]
    header = Header(report=1, type="thesis", title="Đề tài", front=("contents",))

    report = new_report(header, outline)

    assert [(s.level, s.title, s.numbered) for s in sections(report)] == outline
    assert all(section.empty or section.level < 3 for section in sections(report))
    assert [s.number for s in sections(report)] == ["", "1", "1.1", "1.1.1", "", "", ""]
    assert report.header == header
    assert report.body == (
        "\n# Mở đầu {-}\n\n# Cơ sở lý thuyết\n\n## Phụ thuộc hàm\n\n### Bao đóng\n\n## Ghi chú {-}\n\n# Kết luận {-}\n"
        "\n# Phụ lục A. Mã nguồn {-}\n"
    )
    assert parse(serialize(report)) == report
    assert [c.code for c in checks(report)].count("section_empty") == 5


def test_a_new_report_without_sections_is_only_its_header() -> None:
    report = new_report(Header(report=1, type="course"), [])

    assert report.body == ""
    assert sections(parse(serialize(report))) == ()


@pytest.mark.parametrize(
    ("entry", "message"),
    [
        ((0, "Tên", True), "outline[1]: a heading level is 1 to 3"),
        ((4, "Tên", True), "outline[1]: a heading level is 1 to 3"),
        ((1, "  ", True), "outline[1]: a title is required"),
        ((2, "Hai\ndòng", True), "outline[1]: the title cannot be written as a heading"),
        ((2, "Không số {-}", True), "outline[1]: the title cannot be written as a heading"),
    ],
)
def test_an_outline_entry_that_would_read_back_differently_is_refused(entry: tuple[int, str, bool], message: str) -> None:
    with pytest.raises(ReportError) as refused:
        new_report(Header(report=1, type="course"), [(1, "Một", True), entry])
    assert refused.value.message == message


def test_an_appendix_is_unnumbered_whatever_the_outline_says() -> None:
    report = new_report(Header(report=1, type="course"), [(1, "Appendix A", True), (1, "  Thừa dấu cách  ", True)])

    assert [(s.title, s.numbered, s.appendix) for s in sections(report)] == [
        ("Appendix A", False, True),
        ("Thừa dấu cách", True, False),
    ]


# -- the fixed words ----------------------------------------------------------------------------------


def test_labels_hold_the_same_keys_in_both_languages() -> None:
    vi, en = labels("vi"), labels("en")

    assert vi.keys() == en.keys()
    assert tuple(vi["front"]) == tuple(en["front"]) == FRONT_PARTS
    assert tuple(vi["cover"]) == tuple(en["cover"]) == ("supervisor", "class_code", "students", "course", "title")
    assert (vi["chapter"], vi["figure"], vi["table"]) == ("CHƯƠNG", "Hình", "Bảng")
    assert (en["chapter"], en["figure"], en["table"]) == ("CHAPTER", "Figure", "Table")
    assert vi["front"]["contents"] == "Mục lục" and vi["front"]["supervisor_comments"] == "Nhận xét của giảng viên"
    assert (vi["references"], vi["appendix"], vi["ai_statement"]) == ("Tài liệu tham khảo", "Phụ lục", "Khai báo sử dụng AI")
    assert vi["caption_words"] == en["caption_words"] == ("Bảng", "Table")
    assert len(vi["abbreviation_columns"]) == len(en["abbreviation_columns"]) == 2
    assert len(vi["assignment_columns"]) == len(en["assignment_columns"]) == 5
    assert all(GAP.fullmatch(f"[{words['gap']}: x]") for words in (vi, en))


def test_labels_are_a_fresh_table_and_refuse_another_language() -> None:
    labels("vi")["front"]["contents"] = "đổi"

    assert labels("vi")["front"]["contents"] == "Mục lục"
    with pytest.raises(ReportError, match="^language: must be vi or en$"):
        labels("fr")


def test_the_package_exports_what_the_contract_names() -> None:
    assert set(package.__all__) == {
        "ReportError", "Layout", "Student", "Reference", "Header", "ReportText", "Block", "Section", "Numbering",
        "Check", "FRONT_PARTS", "GAP", "is_report", "parse", "serialize", "with_header", "with_body", "new_report",
        "blocks", "sections", "numbering", "checks", "labels", "replace_section_text", "replace_block",
        "section_markdown", "layout_schema",
    }  # fmt: skip
    assert all(hasattr(package, name) for name in package.__all__)
