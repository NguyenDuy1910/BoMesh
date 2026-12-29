"""The artifact templates the skills ship: one per report type, one per quiz start."""

from __future__ import annotations

from pathlib import Path

import pytest

from bomesh.agent.skills import BUILTIN_SKILLS_DIR
from bomesh.services.artifacts.report_plan import read_profiles
from bomesh.services.artifacts.templates import TONES, read_templates

REPORT = BUILTIN_SKILLS_DIR / "student-report"
QUIZ = BUILTIN_SKILLS_DIR / "quiz-writing"
QUIZ_TEMPLATE = (
    "---\nkey: {key}\ntitle: {{vi: Tên, en: Title}}\ndescription: {{vi: Mô tả, en: Description}}\n"
    "instructions: |\n  Questions: 5\n  Difficulty: easy\noptions: {{questions: '5', difficulty: easy}}\n"
    "examples: [{{vi: Đề, en: Topic}}]\n---\n\nText.\n"
)


def _builtin(name: str) -> Path:
    return BUILTIN_SKILLS_DIR / name


def _skills(tmp_path: Path, quiz_files: dict[str, str]) -> dict[str, Path]:
    """The real student-report skill beside a quiz-writing skill made of ``quiz_files``."""
    quiz = tmp_path / "quiz-writing"
    folder = quiz / "assets" / "templates"
    folder.mkdir(parents=True)
    for name, text in quiz_files.items():
        (folder / name).write_text(text, encoding="utf-8")
    return {"student-report": REPORT, "quiz-writing": quiz}


def test_the_built_in_skills_ship_a_template_per_report_type_and_per_quiz_start() -> None:
    templates = read_templates(_builtin)

    assert [template.id for template in templates] == [
        "draft-course",
        "draft-project",
        "draft-thesis",
        "draft-internship",
        "quiz-exam",
        "quiz-quick",
        "quiz-deep",
    ]
    for template in templates:
        assert template.title["vi"] and template.title["en"], template.id
        assert template.description["vi"] and template.description["en"], template.id
        assert len(template.examples) == 3, template.id
        assert all(example["vi"] and example["en"] for example in template.examples), template.id
        assert template.icon and template.tone in TONES, template.id
    by_id = {template.id: template for template in templates}
    thesis = by_id["draft-thesis"]
    assert thesis.kind == "DRAFT" and thesis.key == "thesis"
    assert thesis.instructions == "Report: thesis"
    assert thesis.outline is not None and thesis.outline.chapters == (4, 6) and thesis.options is None
    assert (thesis.icon, thesis.tone) == ("graduation-cap", "purple")
    assert "declaration" in thesis.outline.front and "title" in thesis.outline.cover
    exam = by_id["quiz-exam"]
    assert exam.kind == "QUIZ" and exam.outline is None
    assert exam.instructions == "Questions: 15\nDifficulty: balanced"
    assert exam.options == {"questions": "15", "difficulty": "balanced", "minutes": "30"}
    assert (exam.icon, exam.tone) == ("clock", "red")
    assert by_id["quiz-quick"].instructions == "Questions: 5\nDifficulty: easy"
    assert by_id["quiz-quick"].options == {"questions": "5", "difficulty": "easy"}
    assert by_id["quiz-deep"].instructions == "Questions: 10\nDifficulty: hard"
    assert by_id["quiz-deep"].options == {"questions": "10", "difficulty": "hard"}


@pytest.mark.parametrize(
    ("files", "reason"),
    [
        ({}, "no template"),
        ({"exam.md": "# Exam\n\nNo header.\n"}, "no template header"),
        ({"exam.md": QUIZ_TEMPLATE.format(key="quick")}, "declares the key"),
        ({"exam.md": QUIZ_TEMPLATE.format(key="exam").replace("description: {vi: Mô tả, en: Description}\n", "")}, "(?s)not a valid quiz template.*description"),
        ({"exam.md": QUIZ_TEMPLATE.format(key="exam").replace("examples: [{vi: Đề, en: Topic}]\n", "")}, "(?s)not a valid quiz template.*examples"),
        ({"exam.md": QUIZ_TEMPLATE.format(key="exam").replace("---\n\nText", "minutes: 30\n---\n\nText")}, "minutes"),
        ({"exam.md": QUIZ_TEMPLATE.format(key="exam").replace("key: exam\n", "key: exam\ntone: navy\n")}, "(?s)not a valid quiz template.*tone.*'blue', 'orange', 'green', 'purple', 'red', 'pink', 'teal' or 'amber'"),
        ({"exam.md": QUIZ_TEMPLATE.format(key="exam").replace("key: exam\n", "key: exam\nicon: Clock Icon\n")}, "(?s)not a valid quiz template.*icon"),
    ],
)
def test_a_quiz_template_file_that_is_not_valid_is_an_error(tmp_path: Path, files: dict[str, str], reason: str) -> None:
    roots = _skills(tmp_path, files)

    with pytest.raises(ValueError, match=reason):
        read_templates(roots.__getitem__)


def test_a_missing_skill_is_an_error(tmp_path: Path) -> None:
    roots = _skills(tmp_path, {"exam.md": QUIZ_TEMPLATE.format(key="exam")})

    def skill_root(name: str) -> Path:
        if name not in roots:
            raise RuntimeError(f"the built-in {name} skill is missing")
        return roots[name]

    assert [template.id for template in read_templates(skill_root)][-1] == "quiz-exam"
    del roots["quiz-writing"]
    with pytest.raises(RuntimeError, match="quiz-writing skill is missing"):
        read_templates(skill_root)


def test_a_template_without_a_look_has_none_and_one_with_a_look_keeps_it(tmp_path: Path) -> None:
    roots = _skills(
        tmp_path,
        {
            "plain.md": QUIZ_TEMPLATE.format(key="plain"),
            "dressed.md": QUIZ_TEMPLATE.format(key="dressed").replace("key: dressed\n", "key: dressed\nicon: target\ntone: pink\n"),
        },
    )

    by_key = {template.key: template for template in read_templates(roots.__getitem__)}

    assert (by_key["plain"].icon, by_key["plain"].tone) == (None, None)
    assert (by_key["dressed"].icon, by_key["dressed"].tone) == ("target", "pink")


def test_unordered_templates_follow_the_ordered_ones_by_key(tmp_path: Path) -> None:
    roots = _skills(
        tmp_path,
        {
            "beta.md": QUIZ_TEMPLATE.format(key="beta"),
            "alpha.md": QUIZ_TEMPLATE.format(key="alpha"),
            "last.md": QUIZ_TEMPLATE.format(key="last").replace("key: last\n", "key: last\norder: 9\n"),
            "first.md": QUIZ_TEMPLATE.format(key="first").replace("key: first\n", "key: first\norder: 1\n"),
        },
    )

    quizzes = [template.key for template in read_templates(roots.__getitem__) if template.kind == "QUIZ"]

    assert quizzes == ["first", "last", "alpha", "beta"]


@pytest.mark.parametrize(
    ("assist", "reason"),
    [
        ("{scope: PAGE, label: {vi: A, en: A}, instruction: {vi: B, en: B}}", "scope"),
        ("{scope: SECTION, label: {vi: A}, instruction: {vi: B, en: B}}", "needs a text in vi and en"),
        ("{scope: SECTION, label: {vi: A, en: A}}", "instruction"),
        ("{scope: SECTION, label: {vi: A, en: A}, instruction: {vi: B, en: B}, icon: zap}", "icon"),
    ],
)
def test_a_quick_request_that_is_not_valid_is_an_error(tmp_path: Path, assist: str, reason: str) -> None:
    profile = (REPORT / "references" / "types" / "course.md").read_text(encoding="utf-8")
    header, _, rest = profile.partition("assists:\n")
    (tmp_path / "course.md").write_text(
        f"{header}assists: [{assist}]\n---\n{rest.partition(chr(10) + '---' + chr(10))[2]}", encoding="utf-8"
    )

    with pytest.raises(ValueError, match=f"(?s)course.md is not a valid profile.*{reason}"):
        read_profiles(tmp_path)
