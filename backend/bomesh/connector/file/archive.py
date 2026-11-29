"""Safe reading of ZIP, RAR and 7z archives uploaded as knowledge.

An archive is untrusted input from a person's disk. Nothing here writes a
file at a path taken from the archive: members are listed, judged, and then
streamed into destinations the caller chooses, so a ``../../etc/passwd`` entry
has nowhere to go. Every size stated in the archive is treated as a claim and
re-checked while the bytes are actually read.

ZIP is read with :mod:`zipfile`; RAR (4 and 5) and 7z with libarchive
(``libarchive-c`` over the system library), told apart by their signature,
not their name. All three follow one policy: the same limits, and the same
members skipped (unsafe paths, links, encrypted entries, nested archives,
unsupported types). Only ZIP states each member's compressed size, so a RAR
or 7z is judged a bomb by the ratio of its whole expansion to its file size.
Members are extracted in one pass over the archive, in archive order: a
solid RAR or 7z decompresses everything before a member to reach it.
"""

from __future__ import annotations

import ctypes
import stat
import zipfile
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

import libarchive
import libarchive.ffi

from . import FileProcessingError, FinxFileExtensions

ARCHIVE_EXTENSIONS = frozenset({".zip", ".rar", ".7z"})

_MIB = 1024 * 1024
_COPY_CHUNK_BYTES = _MIB
# Folders and files that archiving tools add on their own; they are not
# anyone's knowledge, so they are dropped without being reported as skipped.
_SYSTEM_PARTS = frozenset({"__MACOSX", ".DS_Store", "Thumbs.db", "desktop.ini"})
#: Leading bytes → libarchive's name of the format.
_SIGNATURES = (
    (b"Rar!\x1a\x07\x01\x00", "rar5"),
    (b"Rar!\x1a\x07\x00", "rar"),
    (b"7z\xbc\xaf\x27\x1c", "7zip"),
)

_entry_is_encrypted = libarchive.ffi.libarchive.archive_entry_is_encrypted
_entry_is_encrypted.argtypes = [ctypes.c_void_p]
_entry_is_encrypted.restype = ctypes.c_int


class ArchiveError(FileProcessingError):
    """The archive as a whole cannot be read safely."""


@dataclass(frozen=True, slots=True)
class ArchiveLimits:
    """Bounds that keep one upload from exhausting disk, memory, or the queue."""

    #: Entries inspected at all, directories included.
    max_entries: int = 5_000
    #: Documents one archive may produce; the rest are reported as skipped.
    max_documents: int = 500
    #: Uncompressed bytes across every accepted member.
    max_total_bytes: int = 2 * 1024 * _MIB
    #: One member; larger files could not be processed after extraction anyway.
    max_member_bytes: int = 100 * _MIB
    #: Uncompressed-to-compressed ratio beyond which a large member is a bomb.
    max_compression_ratio: int = 200

    def __post_init__(self) -> None:
        if min(
            self.max_entries,
            self.max_documents,
            self.max_total_bytes,
            self.max_member_bytes,
            self.max_compression_ratio,
        ) < 1:
            raise ValueError("archive limits must be greater than zero")


@dataclass(frozen=True, slots=True)
class ArchiveMember:
    """One file inside the archive that can become a Document."""

    #: Normalized relative POSIX path inside the archive, e.g. ``policies/leave.pdf``.
    path: str
    size_bytes: int
    #: Original entry name, used only to read the member back out.
    entry_name: str
    #: Position of the entry in the archive (0-based, directories included).
    entry_index: int

    @property
    def name(self) -> str:
        return PurePosixPath(self.path).name


@dataclass(frozen=True, slots=True)
class SkippedMember:
    path: str
    reason: str


@dataclass(frozen=True, slots=True)
class ArchiveListing:
    members: tuple[ArchiveMember, ...]
    skipped: tuple[SkippedMember, ...] = field(default_factory=tuple)


@dataclass(frozen=True, slots=True)
class ArchiveEntry:
    """What any format says about one entry, before it is judged."""

    index: int
    name: str
    size: int
    directory: bool = False
    link: bool = False
    encrypted: bool = False
    #: Compressed bytes, when the format states them per entry (ZIP).
    compressed: int | None = None


def is_archive_name(file_name: str) -> bool:
    return PurePosixPath(file_name).suffix.casefold() in ARCHIVE_EXTENSIONS


def archive_entries(path: Path) -> Iterator[ArchiveEntry]:
    """Every entry of a ZIP, RAR or 7z file, from its headers (nothing is decompressed)."""

    format_name = _libarchive_format(path)
    if format_name is None:
        return iter(_zip_entries(path))
    return _libarchive_entries(path, format_name)


def list_archive(path: Path, limits: ArchiveLimits = ArchiveLimits()) -> ArchiveListing:
    """Decide which members become Documents and why the others do not."""

    format_name = _libarchive_format(path)
    entries = archive_entries(path)
    members: list[ArchiveMember] = []
    skipped: list[SkippedMember] = []
    seen: set[str] = set()
    total = 0
    for count, entry in enumerate(entries, start=1):
        if count > limits.max_entries:
            raise ArchiveError(f"the archive has more than {limits.max_entries} entries")
        if entry.directory:
            continue
        normalized = _normalized_path(entry.name)
        if normalized is None:
            skipped.append(SkippedMember(entry.name, "unsafe path"))
            continue
        parts = PurePosixPath(normalized).parts
        if any(part in _SYSTEM_PARTS or part.startswith("._") for part in parts):
            continue
        if any(part.startswith(".") for part in parts):
            skipped.append(SkippedMember(normalized, "hidden file"))
            continue
        reason = _rejection(entry, normalized, limits)
        if reason is not None:
            skipped.append(SkippedMember(normalized, reason))
            continue
        key = normalized.casefold()
        if key in seen:
            skipped.append(SkippedMember(normalized, "duplicate entry"))
            continue
        if len(members) >= limits.max_documents:
            skipped.append(SkippedMember(normalized, "archive document limit reached"))
            continue
        total += entry.size
        if total > limits.max_total_bytes:
            raise ArchiveError(
                f"the archive expands beyond {limits.max_total_bytes // _MIB} MiB"
            )
        seen.add(key)
        members.append(
            ArchiveMember(
                path=normalized,
                size_bytes=entry.size,
                entry_name=entry.name,
                entry_index=entry.index,
            )
        )
    if format_name is not None and total > _MIB:
        # Per-entry compressed sizes are a ZIP feature: judge the whole archive.
        ratio = total / max(path.stat().st_size, 1)
        if ratio > limits.max_compression_ratio:
            raise ArchiveError(
                f"the archive is compressed beyond {limits.max_compression_ratio}:1; "
                "it looks like a decompression bomb"
            )
    return ArchiveListing(members=tuple(members), skipped=tuple(skipped))


def extract_members(
    archive_path: Path,
    targets: Sequence[tuple[ArchiveMember, Path]],
    limits: ArchiveLimits = ArchiveLimits(),
) -> Iterator[tuple[ArchiveMember, int]]:
    """Stream each member into its destination, one pass in archive order.

    Yields every member (with the bytes written) once its destination is
    complete, so the caller can store and delete it before the next one is
    written. The size each entry declared is enforced.
    """

    wanted = {member.entry_index: (member, destination) for member, destination in targets}
    format_name = _libarchive_format(archive_path)
    if format_name is None:
        yield from _extract_zip(archive_path, sorted(wanted.items()), limits)
        return
    done = 0
    try:
        with libarchive.file_reader(str(archive_path), format_name=format_name) as archive:
            for index, entry in enumerate(archive):
                target = wanted.get(index)
                if target is None:
                    continue
                member, destination = target
                written = _copy(entry.get_blocks(_COPY_CHUNK_BYTES), member, destination, limits)
                yield member, written
                done += 1
                if done == len(wanted):
                    return
    except libarchive.ArchiveError as exc:
        raise ArchiveError("a member could not be read from the archive") from exc
    if done != len(wanted):
        raise ArchiveError("the archive ended before all of its members were read")


def _extract_zip(
    archive_path: Path,
    targets: list[tuple[int, tuple[ArchiveMember, Path]]],
    limits: ArchiveLimits,
) -> Iterator[tuple[ArchiveMember, int]]:
    try:
        with zipfile.ZipFile(archive_path) as archive:
            entries = archive.infolist()
            for index, (member, destination) in targets:
                try:
                    with archive.open(entries[index]) as source:
                        blocks = iter(lambda source=source: source.read(_COPY_CHUNK_BYTES), b"")
                        written = _copy(blocks, member, destination, limits)
                except (zipfile.BadZipFile, KeyError, IndexError, RuntimeError, OSError) as exc:
                    raise ArchiveError(f"{member.path} could not be read from the archive") from exc
                yield member, written
    except (zipfile.BadZipFile, OSError) as exc:
        raise ArchiveError("the file is not a readable ZIP archive") from exc


def _copy(
    blocks: Iterator[bytes], member: ArchiveMember, destination: Path, limits: ArchiveLimits
) -> int:
    ceiling = min(member.size_bytes, limits.max_member_bytes)
    written = 0
    with destination.open("wb") as target:
        for chunk in blocks:
            written += len(chunk)
            if written > ceiling:
                raise ArchiveError(f"{member.path} expands beyond the size its entry declares")
            target.write(chunk)
    if written != member.size_bytes:
        raise ArchiveError(f"{member.path} is truncated in the archive")
    return written


def _libarchive_format(path: Path) -> str | None:
    """libarchive's format name for a RAR or 7z file; ``None`` for anything else (read as ZIP)."""

    try:
        with path.open("rb") as stream:
            head = stream.read(8)
    except OSError as exc:
        raise ArchiveError("the archive could not be read") from exc
    return next((name for signature, name in _SIGNATURES if head.startswith(signature)), None)


def _zip_entries(path: Path) -> list[ArchiveEntry]:
    try:
        with zipfile.ZipFile(path) as archive:
            return [
                ArchiveEntry(
                    index=index,
                    name=info.filename,
                    size=info.file_size,
                    directory=info.is_dir(),
                    link=stat.S_ISLNK(info.external_attr >> 16),
                    encrypted=bool(info.flag_bits & 0x1),
                    compressed=info.compress_size,
                )
                for index, info in enumerate(archive.infolist())
            ]
    except (zipfile.BadZipFile, OSError) as exc:
        raise ArchiveError("the file is not a readable ZIP, RAR or 7z archive") from exc


def _libarchive_entries(path: Path, format_name: str) -> Iterator[ArchiveEntry]:
    """The entries' headers; their data is skipped, never decompressed into memory."""

    try:
        with libarchive.file_reader(str(path), format_name=format_name) as archive:
            for index, entry in enumerate(archive):
                name = entry.pathname
                if isinstance(name, bytes):
                    name = name.decode("utf-8", errors="replace")
                yield ArchiveEntry(
                    index=index,
                    name=name or "",
                    size=max(entry.size or 0, 0),
                    directory=entry.isdir,
                    link=entry.issym or entry.islnk,
                    encrypted=bool(_entry_is_encrypted(entry._entry_p)),
                )
    except libarchive.ArchiveError as exc:
        # An archive whose headers are encrypted cannot even be listed.
        raise ArchiveError(f"the file is not a readable {format_name.upper()} archive") from exc


def _normalized_path(name: str) -> str | None:
    candidate = name.replace("\\", "/")
    if not candidate or "\x00" in candidate or candidate.startswith("/"):
        return None
    if len(candidate) > 1 and candidate[1] == ":":  # a Windows drive letter
        return None
    parts = [part for part in candidate.split("/") if part not in {"", "."}]
    if not parts or any(part == ".." for part in parts):
        return None
    return "/".join(parts)


def _rejection(entry: ArchiveEntry, normalized: str, limits: ArchiveLimits) -> str | None:
    if entry.link:
        return "symbolic link"
    if entry.encrypted:
        return "encrypted"
    extension = PurePosixPath(normalized).suffix.casefold()
    if extension in ARCHIVE_EXTENSIONS:
        return "nested archive"
    if extension not in FinxFileExtensions.KNOWLEDGE_EXTENSIONS:
        return "unsupported file type"
    if entry.size < 1:
        return "empty file"
    if entry.size > limits.max_member_bytes:
        return "file too large"
    if (
        entry.compressed
        and entry.size > _MIB
        and entry.size / entry.compressed > limits.max_compression_ratio
    ):
        raise ArchiveError(
            f"{normalized} is compressed beyond {limits.max_compression_ratio}:1; "
            "the archive looks like a decompression bomb"
        )
    return None


__all__ = [
    "ARCHIVE_EXTENSIONS",
    "ArchiveEntry",
    "ArchiveError",
    "ArchiveLimits",
    "ArchiveListing",
    "ArchiveMember",
    "SkippedMember",
    "archive_entries",
    "extract_members",
    "is_archive_name",
    "list_archive",
]
