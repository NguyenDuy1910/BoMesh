"""Downloaded files: one index for the whole data root (``<root>/state/files.sqlite``).

The index maps every URL ever stored to its file (``path`` relative to the root, ``sha256``,
``bytes``, ``mime``) and every content hash to the first path that holds it, across all sources and
the old crawl (seeded by ``crawl convert``). A URL already in the index is never downloaded again
(``--refresh``: conditional GET); a new download whose content is already stored is deleted and
points at the existing file. Downloads stream to ``<file>.part``, are fsynced and are renamed only
after the type check (Content-Type, Content-Disposition and the first bytes) passed.
"""

from __future__ import annotations

import hashlib
import os
import sqlite3
import time
from collections import Counter
from collections.abc import Iterable
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

import httpx

from script.ingestion_prod.crawl.http import FetchError, InvalidFile, SourceHttp
from script.ingestion_prod.crawl.store import fsync_dir
from script.ingestion_prod.crawl.text import (
    DOC_EXTS,
    DOC_MIMES,
    filename_from_disposition,
    human_size,
    safe_segment,
    short_hash,
)
from script.ingestion_prod.crawl.urls import normalize

FileRef = dict[str, Any]

SCHEMA = """
CREATE TABLE IF NOT EXISTS files (
    url TEXT PRIMARY KEY, path TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL,
    mime TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', duplicate INTEGER NOT NULL DEFAULT 0,
    fetched_at REAL);
CREATE INDEX IF NOT EXISTS files_sha ON files(sha256, duplicate);
CREATE INDEX IF NOT EXISTS files_path ON files(path);
"""
# First bytes of the formats we keep; anything else (an HTML error page above all) is refused.
MAGIC: tuple[tuple[bytes, str], ...] = (
    (b"%PDF", "application/pdf"),
    (
        b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",
        "application/x-ole-storage",
    ),  # doc / xls / ppt
    (b"PK\x03\x04", "application/zip"),  # docx / xlsx / pptx / odt / epub / zip
    (b"Rar!\x1a\x07", "application/vnd.rar"),
    (b"7z\xbc\xaf\x27\x1c", "application/x-7z-compressed"),
    (b"{\\rtf", "application/rtf"),
)
DEFAULT_ACCEPT = frozenset(DOC_EXTS)


def sniff(head: bytes) -> str | None:
    for magic, mime in MAGIC:
        if head.startswith(magic):
            return mime
    return None


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


class FileIndex:
    """The data root's file index; one per process (every source of a run shares it)."""

    def __init__(self, root: Path, *, dry_run: bool = False) -> None:
        self.root = root
        path = root / "state" / "files.sqlite"
        if dry_run:
            self.db = sqlite3.connect(":memory:")
            if path.exists():
                source_db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
                source_db.backup(self.db)
                source_db.close()
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            self.db = sqlite3.connect(path, timeout=30)
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("PRAGMA synchronous=NORMAL")
        self.db.executescript(SCHEMA)
        self.claimed: set[str] = (
            set()
        )  # destinations being written by running downloads

    @staticmethod
    def canonical(url: str) -> str:
        return normalize(url) or url

    def lookup_url(self, url: str, role: str = "fulltext") -> FileRef | None:
        row = self.db.execute(
            "SELECT url, path, sha256, bytes, mime, duplicate FROM files WHERE url=?",
            (self.canonical(url),),
        ).fetchone()
        return self._ref(row, role) if row else None

    def lookup_sha(self, sha256: str) -> str | None:
        row = self.db.execute(
            "SELECT path FROM files WHERE sha256=? AND duplicate=0 LIMIT 1", (sha256,)
        ).fetchone()
        return row[0] if row else None

    def urls_of(self, sha256: str) -> list[str]:
        return [
            url
            for (url,) in self.db.execute(
                "SELECT url FROM files WHERE sha256=? AND url NOT LIKE 'file:%' ORDER BY fetched_at",
                (sha256,),
            )
        ]

    def owner_of(self, rel_path: str) -> str | None:
        row = self.db.execute(
            "SELECT url FROM files WHERE path=? AND duplicate=0", (rel_path,)
        ).fetchone()
        return row[0] if row else None

    @staticmethod
    def _ref(row: tuple[Any, ...], role: str) -> FileRef:
        url, path, sha, size, mime, duplicate = row
        ref: FileRef = {
            "path": path,
            "url": url,
            "sha256": sha,
            "bytes": size,
            "mime": mime,
            "role": role,
        }
        if duplicate:
            ref["duplicate_of"] = path
        return ref

    def register(
        self,
        url: str,
        path: str,
        sha256: str,
        size: int,
        mime: str,
        *,
        source: str,
        duplicate: bool = False,
        fetched_at: float | None = None,
        commit: bool = True,
    ) -> None:
        """Add one stored file to the index (downloads and the manifest conversion).

        Several crawl processes share ``files.sqlite`` (one per running source), so a download is
        committed at once: an open write transaction would hold the database's single write lock
        through the next downloads and make every other process fail with "database is locked".
        ``commit=False`` batches rows for the one-off manifest conversion, which commits at its end.
        """
        self.db.execute(
            "INSERT OR REPLACE INTO files(url, path, sha256, bytes, mime, source, duplicate, fetched_at) "
            "VALUES (?,?,?,?,?,?,?,?)",
            (
                url,
                path,
                sha256,
                size,
                mime,
                source,
                int(duplicate),
                fetched_at or time.time(),
            ),
        )
        if commit:
            self.db.commit()

    def commit(self) -> None:
        self.db.commit()

    def close(self) -> None:
        self.commit()
        self.db.close()


class FileStore:
    """``ctx.files``: downloads of one source into the shared :class:`FileIndex`."""

    def __init__(
        self,
        index: FileIndex,
        http: SourceHttp,
        *,
        source: str,
        dry_run: bool = False,
        refresh: bool = False,
        max_bytes: int = 300 << 20,
        stats: Counter[str] | None = None,
    ) -> None:
        self.index = index
        self.root = index.root
        self.http = http
        self.source = source
        self.dry_run = dry_run
        self.refresh = refresh
        self.max_bytes = max_bytes
        self.stats: Counter[str] = stats if stats is not None else Counter()

    # ----------------------------------------------------------------- lookup
    def lookup_url(self, url: str, role: str = "fulltext") -> FileRef | None:
        return self.index.lookup_url(url, role)

    def lookup_sha(self, sha256: str) -> str | None:
        return self.index.lookup_sha(sha256)

    def urls_of(self, sha256: str) -> list[str]:
        return self.index.urls_of(sha256)

    def register_local(
        self, rel_path: str, *, url: str = "", role: str = "fulltext", mime: str = ""
    ) -> FileRef:
        """Index a file already under the root (adapters that parse files of the old crawl)."""
        path = self.root / rel_path
        if url:
            known = self.lookup_url(url, role)
            if known and known["path"] == rel_path:
                return known
        sha = sha256_of(path)
        size = path.stat().st_size
        first = self.lookup_sha(sha)
        if not mime:
            with path.open("rb") as handle:
                mime = (
                    DOC_MIMES_BY_EXT.get(path.suffix.lower())
                    or sniff(handle.read(16))
                    or ""
                )
        key = self.index.canonical(url) if url else f"file:{rel_path}"
        duplicate = bool(first and first != rel_path)
        self.index.register(
            key,
            first if duplicate else rel_path,
            sha,
            size,
            mime,
            source=self.source,
            duplicate=duplicate,
        )
        ref: FileRef = {
            "path": first if duplicate else rel_path,
            "url": url,
            "sha256": sha,
            "bytes": size,
            "mime": mime,
            "role": role,
        }
        if duplicate:
            ref["duplicate_of"] = first
        return ref

    # --------------------------------------------------------------- download
    async def download(
        self,
        url: str,
        rel_dir: str,
        *,
        name: str | None = None,
        role: str = "fulltext",
        referer: str | None = None,
        accept: Iterable[str] | None = None,
        robots: bool = True,
        title_hint: str = "",
        ext_hint: str = "",
        name_suffix_query: bool = True,
    ) -> FileRef:
        """Store the document at ``url`` under ``<root>/<rel_dir>/`` (see the module doc).

        ``name``: the file name to use (else Content-Disposition, the URL, ``title_hint`` + the type's
        extension); ``accept``: allowed extensions/MIME types (default: office/PDF/archive documents)."""
        canonical = self.index.canonical(url)
        known = self.lookup_url(canonical, role)
        if known and not self.refresh:
            self.stats["files_known"] += 1
            return known
        if self.dry_run:
            if known:
                return known
            self.stats["files_would_download"] += 1
            return {
                "path": "",
                "url": canonical,
                "sha256": "",
                "bytes": 0,
                "mime": "",
                "role": role,
            }
        headers: dict[str, str] = {}
        if referer:
            headers["Referer"] = referer
        if known:
            etag, modified = self.http.checkpoint.validators(canonical)
            if etag:
                headers["If-None-Match"] = etag
            if modified:
                headers["If-Modified-Since"] = modified
        allowed = frozenset(a.lower() for a in (accept or DEFAULT_ACCEPT))
        async with self.http.stream(
            canonical, headers=headers, robots=robots
        ) as response:
            if response.status_code == 304 and known:
                self.stats["files_not_modified"] += 1
                return known
            ref = await self._store(
                response,
                canonical,
                rel_dir,
                name,
                role,
                allowed,
                title_hint,
                ext_hint,
                name_suffix_query,
            )
            self.http.checkpoint.set_validators(
                canonical,
                response.headers.get("etag"),
                response.headers.get("last-modified"),
            )
        return ref

    async def store_response(
        self,
        response: httpx.Response,
        url: str,
        rel_dir: str,
        *,
        role: str = "fulltext",
        title_hint: str = "",
        ext_hint: str = "",
        name_suffix_query: bool = True,
    ) -> FileRef:
        """Store an already open response (a "page" that turned out to be a document)."""
        canonical = self.index.canonical(url)
        known = self.lookup_url(canonical, role)
        if known and not self.refresh:
            self.stats["files_known"] += 1
            return known
        if self.dry_run:
            return known or {
                "path": "",
                "url": canonical,
                "sha256": "",
                "bytes": 0,
                "mime": "",
                "role": role,
            }
        return await self._store(
            response,
            canonical,
            rel_dir,
            None,
            role,
            DEFAULT_ACCEPT,
            title_hint,
            ext_hint,
            name_suffix_query,
        )

    async def _store(
        self,
        response: httpx.Response,
        url: str,
        rel_dir: str,
        name: str | None,
        role: str,
        allowed: frozenset[str],
        title_hint: str,
        ext_hint: str,
        suffix_query: bool,
    ) -> FileRef:
        mime = response.headers.get("content-type", "").split(";")[0].strip().lower()
        if mime == "text/html" or mime.startswith(
            ("image/", "video/", "audio/", "text/")
        ):
            raise InvalidFile(url, f"not a document: {mime}")
        named = filename_from_disposition(response.headers.get("content-disposition"))
        if (
            named
            and Path(named).suffix.lower() not in DOC_EXTS
            and mime not in DOC_MIMES
        ):
            raise InvalidFile(url, f"not a document: {Path(named).suffix or mime}")
        length = int(response.headers.get("content-length", "0") or 0)
        if self.max_bytes and length > self.max_bytes:
            raise InvalidFile(url, f"too large ({human_size(length)})")
        file_name = (
            safe_segment(name)
            if name
            else self._file_name(
                url, str(response.url), mime, named, title_hint, ext_hint, suffix_query
            )
        )
        ext = Path(file_name).suffix.lower()
        if ext not in allowed and mime not in allowed:
            raise InvalidFile(url, f"type not accepted: {ext or mime}")
        rel = "/".join(safe_segment(part, 80) for part in rel_dir.split("/") if part)
        rel_path = f"{rel}/{file_name}" if rel else file_name
        claimed = self.index.claimed
        owner = self.index.owner_of(rel_path)
        if (
            owner and owner != url
        ) or rel_path in claimed:  # another URL owns or is writing this name
            stem, suffix = Path(file_name).stem, Path(file_name).suffix
            rel_path = (
                f"{rel}/{stem}-{short_hash(url)}{suffix}"
                if rel
                else f"{stem}-{short_hash(url)}{suffix}"
            )
        claimed.add(rel_path)
        dest = self.root / rel_path
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_name(dest.name + ".part")
        digest = hashlib.sha256()
        size = 0
        head = b""
        try:
            try:
                with part.open("wb") as handle:
                    async for chunk in response.aiter_bytes(1 << 17):
                        if len(head) < 64:
                            head += chunk[: 64 - len(head)]
                        handle.write(chunk)
                        digest.update(chunk)
                        size += len(chunk)
                        if self.max_bytes and size > self.max_bytes:
                            raise InvalidFile(
                                url, f"too large (> {human_size(self.max_bytes)})"
                            )
                    # On disk before the rename and the index row: a durable record never
                    # points at a file lost with the page cache.
                    handle.flush()
                    os.fsync(handle.fileno())
            except httpx.HTTPError as exc:
                raise FetchError(
                    url, f"download interrupted: {type(exc).__name__}: {exc}"
                ) from exc
            if size == 0 or head.lstrip().lower().startswith(
                (b"<!doctype html", b"<html")
            ):
                raise InvalidFile(url, "empty or HTML instead of a document")
            sniffed = sniff(head)
            if sniffed is None and ext not in (".csv",):
                raise InvalidFile(url, f"unknown file signature for {ext or mime}")
        except BaseException:
            part.unlink(missing_ok=True)
            claimed.discard(rel_path)
            raise
        sha = digest.hexdigest()
        stored_mime = (
            mime
            if mime in DOC_MIMES or mime.startswith("application/vnd.")
            else (DOC_MIMES_BY_EXT.get(ext) or sniffed or mime)
        )
        first = self.lookup_sha(sha)
        ref: FileRef
        if first and first != rel_path:
            part.unlink(missing_ok=True)
            claimed.discard(rel_path)
            self.index.register(
                url, first, sha, size, stored_mime, source=self.source, duplicate=True
            )
            self.stats["files_duplicate"] += 1
            ref = {
                "path": first,
                "url": url,
                "sha256": sha,
                "bytes": size,
                "mime": stored_mime,
                "role": role,
                "duplicate_of": first,
            }
        else:
            part.replace(dest)
            fsync_dir(dest.parent)
            claimed.discard(rel_path)
            self.index.register(
                url, rel_path, sha, size, stored_mime, source=self.source
            )
            self.stats["files_downloaded"] += 1
            self.stats["bytes_downloaded"] += size
            ref = {
                "path": rel_path,
                "url": url,
                "sha256": sha,
                "bytes": size,
                "mime": stored_mime,
                "role": role,
            }
        return ref

    @staticmethod
    def _file_name(
        url: str,
        final: str,
        mime: str,
        named: str | None,
        title_hint: str,
        ext_hint: str,
        suffix_query: bool,
    ) -> str:
        name = named or ""
        path = unquote(urlsplit(final).path)
        if Path(name).suffix.lower() not in DOC_EXTS:
            from_url = Path(path).name
            if Path(from_url).suffix.lower() in DOC_EXTS:
                name = from_url
            else:  # handler URL (Download.aspx?id=...) or a name without extension
                ext = ext_hint or DOC_MIMES.get(mime) or ".bin"
                stem = (
                    Path(name).stem
                    if name
                    else (title_hint or Path(path).stem or "document")
                )
                name = f"{safe_segment(stem, 100)}{ext}"
        name = safe_segment(name)
        if suffix_query and urlsplit(url).query:  # handler URLs share one path
            name = f"{Path(name).stem}-{short_hash(url)}{Path(name).suffix}"
        return name


DOC_MIMES_BY_EXT: dict[str, str] = {}
for _mime, _ext in DOC_MIMES.items():
    DOC_MIMES_BY_EXT.setdefault(_ext, _mime)


__all__ = ["DEFAULT_ACCEPT", "FileIndex", "FileRef", "FileStore", "sha256_of", "sniff"]
