"""Per-source crawl state in ``<root>/state/crawl-<source>.sqlite``: frontier, seen keys, HTTP validators.

``items`` is the frontier and the memory of every key ever handled (status ``pending`` → ``done`` /
``skipped`` / ``failed``); ``http`` keeps ETag / Last-Modified per URL for conditional GETs; ``meta``
holds cursors. Writes are committed in batches (every 200 changes or 5 s) and on close, so a killed
crawl loses at most the last batch and redoes it. Commits are durable (WAL, ``synchronous=FULL``)
and :attr:`Checkpoint.before_commit` runs first: the crawl context fsyncs its JSONL stores there, so
a durable ``done`` row always has its records on disk (adapters emit before they mark). Dry-run
works on an in-memory copy.
"""

from __future__ import annotations

import json
import sqlite3
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    key TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending', error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0, updated REAL);
CREATE INDEX IF NOT EXISTS items_status ON items(status, kind);
CREATE TABLE IF NOT EXISTS http (url TEXT PRIMARY KEY, etag TEXT, last_modified TEXT, updated REAL);
CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT);
"""


class Checkpoint:
    def __init__(self, path: Path, *, dry_run: bool = False) -> None:
        self.path = path
        if dry_run:
            self.db = sqlite3.connect(":memory:")
            if path.exists():
                source = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
                source.backup(self.db)
                source.close()
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            self.db = sqlite3.connect(path)
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("PRAGMA synchronous=FULL")
        self.db.executescript(SCHEMA)
        self._dirty = 0
        #: Called with every key marked ``done`` (the context resolves a recorded failure with it).
        self.on_done: Callable[[str], None] | None = None
        #: Called before every commit (the context fsyncs the records it emitted for this batch).
        self.before_commit: Callable[[], None] | None = None
        self._last_commit = time.monotonic()

    # ------------------------------------------------------------------ items
    def seen(self, key: str) -> bool:
        return (
            self.db.execute("SELECT 1 FROM items WHERE key=?", (key,)).fetchone()
            is not None
        )

    def get(self, key: str) -> dict[str, Any] | None:
        row = self.db.execute(
            "SELECT key, kind, url, data, status, error, attempts FROM items WHERE key=?",
            (key,),
        ).fetchone()
        return self._row(row) if row else None

    def status(self, key: str) -> str | None:
        row = self.db.execute("SELECT status FROM items WHERE key=?", (key,)).fetchone()
        return row[0] if row else None

    def push(self, key: str, url: str = "", kind: str = "", **data: Any) -> bool:
        """Queue ``key`` unless it was ever queued; True when new."""
        cursor = self.db.execute(
            "INSERT OR IGNORE INTO items(key, kind, url, data, updated) VALUES (?,?,?,?,?)",
            (key, kind, url, json.dumps(data, ensure_ascii=False), time.time()),
        )
        self._tick()
        return cursor.rowcount > 0

    def mark(
        self,
        key: str,
        status: str = "done",
        *,
        url: str = "",
        kind: str = "",
        **data: Any,
    ) -> None:
        """Record ``key`` with ``status`` (insert or replace its data)."""
        self.db.execute(
            "INSERT INTO items(key, kind, url, data, status, updated) VALUES (?,?,?,?,?,?) "
            "ON CONFLICT(key) DO UPDATE SET status=excluded.status, data=excluded.data, "
            "url=CASE WHEN excluded.url='' THEN items.url ELSE excluded.url END, "
            "kind=CASE WHEN excluded.kind='' THEN items.kind ELSE excluded.kind END, "
            "error=NULL, updated=excluded.updated",
            (key, kind, url, json.dumps(data, ensure_ascii=False), status, time.time()),
        )
        self._tick()
        if status == "done" and self.on_done is not None:
            self.on_done(key)

    def done(self, key: str, status: str = "done", error: str | None = None) -> None:
        self.db.execute(
            "UPDATE items SET status=?, error=?, updated=? WHERE key=?",
            (status, error, time.time(), key),
        )
        self._tick()
        if status == "done" and self.on_done is not None:
            self.on_done(key)

    def failed(self, key: str, error: str) -> None:
        self.db.execute(
            "UPDATE items SET status='failed', error=?, attempts=attempts+1, updated=? WHERE key=?",
            (error[:500], time.time(), key),
        )
        self._tick()

    def forget(self, key: str) -> None:
        self.db.execute("DELETE FROM items WHERE key=?", (key,))
        self._tick()

    def reopen(
        self, *, kinds: tuple[str, ...] = (), statuses: tuple[str, ...] = ()
    ) -> int:
        """Set matching items back to ``pending`` (``--refresh`` / ``retry-failed``); how many."""
        clauses, params = ["status != 'pending'"], []
        if kinds:
            clauses.append(f"kind IN ({','.join('?' * len(kinds))})")
            params.extend(kinds)
        if statuses:
            clauses.append(f"status IN ({','.join('?' * len(statuses))})")
            params.extend(statuses)
        cursor = self.db.execute(
            f"UPDATE items SET status='pending', error=NULL WHERE {' AND '.join(clauses)}",
            params,
        )
        self.commit()
        return cursor.rowcount

    def pending(
        self, kind: str | None = None, limit: int | None = None
    ) -> list[dict[str, Any]]:
        sql = "SELECT key, kind, url, data, status, error, attempts FROM items WHERE status IN ('pending','running')"
        params: list[Any] = []
        if kind is not None:
            sql += " AND kind=?"
            params.append(kind)
        if limit:
            sql += f" LIMIT {int(limit)}"
        return [self._row(row) for row in self.db.execute(sql, params)]

    def keys(self, status: str | None = None, prefix: str = "") -> Iterator[str]:
        sql, params = (
            "SELECT key FROM items WHERE key >= ? AND key < ?",
            [prefix, prefix + "\U0010ffff"],
        )
        if status is not None:
            sql += " AND status=?"
            params.append(status)
        for (key,) in self.db.execute(sql, params).fetchall():
            yield key

    def counts(self) -> dict[tuple[str, str], int]:
        return {
            (kind, status): count
            for kind, status, count in self.db.execute(
                "SELECT kind, status, COUNT(*) FROM items GROUP BY 1, 2"
            )
        }

    def errors(self, limit: int = 12) -> list[tuple[str, int]]:
        return list(
            self.db.execute(
                "SELECT error, COUNT(*) FROM items WHERE status IN ('failed','skipped') GROUP BY error "
                "ORDER BY 2 DESC LIMIT ?",
                (limit,),
            )
        )

    @staticmethod
    def _row(row: tuple[Any, ...]) -> dict[str, Any]:
        key, kind, url, data, status, error, attempts = row
        return {
            "key": key,
            "kind": kind,
            "url": url,
            "data": json.loads(data or "{}"),
            "status": status,
            "error": error,
            "attempts": attempts,
        }

    # ------------------------------------------------------------------- http
    def validators(self, url: str) -> tuple[str | None, str | None]:
        row = self.db.execute(
            "SELECT etag, last_modified FROM http WHERE url=?", (url,)
        ).fetchone()
        return (row[0], row[1]) if row else (None, None)

    def set_validators(
        self, url: str, etag: str | None, last_modified: str | None
    ) -> None:
        if not etag and not last_modified:
            return
        self.db.execute(
            "INSERT OR REPLACE INTO http(url, etag, last_modified, updated) VALUES (?,?,?,?)",
            (url, etag, last_modified, time.time()),
        )
        self._tick()

    # ------------------------------------------------------------------- meta
    def meta_get(self, name: str, default: Any = None) -> Any:
        row = self.db.execute("SELECT value FROM meta WHERE name=?", (name,)).fetchone()
        return json.loads(row[0]) if row else default

    def meta_set(self, name: str, value: Any) -> None:
        self.db.execute(
            "INSERT OR REPLACE INTO meta(name, value) VALUES (?,?)",
            (name, json.dumps(value, ensure_ascii=False)),
        )
        self._tick()

    # ---------------------------------------------------------------- commits
    def _tick(self) -> None:
        self._dirty += 1
        if self._dirty >= 200 or time.monotonic() - self._last_commit > 5:
            self.commit()

    def commit(self) -> None:
        if self.before_commit is not None:
            self.before_commit()
        self.db.commit()
        self._dirty = 0
        self._last_commit = time.monotonic()

    def close(self) -> None:
        self.commit()
        self.db.close()


__all__ = ["Checkpoint"]
