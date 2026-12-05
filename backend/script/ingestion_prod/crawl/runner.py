"""``crawl``, ``retry-failed`` and ``crawl-report``: run source adapters into the data root."""

from __future__ import annotations

import asyncio
import fcntl
import importlib
import json
import logging
import os
import time
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from script.ingestion_prod.console import Console, duration, table
from script.ingestion_prod.crawl.base import (
    CrawlContext,
    JsonFormatter,
    LimitReached,
    Source,
)
from script.ingestion_prod.crawl.checkpoint import Checkpoint
from script.ingestion_prod.crawl.config import CrawlConfig, SourceConfig
from script.ingestion_prod.crawl.files import FileIndex, FileStore
from script.ingestion_prod.crawl.http import PoliteClient, SourceHttp
from script.ingestion_prod.crawl.store import JsonlStore, iter_jsonl, store_sources
from script.ingestion_prod.crawl.text import human_size
from script.ingestion_prod.profile import ProfileError

log = logging.getLogger("script.ingestion_prod.crawl")


@dataclass(frozen=True, slots=True)
class CrawlOptions:
    sources: tuple[str, ...] = ()
    limit: int | None = None
    dry_run: bool = False
    refresh: bool = False
    quiet: bool = False
    consent: bool = False


def load_source_class(config: SourceConfig) -> type[Source]:
    module = importlib.import_module(
        f"script.ingestion_prod.crawl.sources.{config.module}"
    )
    cls = getattr(module, "SOURCE", None)
    if not (isinstance(cls, type) and issubclass(cls, Source)):
        raise ProfileError(
            f"crawl/sources/{config.module}.py has no SOURCE = <Source subclass>"
        )
    if cls.name != config.name:
        raise ProfileError(
            f"crawl/sources/{config.module}.py is source {cls.name!r}, profile names {config.name!r}"
        )
    return cls


def selected(config: CrawlConfig, names: Sequence[str]) -> list[SourceConfig]:
    chosen = list(dict.fromkeys(names)) if names else list(config.sources)
    if not chosen:
        raise ProfileError(
            "no crawl source enabled in the profile and none named with --sources"
        )
    return [config.source(name) for name in chosen]


def _logger(root: Path, source: str, dry_run: bool) -> logging.Logger:
    logger = logging.getLogger(f"script.ingestion_prod.crawl.{source}")
    logger.setLevel(logging.INFO)
    logger.propagate = False
    for handler in list(logger.handlers):
        logger.removeHandler(handler)
        handler.close()
    if not dry_run:
        (root / "reports").mkdir(parents=True, exist_ok=True)
        handler = logging.FileHandler(
            root / "reports" / f"crawl-{source}.log", encoding="utf-8"
        )
        handler.setFormatter(JsonFormatter())
        logger.addHandler(handler)
    else:
        logger.addHandler(logging.NullHandler())
    return logger


class Run:
    """The contexts of one command; closes everything it opened."""

    def __init__(
        self, config: CrawlConfig, options: CrawlOptions, console: Console
    ) -> None:
        self.config = config
        self.options = options
        self.console = console
        self.root = config.root
        self.http_stats: Counter[str] = Counter()
        self.client: PoliteClient | None = None
        self.index = FileIndex(self.root, dry_run=options.dry_run)
        self.contexts: dict[str, CrawlContext] = {}
        self.checkpoints: list[Checkpoint] = []
        self.locks: list[int] = []
        self.started = time.monotonic()

    def lock(self, name: str) -> None:
        """One process per source: a second crawl of it would interleave with compaction."""
        if self.options.dry_run:
            return
        (self.root / "state").mkdir(parents=True, exist_ok=True)
        fd = os.open(
            self.root / "state" / f"crawl-{name}.lock", os.O_CREAT | os.O_RDWR, 0o644
        )
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(fd)
            raise ProfileError(
                f"source {name!r} is being crawled by another process"
            ) from None
        self.locks.append(fd)

    def context(self, source: SourceConfig) -> CrawlContext:
        self.lock(source.name)
        if self.client is None:
            self.client = PoliteClient(self.config.http, stats=self.http_stats, log=log)
        checkpoint = Checkpoint(
            self.root / "state" / f"crawl-{source.name}.sqlite",
            dry_run=self.options.dry_run,
        )
        self.checkpoints.append(checkpoint)
        stats: Counter[str] = Counter()
        http = SourceHttp(self.client, checkpoint, source.policy)
        files = FileStore(
            self.index,
            http,
            source=source.name,
            dry_run=self.options.dry_run,
            refresh=self.options.refresh,
            max_bytes=self.config.max_file_bytes,
            stats=stats,
        )
        settings = {**source.settings, "consent": self.options.consent}
        ctx = CrawlContext(
            root=self.root,
            source=source.name,
            settings=settings,
            dry_run=self.options.dry_run,
            refresh=self.options.refresh,
            limit=self.options.limit,
            http=http,
            checkpoint=checkpoint,
            files=files,
            stats=stats,
            log=_logger(self.root, source.name, self.options.dry_run),
            quiet=self.options.quiet,
        )
        self.contexts[source.name] = ctx
        return ctx

    async def progress(self) -> None:
        while True:
            await asyncio.sleep(15)
            parts = []
            for name, ctx in self.contexts.items():
                s = ctx.stats
                parts.append(
                    f"{name}: rec {len(ctx.emitted)} (+{s['records_changed']}) "
                    f"dl {s['files_downloaded']} dup {s['files_duplicate']} "
                    f"fail {sum(v for k, v in s.items() if k.startswith('failed_'))}"
                )
            self.console.progress(
                f"[{duration(time.monotonic() - self.started)}] req {self.http_stats['requests']} "
                f"throttled {self.http_stats['throttled']} | " + " | ".join(parts)
            )

    def finish(self) -> None:
        """Category counts from the records, compaction, close."""
        for ctx in self.contexts.values():
            if not self.options.dry_run:
                recount_categories(ctx.records, ctx.categories)
                for store in (ctx.records, ctx.categories, ctx.failures):
                    store.compact()
            ctx.close()
        for checkpoint in self.checkpoints:
            checkpoint.close()
        self.index.close()
        for fd in self.locks:
            os.close(fd)  # closing releases the flock
        self.locks.clear()

    async def aclose(self) -> None:
        if self.client is not None:
            await self.client.aclose()


def recount_categories(records: JsonlStore, categories: JsonlStore) -> None:
    if not len(categories):
        return
    counts: Counter[str] = Counter()
    for record in records:
        if not record.get("excluded"):
            counts.update(set(record.get("categories") or ()))
    for category in list(categories):
        count = counts.get(category["id"], 0)
        if category.get("count") != count:
            categories.upsert({**category, "count": count})


async def run_sources(
    config: CrawlConfig, options: CrawlOptions, console: Console, *, retry: bool = False
) -> int:
    sources = selected(config, options.sources)
    for source in sources:
        if not source.enabled and source.name not in options.sources:
            raise ProfileError(f"source {source.name!r} is disabled in the profile")
    classes = {source.name: load_source_class(source) for source in sources}
    run = Run(config, options, console)
    done = {source.name: asyncio.Event() for source in sources}
    outcome: dict[str, str] = {}

    async def one(source: SourceConfig) -> None:
        cls = classes[source.name]
        try:
            for dependency in cls.depends_on:
                if dependency in done:
                    await done[dependency].wait()
            ctx = run.context(source)
            adapter = cls(ctx)
            if retry:
                failures = list(ctx.failures)
                if not failures:
                    outcome[source.name] = "no failures"
                    return
                console.say(f"{source.name}: retrying {len(failures)} failures")
                await adapter.retry(failures)
            else:
                await adapter.run()
            outcome[source.name] = "done"
        except LimitReached:
            outcome[source.name] = f"limit {options.limit} reached"
        except ProfileError as error:
            outcome[source.name] = f"refused: {error}"
        except Exception as error:
            log.exception("source %s failed", source.name)
            outcome[source.name] = f"crashed: {type(error).__name__}: {error}"
        finally:
            done[source.name].set()

    console.say(
        f"data root   : {config.root}{'  (dry run: nothing written)' if options.dry_run else ''}"
    )
    console.say(
        f"sources     : {', '.join(s.name for s in sources)}"
        f"{f'  (limit {options.limit} records each)' if options.limit else ''}"
    )
    reporter = asyncio.create_task(run.progress())
    try:
        await asyncio.gather(*(one(source) for source in sources))
    finally:
        reporter.cancel()
        await asyncio.gather(reporter, return_exceptions=True)
        await run.aclose()
        summary = summarize(run, outcome)
        run.finish()
    for line in summary["lines"]:
        console.say(line)
    if not options.dry_run:
        write_report(
            config.root, "crawl" if not retry else "retry-failed", summary["data"]
        )
    return (
        1
        if any(value.startswith(("crashed", "refused")) for value in outcome.values())
        else 0
    )


def summarize(run: Run, outcome: dict[str, str]) -> dict[str, Any]:
    rows, data = (
        [],
        {
            "elapsed_s": round(time.monotonic() - run.started),
            "http": dict(run.http_stats),
            "sources": {},
        },
    )
    for name, ctx in run.contexts.items():
        s = ctx.stats
        failed = sum(v for k, v in s.items() if k.startswith("failed_"))
        rows.append(
            (
                name,
                outcome.get(name, "?"),
                len(ctx.emitted),
                s["records_changed"],
                s["records_excluded"],
                s["files_downloaded"],
                human_size(s["bytes_downloaded"]),
                s["files_duplicate"],
                s["files_known"],
                failed,
            )
        )
        data["sources"][name] = {
            "outcome": outcome.get(name),
            "stats": dict(s),
            "emitted": len(ctx.emitted),
        }
    for name, value in outcome.items():
        if name not in run.contexts:
            rows.append((name, value, 0, 0, 0, 0, "0 B", 0, 0, 0))
    lines = [
        "",
        (
            f"=== crawl ({duration(time.monotonic() - run.started)}; {run.http_stats['requests']} requests, "
            f"{run.http_stats['throttled']} throttled, {run.http_stats['robots_disallowed']} robots-disallowed) ==="
        ),
    ]
    lines += table(
        rows,
        (
            "source",
            "outcome",
            "records",
            "changed",
            "excluded",
            "downloaded",
            "bytes",
            "duplicate",
            "known",
            "failed",
        ),
    )
    return {"lines": lines, "data": data}


def write_report(root: Path, command: str, data: dict[str, Any]) -> Path:
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    path = root / "reports" / f"{stamp}-{command}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2, default=str), encoding="utf-8"
    )
    return path


# --------------------------------------------------------------------------- crawl-report


def crawl_report(
    config: CrawlConfig, console: Console, names: Sequence[str] = ()
) -> int:
    root = config.root
    sources = list(
        dict.fromkeys(names or [*config.configured, *store_sources(root, "records")])
    )
    rows = []
    report: dict[str, Any] = {"root": str(root), "sources": {}}
    for name in sources:
        records = root / "records" / f"{name}.jsonl"
        kinds: Counter[str] = Counter()
        types: Counter[str] = Counter()
        excluded: Counter[str] = Counter()
        filled: Counter[str] = Counter()
        total = with_files = file_bytes = 0
        for record in iter_jsonl(records):
            total += 1
            kinds[record.get("kind", "?")] += 1
            if record.get("excluded"):
                excluded[(record["excluded"] or {}).get("reason", "?")] += 1
            files = record.get("files") or []
            if files:
                with_files += 1
                file_bytes += sum(int(f.get("bytes") or 0) for f in files)
            norm = record.get("normalized") or {}
            types[norm.get("document_type", "")] += 1
            for key in (
                "title",
                "issued",
                "abstract",
                "authors",
                "faculty",
                "keywords",
            ):
                if norm.get(key):
                    filled[key] += 1
        categories = sum(1 for _ in iter_jsonl(root / "categories" / f"{name}.jsonl"))
        failures = list(iter_jsonl(root / "failed" / f"{name}.jsonl"))
        state_path = root / "state" / f"crawl-{name}.sqlite"
        frontier: dict[str, int] = {}
        errors: list[tuple[str, int]] = []
        if state_path.exists():
            checkpoint = Checkpoint(state_path, dry_run=True)
            for (_kind, status), count in checkpoint.counts().items():
                frontier[status] = frontier.get(status, 0) + count
            errors = checkpoint.errors(8)
            checkpoint.close()
        rows.append(
            (
                name,
                total,
                kinds.get("file", 0),
                kinds.get("record", 0),
                sum(excluded.values()),
                human_size(file_bytes),
                categories,
                len(failures),
                frontier.get("pending", 0),
                frontier.get("done", 0),
            )
        )
        report["sources"][name] = {
            "records": total,
            "kinds": dict(kinds),
            "with_files": with_files,
            "file_bytes": file_bytes,
            "document_types": dict(types.most_common()),
            "excluded": dict(excluded),
            "categories": categories,
            "failed": len(failures),
            "failed_by_stage": dict(Counter(f.get("stage", "?") for f in failures)),
            "frontier": frontier,
            "top_errors": errors,
            "completeness": {
                key: round(100 * filled[key] / total, 1) if total else 0.0
                for key in (
                    "title",
                    "issued",
                    "abstract",
                    "authors",
                    "faculty",
                    "keywords",
                )
            },
        }
    console.say(f"data root: {root}")
    for line in table(
        rows,
        (
            "source",
            "records",
            "file",
            "record",
            "excluded",
            "bytes",
            "categories",
            "failed",
            "pending",
            "done",
        ),
    ):
        console.say(line)
    for name, entry in report["sources"].items():
        if entry["records"]:
            top = ", ".join(
                f"{k or '—'} {v}" for k, v in list(entry["document_types"].items())[:8]
            )
            console.say(f"{name}: types {top}")
            console.say(
                f"{name}: completeness % "
                + ", ".join(f"{k} {v}" for k, v in entry["completeness"].items())
            )
        if entry["excluded"]:
            console.say(
                f"{name}: excluded "
                + ", ".join(f"{k} {v}" for k, v in entry["excluded"].items())
            )
        for error, count in entry["top_errors"][:5]:
            console.say(f"{name}: {count:>7}  {(error or '')[:110]}")
    path = write_report(root, "crawl-report", report)
    console.say(f"written: {path}")
    return 0


__all__ = ["CrawlOptions", "crawl_report", "load_source_class", "run_sources"]
