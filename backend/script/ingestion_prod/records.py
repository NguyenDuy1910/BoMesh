"""The records layout: ``<root>/records/<source>.jsonl`` (the crawl's output) as corpus files.

Each record (``crawl.base.new_record``) yields its downloaded files of an
imported role as :class:`CorpusFile` (the record's title, kind, site and
faculty attached), or — a metadata-only record — one generated Markdown
document under ``<root>/ingest/generated/<source>/``. The record itself becomes
a :class:`RecordRow` and, written to the ledger, the snapshot a document's
``source_metadata`` holds. Records stream; only small facts stay in memory.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from script.ingestion_prod.corpus import CorpusFile
from script.ingestion_prod.crawl.store import (
    iter_categories,
    iter_records,
    store_sources,
)
from script.ingestion_prod.profile import ImportSettings

#: Normalised fields metadata completeness is measured on (present in most sources).
COMPLETENESS_FIELDS = ("title", "abstract", "authors", "issued", "document_type", "language", "keywords", "faculty")
#: The role of a generated record document (one per record).
RECORD_ROLE = "record"
_SAFE = re.compile(r"[^0-9A-Za-z._-]+")
#: Fields of a record that change on every crawl and do not change the record.
_VOLATILE = ("fetched_at",)


@dataclass(frozen=True, slots=True)
class RecordRow:
    """One record as the plan sees it (``records`` of the ledger)."""

    id: str
    source: str
    kind: str
    digest: str
    title: str | None
    #: Why the crawl excluded it (likely personal data), else ``None``.
    excluded: str | None
    #: Why nothing of it can be imported (no downloaded file), else ``None``.
    empty: str | None
    categories: tuple[str, ...]
    completeness: float
    #: The ``source_metadata`` snapshot, JSON (``None`` for excluded records).
    snapshot: str | None
    position: int


def record_sources(root: Path, settings: ImportSettings) -> list[str]:
    """The sources imported, in preference order (``[import] sources``, else by name)."""
    present = set(store_sources(root, "records"))
    if settings.sources:
        return [source for source in settings.sources if source in present]
    return sorted(present)


def load_categories(root: Path, sources: list[str]) -> dict[str, dict[str, Any]]:
    """Every category of ``sources`` by id: ``{id, name, path, kind, parent}``."""
    return {
        category["id"]: {
            "id": category["id"],
            "name": category.get("name") or "",
            "path": list(category.get("path") or ()),
            "kind": category.get("kind") or "",
            "parent": category.get("parent"),
            "moet_code": str(category.get("moet_code") or ""),
            "notation": str(category.get("notation") or ""),
            "related": list(category.get("related") or ()),
        }
        for category in iter_categories(root, sources)
    }


def record_digest(record: Mapping[str, Any]) -> str:
    stable = {key: value for key, value in record.items() if key not in _VOLATILE}
    return hashlib.sha256(json.dumps(stable, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def completeness(normalized: Mapping[str, Any]) -> float:
    filled = sum(1 for name in COMPLETENESS_FIELDS if _filled(normalized.get(name)))
    return round(filled / len(COMPLETENESS_FIELDS), 4)


def _filled(value: Any) -> bool:
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, list | dict):
        return bool(value)
    return value is not None


def snapshot(record: Mapping[str, Any], categories: Mapping[str, Mapping[str, Any]], digest: str) -> dict[str, Any]:
    """What ``document_profiles.source_metadata`` holds: raw and normalised fields kept apart."""
    return {
        "record": record["id"],
        "source": record.get("source"),
        "kind": record.get("kind"),
        "url": record.get("url") or None,
        "source_page": record.get("source_page") or None,
        "metadata": record.get("source_metadata") or {},
        "normalized": record.get("normalized") or {},
        "categories": [
            {key: categories[cid][key] for key in ("id", "name", "path", "kind", "moet_code", "notation") if categories[cid].get(key)}
            if cid in categories
            else {"id": cid}
            for cid in record.get("categories") or ()
        ],
        "fetched_at": record.get("fetched_at"),
        "digest": digest,
    }


def generated_path(record_id: str) -> str:
    """``ingest/generated/<source>/<record id made safe>.md`` (relative to the root)."""
    source, _, local = record_id.partition(":")
    safe = _SAFE.sub("_", local).strip("._") or hashlib.sha256(record_id.encode()).hexdigest()[:16]
    if len(safe) > 120:
        safe = f"{safe[:100]}-{hashlib.sha256(local.encode()).hexdigest()[:16]}"
    return f"ingest/generated/{_SAFE.sub('_', source)}/{safe}.md"


#: Labels of the generated record document's fact table, in order.
_FACTS = (
    ("authors", "Tác giả"),
    ("supervisors", "Người hướng dẫn"),
    ("issued", "Năm/ngày phát hành"),
    ("academic_year", "Năm học"),
    ("degree_level", "Bậc đào tạo"),
    ("faculty", "Khoa/Viện"),
    ("department", "Bộ môn"),
    ("program", "Ngành/Chương trình"),
    ("course", "Học phần"),
    ("semester", "Học kỳ"),
    ("research_field", "Lĩnh vực nghiên cứu"),
    ("keywords", "Từ khóa"),
    ("identifiers", "Mã định danh"),
    ("language", "Ngôn ngữ"),
    ("license", "Giấy phép"),
)


def record_markdown(record: Mapping[str, Any], categories: Mapping[str, Mapping[str, Any]]) -> str:
    """The generated document of a metadata-only record: its ``body_markdown`` when the
    source gave one, else its title, facts and abstract; then its categories and origin.
    Deterministic: the same record gives the same bytes."""
    normalized = record.get("normalized") or {}
    title = str(normalized.get("title") or record["id"]).strip()
    body = str(record.get("body_markdown") or "").strip()
    lines: list[str] = []
    if body:
        if not body.lstrip().startswith("#"):
            lines += [f"# {title}", ""]
        lines += [body, ""]
    else:
        lines += [f"# {title}", ""]
        facts = [(label, _text(normalized.get(name))) for name, label in _FACTS]
        facts = [(label, value) for label, value in facts if value]
        if facts:
            lines += ["| Thông tin | Giá trị |", "| --- | --- |"]
            lines += [f"| {label} | {_cell(value)} |" for label, value in facts]
            lines.append("")
        abstract = str(normalized.get("abstract") or "").strip()
        if abstract:
            lines += ["## Tóm tắt", "", abstract, ""]
    paths = []
    for cid in record.get("categories") or ():
        category = categories.get(cid)
        if category and category.get("kind") != "navigation":
            paths.append(" › ".join(category.get("path") or [category.get("name") or cid]))
    if paths:
        lines += ["## Phân loại của nguồn", ""] + [f"- {path}" for path in dict.fromkeys(paths)] + [""]
    if record.get("url"):
        lines += [f"Nguồn: {record['url']}", ""]
    return "\n".join(lines).rstrip() + "\n"


def _text(value: Any) -> str:
    if isinstance(value, dict):
        return "; ".join(f"{key}: {_text(item)}" for key, item in value.items() if _text(item))
    if isinstance(value, list):
        return "; ".join(_text(item) for item in value if _text(item))
    if value is None:
        return ""
    return " ".join(str(value).split())


def _cell(value: str) -> str:
    return value.replace("|", "\\|")


def scan_records(
    root: Path,
    sources: list[str],
    settings: ImportSettings,
    categories: Mapping[str, Mapping[str, Any]],
    *,
    write: bool,
) -> Iterator[tuple[RecordRow, list[CorpusFile]]]:
    """Each record of ``sources`` (in order) with its importable files.

    ``write`` writes each generated record document whose bytes changed (``plan
    --apply``); a dry run only hashes them.
    """
    position = 0
    for record in iter_records(root, sources):
        record_id = str(record["id"])
        source = str(record.get("source") or record_id.partition(":")[0])
        normalized = record.get("normalized") or {}
        metadata = record.get("source_metadata") or {}
        digest = record_digest(record)
        excluded = record.get("excluded")
        reason = None
        if excluded:
            reason = str(excluded.get("reason") if isinstance(excluded, dict) else excluded) or "excluded"
        facts = {
            "kind": normalized.get("document_type") or None,
            "title": normalized.get("title") or None,
            "record_id": record_id,
            "source": source,
            "site": str(metadata["site"]) if isinstance(metadata, dict) and metadata.get("site") else None,
            "faculty": normalized.get("faculty") or None,
            "url": record.get("url") or None,
            "source_page": record.get("source_page") or None,
        }
        files: list[CorpusFile] = []
        empty = None
        if reason is None:
            for ref in record.get("files") or ():
                if ref.get("role", "fulltext") not in settings.roles or not ref.get("path"):
                    continue
                files.append(_file(root, ref, facts))
            if not files and record.get("kind") == "record" and settings.record_documents:
                files.append(_generated(root, record, categories, facts, write=write))
            elif not files:
                empty = "no downloaded file" if record.get("kind") == "file" else "record documents are off"
        row = RecordRow(
            id=record_id,
            source=source,
            kind=str(record.get("kind") or "file"),
            digest=digest,
            title=facts["title"],
            excluded=reason,
            empty=empty,
            categories=tuple(str(cid) for cid in record.get("categories") or ()),
            completeness=completeness(normalized),
            snapshot=None
            if reason
            else json.dumps(snapshot(record, categories, digest), ensure_ascii=False, sort_keys=True),
            position=position,
        )
        position += 1
        yield row, files


def _file(root: Path, ref: Mapping[str, Any], facts: Mapping[str, Any]) -> CorpusFile:
    relative = str(ref["path"]).lstrip("/")
    try:
        stat = (root / relative).stat()
    except OSError:
        return CorpusFile(path=relative, size=int(ref.get("bytes") or 0), exists=False, role=ref.get("role"), **facts)
    trusted = bool(ref.get("sha256")) and ref.get("bytes") == stat.st_size
    return CorpusFile(
        path=relative,
        size=stat.st_size,
        mtime_ns=stat.st_mtime_ns,
        inode=f"{stat.st_dev}:{stat.st_ino}",
        sha256=str(ref["sha256"]) if trusted else None,
        role=str(ref.get("role") or "fulltext"),
        **{**facts, "url": ref.get("url") or facts["url"]},
    )


def _generated(
    root: Path,
    record: Mapping[str, Any],
    categories: Mapping[str, Mapping[str, Any]],
    facts: Mapping[str, Any],
    *,
    write: bool,
) -> CorpusFile:
    relative = generated_path(str(record["id"]))
    content = record_markdown(record, categories).encode("utf-8")
    sha256 = hashlib.sha256(content).hexdigest()
    path = root / relative
    mtime_ns, inode = 0, None
    if write:
        if not path.is_file() or path.read_bytes() != content:
            path.parent.mkdir(parents=True, exist_ok=True)
            temporary = path.with_suffix(".md.tmp")
            temporary.write_bytes(content)
            temporary.replace(path)
        stat = path.stat()
        mtime_ns, inode = stat.st_mtime_ns, f"{stat.st_dev}:{stat.st_ino}"
    return CorpusFile(
        path=relative,
        size=len(content),
        mtime_ns=mtime_ns,
        inode=inode,
        sha256=sha256,
        role=RECORD_ROLE,
        generated=True,
        **facts,
    )


__all__ = [
    "COMPLETENESS_FIELDS",
    "RECORD_ROLE",
    "RecordRow",
    "completeness",
    "generated_path",
    "load_categories",
    "record_digest",
    "record_markdown",
    "record_sources",
    "scan_records",
    "snapshot",
]
