"""Skill validation, registry, index, helpers and the built-in skills' scripts."""

from __future__ import annotations

import importlib.util
import logging
import os
import py_compile
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

_TESTS_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_TESTS_ROOT.parent / "backend"))

from bomesh.agent.skills import (
    BUILTIN_SKILLS_DIR,
    FilesystemSkillSource,
    Skill,
    SkillMeta,
    SkillRegistry,
    SkillValidationError,
    render_skill_index,
    skill_name_from_path,
    skill_names_in_command,
)

_FORMAT_SKILLS = ("xlsx", "docx", "pptx", "pdf")


def _skill(root: Path, folder: str, frontmatter: str | None, body: str = "# Body\n") -> Path:
    directory = root / folder
    directory.mkdir(parents=True, exist_ok=True)
    text = body if frontmatter is None else f"---\n{frontmatter}\n---\n{body}"
    (directory / "SKILL.md").write_text(text, encoding="utf-8")
    return directory


def _valid(name: str, description: str = "Use it for tests.") -> str:
    return f"name: {name}\ndescription: {description}"


# --- frontmatter validation -------------------------------------------------


@pytest.mark.parametrize(
    ("frontmatter", "reason"),
    [
        (None, "missing YAML frontmatter"),
        ("name: [unclosed", "not valid YAML"),
        ("- a\n- b", "must be a YAML mapping"),
        ("description: Something.", "'name' is required"),
        ("name: Bad_Name\ndescription: x", "must be kebab-case"),
        ("name: \"sample\\n\"\ndescription: x", "must be kebab-case"),
        ("name: other\ndescription: x", "must match its folder"),
        ("name: sample", "'description' is required"),
        ("name: sample\ndescription: 42", "'description' is required"),
        (f"name: sample\ndescription: {'x' * 1025}", "at most 1024"),
        ("name: sample\ndescription: x\nversion: 1.0.0", "unsupported frontmatter field(s) version"),
        ("name: sample\ndescription: x\ntags: [office]", "unsupported frontmatter field(s) tags"),
        ("name: sample\ndescription: x\nlicense: [MIT]", "'license' must be a non-empty string"),
        (f"name: sample\ndescription: x\ncompatibility: {'y' * 501}", "at most 500"),
        ("name: sample\ndescription: x\nmetadata: [1]", "'metadata' must be a mapping"),
        (
            "name: sample\ndescription: x\nmetadata:\n  file_extensions: [.xlsx]",
            "'metadata.file_extensions' must be a string",
        ),
        ("name: sample\ndescription: x\nmetadata:\n  file_extensions: .x y", "file extension '.x y' is invalid"),
        ("name: sample\ndescription: x\nmetadata:\n  verify: scripts/none.py", "does not exist"),
        ("name: sample\ndescription: x\nmetadata:\n  verify: ../escape.py", "inside the skill"),
    ],
)
def test_malformed_frontmatter_names_path_and_reason(
    tmp_path: Path, frontmatter: str | None, reason: str
) -> None:
    _skill(tmp_path, "sample", frontmatter)

    with pytest.raises(SkillValidationError) as error:
        FilesystemSkillSource(tmp_path).list(strict=True)

    assert reason in str(error.value)
    assert str(tmp_path / "sample" / "SKILL.md") in str(error.value)


def test_unclosed_frontmatter_and_missing_file_are_rejected(tmp_path: Path) -> None:
    folder = tmp_path / "sample"
    folder.mkdir()
    with pytest.raises(SkillValidationError, match="missing SKILL.md"):
        FilesystemSkillSource(tmp_path).list(strict=True)
    (folder / "SKILL.md").write_text("---\nname: sample\n", encoding="utf-8")
    with pytest.raises(SkillValidationError, match="not closed"):
        FilesystemSkillSource(tmp_path).list(strict=True)


def test_name_longer_than_64_characters_is_rejected(tmp_path: Path) -> None:
    name = "a" * 65
    _skill(tmp_path, name, _valid(name))
    with pytest.raises(SkillValidationError, match="at most 64"):
        FilesystemSkillSource(tmp_path).list(strict=True)


def test_valid_frontmatter_is_normalized(tmp_path: Path) -> None:
    folder = _skill(
        tmp_path,
        "sheet-tools",
        "name: sheet-tools\ndescription: |\n  Work with\n  sheets.\n"
        "license: MIT\ncompatibility: Needs the BoMesh sandbox.\nallowed-tools: read_resource\n"
        "metadata:\n  file_extensions: \"XLSX, .csv,.xlsx\"\n  verify: scripts/verify.py\n  owner: data team",
        body="# Sheets\nSteps.\n",
    )
    (folder / "scripts").mkdir()
    (folder / "scripts" / "verify.py").write_text("print('ok')\n", encoding="utf-8")

    (meta,) = FilesystemSkillSource(tmp_path, name="org").list(strict=True)

    assert meta.name == "sheet-tools"
    assert meta.description == "Work with sheets."
    assert meta.license == "MIT"
    assert meta.compatibility == "Needs the BoMesh sandbox."
    assert meta.allowed_tools == "read_resource"
    assert meta.source == "org"
    assert meta.root == folder
    assert meta.file_extensions == (".xlsx", ".csv")
    assert meta.verify == "scripts/verify.py"
    assert dict(meta.metadata) == {
        "file_extensions": ".xlsx,.csv",
        "verify": "scripts/verify.py",
        "owner": "data team",
    }
    skill = SkillRegistry([FilesystemSkillSource(tmp_path)]).get("sheet-tools")
    assert skill is not None
    assert skill.body() == "# Sheets\nSteps.\n"


def test_non_strict_listing_logs_and_skips_a_malformed_skill(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    _skill(tmp_path, "good", _valid("good"))
    _skill(tmp_path, "broken", "name: [")

    with caplog.at_level(logging.WARNING, logger="bomesh.agent.skills"):
        skills = SkillRegistry([FilesystemSkillSource(tmp_path)]).skills()

    assert [meta.name for meta in skills] == ["good"]
    assert "skill_skipped" in caplog.text
    assert "broken" in caplog.text


def test_skill_meta_validates_its_own_fields(tmp_path: Path) -> None:
    with pytest.raises(SkillValidationError):
        SkillMeta(name="Not Kebab", description="x", source="builtin", root=tmp_path)
    with pytest.raises(SkillValidationError):
        SkillMeta(name="ok", description="", source="builtin", root=tmp_path)


# --- registry -------------------------------------------------------------------


def test_earlier_source_wins_and_names_merge_sorted(tmp_path: Path) -> None:
    user, builtin = tmp_path / "user", tmp_path / "builtin"
    _skill(user, "xlsx", _valid("xlsx", "User version."))
    _skill(builtin, "xlsx", _valid("xlsx", "Built-in version."))
    _skill(builtin, "alpha", _valid("alpha"))
    (builtin / "xlsx" / "builtin-only.txt").write_text("b", encoding="utf-8")

    registry = SkillRegistry(
        [FilesystemSkillSource(user, name="user"), FilesystemSkillSource(builtin)]
    )

    assert [meta.name for meta in registry.skills()] == ["alpha", "xlsx"]
    xlsx = registry.get("xlsx")
    assert xlsx is not None
    assert xlsx.meta.description == "User version."
    assert xlsx.meta.source == "user"
    names = [name for name, _ in registry.bundle()]
    assert "xlsx/builtin-only.txt" not in names
    assert registry.get("missing") is None


def test_results_are_cached_until_reload(tmp_path: Path) -> None:
    _skill(tmp_path, "one", _valid("one", "First."))
    registry = SkillRegistry([FilesystemSkillSource(tmp_path)])
    assert [meta.description for meta in registry.skills()] == ["First."]

    path = _skill(tmp_path, "one", _valid("one", "Changed description.")) / "SKILL.md"
    stat = path.stat()
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_000_000_000))
    _skill(tmp_path, "two", _valid("two"))
    assert [meta.description for meta in registry.skills()] == ["First."]
    bundle_before = registry.bundle()

    registry.reload()

    assert [meta.name for meta in registry.skills()] == ["one", "two"]
    assert registry.skills()[0].description == "Changed description."
    assert registry.bundle() != bundle_before


def test_bundle_has_every_file_but_hidden_and_caches(tmp_path: Path) -> None:
    folder = _skill(tmp_path, "tool", _valid("tool"))
    (folder / "scripts").mkdir()
    (folder / "scripts" / "run.py").write_bytes(b"print(1)\n")
    (folder / "references").mkdir()
    (folder / "references" / "deep.md").write_bytes(b"# deep\n")
    (folder / ".hidden").write_bytes(b"x")
    (folder / "scripts" / "__pycache__").mkdir()
    (folder / "scripts" / "__pycache__" / "run.cpython-312.pyc").write_bytes(b"x")
    (folder / ".git").mkdir()
    (folder / ".git" / "config").write_bytes(b"x")

    registry = SkillRegistry([FilesystemSkillSource(tmp_path)])
    bundle = dict(registry.bundle())

    assert sorted(bundle) == ["tool/SKILL.md", "tool/references/deep.md", "tool/scripts/run.py"]
    assert bundle["tool/scripts/run.py"] == b"print(1)\n"
    assert registry.bundle() is registry.bundle()


# --- index ---------------------------------------------------------------------


def _metas(count: int, tmp_path: Path) -> list[SkillMeta]:
    return [
        SkillMeta(
            name=f"skill-{index:02d}",
            description=f"Use for task number {index} " + "detail " * 10,
            source="builtin",
            root=tmp_path,
        )
        for index in range(count)
    ]


def test_index_lists_every_skill_within_budget(tmp_path: Path) -> None:
    index = render_skill_index(_metas(3, tmp_path), max_tokens=1200)

    lines = index.splitlines()
    assert "read_resource" in lines[0]
    assert lines[1].startswith("- skill-00: Use for task number 0")
    assert lines[1].endswith("(/skills/skill-00/SKILL.md)")
    assert len(lines) == 4
    assert render_skill_index([], max_tokens=1200) == ""


def test_index_drops_whole_lines_over_budget_and_warns(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING, logger="bomesh.agent.skills"):
        index = render_skill_index(_metas(30, tmp_path), max_tokens=300)

    assert len(index) <= 300 * 4
    lines = index.splitlines()
    listed = [line for line in lines if line.startswith("- ")]
    assert 0 < len(listed) < 30
    assert lines[-1] == f"({30 - len(listed)} more skills not listed)"
    assert all(line.endswith("/SKILL.md)") for line in listed)
    assert "skills_index_truncated" in caplog.text


# --- path and command helpers -------------------------------------------------


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("/skills/xlsx/SKILL.md", "xlsx"),
        ("/skills//data-analysis/./SKILL.md", "data-analysis"),
        ("/skills/xlsx/references/openpyxl.md", None),
        ("/skills/xlsx/skill.md", None),
        ("~/skills/xlsx/SKILL.md", None),
        ("/skills/Bad_Name/SKILL.md", None),
        ("/skills/SKILL.md", None),
    ],
)
def test_skill_name_from_path(path: str, expected: str | None) -> None:
    assert skill_name_from_path(path) == expected


@pytest.mark.parametrize(
    ("command", "expected"),
    [
        ("cat /skills/xlsx/SKILL.md", ("xlsx",)),
        ("head -n 80 /skills/pdf/SKILL.md && cat '/skills/docx/SKILL.md'", ("pdf", "docx")),
        ("sed -n '1,120p' /skills/pptx/SKILL.md | less", ("pptx",)),
        ("sed 's/a/b/' /skills/pptx/SKILL.md", ()),
        ("grep -n verify /skills/xlsx/SKILL.md", ()),
        ("/bin/cat /skills/xlsx/SKILL.md; more /skills/xlsx/SKILL.md", ("xlsx",)),
        ("bat /skills/data-analysis/SKILL.md", ("data-analysis",)),
        ("cat /skills/xlsx/scripts/verify.py", ()),
        ("python script.py 'unbalanced", ()),
    ],
)
def test_skill_names_in_command(command: str, expected: tuple[str, ...]) -> None:
    assert skill_names_in_command(command) == expected


# --- built-in skills ----------------------------------------------------------


def test_every_builtin_skill_validates() -> None:
    skills = {meta.name: meta for meta in FilesystemSkillSource(BUILTIN_SKILLS_DIR).list(strict=True)}

    assert sorted(skills) == ["data-analysis", "docx", "pdf", "pptx", "quiz-writing", "student-report", "xlsx"]
    for name in _FORMAT_SKILLS:
        meta = skills[name]
        assert meta.verify == "scripts/verify.py"
        assert meta.file_extensions
        assert (meta.root / "scripts" / "render.sh").is_file()
        assert (meta.root / "scripts" / "inspect_file.py").is_file()
        assert any((meta.root / "references").iterdir())
    assert skills["xlsx"].file_extensions == (".xlsx", ".xlsm")
    for meta in skills.values():
        body = (meta.root / "SKILL.md").read_text(encoding="utf-8")
        assert len(body.splitlines()) <= 150, meta.name
        assert "~/sources.json" in body
        assert "ref_N" in body


_SKILL_PATH = re.compile(
    r"(?:/skills/(?P<skill>[a-z0-9-]+)/)?(?P<path>(?:references|assets|scripts)/[A-Za-z0-9_.<>/-]*|SKILL\.md)"
)


def _linked(skill: str, text: str) -> list[tuple[str, str]]:
    """(skill, path inside it) of every skill file a text names; a bare path is the skill's own."""

    found = []
    for match in _SKILL_PATH.finditer(text):
        path = match["path"].rstrip(".")
        if path == "SKILL.md" and not match["skill"]:
            continue
        found.append((match["skill"] or skill, path))
    return found


def test_every_builtin_skill_md_parses_and_links_existing_files_one_level_deep() -> None:
    skills = FilesystemSkillSource(BUILTIN_SKILLS_DIR).list(strict=True)
    assert skills
    for meta in skills:
        assert 1 <= len(meta.description) <= 1024, meta.name
        body = Skill(meta).body()
        assert len(body.splitlines()) < 500, meta.name
        covered: list[Path] = []
        for skill, path in _linked(meta.name, body):
            target = BUILTIN_SKILLS_DIR / skill / path
            if "<" in path:
                matches = list(target.parent.glob(re.sub(r"<[^>]+>", "*", target.name)))
                assert matches, f"{meta.name}: /skills/{skill}/{path} matches no file"
                covered.extend(matches)
            elif path.endswith("/"):
                assert target.is_dir(), f"{meta.name}: /skills/{skill}/{path} is not a folder"
                covered.extend(item for item in target.rglob("*") if item.is_file())
            else:
                assert target.is_file(), f"{meta.name}: /skills/{skill}/{path} does not exist"
                covered.append(target)
        extras = [
            path
            for folder in ("references", "assets")
            for path in (meta.root / folder).rglob("*")
            if path.is_file()
        ]
        for path in extras:
            # Every extra file is named by SKILL.md itself, never only by another extra file.
            assert path in covered, f"{meta.name}: SKILL.md does not link {path.relative_to(meta.root)}"
            if path.suffix == ".md":
                onward = _linked(meta.name, path.read_text(encoding="utf-8"))
                assert not onward, f"{path.relative_to(meta.root)} links onward to {onward}"


def test_quiz_writing_is_indexed_and_its_rules_are_a_reference_file() -> None:
    registry = SkillRegistry([FilesystemSkillSource(BUILTIN_SKILLS_DIR)])
    skill = registry.get("quiz-writing")

    assert skill is not None
    index = render_skill_index(registry.skills(), max_tokens=1200)
    assert "- quiz-writing: " in index
    assert "(/skills/quiz-writing/SKILL.md)" in index
    rules = skill.meta.root / "references" / "question-rules.md"
    assert rules in skill.files()
    text = rules.read_text(encoding="utf-8")
    for rule in ("all of the above", "Easy", "Balanced", "Hard", "one sentence", "language"):
        assert rule in text
    # The rules reach the quiz generator's prompt: no sandbox file instructions in them.
    assert "~/" not in text and "export_sandbox_file" not in text


def test_student_report_is_indexed_and_its_rules_and_types_are_reference_files() -> None:
    registry = SkillRegistry([FilesystemSkillSource(BUILTIN_SKILLS_DIR)])
    skill = registry.get("student-report")

    assert skill is not None
    index = render_skill_index(registry.skills(), max_tokens=1200)
    assert "- student-report: " in index
    assert "(/skills/student-report/SKILL.md)" in index
    reference = skill.meta.root / "references"
    rules = reference / "writing-rules.md"
    types = [reference / "types" / f"{key}.md" for key in ("course", "project", "thesis", "internship")]
    for path in (rules, *types):
        assert path.is_file(), path
        assert path in skill.files()
        # These files reach the report writer's prompts: no sandbox file instructions in them.
        text = path.read_text(encoding="utf-8")
        assert "~/" not in text and "export_sandbox_file" not in text, path


def test_builtin_scripts_compile_and_render_helpers_are_identical(tmp_path: Path) -> None:
    scripts = sorted(BUILTIN_SKILLS_DIR.rglob("scripts/*.py"))
    assert len(scripts) >= 9
    for script in scripts:
        py_compile.compile(str(script), cfile=str(tmp_path / f"{script.parent.parent.name}-{script.stem}.pyc"), doraise=True)
    renders = [BUILTIN_SKILLS_DIR / name / "scripts" / "render.sh" for name in _FORMAT_SKILLS]
    contents = {path.read_bytes() for path in renders}
    assert len(contents) == 1
    if shutil.which("bash"):
        for path in renders:
            subprocess.run(["bash", "-n", str(path)], check=True)


def _run(skill: str, script: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(BUILTIN_SKILLS_DIR / skill / "scripts" / script), *args],
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
    )


def _workbook(path: Path, *, error: bool = False, width: float = 20) -> Path:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Data"
    sheet.append(["Code", "Description", "Amount"])
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    sheet.append(["A1", "First item with a long description", 10])
    sheet.append(["B2", "Second item", 20])
    sheet["C4"] = "=SUM(C2:C3)"
    sheet["B2"].alignment = Alignment(wrap_text=True)
    if error:
        sheet["D2"] = "#DIV/0!"
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = "A1:C3"
    sheet.column_dimensions["A"].width = 10
    sheet.column_dimensions["B"].width = width
    sheet.column_dimensions["C"].width = 12
    sheet.column_dimensions["D"].width = 12
    workbook.save(path)
    return path


def test_xlsx_verify_passes_a_clean_workbook(tmp_path: Path) -> None:
    result = _run("xlsx", "verify.py", str(_workbook(tmp_path / "ok.xlsx")))

    assert result.returncode == 0, result.stderr
    assert result.stdout.startswith("ok: ok.xlsx")


@pytest.mark.parametrize(
    ("kwargs", "reason"),
    [
        ({"error": True}, "error value #DIV/0! in Data!D2"),
        ({"width": 2}, "column Data!B is 2 wide"),
        ({"width": 120}, "column Data!B is 120 wide"),
    ],
)
def test_xlsx_verify_fails_with_one_line_reason(tmp_path: Path, kwargs: dict[str, object], reason: str) -> None:
    result = _run("xlsx", "verify.py", str(_workbook(tmp_path / "bad.xlsx", **kwargs)))  # type: ignore[arg-type]

    assert result.returncode == 1
    assert reason in result.stderr
    assert len(result.stderr.strip().splitlines()) == 1


def test_xlsx_verify_fails_on_a_file_that_does_not_open(tmp_path: Path) -> None:
    broken = tmp_path / "broken.xlsx"
    broken.write_bytes(b"not a zip")

    result = _run("xlsx", "verify.py", str(broken))

    assert result.returncode == 1
    assert "openpyxl cannot open" in result.stderr
    assert _run("xlsx", "verify.py", str(tmp_path / "missing.xlsx")).returncode == 2


def test_xlsx_inspect_summarizes_structure(tmp_path: Path) -> None:
    result = _run("xlsx", "inspect_file.py", str(_workbook(tmp_path / "book.xlsx")), "--rows", "2")

    assert result.returncode == 0, result.stderr
    assert "[Data]" in result.stdout
    assert "freeze A2" in result.stdout
    assert "autofilter A1:C3" in result.stdout
    assert "formulas 1" in result.stdout
    assert "B 'Description' width 20 wrap" in result.stdout
    assert "first 2 data rows:" in result.stdout


def test_recalc_check_scans_cached_values(tmp_path: Path) -> None:
    clean = _run("xlsx", "recalc_check.py", str(_workbook(tmp_path / "ok.xlsx")), "--no-recalc")
    assert clean.returncode == 0, clean.stderr
    assert "1 formulas; no error values" in clean.stdout

    failing = _run("xlsx", "recalc_check.py", str(_workbook(tmp_path / "bad.xlsx", error=True)), "--no-recalc")
    assert failing.returncode == 1
    assert "Data!D2: #DIV/0!" in failing.stdout


@pytest.mark.skipif(shutil.which("soffice") is None, reason="LibreOffice is not installed")
def test_recalc_check_recalculates_with_libreoffice(tmp_path: Path) -> None:
    from openpyxl import Workbook

    workbook = Workbook()
    workbook.active["A1"] = 0
    workbook.active["B1"] = "=1/A1"
    path = tmp_path / "div.xlsx"
    workbook.save(path)

    result = _run("xlsx", "recalc_check.py", str(path))

    assert result.returncode == 1, result.stderr
    assert "B1: #DIV/0!" in result.stdout


def _vietnamese_report(path: Path, *, comment: bool = False) -> Path:
    """A two-page report built the way the docx skill says: styles, lists, table, page numbers."""

    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt

    def add_field(paragraph, code: str) -> None:
        run = paragraph.add_run()
        for kind in ("begin", "instr", "separate", "end"):
            if kind == "instr":
                element = OxmlElement("w:instrText")
                element.set(qn("xml:space"), "preserve")
                element.text = f" {code} "
            else:
                element = OxmlElement("w:fldChar")
                element.set(qn("w:fldCharType"), kind)
            run._r.append(element)

    document = Document()
    section = document.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.top_margin = section.bottom_margin = Cm(2)
    section.left_margin, section.right_margin = Cm(3), Cm(2)
    document.styles["Normal"].font.name = "Times New Roman"
    document.styles["Normal"].font.size = Pt(13)
    document.add_paragraph("Báo cáo thực tập tốt nghiệp", style="Title")
    document.add_heading("Chương 1. Tổng quan về đề tài", level=1)
    document.add_heading("1.1. Mục tiêu nghiên cứu", level=2)
    intro = document.add_paragraph("Đề tài xây dựng hệ thống quản lý điểm rèn luyện cho sinh viên.")
    for text in ("Khảo sát nhu cầu người dùng.", "Thiết kế cơ sở dữ liệu."):
        document.add_paragraph(text, style="List Bullet")
    for text in ("Phân tích yêu cầu.", "Lập trình và kiểm thử."):
        document.add_paragraph(text, style="List Number")
    document.add_page_break()
    document.add_heading("Chương 2. Kết quả đạt được", level=1)
    table = document.add_table(rows=0, cols=3)
    table.style = "Table Grid"
    table.autofit = False
    widths = (Cm(2), Cm(11), Cm(3))
    for index, values in enumerate((("STT", "Nội dung", "Điểm"), ("1", "Báo cáo tiến độ", "8,5"), ("2", "Sản phẩm", "9,0"))):
        cells = table.add_row().cells
        for cell, value, width in zip(cells, values, widths):
            cell.width = width
            cell.text = value
            cell.paragraphs[0].runs[0].font.bold = index == 0
    for column, width in zip(table.columns, widths):
        column.width = width
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    table.rows[0]._tr.get_or_add_trPr().append(header)
    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.add_run("Trang ")
    add_field(footer, "PAGE")
    footer.add_run(" / ")
    add_field(footer, "NUMPAGES")
    if comment:
        document.add_comment(intro.runs, text="Nêu rõ phạm vi đề tài.", author="BoMesh", initials="BM")
    document.save(str(path))
    return path


def test_docx_scripts_on_a_vietnamese_report(tmp_path: Path) -> None:
    from docx import Document

    path = _vietnamese_report(tmp_path / "bao-cao.docx", comment=True)

    verified = _run("docx", "verify.py", str(path))
    assert verified.returncode == 0, verified.stderr
    assert verified.stdout.startswith("ok: bao-cao.docx: ")
    assert "4 headings, 1 tables" in verified.stdout
    inspected = _run("docx", "inspect_file.py", str(path))
    assert inspected.returncode == 0, inspected.stderr
    for expected in (
        "page 21.0×29.7 cm, margins T2.0 B2.0 L3.0 R2.0 cm",
        "footer 'Trang /' fields ['PAGE', 'NUMPAGES']",
        "list items 4",
        "  Heading 1: Chương 1. Tổng quan về đề tài",
        "    Heading 2: 1.1. Mục tiêu nghiên cứu",
        "table 1: 3×3, style Table Grid, header ['STT', 'Nội dung', 'Điểm'] (repeats on each page)",
        "comments 1",
        "warnings: none",
    ):
        assert expected in inspected.stdout, inspected.stdout

    reopened = Document(str(path))
    headings = [p.text for p in reopened.paragraphs if p.style.name.startswith("Heading")]
    assert headings == ["Chương 1. Tổng quan về đề tài", "1.1. Mục tiêu nghiên cứu", "Chương 2. Kết quả đạt được"]
    bullets = [p.text for p in reopened.paragraphs if p.style.name == "List Bullet"]
    assert bullets == ["Khảo sát nhu cầu người dùng.", "Thiết kế cơ sở dữ liệu."]
    assert reopened.tables[0].cell(1, 1).text == "Báo cáo tiến độ"
    assert round(reopened.sections[0].page_width.cm, 1) == 21.0   # A4, stored in twips
    # Diacritics survive the round trip as the same precomposed characters.
    assert "Đề tài xây dựng hệ thống quản lý điểm rèn luyện cho sinh viên." in [p.text for p in reopened.paragraphs]


def test_docx_inspect_warns_about_typed_structure(tmp_path: Path) -> None:
    from docx import Document

    document = Document()
    document.add_heading("Chương 1", level=1)
    document.add_heading("Chi tiết", level=3)
    document.add_paragraph("• Ý thứ nhất")
    document.add_paragraph("1. Bước đầu tiên")
    document.add_paragraph().add_run("Kết luận").bold = True
    path = tmp_path / "typed.docx"
    document.save(str(path))

    inspected = _run("docx", "inspect_file.py", str(path))

    assert inspected.returncode == 0, inspected.stderr
    assert "2 paragraphs start with a typed list marker, e.g. '• Ý thứ nhất'" in inspected.stdout
    assert "1 bold Normal paragraphs look like headings, e.g. 'Kết luận'" in inspected.stdout
    assert "heading level skipped: Heading 3 after Heading 1 at 'Chi tiết'" in inspected.stdout
    assert "footer none" in inspected.stdout


def test_docx_verify_fails_on_an_empty_or_broken_file(tmp_path: Path) -> None:
    from docx import Document

    empty = tmp_path / "empty.docx"
    Document().save(str(empty))
    failed = _run("docx", "verify.py", str(empty))
    assert failed.returncode == 1
    assert "no text and no tables" in failed.stderr

    broken = tmp_path / "broken.docx"
    broken.write_bytes(b"not a zip")
    failed = _run("docx", "verify.py", str(broken))
    assert failed.returncode == 1
    assert "python-docx cannot open" in failed.stderr
    assert len(failed.stderr.strip().splitlines()) == 1
    assert _run("docx", "verify.py", str(tmp_path / "missing.docx")).returncode == 2


def _sandbox_image() -> str | None:
    """The sandbox image name when Docker runs and the image exists locally, else ``None``."""

    try:
        import docker

        from config import SandboxConfig

        image = SandboxConfig().image
        client = docker.from_env()
        try:
            client.images.get(image)
        finally:
            client.close()
    except Exception:  # noqa: BLE001 - no daemon or no image: skip
        return None
    return image


@pytest.mark.skipif(_sandbox_image() is None, reason="Docker and the sandbox image are required")
def test_docx_render_in_the_sandbox_gives_one_png_per_page(tmp_path: Path) -> None:
    import io
    import tarfile

    import docker

    report = _vietnamese_report(tmp_path / "bao-cao.docx")
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w") as tar:
        skill = BUILTIN_SKILLS_DIR / "docx"
        for file in sorted(skill.rglob("*")):
            if file.is_file() and "__pycache__" not in file.parts:
                tar.add(str(file), arcname=f"skills/docx/{file.relative_to(skill)}")
        info = tar.gettarinfo(str(report), arcname="home/sandbox/inputs/bao-cao.docx")
        info.uid = info.gid = 1000
        with report.open("rb") as handle:
            tar.addfile(info, handle)
    client = docker.from_env()
    container = client.containers.run(
        _sandbox_image(),
        ["sleep", "300"],
        detach=True,
        network_mode="none",
        user="sandbox",
        cap_drop=["ALL"],
        security_opt=["no-new-privileges"],
        mem_limit="1g",
    )
    try:
        assert container.put_archive("/", archive.getvalue())

        def run(command: str) -> str:
            code, output = container.exec_run(["bash", "-c", command], user="sandbox", environment={"HOME": "/home/sandbox"})
            text = output.decode("utf-8")
            assert code == 0, text
            return text

        rendered = run("bash /skills/docx/scripts/render.sh ~/inputs/bao-cao.docx")
        pdf = "~/work/render/bao-cao/bao-cao.pdf"
        pages = int(next(line.split()[1] for line in run(f"pdfinfo {pdf}").splitlines() if line.startswith("Pages:")))
        pngs = [line for line in rendered.splitlines() if line.endswith(".png")]
        text = run(f"pdftotext {pdf} -")
        fonts = run(f"pdffonts {pdf}")
        sizes = run("stat -c %s " + " ".join(pngs))
    finally:
        container.remove(force=True)
        client.close()

    assert pages == 2
    assert pngs == [f"/home/sandbox/work/render/bao-cao/page-{page}.png" for page in range(1, pages + 1)]
    assert all(int(size) > 1_000 for size in sizes.split())
    for expected in ("Chương 1. Tổng quan về đề tài", "Khảo sát nhu cầu người dùng.", "Báo cáo tiến độ", "Trang 1 / 2", "Trang 2 / 2"):
        assert expected in text, text
    # Times New Roman is not in the sandbox: LibreOffice draws it with Noto Serif.
    assert "NotoSerif" in fonts


def test_pptx_scripts(tmp_path: Path) -> None:
    from PIL import Image
    from pptx import Presentation
    from pptx.util import Inches

    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "Revenue grew 12%"
    slide.placeholders[1].text = "South leads"
    path = tmp_path / "deck.pptx"
    deck.save(str(path))

    verified = _run("pptx", "verify.py", str(path))
    assert verified.returncode == 0, verified.stderr
    inspected = _run("pptx", "inspect_file.py", str(path))
    assert inspected.returncode == 0, inspected.stderr
    assert "title 'Revenue grew 12%'" in inspected.stdout

    picture = tmp_path / "pixel.png"
    Image.new("RGB", (10, 10)).save(picture)
    slide.shapes.add_picture(str(picture), deck.slide_width - Inches(1), Inches(1), width=Inches(3))
    deck.save(str(path))
    failed = _run("pptx", "verify.py", str(path))
    assert failed.returncode == 1
    assert "outside the slide" in failed.stderr


@pytest.mark.skipif(importlib.util.find_spec("pypdf") is None, reason="pypdf is not installed")
def test_pdf_scripts(tmp_path: Path) -> None:
    from pypdf import PdfWriter

    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    path = tmp_path / "blank.pdf"
    with path.open("wb") as handle:
        writer.write(handle)

    verified = _run("pdf", "verify.py", str(path))
    assert verified.returncode == 0, verified.stderr
    inspected = _run("pdf", "inspect_file.py", str(path))
    assert inspected.returncode == 0, inspected.stderr
    assert "1 page(s)" in inspected.stdout
    assert "scanned?" in inspected.stdout


def test_pdf_verify_fails_on_garbage(tmp_path: Path) -> None:
    path = tmp_path / "broken.pdf"
    path.write_bytes(b"%PDF-1.4 garbage")

    result = _run("pdf", "verify.py", str(path))

    assert result.returncode == 1
    assert len(result.stderr.strip().splitlines()) == 1


def test_profile_data_reports_types_and_issues(tmp_path: Path) -> None:
    path = tmp_path / "sales.csv"
    path.write_text("region,amount,day\nNam,\"1,200\",01/02/2026\nBắc,300,02/02/2026\nNam,\"1,200\",01/02/2026\n", encoding="utf-8")

    result = _run("data-analysis", "profile_data.py", str(path), "--rows", "2")

    assert result.returncode == 0, result.stderr
    assert "3 rows × 3 columns" in result.stdout
    assert "'amount' looks numeric but is text" in result.stdout
    assert "1 fully duplicated rows" in result.stdout
