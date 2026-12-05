"""What a source adapter is and what it gets: :class:`Source`, :class:`CrawlContext`, record builders.

An adapter is ``crawl/sources/<module>.py`` exposing ``SOURCE = <Source subclass>``; the profile's
``[crawl.sources.<name>]`` table enables it (see ``crawl/config.py``). ``run()`` discovers, fetches
and parses, emitting records and categories through the context; it must resume from
``ctx.checkpoint`` after a kill, so it emits an item's records before it marks the item ``done``
(the checkpoint commit fsyncs the records first; a re-emit is an idempotent upsert).
"""

from __future__ import annotations

import json
import logging
import time
from collections import Counter
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, ClassVar

from script.ingestion_prod.crawl.checkpoint import Checkpoint
from script.ingestion_prod.crawl.files import FileStore
from script.ingestion_prod.crawl.http import (
    FetchError,
    InvalidFile,
    RobotsDisallowed,
    SourceHttp,
)
from script.ingestion_prod.crawl.store import JsonlStore

RECORD_KINDS = frozenset({"file", "record"})
CATEGORY_KINDS = frozenset(
    {
        "subject",
        "organization",
        "program",
        "course",
        "document_type",
        "keyword",
        "navigation",
    }
)
FILE_ROLES = frozenset(
    {"fulltext", "summary", "abstract", "syllabus", "attachment", "catalogue"}
)


class LimitReached(Exception):
    """``--limit`` records were emitted; the runner ends the source cleanly."""


def now_rfc3339() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _prune(value: Any) -> Any:
    """Drop empty strings / lists / dicts / None recursively (normalised fields are only what the
    source says); ``0``/``False`` stay."""
    if isinstance(value, dict):
        pruned = {key: _prune(item) for key, item in value.items()}
        return {
            key: item for key, item in pruned.items() if item not in ("", None, [], {})
        }
    if isinstance(value, list):
        return [
            item
            for item in (_prune(item) for item in value)
            if item not in ("", None, [], {})
        ]
    return value


def new_record(
    source: str,
    local_id: str,
    *,
    kind: str = "file",
    url: str = "",
    source_page: str = "",
    files: Sequence[Mapping[str, Any]] = (),
    source_metadata: Mapping[str, Any] | None = None,
    normalized: Mapping[str, Any] | None = None,
    categories: Sequence[str] = (),
    body_markdown: str = "",
) -> dict[str, Any]:
    """A record in the contract schema; ``categories`` take local ids or ``<source>:<id>``."""
    if kind not in RECORD_KINDS:
        raise ValueError(f"record kind {kind!r}: file or record")
    for ref in files:
        if ref.get("role", "fulltext") not in FILE_ROLES:
            raise ValueError(
                f"file role {ref.get('role')!r}: one of {sorted(FILE_ROLES)}"
            )
    norm = _prune(dict(normalized or {}))
    norm.setdefault("university", "HCM-UTE")
    record: dict[str, Any] = {
        "id": f"{source}:{local_id}",
        "source": source,
        "kind": kind,
        "url": url,
        "source_page": source_page,
        "files": [dict(ref) for ref in files],
        "source_metadata": dict(source_metadata or {}),
        "normalized": norm,
        "categories": list(
            dict.fromkeys(
                c if c.startswith(f"{source}:") else f"{source}:{c}" for c in categories
            )
        ),
        "fetched_at": now_rfc3339(),
    }
    if body_markdown:
        record["body_markdown"] = body_markdown
    return record


def new_category(
    source: str,
    local_id: str,
    *,
    name: str,
    kind: str,
    path: Sequence[str] = (),
    parent_local_id: str | None = None,
    url: str = "",
    **extra: Any,
) -> dict[str, Any]:
    if kind not in CATEGORY_KINDS:
        raise ValueError(f"category kind {kind!r}: one of {sorted(CATEGORY_KINDS)}")
    parent = None
    if parent_local_id:
        parent = (
            parent_local_id
            if parent_local_id.startswith(f"{source}:")
            else f"{source}:{parent_local_id}"
        )
    return {
        "id": f"{source}:{local_id}",
        "source": source,
        "name": name,
        "path": list(path) or [name],
        "parent": parent,
        "url": url,
        "count": 0,
        "kind": kind,
        **extra,
    }


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "at": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": record.levelname,
            "event": record.getMessage(),
        }
        payload.update(getattr(record, "fields", {}) or {})
        return json.dumps(payload, ensure_ascii=False, default=str)


class CrawlContext:
    """Everything one source uses during a run (``self.ctx`` in the adapter)."""

    def __init__(
        self,
        *,
        root: Path,
        source: str,
        settings: Mapping[str, Any],
        dry_run: bool,
        refresh: bool,
        limit: int | None,
        http: SourceHttp,
        checkpoint: Checkpoint,
        files: FileStore,
        stats: Counter[str],
        log: logging.Logger,
        quiet: bool = False,
    ) -> None:
        self.root = root
        self.source = source
        self.settings = dict(settings)
        self.dry_run = dry_run
        self.refresh = refresh
        self.limit = limit
        self.http = http
        self.checkpoint = checkpoint
        self.files = files
        self.stats = stats
        self.log = log
        self.quiet = quiet
        self.records = JsonlStore(root / "records" / f"{source}.jsonl", dry_run=dry_run)
        self.categories = JsonlStore(
            root / "categories" / f"{source}.jsonl", dry_run=dry_run
        )
        self.failures = JsonlStore(root / "failed" / f"{source}.jsonl", dry_run=dry_run)
        self.emitted: set[str] = set()
        self.started = time.monotonic()
        checkpoint.on_done = self.resolve
        checkpoint.before_commit = self.sync

    # ---------------------------------------------------------------- records
    @property
    def limit_reached(self) -> bool:
        return self.limit is not None and len(self.emitted) >= self.limit

    def emit(self, record: dict[str, Any]) -> bool:
        """Upsert ``record``; True if it changed. Raises :class:`LimitReached` when ``--limit``
        records were already emitted this run."""
        if (
            not record.get("id", "").startswith(f"{self.source}:")
            or record.get("source") != self.source
        ):
            raise ValueError(
                f"record {record.get('id')!r} does not belong to source {self.source!r}"
            )
        if record["id"] not in self.emitted and self.limit_reached:
            raise LimitReached(self.source)
        self.emitted.add(record["id"])
        changed = self.records.upsert(record)
        self.stats["records_emitted"] += 1
        if changed:
            self.stats["records_changed"] += 1
        if record.get("excluded"):
            self.stats["records_excluded"] += 1
        self.event(
            "record",
            id=record["id"],
            changed=changed,
            kind=record.get("kind"),
            title=(record.get("normalized") or {}).get("title", "")[:120],
            excluded=(record.get("excluded") or {}).get("reason"),
        )
        return changed

    def excluded(self, record: dict[str, Any], reason: str) -> bool:
        record["excluded"] = {"reason": reason}
        return self.emit(record)

    def emit_category(self, category: dict[str, Any]) -> bool:
        if not category.get("id", "").startswith(f"{self.source}:"):
            raise ValueError(
                f"category {category.get('id')!r} does not belong to source {self.source!r}"
            )
        known = self.categories.get(category["id"])
        if known is not None:
            category = {**category, "count": known.get("count", 0)}
        changed = self.categories.upsert(category)
        if changed:
            self.stats["categories_changed"] += 1
        return changed

    # --------------------------------------------------------------- failures
    def fail(
        self,
        key: str,
        url: str,
        *,
        stage: str,
        error: str | BaseException,
        context: Mapping[str, Any] | None = None,
    ) -> None:
        message = (
            error if isinstance(error, str) else f"{type(error).__name__}: {error}"
        )
        previous = self.failures.get(key)
        self.failures.upsert(
            {
                "id": key,
                "source": self.source,
                "key": key,
                "url": url,
                "stage": stage,
                "error": message[:500],
                "status": getattr(error, "status", None),
                "context": dict(context or {}),
                "attempts": (previous or {}).get("attempts", 0) + 1,
                "at": now_rfc3339(),
            }
        )
        self.stats[f"failed_{stage}"] += 1
        self.event("failed", key=key, url=url, stage=stage, error=message[:300])

    def resolve(self, key: str) -> None:
        if self.failures.delete(key):
            self.stats["failures_resolved"] += 1

    def sync(self) -> None:
        """fsync the stores and commit the file index; the checkpoint runs it before every
        commit, so a durable ``done`` key always has its records (emitted before the mark) on
        disk and its downloads indexed (never fetched again after a kill)."""
        for store in (self.records, self.categories, self.failures):
            store.sync()
        self.files.index.commit()

    # ---------------------------------------------------------------- logging
    def event(self, event: str, **fields: Any) -> None:
        self.log.info(event, extra={"fields": {"source": self.source, **fields}})

    def close(self) -> None:
        for store in (self.records, self.categories, self.failures):
            store.close()


class Source:
    """Base of every adapter; subclass, set ``name``, implement :meth:`run`."""

    name: ClassVar[str] = ""
    depends_on: ClassVar[tuple[str, ...]] = ()

    def __init__(self, ctx: CrawlContext) -> None:
        self.ctx = ctx

    async def run(self) -> None:
        raise NotImplementedError

    async def retry(self, failures: Sequence[Mapping[str, Any]]) -> None:
        """Retry recorded failures: put their checkpoint keys back to pending, then run again.
        Sources whose run() skips keys it has handled get retries for free; override otherwise."""
        for failure in failures:
            key = str(failure.get("key") or failure.get("id"))
            if self.ctx.checkpoint.seen(key):
                self.ctx.checkpoint.done(key, "pending")
            else:
                self.ctx.checkpoint.forget(key)
        self.ctx.checkpoint.commit()
        await self.run()


__all__ = [
    "CATEGORY_KINDS",
    "FILE_ROLES",
    "CrawlContext",
    "FetchError",
    "InvalidFile",
    "LimitReached",
    "RobotsDisallowed",
    "Source",
    "new_category",
    "new_record",
    "now_rfc3339",
]
