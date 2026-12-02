"""The profile's ledger (``<root>/ingest/state.sqlite``): what the plan found and where each document is.

``records``: every record of the records layout the last applied plan read,
with its verdict and the ``source_metadata`` snapshot its document receives.
``files``: every corpus path the last applied plan saw, with its verdict and
the facts worth not reading again (``sha256``, PDF pages). ``documents``: one
row per content (``sha256``) the plan imports, and its life:

    planned ─import─▶ imported ─cohort─▶ queued ─run─▶ analyzed | failed | not_selected
       │                  ▲                  │
       └▶ import_failed ──┘ (retried)        └─ cancelled or interrupted task ─▶ imported (taken again)

A cohort run ANALYZES (the documents are unpublished: no contextualization, no
embedding); ``analyzed`` documents carry the assessment the run stored (verdict,
value, flags, reasons, near-duplicates), copied from ``document_profiles``.
``failed`` rows go back to ``imported`` through ``retry``; ``dropped`` rows were
planned but a later plan no longer imports them. ``runs``: the cohort runs the
script created. The ledger is local and resumable; the database stays the source
of truth (``import`` and ``process`` reconcile with it).
"""

from __future__ import annotations

import json
import sqlite3
from collections import Counter
from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from script.ingestion_prod.corpus import IMPORT, Cached, PlannedFile
from script.ingestion_prod.records import RecordRow

SCHEMA_VERSION = "3"

PLANNED, IMPORT_FAILED, IMPORTED = "planned", "import_failed", "imported"
QUEUED, ANALYZED, FAILED, NOT_SELECTED, DROPPED = (
    "queued",
    "analyzed",
    "failed",
    "not_selected",
    "dropped",
)
#: States whose document exists in the workspace.
IN_WORKSPACE = (IMPORTED, QUEUED, ANALYZED, FAILED, NOT_SELECTED)
#: Columns schema 3 added to ``documents`` (an upgraded schema-2 ledger gains them).
_V3_COLUMNS = (
    "verdict TEXT",
    "assessment_value TEXT",
    "flags TEXT",
    "reasons TEXT",
    "duplicates TEXT",
    "assessed_at TEXT",
    "acknowledged_note TEXT",
)
#: The error class of a task whose worker died under it (``run_engine.INTERRUPTED``).
INTERRUPTED = "interrupted"

_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files (
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime_ns INTEGER NOT NULL,
    inode TEXT,
    sha256 TEXT,
    pages INTEGER,
    exists_on_disk INTEGER NOT NULL,
    url TEXT,
    source_page TEXT,
    kind TEXT,
    title TEXT,
    verdict TEXT NOT NULL,
    reason TEXT,
    folder TEXT,
    position INTEGER NOT NULL,
    record_id TEXT,
    source TEXT,
    role TEXT
);
CREATE INDEX IF NOT EXISTS files_path ON files (path);
CREATE INDEX IF NOT EXISTS files_sha256 ON files (sha256);
CREATE INDEX IF NOT EXISTS files_record ON files (record_id);
CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    kind TEXT NOT NULL,
    digest TEXT NOT NULL,
    title TEXT,
    verdict TEXT NOT NULL,
    reason TEXT,
    categories TEXT NOT NULL,
    completeness REAL NOT NULL,
    snapshot TEXT,
    position INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS records_source ON records (source, verdict);
CREATE TABLE IF NOT EXISTS documents (
    sha256 TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    folder TEXT NOT NULL,
    display_name TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    position INTEGER NOT NULL,
    state TEXT NOT NULL,
    item_id TEXT UNIQUE,
    run_id TEXT,
    error_class TEXT,
    error TEXT,
    imported_at TEXT,
    processed_at TEXT,
    published_at TEXT,
    record_id TEXT,
    source TEXT,
    role TEXT,
    generated INTEGER NOT NULL DEFAULT 0,
    applied_digest TEXT,
    applied_title TEXT,
    applied_summary TEXT,
    verdict TEXT,
    assessment_value TEXT,
    flags TEXT,
    reasons TEXT,
    duplicates TEXT,
    assessed_at TEXT,
    acknowledged_note TEXT
);
CREATE INDEX IF NOT EXISTS documents_record ON documents (record_id);
CREATE INDEX IF NOT EXISTS documents_state ON documents (state, position);
CREATE INDEX IF NOT EXISTS documents_run ON documents (run_id);
CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY,
    cohort INTEGER NOT NULL,
    item_count INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL,
    finished_at TEXT
);
"""


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class LedgerError(RuntimeError):
    pass


@dataclass(frozen=True, slots=True)
class Document:
    sha256: str
    path: str
    folder: str
    display_name: str
    ext: str
    size: int
    position: int
    state: str
    item_id: str | None
    run_id: str | None
    error_class: str | None
    error: str | None
    published_at: str | None
    record_id: str | None = None
    source: str | None = None
    role: str | None = None
    generated: bool = False
    applied_digest: str | None = None
    applied_title: str | None = None
    applied_summary: str | None = None
    #: The run's assessment (``ok``, ``review``, ``reject``; ``None`` until analyzed and copied).
    verdict: str | None = None
    assessment_value: str | None = None
    flags: tuple[str, ...] = ()
    reasons: tuple[str, ...] = ()
    #: Item ids of the near-duplicates the assessment names.
    duplicates: tuple[str, ...] = ()
    #: The note this script published the document with despite its flags.
    acknowledged_note: str | None = None


@dataclass(frozen=True, slots=True)
class PlanChanges:
    """What applying a plan changed in ``documents``."""

    added: int
    updated: int
    dropped: int
    #: Imported documents whose plan now names another folder (they are not moved).
    moved_after_import: tuple[tuple[str, str, str], ...]


@dataclass(frozen=True, slots=True)
class Outcome:
    """One document's task in a cohort run."""

    status: str  # queued, running, succeeded, failed, cancelled, NOT_SELECTED
    error_class: str | None = None
    error: str | None = None


@dataclass(frozen=True, slots=True)
class Assessment:
    """A document's assessment as ``document_profiles`` holds it for its current revision."""

    verdict: str
    value: str | None = None
    flags: tuple[str, ...] = ()
    reasons: tuple[str, ...] = ()
    duplicates: tuple[str, ...] = ()


class Ledger:
    def __init__(self, connection: sqlite3.Connection, path: Path) -> None:
        self._db = connection
        self.path = path

    @classmethod
    def open(cls, path: Path, *, workspace: str) -> Ledger:
        """Open (creating it) the ledger of ``workspace``; refuses another workspace's."""
        path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(path, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=FULL")  # a commit survives power loss, not only a kill
        has_meta = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'"
        ).fetchone()
        held = (
            connection.execute("SELECT value FROM meta WHERE key = 'schema_version'").fetchone()
            if has_meta
            else None
        )
        if held is not None and held[0] == "2":
            _upgrade_from_2(connection)
        elif held is not None and held[0] != SCHEMA_VERSION:
            connection.close()
            raise LedgerError(f"{path}: ledger schema {held[0]}, expected {SCHEMA_VERSION}")
        connection.executescript(_SCHEMA)
        ledger = cls(connection, path)
        version = ledger.meta("schema_version")
        if version is None:
            ledger.set_meta("schema_version", SCHEMA_VERSION)
        elif version != SCHEMA_VERSION:
            raise LedgerError(f"{path}: ledger schema {version}, expected {SCHEMA_VERSION}")
        owner = ledger.meta("workspace")
        if owner is None:
            ledger.set_meta("workspace", workspace)
        elif owner != workspace:
            raise LedgerError(f"{path} belongs to workspace {owner!r}, not {workspace!r}")
        return ledger

    def close(self) -> None:
        self._db.close()

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        self._db.execute("BEGIN IMMEDIATE")
        try:
            yield self._db
        except BaseException:
            self._db.execute("ROLLBACK")
            raise
        self._db.execute("COMMIT")

    # -- meta ------------------------------------------------------------------

    def meta(self, key: str) -> str | None:
        row = self._db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return None if row is None else str(row[0])

    def set_meta(self, key: str, value: str | None) -> None:
        if value is None:
            self._db.execute("DELETE FROM meta WHERE key = ?", (key,))
        else:
            self._db.execute(
                "INSERT INTO meta (key, value) VALUES (?, ?)"
                " ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                (key, value),
            )

    # -- plan ------------------------------------------------------------------

    def cache(self) -> dict[str, Cached]:
        return {
            row["path"]: Cached(row["size"], row["mtime_ns"], row["sha256"], row["pages"])
            for row in self._db.execute("SELECT path, size, mtime_ns, sha256, pages FROM files")
        }

    def apply_plan(
        self,
        planned: Sequence[PlannedFile],
        *,
        records: Iterable[RecordRow] | None = None,
        verdicts: Mapping[str, tuple[str, str | None]] | None = None,
    ) -> PlanChanges:
        """Replace ``files`` with ``planned`` and bring ``documents`` in line.

        New contents become ``planned``. A document not imported yet follows
        the plan (path, folder, name, order) or is ``dropped`` when the plan no
        longer imports it; an imported one keeps its folder (reported when the
        plan now names another). ``records`` replaces the records table and
        ``verdicts`` settles each record's verdict (``import``, ``duplicate``,
        ``excluded``) and reason. One transaction: a kill leaves the previous plan.
        """
        imports = {entry.file.sha256: entry for entry in planned if entry.verdict == IMPORT}
        added = updated = dropped = 0
        moved: list[tuple[str, str, str]] = []
        with self.transaction() as db:
            if records is not None:
                _replace_records(db, records)
            db.execute("DELETE FROM files")
            db.executemany(
                "INSERT INTO files VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (
                        entry.file.path,
                        entry.file.size,
                        entry.file.mtime_ns,
                        entry.file.inode,
                        entry.file.sha256,
                        entry.pages,
                        int(entry.file.exists),
                        entry.file.url,
                        entry.file.source_page,
                        entry.file.kind,
                        entry.file.title,
                        entry.verdict,
                        entry.reason,
                        entry.folder,
                        entry.position,
                        entry.file.record_id,
                        entry.file.source,
                        entry.file.role,
                    )
                    for entry in planned
                ],
            )
            existing = {
                row["sha256"]: row
                for row in db.execute("SELECT sha256, state, folder, path FROM documents")
            }
            for sha256, entry in imports.items():
                assert sha256 is not None and entry.folder is not None
                row = existing.get(sha256)
                values = (
                    entry.file.path,
                    entry.folder,
                    entry.display_name,
                    entry.file.ext,
                    entry.file.size,
                    entry.position,
                    entry.file.record_id,
                    entry.file.source,
                    entry.file.role,
                    int(entry.file.generated),
                )
                if row is None:
                    db.execute(
                        "INSERT INTO documents (path, folder, display_name, ext, size, position,"
                        " record_id, source, role, generated, sha256, state)"
                        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (*values, sha256, PLANNED),
                    )
                    added += 1
                elif row["state"] in (PLANNED, IMPORT_FAILED, DROPPED):
                    db.execute(
                        "UPDATE documents SET path = ?, folder = ?, display_name = ?, ext = ?,"
                        " size = ?, position = ?, record_id = ?, source = ?, role = ?, generated = ?,"
                        " state = CASE WHEN state = ? THEN ? ELSE state END"
                        " WHERE sha256 = ?",
                        (*values, DROPPED, PLANNED, sha256),
                    )
                    updated += 1
                else:
                    if row["folder"] != entry.folder:
                        moved.append((row["path"], row["folder"], entry.folder))
                    db.execute(
                        "UPDATE documents SET position = ?, record_id = ?, source = ?, role = ?"
                        " WHERE sha256 = ?",
                        (entry.position, entry.file.record_id, entry.file.source, entry.file.role, sha256),
                    )
            for sha256, row in existing.items():
                if sha256 not in imports and row["state"] in (PLANNED, IMPORT_FAILED):
                    db.execute(
                        "UPDATE documents SET state = ? WHERE sha256 = ?", (DROPPED, sha256)
                    )
                    dropped += 1
            if verdicts:
                db.executemany(
                    "UPDATE records SET verdict = ?, reason = ? WHERE id = ? AND verdict = 'pending'",
                    [(verdict, reason, record_id) for record_id, (verdict, reason) in verdicts.items()],
                )
            self.set_meta("planned_at", now())
        return PlanChanges(added, updated, dropped, tuple(moved))

    # -- records ---------------------------------------------------------------

    def record(self, record_id: str) -> tuple[str, dict[str, Any]] | None:
        """A record's digest and ``source_metadata`` snapshot; ``None`` when the plan has none."""
        row = self._db.execute("SELECT digest, snapshot FROM records WHERE id = ?", (record_id,)).fetchone()
        if row is None or row["snapshot"] is None:
            return None
        return row["digest"], json.loads(row["snapshot"])

    def sharing(self, sha256: str, record_id: str) -> list[str]:
        """Other records whose file has this content (duplicates the document stands for)."""
        return [
            row[0]
            for row in self._db.execute(
                "SELECT DISTINCT record_id FROM files WHERE sha256 = ? AND record_id IS NOT NULL"
                " AND record_id != ? ORDER BY record_id",
                (sha256, record_id),
            )
        ]

    def kept(self) -> dict[tuple[str, str], str]:
        """``(record, role)`` → content of the document already in the workspace."""
        return {
            (row["record_id"], row["role"] or ""): row["sha256"]
            for row in self._db.execute(
                f"SELECT record_id, role, sha256 FROM documents WHERE record_id IS NOT NULL"
                f" AND state IN ({','.join('?' * len(IN_WORKSPACE))})",
                IN_WORKSPACE,
            )
        }

    def stale_metadata(self) -> list[Document]:
        """Documents in the workspace whose record changed since its metadata was applied."""
        return [
            _document(row)
            for row in self._db.execute(
                "SELECT d.* FROM documents d JOIN records r ON r.id = d.record_id"
                f" WHERE d.state IN ({','.join('?' * len(IN_WORKSPACE))})"
                " AND r.snapshot IS NOT NULL AND d.applied_digest IS NOT r.digest"
                " ORDER BY d.position",
                IN_WORKSPACE,
            )
        ]

    def mark_applied(self, sha256: str, digest: str, title: str | None, summary: str | None) -> None:
        self._db.execute(
            "UPDATE documents SET applied_digest = ?, applied_title = ?, applied_summary = ? WHERE sha256 = ?",
            (digest, title, summary, sha256),
        )

    def planned_folders(self) -> list[str]:
        return [
            row[0]
            for row in self._db.execute(
                "SELECT DISTINCT folder FROM documents WHERE state != ? ORDER BY folder", (DROPPED,)
            )
        ]

    # -- documents -------------------------------------------------------------

    def documents(
        self,
        states: Iterable[str] | None = None,
        *,
        limit: int | None = None,
        exclude: Iterable[str] = (),
    ) -> list[Document]:
        sql = "SELECT * FROM documents"
        params: list[Any] = []
        clauses = []
        if states is not None:
            states = tuple(states)
            clauses.append(f"state IN ({','.join('?' * len(states))})")
            params.extend(states)
        excluded = tuple(exclude)
        if excluded:
            clauses.append(f"sha256 NOT IN ({','.join('?' * len(excluded))})")
            params.extend(excluded)
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY position"
        if limit is not None:
            sql += " LIMIT ?"
            params.append(limit)
        return [_document(row) for row in self._db.execute(sql, params)]

    def count(self, *states: str) -> int:
        return int(
            self._db.execute(
                f"SELECT count(*) FROM documents WHERE state IN ({','.join('?' * len(states))})",
                states,
            ).fetchone()[0]
        )

    def mark_imported(self, sha256: str, item_id: str) -> None:
        self._db.execute(
            "UPDATE documents SET state = ?, item_id = ?, error = NULL, error_class = NULL,"
            " imported_at = ? WHERE sha256 = ?",
            (IMPORTED, item_id, now(), sha256),
        )

    def mark_import_failed(self, sha256: str, error: str) -> None:
        self._db.execute(
            "UPDATE documents SET state = ?, error = ? WHERE sha256 = ?",
            (IMPORT_FAILED, error[:2000], sha256),
        )

    def replan(self, sha256: str) -> None:
        """The document's Item is gone from the workspace: the next import creates it again."""
        self._db.execute(
            "UPDATE documents SET state = ?, item_id = NULL, run_id = NULL WHERE sha256 = ?",
            (PLANNED, sha256),
        )

    def by_item(self) -> dict[str, Document]:
        return {
            row["item_id"]: _document(row)
            for row in self._db.execute("SELECT * FROM documents WHERE item_id IS NOT NULL")
        }

    # -- runs ------------------------------------------------------------------

    def record_run(self, run_id: str, item_ids: Sequence[str], *, status: str = "queued") -> int:
        """A cohort run took ``item_ids``; returns its cohort number."""
        with self.transaction() as db:
            cohort = int(db.execute("SELECT coalesce(max(cohort), 0) + 1 FROM runs").fetchone()[0])
            db.execute(
                "INSERT INTO runs (run_id, cohort, item_count, created_at, status)"
                " VALUES (?, ?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING",
                (run_id, cohort, len(item_ids), now(), status),
            )
            db.executemany(
                "UPDATE documents SET state = ?, run_id = ?, error_class = NULL, error = NULL,"
                " assessed_at = NULL WHERE item_id = ?",
                [(QUEUED, run_id, item_id) for item_id in item_ids],
            )
        return cohort

    def next_cohort(self) -> int:
        """The number :meth:`record_run` gives the next cohort."""
        return int(self._db.execute("SELECT coalesce(max(cohort), 0) + 1 FROM runs").fetchone()[0])

    def open_runs(self) -> list[str]:
        return [
            row[0]
            for row in self._db.execute(
                "SELECT run_id FROM runs WHERE finished_at IS NULL ORDER BY cohort"
            )
        ]

    def runs(self) -> list[sqlite3.Row]:
        return list(self._db.execute("SELECT * FROM runs ORDER BY cohort"))

    def record_outcomes(
        self,
        run_id: str,
        outcomes: Mapping[str, Outcome],
        *,
        run_status: str,
        finished: bool,
    ) -> Counter[str]:
        """Record each queued document's task; a finished run settles every document it held."""
        changed: Counter[str] = Counter()
        with self.transaction() as db:
            rows = db.execute(
                "SELECT sha256, item_id FROM documents WHERE run_id = ? AND state = ?",
                (run_id, QUEUED),
            ).fetchall()
            for row in rows:
                outcome = outcomes.get(row["item_id"])
                state = _state(outcome, finished=finished)
                if state is None:
                    continue
                changed[state] += 1
                db.execute(
                    "UPDATE documents SET state = ?, error_class = ?, error = ?, assessed_at = NULL,"
                    " processed_at = ?, run_id = CASE WHEN ? = ? THEN NULL ELSE run_id END"
                    " WHERE sha256 = ?",
                    (
                        state,
                        outcome.error_class if outcome else None,
                        (outcome.error or "")[:2000] if outcome and outcome.error else None,
                        now() if state in (ANALYZED, FAILED, NOT_SELECTED) else None,
                        state,
                        IMPORTED,
                        row["sha256"],
                    ),
                )
            db.execute(
                "UPDATE runs SET status = ?, finished_at = CASE WHEN ? THEN ? ELSE finished_at END"
                " WHERE run_id = ?",
                (run_status, int(finished), now(), run_id),
            )
        return changed

    def adopt(self, item_id: str, run_id: str) -> None:
        """A document the database shows in a bulk run the ledger did not record."""
        with self.transaction() as db:
            # An aggregate SELECT always yields a row: the conflict clause keeps one row per run.
            db.execute(
                "INSERT INTO runs (run_id, cohort, item_count, created_at, status)"
                " SELECT ?, coalesce(max(cohort), 0) + 1, 1, ?, 'queued' FROM runs WHERE true"
                " ON CONFLICT (run_id) DO UPDATE SET item_count = item_count + 1",
                (run_id, now()),
            )
            db.execute(
                "UPDATE documents SET state = ?, run_id = ? WHERE item_id = ?",
                (QUEUED, run_id, item_id),
            )

    def requeue(self, error_classes: Iterable[str]) -> int:
        """Failed documents of ``error_classes`` (``*`` = all) wait for the next cohort again."""
        classes = tuple(error_classes)
        sql = "UPDATE documents SET state = ?, run_id = NULL WHERE state = ?"
        params: list[Any] = [IMPORTED, FAILED]
        if "*" not in classes:
            sql += f" AND coalesce(error_class, '') IN ({','.join('?' * len(classes))})"
            params.extend(classes)
        return self._db.execute(sql, params).rowcount

    def mark_published(self, item_id: str, *, note: str | None = None) -> None:
        """Published by this script; ``note`` = the acknowledgement it published (or released) a
        flagged document with."""
        self._db.execute(
            "UPDATE documents SET published_at = coalesce(published_at, ?),"
            " acknowledged_note = coalesce(?, acknowledged_note) WHERE item_id = ?",
            (now(), note, item_id),
        )

    def record_index_outcomes(self, outcomes: Mapping[str, Outcome]) -> int:
        """Index tasks of published, analyzed documents (index runs): a failure makes the
        document ``failed`` (``retry`` + ``process`` index it again: a run over a published
        document indexes it); how many. An interrupted or cancelled task leaves it ``analyzed``
        (the next ``publish`` runs the published documents left unindexed again), as does success."""
        failures = [
            (outcome.error_class, outcome.error[:2000] if outcome.error else None, now(), item_id, ANALYZED)
            for item_id, outcome in outcomes.items()
            if _state(outcome, finished=True) == FAILED
        ]
        with self.transaction() as db:
            return sum(
                db.execute(
                    f"UPDATE documents SET state = '{FAILED}', error_class = ?, error = ?, run_id = NULL,"
                    " processed_at = ? WHERE item_id = ? AND state = ? AND published_at IS NOT NULL",
                    failure,
                ).rowcount
                for failure in failures
            )

    # -- assessments -----------------------------------------------------------

    def unassessed(self) -> list[str]:
        """Item ids of analyzed documents whose assessment is not copied yet."""
        return [
            row[0]
            for row in self._db.execute(
                "SELECT item_id FROM documents WHERE state = ? AND assessed_at IS NULL"
                " AND item_id IS NOT NULL ORDER BY position",
                (ANALYZED,),
            )
        ]

    def record_assessments(self, assessments: Mapping[str, Assessment | None]) -> None:
        """Copy each document's assessment (``None``: the database holds none for its revision)."""
        stamp = now()
        with self.transaction() as db:
            db.executemany(
                "UPDATE documents SET verdict = ?, assessment_value = ?, flags = ?, reasons = ?,"
                " duplicates = ?, assessed_at = ? WHERE item_id = ?",
                [
                    (
                        held.verdict if held else None,
                        held.value if held else None,
                        ",".join(held.flags) if held and held.flags else None,
                        json.dumps(list(held.reasons), ensure_ascii=False) if held and held.reasons else None,
                        json.dumps(list(held.duplicates)) if held and held.duplicates else None,
                        stamp,
                        item_id,
                    )
                    for item_id, held in assessments.items()
                ],
            )

    # -- summaries -------------------------------------------------------------

    def group_counts(self, column: str, table: str = "documents", where: str = "") -> list[tuple[Any, int]]:
        assert column.replace("_", "").isalnum() and table in ("documents", "files", "records")
        sql = f"SELECT {column}, count(*) FROM {table}"
        if where:
            sql += f" WHERE {where}"
        sql += f" GROUP BY {column} ORDER BY count(*) DESC, {column}"
        return [(row[0], int(row[1])) for row in self._db.execute(sql)]

    def query(self, sql: str, params: Sequence[Any] = ()) -> list[sqlite3.Row]:
        return list(self._db.execute(sql, params))


def _replace_records(db: sqlite3.Connection, rows: Iterable[RecordRow], *, batch: int = 2000) -> None:
    """Replace ``records`` with ``rows``, every verdict ``pending`` until settled."""
    insert = "INSERT OR REPLACE INTO records VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    db.execute("DELETE FROM records")
    pending: list[tuple[Any, ...]] = []
    for row in rows:
        pending.append(
            (
                row.id,
                row.source,
                row.kind,
                row.digest,
                row.title,
                "excluded" if row.excluded else "skipped" if row.empty else "pending",
                row.excluded or row.empty,
                json.dumps(list(row.categories), ensure_ascii=False),
                row.completeness,
                row.snapshot,
                row.position,
            )
        )
        if len(pending) >= batch:
            db.executemany(insert, pending)
            pending.clear()
    if pending:
        db.executemany(insert, pending)


def _state(outcome: Outcome | None, *, finished: bool) -> str | None:
    """The ledger state a task outcome leads to; ``None`` keeps the document ``queued``."""
    if outcome is None:
        return NOT_SELECTED if finished else None
    if outcome.status == "succeeded":
        return ANALYZED
    if outcome.status == "failed":
        # Its worker died under it (a hard kill; run_engine's ``interrupted`` class):
        # not the document's failure, so the next cohort takes it again.
        return IMPORTED if outcome.error_class == INTERRUPTED else FAILED
    if outcome.status == "cancelled":
        return IMPORTED
    if outcome.status == "NOT_SELECTED":
        return NOT_SELECTED
    # queued or running: a finished run left it behind (cancelled run) → taken again.
    return IMPORTED if finished else None


def _upgrade_from_2(db: sqlite3.Connection) -> None:
    """Schema 2 → 3: the assessment columns; a succeeded cohort task now means ``analyzed``."""
    db.execute("BEGIN IMMEDIATE")
    try:
        present = {row[1] for row in db.execute("PRAGMA table_info(documents)")}
        for column in _V3_COLUMNS:
            if column.split()[0] not in present:
                db.execute(f"ALTER TABLE documents ADD COLUMN {column}")
        db.execute("UPDATE documents SET state = ? WHERE state = 'processed'", (ANALYZED,))
        db.execute("UPDATE meta SET value = ? WHERE key = 'schema_version'", (SCHEMA_VERSION,))
    except BaseException:
        db.execute("ROLLBACK")
        raise
    db.execute("COMMIT")


def _document(row: sqlite3.Row) -> Document:
    return Document(
        sha256=row["sha256"],
        path=row["path"],
        folder=row["folder"],
        display_name=row["display_name"],
        ext=row["ext"],
        size=row["size"],
        position=row["position"],
        state=row["state"],
        item_id=row["item_id"],
        run_id=row["run_id"],
        error_class=row["error_class"],
        error=row["error"],
        published_at=row["published_at"],
        record_id=row["record_id"],
        source=row["source"],
        role=row["role"],
        generated=bool(row["generated"]),
        applied_digest=row["applied_digest"],
        applied_title=row["applied_title"],
        applied_summary=row["applied_summary"],
        verdict=row["verdict"],
        assessment_value=row["assessment_value"],
        flags=tuple(row["flags"].split(",")) if row["flags"] else (),
        reasons=tuple(json.loads(row["reasons"])) if row["reasons"] else (),
        duplicates=tuple(json.loads(row["duplicates"])) if row["duplicates"] else (),
        acknowledged_note=row["acknowledged_note"],
    )


__all__ = [
    "ANALYZED",
    "DROPPED",
    "FAILED",
    "IMPORTED",
    "IMPORT_FAILED",
    "IN_WORKSPACE",
    "NOT_SELECTED",
    "PLANNED",
    "QUEUED",
    "Assessment",
    "Document",
    "Ledger",
    "LedgerError",
    "Outcome",
    "PlanChanges",
]
