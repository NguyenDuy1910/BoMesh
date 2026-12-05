"""Crawl checkpoint / resume safety (no database, no network): a durable ``done`` key always has its
records, sdh catalogues and web article dates survive a kill mid-phase, and ``crawl-convert``
re-run after a crash ends in the same state as one uninterrupted run."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sqlite3
import stat
from collections import Counter
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from script.ingestion_prod.console import Console
from script.ingestion_prod.crawl import convert as convert_module
from script.ingestion_prod.crawl.base import CrawlContext, new_record
from script.ingestion_prod.crawl.checkpoint import Checkpoint
from script.ingestion_prod.crawl.config import parse_crawl_config
from script.ingestion_prod.crawl.files import FileIndex
from script.ingestion_prod.crawl.runner import Run
from script.ingestion_prod.crawl.sources import sdh as sdh_module
from script.ingestion_prod.crawl.sources import web as web_module
from script.ingestion_prod.crawl.sources._hcmute import emit_file_record
from script.ingestion_prod.crawl.sources._sheets import SheetRow
from script.ingestion_prod.crawl.store import iter_jsonl


class Killed(BaseException):
    """Stands for SIGKILL / Ctrl-C at the patched point."""


def _context(root: Path, source: str, files: Any = None) -> CrawlContext:
    files = files if files is not None else SimpleNamespace()
    files.index = FileIndex(root)  # the context commits it with every checkpoint commit
    checkpoint = Checkpoint(root / "state" / f"crawl-{source}.sqlite")
    return CrawlContext(
        root=root,
        source=source,
        settings={},
        dry_run=False,
        refresh=False,
        limit=None,
        http=None,  # type: ignore[arg-type]  # these paths never fetch
        checkpoint=checkpoint,
        files=files,
        stats=Counter(),
        log=logging.getLogger("test.crawl_resume"),
    )


class _RecordingDb:
    """Wraps the checkpoint's connection to log commits next to the fsyncs."""

    def __init__(self, db: sqlite3.Connection, events: list[tuple[str, Any]]) -> None:
        self._db = db
        self._events = events

    def commit(self) -> None:
        self._events.append(("commit", None))
        self._db.commit()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._db, name)


def _record_fsyncs(
    monkeypatch: pytest.MonkeyPatch, events: list[tuple[str, Any]]
) -> None:
    real = os.fsync

    def fsync(fd: int) -> None:
        info = os.fstat(fd)
        events.append(("fsync", "dir" if stat.S_ISDIR(info.st_mode) else info.st_ino))
        real(fd)

    monkeypatch.setattr(os, "fsync", fsync)


# --------------------------------------------------------------------------- durability


def test_checkpoint_commit_fsyncs_records_first_in_batches(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx = _context(tmp_path, "demo")
    checkpoint = ctx.checkpoint
    assert checkpoint.db.execute("PRAGMA synchronous").fetchone()[0] == 2  # FULL
    events: list[tuple[str, Any]] = []
    checkpoint.db = _RecordingDb(checkpoint.db, events)  # type: ignore[assignment]
    _record_fsyncs(monkeypatch, events)

    for number in range(450):
        ctx.emit(new_record("demo", f"r{number}", kind="record"))
        checkpoint.mark(f"item:{number}", "done")
    records_inode = os.stat(tmp_path / "records" / "demo.jsonl").st_ino
    commits = [i for i, (kind, _) in enumerate(events) if kind == "commit"]
    assert len(commits) == 2  # batches of 200 changes, not one commit per item
    for index in commits:  # every commit is preceded by the fsync of the records it covers
        assert events[index - 1] in (("fsync", records_inode), ("fsync", "dir"))
        assert ("fsync", records_inode) in events[max(0, index - 2) : index]
    file_syncs = [e for e in events if e == ("fsync", records_inode)]
    assert len(file_syncs) == len(commits)  # batched: one fsync per commit, not per append

    events.clear()
    checkpoint.commit()  # the last 50 items: their records are synced first
    assert events == [("fsync", records_inode), ("commit", None)]
    events.clear()
    checkpoint.commit()  # nothing appended since: no fsync
    assert events == [("commit", None)]

    events.clear()
    ctx.emit(new_record("demo", "last", kind="record"))
    ctx.close()  # Run.finish closes the stores before the checkpoint's final commit
    checkpoint.close()
    assert events[0] == ("fsync", records_inode)
    assert events[-1] == ("commit", None)
    stored = {record["id"] for record in iter_jsonl(tmp_path / "records" / "demo.jsonl")}
    done = set(Checkpoint(tmp_path / "state" / "crawl-demo.sqlite").keys(status="done"))
    assert len(stored) == 451 and len(done) == 450


def test_compaction_fsyncs_the_directory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx = _context(tmp_path, "demo")
    ctx.emit(new_record("demo", "a", kind="record"))
    ctx.emit({**new_record("demo", "a", kind="record"), "kind": "file"})
    events: list[tuple[str, Any]] = []
    _record_fsyncs(monkeypatch, events)
    assert ctx.records.compact() == 1
    assert events[-1] == ("fsync", "dir")
    ctx.close()
    ctx.checkpoint.close()


def test_a_checkpoint_commit_commits_the_downloads_it_covers(tmp_path: Path) -> None:
    """A download registered before a ``done`` mark is indexed once that mark is durable, so a
    kill never makes the next run fetch it again."""
    ctx = _context(tmp_path, "demo")
    ctx.files.index.register("https://x/a.pdf", "demo/a.pdf", "a" * 64, 3, "application/pdf", source="demo")
    ctx.checkpoint.mark("item:a", "done")
    ctx.checkpoint.commit()  # no close: the process is killed right after
    other = sqlite3.connect(tmp_path / "state" / "files.sqlite")
    assert other.execute("SELECT path FROM files").fetchall() == [("demo/a.pdf",)]


# --------------------------------------------------------------------------- sdh


class _CatalogueFiles:
    async def download(self, url: str, rel_dir: str, **_: Any) -> dict[str, Any]:
        return {"path": "", "url": url, "sha256": "s" * 64}


def _sdh(ctx: CrawlContext, monkeypatch: pytest.MonkeyPatch) -> sdh_module.SdhSource:
    def rows(data: bytes, workbook: str) -> list[SheetRow]:
        return [
            SheetRow(
                workbook=workbook,
                sheet="LV",
                row=index,
                fields={"name": f"Học viên {index}", "title": f"Đề tài {workbook} {index}", "cohort": "2015"},
                raw={},
                major="Kỹ thuật cơ khí",
            )
            for index in range(3)
        ]

    async def no_bytes(self: Any, url: str, ref: dict[str, Any]) -> bytes:
        return b""

    monkeypatch.setattr(sdh_module, "read_rows", rows)
    monkeypatch.setattr(sdh_module.SdhSource, "_bytes", no_bytes)
    source = sdh_module.SdhSource(ctx)
    source.moet, source.theses, source.programs = {}, {}, {}
    for position, url in enumerate(("https://sdh/a.xlsx", "https://sdh/b.xlsx")):
        ctx.checkpoint.push(f"catalogue:{url}", url, "catalogue", article="", article_title="", posted="",
                            position=position)
    return source


def test_sdh_catalogues_are_marked_done_only_after_their_records(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx = _context(tmp_path, "sdh", files=_CatalogueFiles())
    source = _sdh(ctx, monkeypatch)
    order: list[str] = []
    real_emit, real_mark = ctx.emit, ctx.checkpoint.mark

    def emit(record: dict[str, Any]) -> bool:
        order.append("emit")
        return real_emit(record)

    def killed_mark(*args: Any, **kwargs: Any) -> None:
        order.append("mark")
        raise Killed

    monkeypatch.setattr(ctx, "emit", emit)
    monkeypatch.setattr(ctx.checkpoint, "mark", killed_mark)
    with pytest.raises(Killed):  # killed at the first mark
        asyncio.run(source._catalogues())
    assert order == ["emit"] * 6 + ["mark"]
    assert len(ctx.records) == 6  # every merged record is written before any catalogue is done
    assert {item["key"] for item in ctx.checkpoint.pending(kind="catalogue")} == {
        "catalogue:https://sdh/a.xlsx",
        "catalogue:https://sdh/b.xlsx",
    }

    monkeypatch.setattr(ctx.checkpoint, "mark", real_mark)  # resume: rebuilt, then marked
    asyncio.run(source._catalogues())
    assert len(ctx.records) == 6
    assert not ctx.checkpoint.pending(kind="catalogue")
    assert set(ctx.checkpoint.keys(status="done", prefix="catalogue:")) == {
        "catalogue:https://sdh/a.xlsx",
        "catalogue:https://sdh/b.xlsx",
    }
    ctx.close()
    ctx.checkpoint.close()


# --------------------------------------------------------------------------- web learn_date


def test_web_learn_date_reruns_after_a_kill_mid_loop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx = _context(tmp_path, "web")
    guid = "0f0f0f0f-0000-0000-0000-000000000001"
    ids = []
    for number in range(3):
        ref = {"path": f"web/a/{number}.pdf", "url": f"https://a.hcmute.edu.vn/{number}.pdf",
               "sha256": f"{number}" * 64, "bytes": 1, "mime": "application/pdf"}
        context = {"page": f"https://a.hcmute.edu.vn/p{number}", "article": {"platform": "aspnet", "id": guid}}
        ids.append(emit_file_record(ctx, ref, context)["id"])
    ctx.checkpoint.meta_set(f"arec:{guid}", ids)
    web = SimpleNamespace(ctx=ctx)

    calls = 0

    def dying(*args: Any, **kwargs: Any) -> Any:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise Killed
        return emit_file_record(*args, **kwargs)

    monkeypatch.setattr(web_module, "emit_file_record", dying)
    with pytest.raises(Killed):
        web_module.WebSource.learn_date(web, guid, "2014-03-05")  # type: ignore[arg-type]
    assert ctx.checkpoint.meta_get(f"adate:{guid}") is None  # the phase is not recorded as done
    assert ctx.checkpoint.meta_get(f"arec:{guid}") == ids

    def dated(record_id: str) -> str | None:
        record = ctx.records.get(record_id) or {}
        return record["source_metadata"]["context"]["article"].get("date")

    assert [dated(i) for i in ids] == ["2014-03-05", None, None]

    monkeypatch.setattr(web_module, "emit_file_record", emit_file_record)
    web_module.WebSource.learn_date(web, guid, "2014-03-05")  # type: ignore[arg-type]
    assert [dated(i) for i in ids] == ["2014-03-05"] * 3
    assert ctx.checkpoint.meta_get(f"adate:{guid}") == "2014-03-05"
    assert ctx.checkpoint.meta_get(f"arec:{guid}") == []
    ctx.close()
    ctx.checkpoint.close()


# --------------------------------------------------------------------------- crawl-convert

_FILES = (  # url, path, sha, page, duplicate_of, on disk
    ("https://a.hcmute.edu.vn/f1.pdf", "web/a/f1.pdf", "1" * 64, "https://a.hcmute.edu.vn/p1", None, True),
    ("https://drive.google.com/uc?id=X", "web/drive/x.pdf", "2" * 64, "https://a.hcmute.edu.vn/p2", None, True),
    ("https://a.hcmute.edu.vn/f3.pdf", "web/a/f3.pdf", "3" * 64, "", None, True),
    ("https://a.hcmute.edu.vn/gone.pdf", "web/a/gone.pdf", "4" * 64, "https://a.hcmute.edu.vn/p4", None, False),
    ("https://b.hcmute.edu.vn/f1.pdf", "", "1" * 64, "https://b.hcmute.edu.vn/q1", "web/a/f1.pdf", True),
    ("https://b.hcmute.edu.vn/f3.pdf", "", "3" * 64, "https://b.hcmute.edu.vn/q3", "web/a/f3.pdf", True),
    ("https://c.hcmute.edu.vn/x.pdf", "", "2" * 64, "https://c.hcmute.edu.vn/q2", "web/drive/x.pdf", True),
)
_JOBS = (  # key, kind, url, data, state
    ("file:https://a.hcmute.edu.vn/f1.pdf", "file", "https://a.hcmute.edu.vn/f1.pdf",
     {"ref": "https://a.hcmute.edu.vn/p1", "page_title": "Trang 1", "label": "Tệp 1"}, "done"),
    ("gfile:X", "file", "https://drive.google.com/uc?id=X", {"drive": True, "subdir": "Khoa/2020"}, "done"),
    ("page:https://a.hcmute.edu.vn/p9", "page", "https://a.hcmute.edu.vn/p9", {}, "running"),
    ("page:https://a.hcmute.edu.vn/p8", "page", "https://a.hcmute.edu.vn/p8", {}, "failed"),
    ("tv:1", "tv_doc", "https://thuvienso/1", {}, "done"),
)


def _old_crawl(root: Path) -> None:
    root.mkdir(parents=True)
    db = sqlite3.connect(root / "state.sqlite")
    db.execute("CREATE TABLE jobs (key TEXT PRIMARY KEY, kind TEXT, url TEXT, data TEXT, state TEXT, "
               "error TEXT, updated REAL)")
    db.execute("CREATE TABLE files (url TEXT PRIMARY KEY, path TEXT, sha256 TEXT, bytes INTEGER, mime TEXT, "
               "title TEXT, source_page TEXT, duplicate_of TEXT, fetched_at REAL)")
    for number, (key, kind, url, data, state) in enumerate(_JOBS):
        db.execute("INSERT INTO jobs VALUES (?,?,?,?,?,?,?)",
                   (key, kind, url, json.dumps(data), state, "boom" if state == "failed" else None, 100.0 + number))
    for number, (url, path, sha, page, duplicate_of, on_disk) in enumerate(_FILES):
        db.execute("INSERT INTO files VALUES (?,?,?,?,?,?,?,?,?)",
                   (url, path or None, sha, 10, "application/pdf", url, page, duplicate_of, 1000.0 + number))
        if path and on_disk:
            (root / path).parent.mkdir(parents=True, exist_ok=True)
            (root / path).write_bytes(b"%PDF-1.4 " + sha.encode())
    db.commit()
    db.close()
    (root / "manifest.jsonl").write_text("{}\n")


def _convert(root: Path) -> None:
    config = parse_crawl_config(root, {"sources": {"web": {}, "drive": {}}})
    convert_module.convert(config, Console())


def _snapshot(root: Path) -> dict[str, Any]:
    def rows(path: Path, sql: str) -> list[tuple[Any, ...]]:
        if not path.exists():
            return []
        db = sqlite3.connect(path)
        try:
            return sorted(db.execute(sql).fetchall())
        finally:
            db.close()

    def store(folder: str, source: str, volatile: str) -> dict[str, Any]:
        return {
            obj["id"]: {k: v for k, v in obj.items() if k != volatile}
            for obj in iter_jsonl(root / folder / f"{source}.jsonl")
        }

    state = root / "state"
    return {
        "records": {s: store("records", s, "fetched_at") for s in ("web", "drive")},
        "failed": {s: store("failed", s, "at") for s in ("web", "drive")},
        "items": {s: rows(state / f"crawl-{s}.sqlite", "SELECT * FROM items") for s in ("web", "drive")},
        # ``pd:<sha>`` (the personal-data verdict cache) is left out: a hard kill can drop an
        # uncommitted entry and nothing recomputes it until that file is seen again; the verdict
        # itself lives in the record (``excluded``) and is compared there.
        "meta": {
            s: rows(state / f"crawl-{s}.sqlite", "SELECT * FROM meta WHERE name NOT LIKE 'pd:%'")
            for s in ("web", "drive")
        },
        "files": rows(state / "files.sqlite", "SELECT * FROM files"),
        "legacy": sorted(p.name for p in (root / "legacy").glob("*")),
        "root_state": (root / "state.sqlite").exists(),
    }


def _hard_kill_finish(self: Run) -> None:
    """What survives SIGKILL: appended bytes stay, uncommitted SQLite work is rolled back."""
    for ctx in self.contexts.values():
        for store in (ctx.records, ctx.categories, ctx.failures):
            if store._fd is not None:
                os.close(store._fd)
                store._fd = None
    for checkpoint in self.checkpoints:
        checkpoint.db.close()
    self.index.db.close()
    for fd in self.locks:
        os.close(fd)
    self.locks.clear()


@pytest.mark.parametrize(("kill_after", "hard"), [(1, True), (4, True), (4, False)])
def test_convert_rerun_after_crash_matches_uninterrupted(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, kill_after: int, hard: bool
) -> None:
    clean, crashed = tmp_path / "clean", tmp_path / "crashed"
    _old_crawl(clean)
    _old_crawl(crashed)
    _convert(clean)
    expected = _snapshot(clean)
    assert expected["legacy"] == ["manifest.jsonl", "state.sqlite"] and not expected["root_state"]
    assert set(expected["records"]["web"]) == {f"web:{'1' * 24}", f"web:{'3' * 24}"}
    assert set(expected["records"]["drive"]) == {f"drive:{'2' * 24}"}
    assert expected["records"]["web"][f"web:{'1' * 24}"]["source_metadata"]["urls"] == [
        "https://a.hcmute.edu.vn/f1.pdf", "https://b.hcmute.edu.vn/f1.pdf"]

    with monkeypatch.context() as patch:
        calls = 0

        def dying(*args: Any, **kwargs: Any) -> Any:
            nonlocal calls
            if calls == kill_after:
                raise Killed
            calls += 1
            return emit_file_record(*args, **kwargs)

        patch.setattr(convert_module, "emit_file_record", dying)
        if hard:
            patch.setattr(Run, "finish", _hard_kill_finish)
        with pytest.raises(Killed):
            _convert(crashed)
    partial = _snapshot(crashed)
    assert partial["root_state"] and partial["legacy"] == []  # nothing moved before the end
    assert partial["items"] == {"web": [], "drive": []}  # no `done` job before its record
    assert sum(len(r) for r in partial["records"].values()) == min(kill_after, 3)

    _convert(crashed)
    assert _snapshot(crashed) == expected


def test_a_download_never_holds_the_shared_file_index_locked(tmp_path: Path) -> None:
    """Two sources crawled by two processes share ``state/files.sqlite``: after one indexes a download
    (and goes on fetching, without a checkpoint commit), the other can still index its own."""
    first, second = FileIndex(tmp_path), FileIndex(tmp_path)
    second.db.execute("PRAGMA busy_timeout=100")  # fail fast instead of the 30 s wait
    first.register("https://a.example/1.pdf", "a/1.pdf", "s1", 1, "application/pdf", source="libopac")
    second.register("https://b.example/2.pdf", "b/2.pdf", "s2", 2, "application/pdf", source="thuvienso")
    assert first.lookup_url("https://b.example/2.pdf") is not None
    assert second.lookup_url("https://a.example/1.pdf") is not None
    first.close()
    second.close()
