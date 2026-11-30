"""Scan a corpus, dedupe it, pre-filter certain failures and map each file to its folder.

Pure functions over file facts (:class:`CorpusFile`); only :func:`scan_tree`,
:func:`fill_hashes` and :func:`count_pages` touch the disk (the records layout is
read by :mod:`.records`).
"""

from __future__ import annotations

import hashlib
import os
import re
import unicodedata
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import date
from pathlib import Path, PurePosixPath

from script.ingestion_prod.profile import Exclusions, FolderMapping, Profile, fold_name

IMPORT, EXCLUDED, DUPLICATE = "import", "excluded", "duplicate"
#: ``pages`` of a PDF the parser cannot open (password-protected or damaged).
UNREADABLE_PDF = -1
MAX_DISPLAY_NAME = 512  # KnowledgeItemService MAX_DISPLAY_NAME
_CHUNK = 1 << 20


@dataclass(frozen=True, slots=True)
class CorpusFile:
    """One file of the corpus as found on disk, with what its record says (records layout)."""

    path: str  # POSIX, relative to the corpus root
    size: int
    mtime_ns: int = 0
    #: ``"<device>:<inode>"``: hard links of one file share it.
    inode: str | None = None
    sha256: str | None = None
    exists: bool = True
    url: str | None = None
    source_page: str | None = None
    #: The crawler's kind (``normalized.document_type``).
    kind: str | None = None
    title: str | None = None
    #: The record the file belongs to (``<source>:<id>``) and its role in it.
    record_id: str | None = None
    source: str | None = None
    role: str | None = None
    #: A generated Markdown document of a metadata-only record.
    generated: bool = False
    #: The record's unit code (``source_metadata.site``) and faculty name.
    site: str | None = None
    faculty: str | None = None

    @property
    def ext(self) -> str:
        return PurePosixPath(self.path).suffix.lower()

    @property
    def name(self) -> str:
        return PurePosixPath(self.path).name


@dataclass(frozen=True, slots=True)
class Rules:
    """What the backend refuses to upload or cannot process."""

    max_upload_bytes: int
    max_processing_bytes: int
    max_pdf_pages: int
    archive_exts: frozenset[str]
    #: Whether processing reads a file of this name (``item_store.is_knowledge_format``).
    processable: Callable[[str], bool]


@dataclass(frozen=True, slots=True)
class PlannedFile:
    file: CorpusFile
    verdict: str  # IMPORT, EXCLUDED or DUPLICATE
    reason: str | None = None  # why excluded, or the path it duplicates
    folder: str | None = None
    display_name: str | None = None
    pages: int | None = None
    position: int = 0


@dataclass(frozen=True, slots=True)
class Cached:
    """Facts of a file an earlier plan already read (valid while size and mtime match)."""

    size: int
    mtime_ns: int
    sha256: str | None
    pages: int | None


# --------------------------------------------------------------------------- backend rules


def backend_rules(profile: Profile) -> Rules:
    """The backend's own limits and format registry, lowered by the profile's ``[limits]``."""
    from bomesh.connector.file.archive import ARCHIVE_EXTENSIONS
    from bomesh.connector.processing.docling import DoclingProcessor
    from bomesh.services.knowledge_items.item_store import is_knowledge_format
    from config.env_config import UploadConfig

    upload = UploadConfig.from_environment()
    limits = profile.limits
    return Rules(
        max_upload_bytes=min(upload.max_upload_bytes, limits.max_upload_bytes or upload.max_upload_bytes),
        max_processing_bytes=min(
            upload.processing_max_bytes, limits.max_processing_bytes or upload.processing_max_bytes
        ),
        max_pdf_pages=min(
            DoclingProcessor().max_num_pages,
            limits.max_pdf_pages or DoclingProcessor().max_num_pages,
        ),
        archive_exts=frozenset(ARCHIVE_EXTENSIONS),
        processable=is_knowledge_format,
    )


# --------------------------------------------------------------------------- scanning


def _included(path: str, include: Sequence[str]) -> bool:
    return not include or any(path.startswith(prefix) for prefix in include)


def _stat(root: Path, relative: str) -> tuple[int, int, str | None, bool]:
    try:
        stat = (root / relative).stat()
    except OSError:
        return 0, 0, None, False
    return stat.st_size, stat.st_mtime_ns, f"{stat.st_dev}:{stat.st_ino}", True


def scan_tree(root: Path, include: Sequence[str] = (), *, skip: Iterable[Path] = ()) -> list[CorpusFile]:
    """Every regular file under ``root`` in path order; hidden files and folders, and the
    files and folders of ``skip`` (the script's own state), are skipped."""
    skipped = {path.resolve() for path in skip}
    files = []
    for directory, folders, names in os.walk(root):
        folders[:] = sorted(
            name
            for name in folders
            if not name.startswith(".") and (Path(directory) / name).resolve() not in skipped
        )
        for name in sorted(names):
            full = Path(directory) / name
            if name.startswith(".") or full.resolve() in skipped or not full.is_file():
                continue
            relative = full.relative_to(root).as_posix()
            if not _included(relative, include):
                continue
            size, mtime_ns, inode, exists = _stat(root, relative)
            files.append(CorpusFile(relative, size, mtime_ns, inode, exists=exists))
    return files


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def fill_hashes(
    root: Path,
    files: Sequence[CorpusFile],
    cache: Mapping[str, Cached],
    *,
    threads: int = 4,
    on_progress: Callable[[int, int], None] | None = None,
) -> list[CorpusFile]:
    """Every existing file with its ``sha256``: from its record, the cache (same size and
    mtime), another hard link of the same inode, or read from disk."""

    known: dict[str, str] = {}
    for file in files:
        if file.sha256 and file.inode:
            known[file.inode] = file.sha256
    missing: dict[str, CorpusFile] = {}
    pending: set[str] = set()
    resolved: dict[str, str] = {}
    for file in files:
        if not file.exists or file.sha256:
            continue
        cached = cache.get(file.path)
        if cached and cached.sha256 and (cached.size, cached.mtime_ns) == (file.size, file.mtime_ns):
            resolved[file.path] = cached.sha256
        elif file.inode and file.inode in known:
            resolved[file.path] = known[file.inode]
        elif not (file.inode and file.inode in pending):
            missing[file.path] = file
            if file.inode:
                pending.add(file.inode)
    done = 0
    with ThreadPoolExecutor(max_workers=threads) as pool:
        for file, sha256 in zip(
            missing.values(), pool.map(lambda f: file_sha256(root / f.path), missing.values()), strict=True
        ):
            resolved[file.path] = sha256
            if file.inode:
                known[file.inode] = sha256
            done += 1
            if on_progress:
                on_progress(done, len(missing))
    return [
        replace(
            file,
            sha256=file.sha256
            or resolved.get(file.path)
            or (known.get(file.inode) if file.inode else None),
        )
        for file in files
    ]


def pdf_pages(path: str) -> int:
    """The PDF's page count, :data:`UNREADABLE_PDF` when the parser cannot open it."""
    import pypdfium2 as pdfium

    try:
        pdf = pdfium.PdfDocument(path)
    except pdfium.PdfiumError:
        return UNREADABLE_PDF
    try:
        return len(pdf)
    finally:
        pdf.close()


def count_pages(
    root: Path,
    paths: Sequence[str],
    *,
    processes: int = 4,
    on_progress: Callable[[int, int], None] | None = None,
) -> dict[str, int]:
    """Page counts of ``paths`` (PDFs), in child processes (pdfium is not thread-safe)."""
    counts: dict[str, int] = {}
    if not paths:
        return counts
    from bomesh.services.knowledge_items.parse_pool import exit_with_parent

    # A killed plan leaves no page counter running.
    with ProcessPoolExecutor(max_workers=processes, initializer=exit_with_parent) as pool:
        for done, (path, pages) in enumerate(
            zip(paths, pool.map(pdf_pages, [str(root / p) for p in paths], chunksize=8), strict=True),
            start=1,
        ):
            counts[path] = pages
            if on_progress:
                on_progress(done, len(paths))
    return counts


# --------------------------------------------------------------------------- pre-filter


def mib(size: int) -> str:
    return f"{size / 1048576:.0f} MiB"


def exclusion(file: CorpusFile, rules: Rules, pages: int | None = None) -> str | None:
    """Why the backend refuses or certainly fails this file; ``None`` when it may succeed."""
    if not file.exists:
        return "missing on disk"
    if file.size == 0:
        return "empty file"
    archive = file.ext in rules.archive_exts
    if not archive and not rules.processable(file.name):
        return f"unsupported format ({file.ext or 'none'})"
    if file.size > rules.max_upload_bytes:
        return f"over the upload limit ({mib(file.size)})"
    if not archive and file.size > rules.max_processing_bytes:
        return f"over the processing limit ({mib(file.size)})"
    if pages == UNREADABLE_PDF:
        return "unreadable PDF (password-protected or damaged)"
    if pages is not None and pages > rules.max_pdf_pages:
        return f"over the page limit ({pages} pages)"
    return None


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c)).replace("đ", "d").replace("Đ", "D")
    return re.sub(r"[^A-Za-z0-9]+", "-", text).strip("-").lower()


#: A student number in a file name (21142340, 24TX825031); dates are told apart.
_STUDENT_ID = re.compile(r"(?<![0-9a-z])(?:1[5-9]|2[0-6])(?:tx)?\d{6}(?![0-9])")
#: Upload ids some sites prefix to file names; their digits are not student numbers.
_UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")


def is_date(digits: str) -> bool:
    """Eight digits read as a date (yyyymmdd, ddmmyyyy, yyyyddmm) or a school year (20252026)."""
    if 1990 <= int(digits[:4]) <= 2030 and int(digits[4:]) == int(digits[:4]) + 1:
        return True
    for year, month, day in ((0, 4, 6), (4, 2, 0), (0, 6, 4)):
        try:
            if 1990 <= int(digits[year : year + 4]) <= 2030:
                date(
                    int(digits[year : year + 4]),
                    int(digits[month : month + 2]),
                    int(digits[day : day + 2]),
                )
                return True
        except ValueError:
            continue
    return False


def held(file: CorpusFile, exclusions: Exclusions) -> str | None:
    """Why the file is held back as likely personal data; ``None`` when it is not."""
    text = slugify(f"{file.path} {file.title or ''}")
    if exclusions.unless and exclusions.unless.search(text):
        return None
    for rule in exclusions.rules:
        if rule.pattern.search(text):
            return rule.reason
    if exclusions.student_numbers:
        name = slugify(_UUID.sub("", PurePosixPath(file.path).stem))
        for match in _STUDENT_ID.finditer(name):
            number = match.group()
            if "tx" in number or not is_date(number):
                return "student number in file name"
    return None


# --------------------------------------------------------------------------- mapping


def site_of(path: str, mapping: FolderMapping) -> str | None:
    if mapping.site_segment is None:
        return None
    parts = PurePosixPath(path).parts
    if len(parts) <= mapping.site_segment + 1:
        return None
    return parts[mapping.site_segment].removesuffix(mapping.site_suffix)


def unit_site(file: CorpusFile, mapping: FolderMapping) -> str | None:
    """The file's site: its record's own (``source_metadata.site``; a record's path names
    no site), else its path's; a faculty name finds the site of its unit when the site
    has no unit folder."""
    site = file.site if file.record_id else site_of(file.path, mapping)
    if (site is None or site not in mapping.units) and file.faculty:
        return mapping.faculties.get(fold_name(file.faculty), site)
    return site


def target_folder(file: CorpusFile, mapping: FolderMapping) -> str | None:
    """The folder (relative to the collection, "" = its root) of the first matching rule."""
    site = unit_site(file, mapping)
    unit = mapping.units.get(site) if site is not None else None
    words = slugify(f"{file.name} {file.title or ''}")
    directory = PurePosixPath(file.path).parent.as_posix()
    for rule in mapping.rules:
        if rule.sites and site not in rule.sites:
            continue
        if rule.units and unit is None:
            continue
        if rule.kinds and (file.kind or "") not in rule.kinds:
            continue
        if rule.exts and file.ext not in rule.exts:
            continue
        if rule.words and not rule.words.search(words):
            continue
        if rule.path and not rule.path.search(file.path):
            continue
        if rule.sources and (file.source or "") not in rule.sources:
            continue
        if rule.record and rule.record != ("record" if file.generated else "file"):
            continue
        if rule.roles and (file.role or "") not in rule.roles:
            continue
        folder = rule.folder
        if "{unit}" in folder:
            if unit is None:
                continue
            folder = folder.replace("{unit}", unit)
        folder = folder.replace("{dir}", "" if directory == "." else directory)
        return "/".join(part for part in folder.split("/") if part)
    return mapping.default


#: How a file that is not its record's full text is named after the record's title.
ROLE_NAMES = {"summary": "tóm tắt", "abstract": "tóm tắt", "syllabus": "đề cương", "attachment": "tài liệu kèm"}


def display_name(file: CorpusFile, strip: re.Pattern[str] | None) -> str:
    """The record's title (and the file's role when it is not the full text), else the file stem."""
    if file.record_id and file.title and file.title.strip():
        name = " ".join(file.title.split())
        if file.role in ROLE_NAMES:
            name = f"{name} ({ROLE_NAMES[file.role]})"
        return name[:MAX_DISPLAY_NAME]
    stem = PurePosixPath(file.path).stem
    name = (strip.sub("", stem) if strip else stem).strip() or stem
    return name[:MAX_DISPLAY_NAME]


# --------------------------------------------------------------------------- plan


def plan_files(
    files: Sequence[CorpusFile],
    rules: Rules,
    profile: Profile,
    pages: Mapping[str, int] | None = None,
    kept: Mapping[tuple[str, str], str] | None = None,
) -> list[PlannedFile]:
    """Each file's verdict, in corpus order: the first path of a content (``sha256``, or
    inode for hard links) is imported unless excluded; later ones are duplicates.

    ``kept`` maps ``(record, role)`` to the content of its document already in the
    workspace: a record whose file (or generated document) changed since keeps that
    document — a new content is never imported beside it."""
    kept = kept or {}
    pages = pages or {}
    first_by_sha: dict[str, str] = {}
    first_by_inode: dict[str, str] = {}
    planned = []
    for position, file in enumerate(files):
        original = None
        if file.exists:
            if file.inode and file.inode in first_by_inode:
                original = first_by_inode[file.inode]
            elif file.sha256 and file.sha256 in first_by_sha:
                original = first_by_sha[file.sha256]
        if original is not None:
            planned.append(PlannedFile(file, DUPLICATE, original, position=position))
            continue
        if file.exists:
            if file.inode:
                first_by_inode[file.inode] = file.path
            if file.sha256:
                first_by_sha[file.sha256] = file.path
        count = pages.get(file.path)
        reason = exclusion(file, rules, count) or held(file, profile.exclusions)
        imported = kept.get((file.record_id, file.role or "")) if file.record_id else None
        if reason is None and imported is not None and imported != file.sha256:
            reason = "changed after import (the imported document is kept)"
        folder = target_folder(file, profile.mapping) if reason is None else None
        if reason is None and folder is None:
            reason = "no target folder"
        planned.append(
            PlannedFile(
                file,
                EXCLUDED if reason else IMPORT,
                reason,
                folder,
                display_name(file, profile.display_name_strip) if not reason else None,
                count,
                position,
            )
        )
    return planned


def needs_pages(files: Iterable[CorpusFile], rules: Rules, cache: Mapping[str, Cached]) -> Iterator[str]:
    """PDFs whose page count is not cached and decides their verdict."""
    for file in files:
        if file.ext != ".pdf" or exclusion(file, rules) is not None:
            continue
        cached = cache.get(file.path)
        if cached and cached.pages is not None and (cached.size, cached.mtime_ns) == (
            file.size,
            file.mtime_ns,
        ):
            continue
        yield file.path


def cached_pages(files: Iterable[CorpusFile], cache: Mapping[str, Cached]) -> dict[str, int]:
    return {
        file.path: cached.pages
        for file in files
        if (cached := cache.get(file.path))
        and cached.pages is not None
        and (cached.size, cached.mtime_ns) == (file.size, file.mtime_ns)
    }


__all__ = [
    "DUPLICATE",
    "EXCLUDED",
    "IMPORT",
    "UNREADABLE_PDF",
    "Cached",
    "CorpusFile",
    "PlannedFile",
    "Rules",
    "backend_rules",
    "cached_pages",
    "count_pages",
    "display_name",
    "exclusion",
    "fill_hashes",
    "held",
    "needs_pages",
    "plan_files",
    "scan_tree",
    "target_folder",
    "unit_site",
]
