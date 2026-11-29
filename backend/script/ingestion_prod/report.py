"""``status`` and ``report``: the ledger and the database's view of the cohort runs.

``status`` prints; ``report`` also writes ``reports/<timestamp>.md``. Runs do not
record model tokens or calls; the report gives what they do record: task
outcomes and error classes (archive members included), chunks, time per
phase, and throughput. In the records layout it starts with one line per
source: records discovered, with full text, metadata only, files downloaded,
documents imported, duplicates and skipped, failures by reason (crawl, import,
processing), categories and their parent relations, metadata completeness and
classification coverage.
"""

from __future__ import annotations

import re
import statistics
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import IngestionRunItem, Item, ItemConcept, ItemUpload
from bomesh.runtime import AppRuntime
from script.ingestion_prod.console import duration
from script.ingestion_prod.crawl.store import iter_categories, iter_jsonl
from script.ingestion_prod.ledger import IN_WORKSPACE, Ledger
from script.ingestion_prod.profile import Profile

_LIMIT_DETAIL = re.compile(r" \(\d+ (?:MiB|pages)\)$")
_CHUNK = 1000


def reason_group(reason: str | None) -> str:
    """An exclusion reason without its per-file number (``over the upload limit``)."""
    return _LIMIT_DETAIL.sub("", reason or "")


@dataclass
class SourceLine:
    """One record source of the records layout, end to end."""

    source: str
    discovered: int = 0
    fulltext: int = 0
    metadata_only: int = 0
    downloaded: int = 0
    imported: int = 0
    duplicate: int = 0
    excluded: int = 0
    skipped: int = 0
    #: ``stage: reason`` → count: crawl failures (``failed/<source>.jsonl``), then
    #: ``import: …`` and ``processing: <errorClass>``.
    failures: Counter[str] = field(default_factory=Counter)
    categories: int = 0
    relations: int = 0
    completeness: float = 0.0
    processed: int = 0
    classified: int = 0
    #: Item ids of the source's documents (classification coverage).
    item_ids: list[str] = field(default_factory=list)


@dataclass
class Summary:
    profile: str
    workspace: str
    created: datetime
    files: list[tuple[str, int]]
    exclusions: list[tuple[str, int]]
    states: list[tuple[str, int]]
    errors: list[tuple[str, int]]
    formats: dict[str, Counter[str]]
    folders: dict[str, Counter[str]]
    published: int
    runs: list[tuple[int, str, int, str]]
    tasks: Counter[str] = field(default_factory=Counter)
    task_errors: Counter[str] = field(default_factory=Counter)
    members: Counter[str] = field(default_factory=Counter)
    chunks: int = 0
    task_seconds: list[float] = field(default_factory=list)
    span_seconds: float | None = None
    phase_seconds: Counter[str] = field(default_factory=Counter)
    unpublished_ready: int = 0
    sources: list[SourceLine] = field(default_factory=list)


def ledger_summary(profile: Profile, ledger: Ledger) -> Summary:
    exclusions: Counter[str] = Counter()
    for reason, count in ledger.group_counts("reason", "files", "verdict = 'excluded'"):
        exclusions[reason_group(reason)] += count
    formats: dict[str, Counter[str]] = defaultdict(Counter)
    folders: dict[str, Counter[str]] = defaultdict(Counter)
    for row in ledger.query("SELECT ext, folder, state, count(*) AS n FROM documents GROUP BY 1, 2, 3"):
        formats[row["ext"]][row["state"]] += row["n"]
        folders[row["folder"] or "(collection root)"][row["state"]] += row["n"]
    return Summary(
        profile=profile.name,
        workspace=profile.workspace,
        created=datetime.now(),
        files=ledger.group_counts("verdict", "files"),
        exclusions=exclusions.most_common(),
        states=ledger.group_counts("state"),
        errors=ledger.group_counts("error_class", where="state = 'failed'"),
        formats=dict(formats),
        folders=dict(folders),
        published=int(ledger.query("SELECT count(*) FROM documents WHERE published_at IS NOT NULL")[0][0]),
        runs=[(row["cohort"], row["run_id"], row["item_count"], row["status"]) for row in ledger.runs()],
        sources=source_lines(profile, ledger) if profile.layout == "records" else [],
    )


def source_lines(profile: Profile, ledger: Ledger) -> list[SourceLine]:
    """Per record source: the ledger's records, files and documents, the crawl's failures
    (``failed/<source>.jsonl``) and categories (``categories/<source>.jsonl``)."""
    root = profile.require_corpus()
    lines: dict[str, SourceLine] = {}

    def line(source: str) -> SourceLine:
        return lines.setdefault(source, SourceLine(source))

    weighted: Counter[str] = Counter()
    for row in ledger.query(
        "SELECT source, kind, verdict, reason, count(*) AS n, sum(completeness) AS c FROM records GROUP BY 1, 2, 3, 4"
    ):
        held = line(row["source"])
        held.discovered += row["n"]
        weighted[row["source"]] += row["c"] or 0.0
        if row["kind"] == "record":
            held.metadata_only += row["n"]
        if row["verdict"] in ("duplicate", "excluded", "skipped"):
            setattr(held, row["verdict"], getattr(held, row["verdict"]) + row["n"])
            if row["verdict"] != "duplicate":
                held.failures[f"{row['verdict']}: {reason_group(row['reason'])}"] += row["n"]
    for source, value in weighted.items():
        lines[source].completeness = value / lines[source].discovered if lines[source].discovered else 0.0
    for row in ledger.query(
        "SELECT source, count(DISTINCT record_id) AS n FROM files"
        " WHERE role = 'fulltext' AND exists_on_disk = 1 AND source IS NOT NULL GROUP BY 1"
    ):
        line(row["source"]).fulltext = row["n"]
    for row in ledger.query(
        "SELECT source, count(DISTINCT path) AS n FROM files"
        " WHERE role != 'record' AND exists_on_disk = 1 AND source IS NOT NULL GROUP BY 1"
    ):
        line(row["source"]).downloaded = row["n"]
    for row in ledger.query(
        "SELECT source, state, error_class, error, item_id FROM documents WHERE source IS NOT NULL"
    ):
        held = line(row["source"])
        if row["state"] in IN_WORKSPACE:
            held.imported += 1
            held.item_ids.append(row["item_id"])
        if row["state"] == "import_failed":
            held.failures[f"import: {(row['error'] or 'unknown').split(':')[0]}"] += 1
        elif row["state"] == "failed":
            held.failures[f"processing: {row['error_class'] or 'unknown'}"] += 1
        if row["state"] == "processed":
            held.processed += 1
    for source in list(lines):
        for failure in iter_jsonl(root / "failed" / f"{source}.jsonl"):
            stage = failure.get("stage") or "crawl"
            error = str(failure.get("error") or "unknown").split(":")[0][:80]
            lines[source].failures[f"crawl {stage}: {error}"] += 1
        for category in iter_categories(root, [source]):
            lines[source].categories += 1
            lines[source].relations += bool(category.get("parent")) + len(category.get("related") or ())
    return sorted(lines.values(), key=lambda held: held.source)


async def add_database(summary: Summary, runtime: AppRuntime, ledger: Ledger) -> None:
    """Tasks of the ledger's runs (archive members too) and the unpublished processed documents."""
    run_ids = [UUID(run[1]) for run in summary.runs]
    known = set(ledger.by_item())
    started: list[datetime] = []
    finished: list[datetime] = []
    for start in range(0, len(run_ids), 50):
        async with transaction_scope(runtime.sessions()) as session:
            rows = (
                await session.execute(
                    select(
                        IngestionRunItem.item_id,
                        IngestionRunItem.status,
                        IngestionRunItem.error_class,
                        IngestionRunItem.chunk_count,
                        IngestionRunItem.started_at,
                        IngestionRunItem.finished_at,
                        IngestionRunItem.phases,
                    ).where(IngestionRunItem.run_id.in_(run_ids[start : start + 50]))
                )
            ).all()
        for item_id, status, error_class, chunks, began, ended, phases in rows:
            summary.tasks[status] += 1
            if str(item_id) not in known:
                summary.members[status] += 1
            if status == "failed":
                summary.task_errors[error_class or "unknown"] += 1
            summary.chunks += chunks or 0
            if began and ended:
                started.append(began)
                finished.append(ended)
                if status == "succeeded":
                    summary.task_seconds.append((ended - began).total_seconds())
            for phase in phases or ():
                seconds = _seconds(phase)
                if seconds is not None:
                    summary.phase_seconds[str(phase.get("phase"))] += seconds
    if started:
        summary.span_seconds = (max(finished) - min(started)).total_seconds()
    items = [UUID(item) for item in known]
    for start in range(0, len(items), _CHUNK):
        chunk = items[start : start + _CHUNK]
        async with transaction_scope(runtime.sessions()) as session:
            summary.unpublished_ready += int(
                await session.scalar(
                    select(func.count())
                    .select_from(Item)
                    .outerjoin(ItemUpload, ItemUpload.item_id == Item.id)
                    .where(
                        or_(Item.id.in_(chunk), ItemUpload.archive_item_id.in_(chunk)),
                        Item.item_kind == "document",
                        Item.deleted_at.is_(None),
                        Item.is_published.is_(False),
                        Item.index_status == "ready",
                    )
                )
                or 0
            )
    for held in summary.sources:
        ids = [UUID(item) for item in held.item_ids if item]
        for start in range(0, len(ids), _CHUNK):
            async with transaction_scope(runtime.sessions()) as session:
                held.classified += int(
                    await session.scalar(
                        select(func.count(func.distinct(ItemConcept.item_id))).where(
                            ItemConcept.item_id.in_(ids[start : start + _CHUNK]),
                            ItemConcept.state != "rejected",
                        )
                    )
                    or 0
                )


def _seconds(phase: Any) -> float | None:
    try:
        began = datetime.fromisoformat(str(phase["started_at"]))
        ended = datetime.fromisoformat(str(phase["finished_at"]))
    except (KeyError, TypeError, ValueError):
        return None
    return (ended - began).total_seconds()


def render(summary: Summary, *, markdown: bool) -> list[str]:
    heading = (lambda text: f"## {text}") if markdown else (lambda text: f"\n{text}")
    lines = [
        f"# Bulk ingestion — {summary.profile} ({summary.workspace})" if markdown
        else f"{summary.profile} ({summary.workspace}) — {summary.created:%Y-%m-%d %H:%M}",
    ]
    if markdown:
        lines.append(f"\n{summary.created:%Y-%m-%d %H:%M}\n")
    if summary.sources:
        lines.append(heading("Sources"))
        lines += _sources(summary.sources, markdown)
    lines.append(heading("Plan"))
    lines += _pairs(summary.files, ("verdict", "files"), markdown)
    if summary.exclusions:
        lines.append(heading("Left out before upload"))
        lines += _pairs(summary.exclusions, ("reason", "files"), markdown)
    lines.append(heading("Documents"))
    lines += _pairs(summary.states, ("state", "documents"), markdown)
    lines.append(f"published by the script: {summary.published}")
    if summary.errors:
        lines.append(heading("Failed documents by error class"))
        lines += _pairs([(error or "unknown", count) for error, count in summary.errors], ("errorClass", "documents"), markdown)
    lines.append(heading("By format"))
    lines += _matrix(summary.formats, "format", markdown)
    lines.append(heading("By folder"))
    folders = summary.folders if markdown else dict(
        sorted(summary.folders.items(), key=lambda item: -sum(item[1].values()))[:15]
    )
    lines += _matrix(folders, "folder", markdown)
    if summary.runs:
        lines.append(heading("Runs"))
        statuses = Counter(run[3] for run in summary.runs)
        lines.append(", ".join(f"{status} {count}" for status, count in sorted(statuses.items())) + f" ({len(summary.runs)} cohorts)")
    if summary.tasks:
        lines.append(heading("Tasks (archive members included)"))
        lines += _pairs(summary.tasks.most_common(), ("status", "tasks"), markdown)
        if summary.members:
            lines.append("archive members: " + ", ".join(f"{k} {v}" for k, v in summary.members.most_common()))
        if summary.task_errors:
            lines += _pairs(summary.task_errors.most_common(), ("errorClass", "tasks"), markdown)
        lines.append(f"chunks indexed: {summary.chunks}")
        if summary.task_seconds:
            lines.append(
                f"task time: median {duration(statistics.median(summary.task_seconds))}, "
                f"p90 {duration(_p90(summary.task_seconds))}"
            )
        if summary.span_seconds:
            hours = summary.span_seconds / 3600
            done = summary.tasks["succeeded"] + summary.tasks["failed"]
            lines.append(
                f"throughput: {done / hours:.0f} tasks/hour over {duration(summary.span_seconds)}"
                if hours > 0 else ""
            )
        if summary.phase_seconds:
            lines.append("time per phase: " + ", ".join(
                f"{phase} {duration(seconds)}" for phase, seconds in summary.phase_seconds.most_common()
            ))
        lines.append("model tokens/calls: not recorded by ingestion runs")
    lines.append(f"\nprocessed and still unpublished (ready to review): {summary.unpublished_ready}")
    return lines


def _p90(values: list[float]) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(0.9 * len(ordered)))]


def _sources(sources: list[SourceLine], markdown: bool) -> list[str]:
    headers = (
        "source", "discovered", "full text", "metadata only", "downloaded", "imported", "duplicate",
        "excluded", "skipped", "categories", "relations", "completeness", "classified",
    )
    rows = [
        (
            held.source, held.discovered, held.fulltext, held.metadata_only, held.downloaded, held.imported,
            held.duplicate, held.excluded, held.skipped, held.categories, held.relations,
            f"{held.completeness:.0%}",
            f"{held.classified}/{held.processed} ({held.classified / held.processed:.0%})" if held.processed else "–",
        )
        for held in sources
    ]
    if markdown:
        lines = ["| " + " | ".join(headers) + " |", "|" + " --- |" + " ---: |" * (len(headers) - 1)]
        lines += ["| " + " | ".join(str(value) for value in row) + " |" for row in rows]
    else:
        widths = [max(len(str(value)) for value in column) for column in zip(headers, *rows, strict=True)]
        lines = ["  " + "  ".join(str(value).rjust(width) for value, width in zip(row, widths, strict=True)) for row in (headers, *rows)]
    lines.append("")
    lines.append("failures and left out (by source):")
    for held in sources:
        for reason, count in held.failures.most_common(10):
            lines.append(f"{'- ' if markdown else '  '}{held.source} — {reason}: {count}")
    lines.append(
        "completeness = share of title, abstract, authors, issued, document type, language, keywords and faculty "
        "filled; classified = processed documents with a live concept label"
    )
    return lines


def _pairs(rows: list[tuple[Any, int]], headers: tuple[str, str], markdown: bool) -> list[str]:
    if markdown:
        return [f"| {headers[0]} | {headers[1]} |", "| --- | ---: |"] + [
            f"| {key} | {value} |" for key, value in rows
        ]
    width = max([len(str(key)) for key, _ in rows] + [len(headers[0])])
    return [f"  {str(key).ljust(width)}  {value}" for key, value in rows]


def _matrix(rows: dict[str, Counter[str]], label: str, markdown: bool) -> list[str]:
    states = sorted({state for counts in rows.values() for state in counts})
    ordered = sorted(rows.items(), key=lambda item: -sum(item[1].values()))
    if markdown:
        return [
            f"| {label} | " + " | ".join(states) + " |",
            "| --- |" + " ---: |" * len(states),
        ] + [f"| {key} | " + " | ".join(str(counts[s]) for s in states) + " |" for key, counts in ordered]
    width = max([len(key) for key in rows] + [len(label)])
    lines = [f"  {label.ljust(width)}  " + "  ".join(states)]
    lines += [
        f"  {key.ljust(width)}  " + "  ".join(str(counts[s]).rjust(len(s)) for s in states)
        for key, counts in ordered
    ]
    return lines


def write_report(profile: Profile, summary: Summary) -> Path:
    profile.reports.mkdir(parents=True, exist_ok=True)
    path = profile.reports / f"{summary.created:%Y%m%d-%H%M%S}.md"
    path.write_text("\n".join(render(summary, markdown=True)) + "\n", encoding="utf-8")
    return path


__all__ = [
    "IN_WORKSPACE",
    "SourceLine",
    "Summary",
    "add_database",
    "ledger_summary",
    "reason_group",
    "render",
    "source_lines",
    "write_report",
]
