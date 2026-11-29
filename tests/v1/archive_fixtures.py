"""Tiny RAR and 7z archives built at test time (no binary fixtures).

RAR cannot be written by any tool the tests may rely on, so :func:`rar4`
writes the RAR 1.5–4.x format directly: stored (uncompressed) members, which
libarchive reads like any other RAR. 7z is written by libarchive itself.
"""

from __future__ import annotations

import stat
import struct
import zlib
from pathlib import Path
from typing import Literal

import libarchive

RarKind = Literal["file", "encrypted", "directory", "link"]


def _block(head_type: int, flags: int, body: bytes) -> bytes:
    header = struct.pack("<BHH", head_type, flags, 7 + len(body)) + body
    return struct.pack("<H", zlib.crc32(header) & 0xFFFF) + header


def rar4(entries: list[tuple[str, bytes, RarKind]]) -> bytes:
    """A RAR 4 archive of stored members: (name, data, kind); names are ASCII."""

    archive = b"Rar!\x1a\x07\x00" + _block(0x73, 0, bytes(6))
    for name, data, kind in entries:
        flags = 0x8000  # a file header always carries its packed size
        mode = stat.S_IFREG | 0o644
        if kind == "encrypted":
            flags |= 0x0004
        elif kind == "directory":
            flags |= 0x00E0
            mode = stat.S_IFDIR | 0o755
            data = b""
        elif kind == "link":
            mode = stat.S_IFLNK | 0o777
        raw = name.encode("ascii")
        body = struct.pack(
            "<IIBIIBBHI",
            len(data),  # packed size
            len(data),  # unpacked size
            3,  # host: Unix, so the mode is a st_mode
            zlib.crc32(data),
            0,  # DOS time
            20,  # version needed: 2.0
            0x30,  # method: store
            len(raw),
            mode,
        )
        archive += _block(0x74, flags, body + raw) + data
    return archive + _block(0x7B, 0x4000, b"")


def seven_zip(path: Path, entries: dict[str, bytes]) -> Path:
    """A 7z archive (LZMA, solid) of ``entries`` at ``path``."""

    with libarchive.file_writer(str(path), "7zip") as archive:
        for name, data in entries.items():
            archive.add_file_from_memory(name, len(data), data)
    return path
