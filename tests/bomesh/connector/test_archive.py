"""An uploaded archive is untrusted: it may lie, traverse, or explode — ZIP, RAR or 7z."""

from __future__ import annotations

import stat
import zipfile
from dataclasses import replace
from pathlib import Path

import pytest
from archive_fixtures import rar4, seven_zip

from bomesh.connector.file.archive import (
    ArchiveError,
    ArchiveLimits,
    extract_members,
    list_archive,
)


def _zip(path: Path, entries: dict[str, bytes], **kwargs) -> Path:
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, **kwargs) as archive:
        for name, data in entries.items():
            archive.writestr(name, data)
    return path


def test_supported_files_become_members_and_everything_else_says_why(tmp_path: Path) -> None:
    archive = _zip(
        tmp_path / "handbook.zip",
        {
            "handbook/leave-policy.pdf": b"%PDF-1.7 policy",
            "handbook/notes/onboarding.md": b"# Onboarding",
            "handbook/tool.exe": b"MZ",
            "handbook/inner.zip": b"PK",
            "handbook/empty.txt": b"",
            "handbook/.env": b"SECRET=1",
            "__MACOSX/handbook/._leave-policy.pdf": b"resource fork",
            "handbook/.DS_Store": b"finder",
        },
    )

    listing = list_archive(archive)

    assert [(m.path, m.name) for m in listing.members] == [
        ("handbook/leave-policy.pdf", "leave-policy.pdf"),
        ("handbook/notes/onboarding.md", "onboarding.md"),
    ]
    assert {(s.path, s.reason) for s in listing.skipped} == {
        ("handbook/tool.exe", "unsupported file type"),
        ("handbook/inner.zip", "nested archive"),
        ("handbook/empty.txt", "empty file"),
        ("handbook/.env", "hidden file"),
    }


def test_a_traversing_or_absolute_entry_never_becomes_a_member(tmp_path: Path) -> None:
    archive = _zip(
        tmp_path / "evil.zip",
        {
            "../../etc/passwd.txt": b"root",
            "/abs/escape.txt": b"x",
            "C:/Windows/win.txt": b"x",
            "ok/../../escape.txt": b"x",
            "safe/readme.txt": b"hello",
        },
    )

    listing = list_archive(archive)

    assert [m.path for m in listing.members] == ["safe/readme.txt"]
    assert {s.reason for s in listing.skipped} == {"unsafe path"}
    assert len(listing.skipped) == 4


def test_a_symbolic_link_is_skipped(tmp_path: Path) -> None:
    path = tmp_path / "links.zip"
    with zipfile.ZipFile(path, "w") as archive:
        link = zipfile.ZipInfo("docs/link.txt")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        archive.writestr(link, "/etc/passwd")
        archive.writestr("docs/real.txt", "content")

    listing = list_archive(path)

    assert [m.path for m in listing.members] == ["docs/real.txt"]
    assert [(s.path, s.reason) for s in listing.skipped] == [("docs/link.txt", "symbolic link")]


def test_a_decompression_bomb_rejects_the_whole_archive(tmp_path: Path) -> None:
    archive = _zip(tmp_path / "bomb.zip", {"zeros.txt": b"\0" * (8 * 1024 * 1024)})

    with pytest.raises(ArchiveError, match="decompression bomb"):
        list_archive(archive, ArchiveLimits(max_compression_ratio=100))


def test_total_expansion_is_bounded(tmp_path: Path) -> None:
    archive = _zip(tmp_path / "big.zip", {f"f{i}.txt": b"x" * 600 for i in range(3)})

    with pytest.raises(ArchiveError, match="expands beyond"):
        list_archive(archive, ArchiveLimits(max_total_bytes=1_000))


def test_the_document_limit_skips_the_rest_instead_of_failing(tmp_path: Path) -> None:
    archive = _zip(tmp_path / "many.zip", {f"doc-{i}.txt": b"x" for i in range(4)})

    listing = list_archive(archive, ArchiveLimits(max_documents=2))

    assert len(listing.members) == 2
    assert [s.reason for s in listing.skipped] == ["archive document limit reached"] * 2


def test_names_differing_only_in_case_are_read_once(tmp_path: Path) -> None:
    # They are one file on the disks most archives come from.
    archive = _zip(tmp_path / "dupes.zip", {"a/Report.txt": b"first", "a/report.txt": b"second"})

    listing = list_archive(archive)

    assert [m.path for m in listing.members] == ["a/Report.txt"]
    assert [(s.path, s.reason) for s in listing.skipped] == [("a/report.txt", "duplicate entry")]


def test_extraction_writes_only_where_the_caller_says(tmp_path: Path) -> None:
    archive = _zip(tmp_path / "a.zip", {"deep/dir/file.md": b"# Title"})
    member = list_archive(archive).members[0]
    destination = tmp_path / "out" / "member-1"
    destination.parent.mkdir()

    assert list(extract_members(archive, [(member, destination)])) == [(member, len(b"# Title"))]
    assert destination.read_bytes() == b"# Title"
    assert not (tmp_path / "out" / "deep").exists()


def test_an_entry_larger_than_its_header_claims_is_refused(tmp_path: Path) -> None:
    archive = _zip(tmp_path / "liar.zip", {"file.txt": b"x" * 100})
    liar = replace(list_archive(archive).members[0], size_bytes=10)

    with pytest.raises(ArchiveError, match="beyond the size"):
        list(extract_members(archive, [(liar, tmp_path / "out")]))


def test_something_that_is_not_an_archive_is_an_archive_error(tmp_path: Path) -> None:
    fake = tmp_path / "fake.zip"
    fake.write_bytes(b"this is plain text")

    with pytest.raises(ArchiveError, match="not a readable ZIP"):
        list_archive(fake)


def _rar(path: Path) -> Path:
    path.write_bytes(
        rar4(
            [
                ("docs", b"", "directory"),
                ("docs/leave-policy.txt", b"Leave is 12 days a year.", "file"),
                ("docs/salaries.txt", b"secret", "encrypted"),
                ("../../etc/passwd.txt", b"root", "file"),
                ("C:/Windows/win.txt", b"x", "file"),
                ("docs/link.txt", b"/etc/passwd", "link"),
                ("docs/inner.zip", b"PK\x05\x06" + bytes(18), "file"),
                ("docs/inner.7z", b"7z\xbc\xaf\x27\x1c", "file"),
                ("docs/photo.png", b"\x89PNG", "file"),
                ("docs/notes.md", b"# Notes", "file"),
            ]
        )
    )
    return path


@pytest.mark.parametrize("named", ["bundle.rar", "bundle.zip", "bundle"])
def test_a_rar_is_listed_by_its_bytes_with_the_zip_policies(tmp_path: Path, named: str) -> None:
    listing = list_archive(_rar(tmp_path / named))

    assert [(member.path, member.size_bytes) for member in listing.members] == [
        ("docs/leave-policy.txt", 24),
        ("docs/notes.md", 7),
    ]
    assert {(skip.path, skip.reason) for skip in listing.skipped} == {
        ("docs/salaries.txt", "encrypted"),
        ("../../etc/passwd.txt", "unsafe path"),
        ("C:/Windows/win.txt", "unsafe path"),
        ("docs/link.txt", "symbolic link"),
        ("docs/inner.zip", "nested archive"),
        ("docs/inner.7z", "nested archive"),
        ("docs/photo.png", "unsupported file type"),
    }


def test_a_rars_members_are_extracted_in_one_pass(tmp_path: Path) -> None:
    archive = _rar(tmp_path / "bundle.rar")
    members = list_archive(archive).members
    targets = [(member, tmp_path / f"member-{index}") for index, member in enumerate(members)]

    extracted = [(member.path, written) for member, written in extract_members(archive, targets)]

    assert extracted == [("docs/leave-policy.txt", 24), ("docs/notes.md", 7)]
    assert [destination.read_bytes() for _, destination in targets] == [
        b"Leave is 12 days a year.",
        b"# Notes",
    ]


def test_a_7z_is_listed_and_extracted_with_the_zip_policies(tmp_path: Path) -> None:
    archive = seven_zip(
        tmp_path / "bundle.7z",
        {
            "handbook/leave-policy.txt": b"Leave is 12 days a year.",
            "../escape.txt": b"evil",
            "handbook/inner.rar": b"Rar!\x1a\x07\x00",
            "handbook/.env": b"SECRET=1",
            "handbook/onboarding.md": b"# Onboarding",
        },
    )

    listing = list_archive(archive)
    targets = [(member, tmp_path / member.name) for member in listing.members]

    assert [member.path for member in listing.members] == [
        "handbook/leave-policy.txt",
        "handbook/onboarding.md",
    ]
    assert {(skip.path, skip.reason) for skip in listing.skipped} == {
        ("../escape.txt", "unsafe path"),
        ("handbook/inner.rar", "nested archive"),
        ("handbook/.env", "hidden file"),
    }
    # Only the members asked for, in archive order, each complete when yielded.
    for member, written in extract_members(archive, targets[1:]):
        assert (tmp_path / member.name).read_bytes() == b"# Onboarding" and written == 12
    assert not (tmp_path / "leave-policy.txt").exists()


def test_a_7z_or_rar_entry_larger_than_its_header_claims_is_refused(tmp_path: Path) -> None:
    archive = seven_zip(tmp_path / "liar.7z", {"file.txt": b"x" * 100})
    liar = replace(list_archive(archive).members[0], size_bytes=10)

    with pytest.raises(ArchiveError, match="beyond the size"):
        list(extract_members(archive, [(liar, tmp_path / "out")]))


def test_a_7z_bomb_rejects_the_whole_archive(tmp_path: Path) -> None:
    # No per-member compressed size in a 7z: the whole archive's ratio decides.
    archive = seven_zip(tmp_path / "bomb.7z", {"zeros.txt": b"\0" * (8 * 1024 * 1024)})

    with pytest.raises(ArchiveError, match="decompression bomb"):
        list_archive(archive, ArchiveLimits(max_compression_ratio=100))


def test_a_damaged_rar_is_an_archive_error(tmp_path: Path) -> None:
    damaged = tmp_path / "damaged.rar"
    damaged.write_bytes(b"Rar!\x1a\x07\x00" + b"\xff" * 64)

    with pytest.raises(ArchiveError, match="not a readable RAR"):
        list_archive(damaged)
