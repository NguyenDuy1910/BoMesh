"""The skill trigger eval's cases and summary, without a model or an API (the eval itself is opt-in)."""

from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))

from bomesh.agent.skills import BUILTIN_SKILLS_DIR, FilesystemSkillSource
from eval.skills import Case, Run, load_cases, summarize


def test_every_case_names_a_builtin_skill_and_each_skill_has_three_of_each_kind() -> None:
    runs, cases = load_cases()

    assert runs == 3
    builtin = {meta.name for meta in FilesystemSkillSource(BUILTIN_SKILLS_DIR).list(strict=True)}
    assert {case.skill for case in cases} <= builtin
    counts = Counter((case.skill, case.expect) for case in cases)
    for skill in {case.skill for case in cases}:
        assert counts[(skill, "trigger")] >= 3, skill
        assert counts[(skill, "no_trigger")] >= 3, skill
    assert all(case.prompt.strip() for case in cases)


def _run(case: str, number: int, passed: bool) -> Run:
    return Run(case, number, passed, [], [], 1.0, "response.completed", None, "c", "")


def test_the_summary_counts_passes_per_case_and_rates_per_skill() -> None:
    cases = [
        Case("hit", "quiz-writing", "trigger", "Quiz as a Word file."),
        Case("miss", "quiz-writing", "no_trigger", "Explain 3NF."),
    ]
    runs = [_run("hit", 1, True), _run("hit", 2, False), _run("miss", 1, True), _run("miss", 2, True)]

    summary = summarize(cases, runs)

    assert summary["cases"]["hit"] == {"skill": "quiz-writing", "expect": "trigger", "passed": 1, "runs": 2}
    assert summary["skills"]["quiz-writing"] == {
        "trigger": {"passed": 1, "runs": 2, "rate": 0.5},
        "no_trigger": {"passed": 2, "runs": 2, "rate": 1.0},
    }
