"""Skill trigger eval: does the agent read the right skill, and only then?

Runs each case of ``eval/skill_triggers.json`` through BoMesh's own agent: one
new Ask-mode conversation per run, one ConverseConversation turn against a live
API (the real model from the root ``.env``, the real Docker sandbox), and reads
from the SSE stream whether the skill was read (the ``tool_progress``
``{"skill": name}`` a read of ``/skills/<name>/SKILL.md`` reports). A
``trigger`` case passes a run when its skill was read, a ``no_trigger`` case
when it was not. This script calls only the BoMesh API, never a model; it is
not part of CI.

    uv run python -m eval.skills --api-url http://127.0.0.1:8010 --workspace <id> \\
        --username <user> [--skill quiz-writing] [--case <id>] [--runs 3]

Cases (``skill_triggers.json``)::

    {"runs": 3, "cases": [{"id": "kebab-id", "skill": "quiz-writing",
      "expect": "trigger" | "no_trigger", "prompt": "…",
      "attachments": ["<item name, or display name of a DOCUMENT item>"]}]}

Exit code 0 only when every run of every case passes. The run is written to
``eval/runs/skills/<timestamp>.json``.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from eval.filework import Trace, _list_items, _ok, _sign_in, _workspace, converse

CASES = Path(__file__).resolve().parent / "skill_triggers.json"
RUNS = Path(__file__).resolve().parent / "runs" / "skills"
EXPECTATIONS = ("trigger", "no_trigger")


@dataclass(frozen=True, slots=True)
class Case:
    id: str
    skill: str
    expect: str
    prompt: str
    attachments: tuple[str, ...] = ()


@dataclass(slots=True)
class Run:
    case: str
    number: int
    passed: bool
    skills: list[str]
    tools: list[str]
    seconds: float
    terminal: str | None
    error: Any
    conversation: str
    answer: str


def load_cases(path: Path = CASES) -> tuple[int, list[Case]]:
    """The default number of runs and the cases of ``path``, validated."""

    data = json.loads(path.read_text(encoding="utf-8"))
    runs = data.get("runs", 3)
    if not isinstance(runs, int) or runs < 1:
        raise SystemExit(f"{path}: 'runs' must be a positive integer")
    cases: list[Case] = []
    for entry in data.get("cases", []):
        case = Case(
            id=str(entry["id"]),
            skill=str(entry["skill"]),
            expect=str(entry["expect"]),
            prompt=str(entry["prompt"]),
            attachments=tuple(str(name) for name in entry.get("attachments", ())),
        )
        if case.expect not in EXPECTATIONS:
            raise SystemExit(f"{path}: case {case.id}: 'expect' is one of {', '.join(EXPECTATIONS)}")
        cases.append(case)
    ids = Counter(case.id for case in cases)
    if duplicated := [case_id for case_id, count in ids.items() if count > 1]:
        raise SystemExit(f"{path}: duplicate case ids {', '.join(duplicated)}")
    return runs, cases


def _nfc(value: str) -> str:
    return unicodedata.normalize("NFC", value).strip()


def resolve_attachments(api: httpx.Client, workspace: str, names: set[str]) -> dict[str, str]:
    """Item names of the attachments: an item name (``workspaces/…/items/…``) as given,
    else the DOCUMENT with that display name, tried in NFC and NFD (many items are
    stored NFD) and compared in NFC."""

    found: dict[str, str] = {name: name for name in names if name.startswith("workspaces/")}
    for name in sorted(names - set(found)):
        for form in dict.fromkeys((_nfc(name), unicodedata.normalize("NFD", _nfc(name)))):
            quoted = json.dumps(form, ensure_ascii=False)
            matches = _list_items(api, workspace, f"itemKind = DOCUMENT AND displayName = {quoted}")
            match = next((item for item in matches if _nfc(str(item.get("displayName", ""))) == _nfc(name)), None)
            if match is not None:
                found[name] = str(match["name"])
                break
    if missing := sorted(names - set(found)):
        raise SystemExit(f"attachments not found in {workspace}: {', '.join(missing)}")
    return found


def run_case(
    api_url: str, username: str, password: str, workspace: str, case: Case, number: int,
    attachments: dict[str, str], timeout: float,
) -> Run:
    """One new Ask conversation, one turn; whether the case's expectation held."""

    with httpx.Client(base_url=api_url.rstrip("/") + "/api/v1", timeout=60, trust_env=False) as api:
        _sign_in(api, username, password)
        conversation = _ok(
            api.post(
                f"/{workspace}/conversations",
                json={"displayName": f"Eval skills {case.id} #{number}", "mode": "ask"},
            )
        )["name"]
        trace: Trace = converse(
            api,
            conversation,
            case.prompt,
            timeout,
            attachments=[attachments[name] for name in case.attachments],
        )
    read = case.skill in trace.skills
    return Run(
        case=case.id,
        number=number,
        passed=read if case.expect == "trigger" else not read,
        skills=sorted(set(trace.skills)),
        tools=[call.name for call in trace.calls],
        seconds=trace.seconds,
        terminal=trace.terminal,
        error=trace.error,
        conversation=conversation,
        answer=trace.answer.strip()[:300],
    )


def summarize(cases: list[Case], runs: list[Run]) -> dict[str, Any]:
    """Per case passes of runs; per skill the trigger rate (trigger cases read) and the
    near-miss rate (no_trigger cases left alone)."""

    by_case = {case.id: [run for run in runs if run.case == case.id] for case in cases}
    per_case = {
        case.id: {
            "skill": case.skill,
            "expect": case.expect,
            "passed": sum(run.passed for run in by_case[case.id]),
            "runs": len(by_case[case.id]),
        }
        for case in cases
    }
    per_skill: dict[str, dict[str, Any]] = {}
    for skill in dict.fromkeys(case.skill for case in cases):
        for expect in EXPECTATIONS:
            done = [run for case in cases if case.skill == skill and case.expect == expect for run in by_case[case.id]]
            if done:
                per_skill.setdefault(skill, {})[expect] = {
                    "passed": sum(run.passed for run in done),
                    "runs": len(done),
                    "rate": round(sum(run.passed for run in done) / len(done), 3),
                }
    return {"cases": per_case, "skills": per_skill}


def print_report(cases: list[Case], runs: list[Run], summary: dict[str, Any], path: Path) -> None:
    for case in cases:
        line = summary["cases"][case.id]
        print(f"{line['passed']}/{line['runs']}  {case.expect:<10} {case.skill:<15} {case.id}")
        for run in (run for run in runs if run.case == case.id):
            status = "PASS" if run.passed else "FAIL"
            problem = f" error={run.error}" if run.error else ""
            print(
                f"    #{run.number} {status} skills={run.skills or '-'} tools={','.join(run.tools) or '-'} "
                f"{run.seconds}s{problem}"
            )
    for skill, rates in summary["skills"].items():
        parts = [f"{expect} {value['passed']}/{value['runs']} ({value['rate']:.0%})" for expect, value in rates.items()]
        print(f"{skill}: " + ", ".join(parts))
    print(f"→ {path}")


def _arguments(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m eval.skills", description="Skill trigger eval through the agent.")
    parser.add_argument("--api-url", required=True)
    parser.add_argument("--workspace", required=True, help="workspace id, code or name")
    parser.add_argument("--username", required=True, help="username, or an email")
    parser.add_argument("--password-env", default="BOMESH_EVAL_PASSWORD")
    parser.add_argument("--cases", type=Path, default=CASES)
    parser.add_argument("--skill", action="append", help="only the cases of this skill (repeatable)")
    parser.add_argument("--case", action="append", help="only this case id (repeatable)")
    parser.add_argument("--runs", type=int, help="runs per case (default: the file's 'runs')")
    parser.add_argument("--concurrency", type=int, default=3, help="turns run at once (default 3)")
    parser.add_argument("--timeout", type=float, default=600, help="seconds per turn (default 600)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _arguments(argv)
    password = os.environ.get(args.password_env)
    if not password:
        raise SystemExit(f"set the password in ${args.password_env}")
    default_runs, cases = load_cases(args.cases)
    cases = [
        case
        for case in cases
        if (not args.skill or case.skill in args.skill) and (not args.case or case.id in args.case)
    ]
    if not cases:
        raise SystemExit("no case matches --skill/--case")
    runs_per_case = args.runs or default_runs
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    with httpx.Client(base_url=args.api_url.rstrip("/") + "/api/v1", timeout=60, trust_env=False) as api:
        _sign_in(api, args.username, password)
        workspace = _workspace(api, args.workspace)
        attachments = resolve_attachments(api, workspace, {name for case in cases for name in case.attachments})
    jobs = [(case, number) for case in cases for number in range(1, runs_per_case + 1)]
    print(f"{len(cases)} cases × {runs_per_case} runs in {workspace}…", file=sys.stderr)
    with ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        runs = list(
            pool.map(
                lambda job: run_case(
                    args.api_url, args.username, password, workspace, job[0], job[1], attachments, args.timeout
                ),
                jobs,
            )
        )
    summary = summarize(cases, runs)
    RUNS.mkdir(parents=True, exist_ok=True)
    path = RUNS / f"{stamp}.json"
    record = {
        "started": stamp,
        "api_url": args.api_url,
        "workspace": workspace,
        "cases": [asdict(case) for case in cases],
        "runs": [asdict(run) for run in runs],
        "summary": summary,
    }
    path.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    print_report(cases, runs, summary, path)
    return 0 if all(run.passed for run in runs) else 1


if __name__ == "__main__":
    raise SystemExit(main())
