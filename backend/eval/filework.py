"""File-work regression eval: aggregate a folder of course-plan PDFs into one workbook.

Runs one ConverseConversation turn against a live API (the real model from the
root ``.env``, the real Docker sandbox), records what the agent did from the
SSE stream, downloads the exported ``.xlsx`` and checks it. This script calls
only the BoMesh API, never a model.

    uv run python -m eval.filework --api-url http://127.0.0.1:8001 --workspace <id> \\
        --username <user> --source-folder workspaces/<w>/items/<collection>

Exit code 0 only when every check passes. The run is written to
``eval/runs/filework/<timestamp>.json`` (with the workbook beside it).
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import time
import uuid
import zipfile
from collections import Counter
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import urljoin

import httpx
from openpyxl import load_workbook
from openpyxl.utils.cell import (
    column_index_from_string,
    coordinate_from_string,
    get_column_letter,
)
from openpyxl.utils.exceptions import InvalidFileException
from openpyxl.worksheet.worksheet import Worksheet

DEFAULT_PROMPT = (
    "Gộp tất cả đề cương học phần (PDF) thành một file Excel: mỗi học phần một dòng, "
    "có mã, tên, số tín chỉ, mục tiêu và link tài liệu nguồn."
)
RUNS = Path(__file__).resolve().parent / "runs" / "filework"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

INTERNAL_ID = re.compile(
    r"ref_\d+|\[\[cite:|workspaces/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/items/"
)
URL = re.compile(r"https?://\S+")
#: A link to a source document (``~/sources.json`` gives ``<web base>/doc/<item id>``).
SOURCE_LINK = re.compile(r"/doc/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")
RENDER_COMMAND = re.compile(r"\bsoffice\b|\blibreoffice\b|render\.sh|\bpdftoppm\b")
SKILL_FILE = "/skills/xlsx/SKILL.md"
MIN_WIDTH, MAX_WIDTH, MIN_WRAP_WIDTH = 6.0, 90.0, 12.0


@dataclass(frozen=True, slots=True)
class Check:
    name: str
    passed: bool
    detail: str


# -- Workbook checks (pure) ---------------------------------------------------------


def check_workbook(data: bytes, expected_rows: int) -> list[Check]:
    """The exported workbook against the rows expected and the presentation rules."""

    try:
        book = load_workbook(io.BytesIO(data))
    except (zipfile.BadZipFile, InvalidFileException, KeyError, ValueError, TypeError, OSError) as exc:
        return [Check("workbook_opens", False, f"{type(exc).__name__}: {exc}")]
    sheets = [sheet for sheet in book.worksheets if isinstance(sheet, Worksheet)]
    if not sheets:
        return [Check("workbook_opens", False, "the workbook has no worksheet")]
    first = sheets[0]
    return [
        _rows_check(first, expected_rows),
        _internal_ids_check(sheets),
        _hyperlinks_check(sheets),
        _source_links_check(sheets, expected_rows),
        _widths_check(sheets),
        _frozen_check(first),
    ]


def _filled(value: Any) -> bool:
    return value is not None and not (isinstance(value, str) and not value.strip())


def _frozen_row(sheet: Worksheet) -> int | None:
    """The first scrolling row when rows are frozen, else None."""

    if not sheet.freeze_panes:
        return None
    _, row = coordinate_from_string(sheet.freeze_panes)
    return row if row >= 2 else None


def _header_row(sheet: Worksheet) -> int | None:
    """The row above the frozen pane, else the first non-empty row."""

    frozen = _frozen_row(sheet)
    if frozen is not None:
        return frozen - 1
    for index, row in enumerate(sheet.iter_rows(values_only=True), start=1):
        if any(_filled(value) for value in row):
            return index
    return None


def _rows_check(sheet: Worksheet, expected: int) -> Check:
    header = _header_row(sheet)
    if header is None:
        return Check("row_count", False, f"sheet {sheet.title!r} is empty; expected {expected} rows")
    rows = sum(
        1
        for row in sheet.iter_rows(min_row=header + 1, values_only=True)
        if any(_filled(value) for value in row)
    )
    return Check(
        "row_count",
        rows == expected,
        f"sheet {sheet.title!r}: {rows} data rows after header row {header}, expected {expected}",
    )


def _cells(sheets: list[Worksheet]) -> list[tuple[Worksheet, Any]]:
    return [(sheet, cell) for sheet in sheets for row in sheet.iter_rows() for cell in row]


def _internal_ids_check(sheets: list[Worksheet]) -> Check:
    found = []
    for sheet, cell in _cells(sheets):
        texts = [cell.value] if isinstance(cell.value, str) else []
        if cell.hyperlink is not None and cell.hyperlink.target:
            texts.append(cell.hyperlink.target)
        for text in texts:
            match = INTERNAL_ID.search(text)
            if match:
                found.append(f"{sheet.title}!{cell.coordinate}: {match.group(0)}")
    detail = "none" if not found else f"{len(found)} cells, e.g. " + "; ".join(found[:5])
    return Check("no_internal_ids", not found, detail)


def _hyperlinks_check(sheets: list[Worksheet]) -> Check:
    links, unlinked = 0, []
    for sheet, cell in _cells(sheets):
        linked = cell.hyperlink is not None and bool(cell.hyperlink.target)
        links += linked
        if isinstance(cell.value, str) and URL.fullmatch(cell.value.strip()) and not linked:
            unlinked.append(f"{sheet.title}!{cell.coordinate}")
    passed = links > 0 and not unlinked
    detail = f"{links} hyperlinks"
    if unlinked:
        detail += f"; {len(unlinked)} URL cells without a link, e.g. " + ", ".join(unlinked[:5])
    elif not links:
        detail += "; expected at least one"
    return Check("hyperlinks", passed, detail)


def _source_links_check(sheets: list[Worksheet], expected: int) -> Check:
    """Every source document is linked: the links come from ``~/sources.json``, not from guesses."""

    targets = {
        match.group(0)
        for _, cell in _cells(sheets)
        if cell.hyperlink is not None and cell.hyperlink.target
        and (match := SOURCE_LINK.search(cell.hyperlink.target))
    }
    return Check(
        "source_links",
        len(targets) >= expected,
        f"{len(targets)} distinct source-document links, expected at least {expected}",
    )


def _column_widths(sheet: Worksheet) -> dict[int, float]:
    """Set widths by column index; a ``<col min max>`` range covers every index in it."""

    widths: dict[int, float] = {}
    for key, dimension in sheet.column_dimensions.items():
        if not dimension.width:
            continue
        start = dimension.min or column_index_from_string(key)
        for index in range(start, (dimension.max or start) + 1):
            widths[index] = float(dimension.width)
    return widths


def _widths_check(sheets: list[Worksheet]) -> Check:
    problems = []
    for sheet in sheets:
        widths = _column_widths(sheet)
        used: set[int] = set()
        wrapped: set[int] = set()
        for row in sheet.iter_rows():
            for cell in row:
                if _filled(cell.value):
                    used.add(cell.column)
                    if cell.alignment is not None and cell.alignment.wrap_text:
                        wrapped.add(cell.column)
        for column in sorted(used):
            where = f"{sheet.title}!{get_column_letter(column)}"
            width = widths.get(column)
            if width is None:
                problems.append(f"{where} width not set")
            elif not MIN_WIDTH <= width <= MAX_WIDTH:
                problems.append(f"{where} width {width:g} outside {MIN_WIDTH:g}-{MAX_WIDTH:g}")
            elif column in wrapped and width < MIN_WRAP_WIDTH:
                problems.append(f"{where} wraps text at width {width:g} < {MIN_WRAP_WIDTH:g}")
    detail = "ok" if not problems else "; ".join(problems[:8]) + (" …" if len(problems) > 8 else "")
    return Check("column_widths", not problems, detail)


def _frozen_check(sheet: Worksheet) -> Check:
    frozen = _frozen_row(sheet)
    return Check(
        "header_frozen",
        frozen is not None,
        f"sheet {sheet.title!r} freeze_panes={sheet.freeze_panes!r}",
    )


# -- Stream trace -------------------------------------------------------------------


@dataclass(slots=True)
class ToolCall:
    call_id: str
    name: str
    arguments: dict[str, Any]
    raw_arguments: str
    output: str | None = None
    status: str | None = None


@dataclass(slots=True)
class Trace:
    calls: list[ToolCall] = field(default_factory=list)
    skills: list[str] = field(default_factory=list)
    artifacts: list[dict[str, Any]] = field(default_factory=list)
    limits: list[dict[str, Any]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    answer: str = ""
    terminal: str | None = None
    error: Any = None
    events: int = 0
    seconds: float = 0.0


def _message_text(item: dict[str, Any]) -> str:
    return "".join(
        str(part.get("text", ""))
        for part in item.get("content") or ()
        if isinstance(part, dict) and part.get("type") in ("output_text", "text")
    )


def _parse_arguments(raw: str) -> dict[str, Any]:
    try:
        value = json.loads(raw) if raw.strip() else {}
    except json.JSONDecodeError:
        return {}
    return value if isinstance(value, dict) else {}


class TraceBuilder:
    """Folds ConverseConversation SSE events into a :class:`Trace`."""

    def __init__(self) -> None:
        self.trace = Trace()
        self._calls: dict[str, ToolCall] = {}
        self._answer: str | None = None

    def feed(self, event: dict[str, Any]) -> None:
        trace = self.trace
        trace.events += 1
        kind = event.get("type")
        if kind == "response.output_item.done":
            self._item(event.get("item") or {})
        elif kind == "tool_completed":
            call = self._calls.get(str(event.get("call_id")))
            if call is not None:
                call.status = event.get("status")
        elif kind == "tool_progress":
            data = event.get("data") or {}
            if isinstance(data.get("skill"), str):
                trace.skills.append(data["skill"])
            if isinstance(data.get("artifact"), dict):
                trace.artifacts.append(data["artifact"])
        elif kind == "runtime_limit":
            trace.limits.append({"limit": event.get("limit"), "message": event.get("message")})
        elif kind in ("response.completed", "response.incomplete", "response.failed"):
            trace.terminal = kind
            if kind == "response.failed":
                trace.error = (event.get("response") or {}).get("error") or event.get("error")
        elif kind == "error":
            trace.error = event.get("error")

    def _item(self, item: dict[str, Any]) -> None:
        kind = item.get("type")
        if kind == "function_call":
            # Text before an action is a note, not the answer.
            if self._answer:
                self.trace.notes.append(self._answer)
            self._answer = None
            raw = str(item.get("arguments") or "")
            call = ToolCall(
                call_id=str(item.get("call_id")),
                name=str(item.get("name")),
                arguments=_parse_arguments(raw),
                raw_arguments=raw,
            )
            self._calls[call.call_id] = call
            self.trace.calls.append(call)
        elif kind == "function_call_output":
            done = self._calls.get(str(item.get("call_id")))
            if done is not None:
                done.output = str(item.get("output") or "")
        elif kind == "message" and item.get("role", "assistant") == "assistant":
            text = _message_text(item)
            if not text.strip():
                return
            if item.get("phase") == "commentary":
                self.trace.notes.append(text)
                return
            if self._answer:
                self.trace.notes.append(self._answer)
            self._answer = text

    def finish(self) -> Trace:
        self.trace.answer = self._answer or ""
        return self.trace


def parse_sse(lines: Iterable[str]) -> Iterator[dict[str, Any]]:
    """Yield each SSE frame's JSON ``data`` (with its ``type`` from ``event:`` when absent)."""

    name: str | None = None
    data: list[str] = []
    for line in lines:
        if line == "":
            if data:
                payload = json.loads("\n".join(data))
                if isinstance(payload, dict):
                    if name and "type" not in payload:
                        payload["type"] = name
                    yield payload
            name, data = None, []
        elif line.startswith(":"):
            continue
        elif line.startswith("event:"):
            name = line[6:].strip()
        elif line.startswith("data:"):
            data.append(line[5:].removeprefix(" "))


# -- Trace checks -------------------------------------------------------------------


def _commands(call: ToolCall) -> list[str]:
    commands = call.arguments.get("commands")
    return [str(command) for command in commands] if isinstance(commands, list) else []


def _resource(call: ToolCall) -> str:
    return str(call.arguments.get("resource_id") or "")


def _is_xlsx(artifact: dict[str, Any]) -> bool:
    return str(artifact.get("file_name", "")).lower().endswith(".xlsx") or artifact.get("mime_type") == XLSX_MIME


def _is_rendered_view(resource: str) -> bool:
    path = PurePosixPath(resource)
    suffix = path.suffix.lower()
    if suffix == ".png":
        return any("render" in part.lower() for part in path.parent.parts)
    return suffix == ".pdf" and "inputs" not in path.parts


def check_trace(trace: Trace) -> list[Check]:
    """What the turn must have done: read the xlsx skill, look at the rendered output, export a workbook."""

    skill_reads = [
        f"#{index} {call.name}"
        for index, call in enumerate(trace.calls, start=1)
        if (call.name == "read_resource" and _resource(call).endswith(SKILL_FILE.lstrip("/")))
        or (call.name == "run_shell" and any(SKILL_FILE in command for command in _commands(call)))
    ]
    skill_read = "xlsx" in trace.skills or bool(skill_reads)
    skill_detail = f"skill progress {sorted(set(trace.skills)) or 'none'}; reads {skill_reads or 'none'}"

    rendered_at = next(
        (
            index
            for index, call in enumerate(trace.calls, start=1)
            if call.name == "run_shell" and any(RENDER_COMMAND.search(command) for command in _commands(call))
        ),
        None,
    )
    views = [
        f"#{index} {_resource(call)}"
        for index, call in enumerate(trace.calls, start=1)
        if rendered_at is not None
        and index > rendered_at
        and call.name == "read_resource"
        and _is_rendered_view(_resource(call))
    ]
    view_detail = (
        "no render command" if rendered_at is None else f"render at #{rendered_at}; views {views or 'none'}"
    )

    exported = [artifact for artifact in trace.artifacts if _is_xlsx(artifact)]
    export_detail = ", ".join(
        f"{artifact.get('file_name')} r{artifact.get('revision')}" for artifact in exported
    ) or f"none (artifacts: {[artifact.get('file_name') for artifact in trace.artifacts]})"

    return [
        Check("skill_read", skill_read, skill_detail),
        Check("rendered_and_viewed", bool(views), view_detail),
        Check("xlsx_exported", bool(exported), export_detail),
    ]


# -- API ----------------------------------------------------------------------------


def _ok(response: httpx.Response) -> dict[str, Any]:
    if response.is_error:
        raise SystemExit(
            f"{response.request.method} {response.request.url}: {response.status_code} {response.text[:500]}"
        )
    body: dict[str, Any] = response.json()
    return body


def _sign_in(api: httpx.Client, username: str, password: str) -> None:
    key = "email" if "@" in username else "username"
    session = _ok(api.post("/sessions", json={"credential": {"password": {key: username, "password": password}}}))
    api.headers["Authorization"] = f"Bearer {session['accessToken']}"


def _workspace(api: httpx.Client, workspace: str) -> str:
    if workspace.startswith("workspaces/"):
        return workspace
    page = _ok(api.get("/workspaces", params={"pageSize": 100}))
    for entry in page.get("workspaces", []):
        if workspace in (entry.get("code"), entry["name"], entry["name"].split("/")[-1]):
            return str(entry["name"])
    raise SystemExit(f"workspace {workspace} is not one of the caller's")


def _list_items(api: httpx.Client, workspace: str, filter_: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    token = ""
    while True:
        params: dict[str, Any] = {"pageSize": 100, "filter": filter_}
        if token:
            params["pageToken"] = token
        page = _ok(api.get(f"/{workspace}/items", params=params))
        items += page.get("items", [])
        token = page.get("nextPageToken") or ""
        if not token:
            return items


def _source_folder(api: httpx.Client, workspace: str, folder: str) -> str:
    """An item name as given, else the one collection with that display name."""

    if folder.startswith("workspaces/"):
        return folder
    quoted = json.dumps(folder, ensure_ascii=False)
    matches = _list_items(api, workspace, f"itemKind = COLLECTION AND displayName = {quoted}")
    if len(matches) != 1:
        raise SystemExit(f"--source-folder {folder!r} matches {len(matches)} collections; pass its item name")
    return str(matches[0]["name"])


def count_published_pdfs(api: httpx.Client, workspace: str, folder: str) -> int:
    parent = json.dumps(folder)
    return len(
        _list_items(
            api,
            workspace,
            f"parentItem = {parent} AND itemKind = DOCUMENT AND document.mimeType = \"application/pdf\""
            " AND document.publicationState = PUBLISHED",
        )
    )


def converse(
    api: httpx.Client, conversation: str, prompt: str, timeout: float, *, attachments: Sequence[str] = ()
) -> Trace:
    builder = TraceBuilder()
    started = time.monotonic()
    body: dict[str, Any] = {"message": prompt, "clientMessageId": str(uuid.uuid4())}
    if attachments:
        body["attachments"] = list(attachments)
    stream_timeout = httpx.Timeout(connect=30, read=120, write=30, pool=30)
    try:
        with api.stream("POST", f"/{conversation}:converse", json=body, timeout=stream_timeout) as response:
            if response.is_error:
                response.read()
                _ok(response)
            for event in parse_sse(response.iter_lines()):
                builder.feed(event)
                if event.get("type") == "response.output_item.done":
                    item = event.get("item") or {}
                    if item.get("type") == "function_call":
                        print(f"  … {item.get('name')}", file=sys.stderr, flush=True)
                if builder.trace.terminal or time.monotonic() - started > timeout:
                    break
    except httpx.HTTPError as exc:
        builder.trace.error = f"stream: {type(exc).__name__}: {exc}"
    trace = builder.finish()
    trace.seconds = round(time.monotonic() - started, 1)
    if trace.terminal is None and trace.error is None:
        trace.error = f"no terminal event within {timeout:.0f}s"
    return trace


def download_artifact(api: httpx.Client, workspace: str, artifact_id: str) -> tuple[bytes, dict[str, Any]]:
    """The newest revision's bytes from its snapshot ``contentUri``."""

    revisions = _ok(api.get(f"/{workspace}/artifacts/{artifact_id}/revisions", params={"pageSize": 1}))
    newest = (revisions.get("revisions") or [None])[0]
    uri = ((newest or {}).get("snapshot") or {}).get("contentUri")
    if not uri:
        raise SystemExit(f"artifact {artifact_id}: newest revision has no contentUri: {newest}")
    url = urljoin(str(api.base_url), uri)
    same_origin = httpx.URL(url).netloc == api.base_url.netloc
    response = api.get(url) if same_origin else httpx.get(url, timeout=120, follow_redirects=True)
    if response.is_error:
        raise SystemExit(f"download {newest['name']}: {response.status_code} {response.text[:300]}")
    return response.content, newest


# -- Report -------------------------------------------------------------------------


def _call_summary(call: ToolCall) -> str:
    if call.name == "run_shell":
        commands = _commands(call)
        text = " ⏎ ".join(command.replace("\n", " ⏎ ") for command in commands)
        try:
            results = json.loads(call.output or "")["results"]
            exits = ",".join(str(result.get("exit_code")) for result in results)
        except (ValueError, KeyError, TypeError, AttributeError):
            exits = "?" if call.output is None else "error"
        return f"[{exits}] {text[:110]}"
    if call.name in ("read_resource", "inspect_resource", "materialize_sandbox_resource"):
        return _resource(call)
    if call.name == "export_sandbox_file":
        return str(call.arguments.get("file_name", ""))
    return call.raw_arguments[:110]


def print_report(run: dict[str, Any], trace: Trace, checks: list[Check]) -> None:
    print(f"\nconversation {run['conversation']}  ({trace.seconds}s, {trace.terminal or 'no terminal event'})")
    if trace.error:
        print(f"error: {trace.error}")
    counts = Counter(call.name for call in trace.calls)
    print(f"tool calls {len(trace.calls)}: " + ", ".join(f"{name}×{count}" for name, count in counts.most_common()))
    for index, call in enumerate(trace.calls, start=1):
        status = call.status or ("no output" if call.output is None else "")
        print(f"  #{index:<3} {call.name:<28} {status:<9} {_call_summary(call)}")
    print(f"skills read: {sorted(set(trace.skills)) or 'none'}")
    print("limits hit: " + (", ".join(str(limit["limit"]) for limit in trace.limits) or "none"))
    print(f"answer: {trace.answer.strip()[:300] or '(none)'}")
    print(f"\nexpected rows: {run['expected_rows']}")
    for check in checks:
        print(f"  {'PASS' if check.passed else 'FAIL'}  {check.name:<20} {check.detail}")
    passed = sum(check.passed for check in checks)
    print(f"{passed}/{len(checks)} checks passed → {run['path']}")


# -- CLI ----------------------------------------------------------------------------


def _arguments(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m eval.filework", description="File-work regression eval (course-plan PDFs → one xlsx)."
    )
    parser.add_argument("--api-url", required=True)
    parser.add_argument("--workspace", required=True, help="workspace id, code or name")
    parser.add_argument("--username", required=True, help="username, or an email")
    parser.add_argument("--password-env", default="BOMESH_EVAL_PASSWORD")
    parser.add_argument("--prompt", default=DEFAULT_PROMPT)
    expected = parser.add_mutually_exclusive_group(required=True)
    expected.add_argument("--expected-rows", type=int)
    expected.add_argument(
        "--source-folder", help="collection item name (or its display name): expected rows = its published PDFs"
    )
    parser.add_argument("--timeout", type=float, default=900, help="seconds for the whole turn (default 900)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _arguments(argv)
    password = os.environ.get(args.password_env)
    if not password:
        raise SystemExit(f"set the password in ${args.password_env}")
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    RUNS.mkdir(parents=True, exist_ok=True)
    path = RUNS / f"{stamp}.json"
    with httpx.Client(base_url=args.api_url.rstrip("/") + "/api/v1", timeout=60, trust_env=False) as api:
        _sign_in(api, args.username, password)
        workspace = _workspace(api, args.workspace)
        folder = _source_folder(api, workspace, args.source_folder) if args.source_folder else None
        expected_rows = count_published_pdfs(api, workspace, folder) if folder else int(args.expected_rows)
        conversation = _ok(
            api.post(f"/{workspace}/conversations", json={"displayName": f"Eval filework {stamp}"})
        )["name"]
        print(f"{conversation}: expecting {expected_rows} rows; streaming the turn…", file=sys.stderr)
        trace = converse(api, conversation, args.prompt, args.timeout)
        checks = check_trace(trace)
        exported = [artifact for artifact in trace.artifacts if _is_xlsx(artifact)]
        artifact: dict[str, Any] | None = None
        if exported:
            data, revision = download_artifact(api, workspace, str(exported[-1]["id"]))
            path.with_suffix(".xlsx").write_bytes(data)
            artifact = {**exported[-1], "revision_name": revision.get("name"), "bytes": len(data)}
            checks += check_workbook(data, expected_rows)
        else:
            checks.append(Check("workbook_opens", False, "no xlsx artifact was exported"))
    run = {
        "started": stamp,
        "api_url": args.api_url,
        "workspace": workspace,
        "conversation": conversation,
        "prompt": args.prompt,
        "source_folder": folder,
        "expected_rows": expected_rows,
        "artifact": artifact,
        "passed": all(check.passed for check in checks),
        "checks": [asdict(check) for check in checks],
        "trace": asdict(trace),
        "path": str(path),
    }
    path.write_text(json.dumps(run, ensure_ascii=False, indent=2), encoding="utf-8")
    print_report(run, trace, checks)
    return 0 if run["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
