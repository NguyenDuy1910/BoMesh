"""Append-only JSONL files upserted by ``id``: ``records/``, ``categories/`` and ``failed/``.

Every write appends one whole line (``O_APPEND`` + an exclusive ``flock``), so a killed crawl never
leaves a half-written record that the next line runs into; the last line for an ``id`` wins and a
line ``{"id": …, "_deleted": true}`` removes it. Appends are not fsynced one by one:
:meth:`JsonlStore.sync` (run before every checkpoint commit and on close) fsyncs them in a batch.
:meth:`JsonlStore.compact` rewrites the file with the latest version of every id (temp file +
fsync + ``os.replace`` + directory fsync). Only ``id → (offset, digest)`` is held in memory;
readers stream.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any

#: Fields that change on every crawl and must not make an unchanged record look new.
VOLATILE = frozenset({"fetched_at", "at"})


def _digest(obj: dict[str, Any]) -> str:
    stable = {key: value for key, value in obj.items() if key not in VOLATILE}
    return hashlib.blake2b(
        json.dumps(stable, ensure_ascii=False, sort_keys=True).encode(), digest_size=12
    ).hexdigest()


def fsync_dir(path: Path) -> None:
    """Make a create / rename inside directory ``path`` durable (its entry, not only the file data)."""
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _scan(path: Path) -> Iterator[tuple[int, dict[str, Any]]]:
    """``(offset, object)`` for every valid line; broken lines (a crash mid-write) are skipped."""
    if not path.exists():
        return
    with path.open("rb") as handle:
        offset = 0
        for raw in handle:
            start, offset = offset, offset + len(raw)
            try:
                obj = json.loads(raw)
            except ValueError:
                continue
            if isinstance(obj, dict) and isinstance(obj.get("id"), str):
                yield start, obj


class JsonlStore:
    """One ``<root>/<folder>/<source>.jsonl`` file; ``dry_run`` reads but never writes."""

    def __init__(self, path: Path, *, dry_run: bool = False) -> None:
        self.path = path
        self.dry_run = dry_run
        self._index: dict[str, tuple[int, str]] = {}
        self._fd: int | None = None
        self._pending: dict[
            str, dict[str, Any]
        ] = {}  # dry-run: what would have been written
        self._unsynced = False  # appended since the last fsync
        self._created = False  # the file was created by this process: its directory entry needs a sync
        self.appended = 0
        for offset, obj in _scan(path):
            if obj.get("_deleted"):
                self._index.pop(obj["id"], None)
            else:
                self._index[obj["id"]] = (offset, _digest(obj))

    def __len__(self) -> int:
        return len(self._index)

    def __contains__(self, item_id: str) -> bool:
        return item_id in self._index

    def ids(self) -> Iterator[str]:
        return iter(list(self._index))

    def get(self, item_id: str) -> dict[str, Any] | None:
        entry = self._index.get(item_id)
        if entry is None or entry[0] < 0:
            return self._pending.get(item_id) if entry else None
        with self.path.open("rb") as handle:
            handle.seek(entry[0])
            return json.loads(handle.readline())

    def upsert(self, obj: dict[str, Any]) -> bool:
        """Write ``obj`` unless the stored version is identical (volatile fields aside); True if written."""
        item_id = obj["id"]
        digest = _digest(obj)
        known = self._index.get(item_id)
        if known is not None and known[1] == digest:
            return False
        if self.dry_run:
            self._pending[item_id] = obj
            self._index[item_id] = (-1, digest)
            return True
        offset = self._append(obj)
        self._index[item_id] = (offset, digest)
        return True

    def delete(self, item_id: str) -> bool:
        if item_id not in self._index:
            return False
        self._index.pop(item_id)
        if not self.dry_run:
            self._append({"id": item_id, "_deleted": True})
        return True

    def _append(self, obj: dict[str, Any]) -> int:
        line = (
            json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n"
        ).encode()
        if self._fd is None:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self._created = self._created or not self.path.exists()
            self._fd = os.open(self.path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
        fcntl.flock(self._fd, fcntl.LOCK_EX)
        try:
            size = os.fstat(self._fd).st_size
            if size and not self._ends_with_newline(size):
                os.write(
                    self._fd, b"\n"
                )  # a crash left a partial line: never glue onto it
                size += 1
            os.write(self._fd, line)
            self._unsynced = True
        finally:
            fcntl.flock(self._fd, fcntl.LOCK_UN)
        self.appended += 1
        return size

    def sync(self) -> None:
        """fsync what was appended since the last call (before the checkpoint commits ``done``)."""
        if self._fd is None or not self._unsynced:
            return
        os.fsync(self._fd)
        self._unsynced = False
        if self._created:
            fsync_dir(self.path.parent)
            self._created = False

    def _ends_with_newline(self, size: int) -> bool:
        with self.path.open("rb") as handle:
            handle.seek(size - 1)
            return handle.read(1) == b"\n"

    def __iter__(self) -> Iterator[dict[str, Any]]:
        """The latest version of every id, in file order (dry-run: pending versions last)."""
        latest = {offset for offset, _ in self._index.values() if offset >= 0}
        for offset, obj in _scan(self.path):
            if offset in latest:
                yield obj
        if self.dry_run:
            yield from self._pending.values()

    def compact(self) -> int:
        """Rewrite the file with one line per live id; the number of lines dropped."""
        if self.dry_run or not self.path.exists():
            return 0
        self.close()
        before = sum(1 for _ in self.path.open("rb"))
        temp = self.path.with_suffix(".jsonl.compact")
        index: dict[str, tuple[int, str]] = {}
        with temp.open("wb") as out:
            for obj in self:
                index[obj["id"]] = (out.tell(), _digest(obj))
                out.write(
                    (
                        json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
                        + "\n"
                    ).encode()
                )
            out.flush()
            os.fsync(out.fileno())
        os.replace(temp, self.path)
        fsync_dir(self.path.parent)
        self._index = index
        return before - len(index)

    def close(self) -> None:
        if self._fd is not None:
            self.sync()
            os.close(self._fd)
            self._fd = None


def iter_jsonl(path: Path) -> Iterator[dict[str, Any]]:
    """The latest live version of every id in one store file, streaming (two passes)."""
    last: dict[str, int] = {}
    deleted: set[str] = set()
    for offset, obj in _scan(path):
        last[obj["id"]] = offset
        if obj.get("_deleted"):
            deleted.add(obj["id"])
        else:
            deleted.discard(obj["id"])
    wanted = {offset for item_id, offset in last.items() if item_id not in deleted}
    for offset, obj in _scan(path):
        if offset in wanted:
            yield obj


def store_sources(root: Path, folder: str = "records") -> list[str]:
    return sorted(path.stem for path in (root / folder).glob("*.jsonl"))


def iter_records(
    root: Path, sources: Iterable[str] | None = None
) -> Iterator[dict[str, Any]]:
    """Every current record under ``<root>/records/`` (or only ``sources``), one source after another."""
    for source in sources if sources is not None else store_sources(root, "records"):
        yield from iter_jsonl(root / "records" / f"{source}.jsonl")


def iter_categories(
    root: Path, sources: Iterable[str] | None = None
) -> Iterator[dict[str, Any]]:
    for source in sources if sources is not None else store_sources(root, "categories"):
        yield from iter_jsonl(root / "categories" / f"{source}.jsonl")


__all__ = [
    "JsonlStore",
    "iter_categories",
    "iter_jsonl",
    "iter_records",
    "store_sources",
]
