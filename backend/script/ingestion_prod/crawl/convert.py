"""``crawl-convert``: turn the old website crawler's output into the data root layout, without downloading.

Reads ``<root>/manifest.jsonl`` + ``<root>/state.sqlite`` (or the same files under ``<root>/legacy/``):

* every stored URL (and every URL that was a duplicate of a stored file) → ``state/files.sqlite``, so
  no source downloads them again;
* every crawl job → ``state/crawl-web.sqlite`` / ``state/crawl-drive.sqlite`` (Drive links and
  folders), so ``crawl`` resumes instead of starting over (thuvienso jobs are dropped: not crawled);
* every stored file → one record in ``records/web.jsonl`` / ``records/drive.jsonl`` with the context
  the old crawler kept (linking page, its title, the link text; Drive folder path). Article titles,
  topics, dates and categories are what ``crawl --sources web --refresh`` adds later.

Then the old files move to ``<root>/legacy/`` (kept, never deleted). Records and the file index are
written first, the crawl checkpoints after them (a ``done`` file job always has its record) and the
old files move last, so a crash or Ctrl-C anywhere leaves the old output in place. Running it again
(after a crash, or later from ``legacy/``) skips the URLs already in their record, upserts the rest
and reaches the same state as one uninterrupted run (an interrupted move is finished: the old
database's WAL never stays apart from it).
"""

from __future__ import annotations

import asyncio
import json
import shutil
import sqlite3
from collections import Counter
from pathlib import Path
from typing import Any

from script.ingestion_prod.console import Console
from script.ingestion_prod.crawl.base import CrawlContext
from script.ingestion_prod.crawl.checkpoint import Checkpoint
from script.ingestion_prod.crawl.config import CrawlConfig
from script.ingestion_prod.crawl.runner import CrawlOptions, Run
from script.ingestion_prod.crawl.sources._hcmute import emit_file_record
from script.ingestion_prod.crawl.sources.drive import GOOGLE_HOSTS
from script.ingestion_prod.crawl.urls import host_of
from script.ingestion_prod.profile import ProfileError

LEGACY_FILES = (
    "manifest.jsonl",
    "state.sqlite",
    "state.sqlite-wal",
    "state.sqlite-shm",
    "crawl.log",
)
DRIVE_KEYS = ("gdoc:", "gfile:", "gfolder:")


def legacy_dir(root: Path) -> Path:
    """Where the old crawl output is: the root itself before conversion, ``legacy/`` after."""
    if (root / "state.sqlite").exists():
        return root
    if (root / "legacy" / "state.sqlite").exists():
        return root / "legacy"
    raise ProfileError(
        f"no old crawl state under {root} (state.sqlite) or {root / 'legacy'}"
    )


def relative(path: str, root: Path, old_roots: tuple[str, ...]) -> str:
    """A stored path relative to the data root (the old state kept absolute ute_docs paths)."""
    if not path.startswith("/"):
        return path
    for old in (str(root), *old_roots):
        prefix = old.rstrip("/") + "/"
        if path.startswith(prefix):
            return path[len(prefix) :]
    for marker in ("/web/", "/thuvienso/"):
        index = path.find(marker)
        if index >= 0:
            return path[index + 1 :]
    return path


def is_drive(key: str, kind: str, data: dict[str, Any]) -> bool:
    return (
        key.startswith(DRIVE_KEYS) or kind == "drive_folder" or bool(data.get("drive"))
    )


def _converted(ctx: CrawlContext, sha: str, url: str) -> bool:
    """True when ``url`` is already folded into the record of its content (an earlier, interrupted run)."""
    record = ctx.records.get(f"{ctx.source}:{sha[:24]}")
    return record is not None and url in (record.get("source_metadata") or {}).get(
        "urls", ()
    )


def _convert_jobs(old: sqlite3.Connection, root: Path, counts: Counter[str]) -> None:
    """Every old crawl job → the web / drive checkpoint (one transaction each, on close)."""
    web_state = Checkpoint(root / "state" / "crawl-web.sqlite")
    drive_state = Checkpoint(root / "state" / "crawl-drive.sqlite")
    rows = old.execute("SELECT key, kind, url, data, state, error, updated FROM jobs")
    for key, kind, url, data_text, state, error, updated in rows:
        data = json.loads(data_text or "{}")
        if kind.startswith("tv_") or str(data.get("dest", "")).startswith("thuvienso/"):
            counts["jobs_thuvienso_dropped"] += 1
            continue
        target = drive_state if is_drive(key, kind, data) else web_state
        if state == "running":
            state = "pending"
        target.db.execute(
            "INSERT OR REPLACE INTO items(key, kind, url, data, status, error, attempts, updated) "
            "VALUES (?,?,?,?,?,?,?,?)",
            (
                key,
                kind,
                url,
                data_text or "{}",
                state,
                error,
                1 if state == "failed" else 0,
                updated,
            ),
        )
        counts["jobs_drive" if target is drive_state else "jobs_web"] += 1
    web_state.close()
    drive_state.close()


def _move_legacy(root: Path, names: tuple[str, ...] = LEGACY_FILES) -> Path:
    """Move the old crawl output under ``legacy/``."""
    legacy = root / "legacy"
    legacy.mkdir(exist_ok=True)
    for name in names:
        if (root / name).exists():
            shutil.move(str(root / name), str(legacy / name))
    return legacy


def convert(config: CrawlConfig, console: Console, *, move: bool = True) -> int:
    root = config.root
    if not (root / "state.sqlite").exists() and (root / "legacy" / "state.sqlite").exists():
        # A crash mid-move left the old database's WAL behind: it belongs next to the database.
        _move_legacy(root, ("state.sqlite-wal", "state.sqlite-shm"))
    source_dir = legacy_dir(root)
    old = sqlite3.connect(f"file:{source_dir / 'state.sqlite'}?mode=ro", uri=True)
    old_roots = tuple(
        sorted(
            {
                path.split("/web/", 1)[0]
                for (path,) in old.execute(
                    "SELECT path FROM files WHERE path LIKE '/%/web/%' LIMIT 50"
                )
            }
        )
    )
    console.say(
        f"converting {source_dir} → {root} (old roots: {', '.join(old_roots) or 'relative paths'})"
    )

    counts: Counter[str] = Counter()
    file_jobs: dict[str, dict[str, Any]] = {}
    for url, data_text in old.execute(
        "SELECT url, data FROM jobs WHERE kind='file' AND state='done'"
    ):
        data = json.loads(data_text or "{}")
        if not str(data.get("dest", "")).startswith("thuvienso/"):
            file_jobs[url] = data

    # 1. stored files → file index; 2. → records (stored files first, then their duplicate URLs)
    run = Run(config, CrawlOptions(), console)
    try:
        contexts = {name: run.context(config.source(name)) for name in ("web", "drive")}
        files = old.execute(
            "SELECT url, path, sha256, bytes, mime, title, source_page, duplicate_of, fetched_at FROM files "
            "ORDER BY duplicate_of IS NOT NULL, fetched_at"
        )
        for (
            url,
            path,
            sha,
            size,
            mime,
            title,
            source_page,
            duplicate_of,
            fetched_at,
        ) in files:
            rel = relative(duplicate_of or path, root, old_roots)
            if rel.startswith("thuvienso/"):
                counts["files_thuvienso_skipped"] += 1
                continue
            data = file_jobs.get(url, {})
            drive = bool(data.get("drive")) or host_of(url) in GOOGLE_HOSTS
            if (
                duplicate_of
            ):  # fold into the record of the stored copy, whichever source owns it
                owner = next(
                    (n for n, c in contexts.items() if f"{n}:{sha[:24]}" in c.records),
                    None,
                )
                drive = owner == "drive" if owner else drive
            ctx = contexts["drive" if drive else "web"]
            run.index.register(
                url,
                rel,
                sha,
                int(size or 0),
                mime or "",
                source=ctx.source,
                duplicate=bool(duplicate_of),
                fetched_at=fetched_at,
                commit=False,
            )
            if not (root / rel).is_file():
                counts["files_missing_on_disk"] += 1
                if f"file:{url}" not in ctx.failures:  # a re-run after a crash: already recorded
                    ctx.fail(
                        f"file:{url}",
                        url,
                        stage="convert",
                        error=f"stored file missing: {rel}",
                    )
                continue
            if _converted(ctx, sha, url):  # a re-run after a crash: this URL is in its record
                counts["files_already_converted"] += 1
                continue
            ref = {
                "path": rel,
                "url": url,
                "sha256": sha,
                "bytes": int(size or 0),
                "mime": mime or "",
            }
            context: dict[str, Any] = {
                "page": data.get("ref") or source_page or "",
                "page_title": data.get("page_title", ""),
                "label": data.get("label") or ("" if title == url else title or ""),
            }
            if drive:
                context["drive"] = {"folder_path": data.get("subdir", "")}
            emit_file_record(ctx, ref, {k: v for k, v in context.items() if v})
            counts[
                f"records_{ctx.source}" if not duplicate_of else "duplicate_urls_folded"
            ] += 1
        run.index.commit()
    finally:
        run.finish()
        asyncio.run(run.aclose())
    # 3. crawl jobs → checkpoints, after the records: a ``done`` file job always has its record
    _convert_jobs(old, root, counts)
    old.close()
    for key, value in sorted(counts.items()):
        console.say(f"  {key:<28} {value:>8}")
    if move and source_dir == root:
        console.say(f"old crawl output moved to {_move_legacy(root)}")
    return 0


__all__ = ["convert"]
