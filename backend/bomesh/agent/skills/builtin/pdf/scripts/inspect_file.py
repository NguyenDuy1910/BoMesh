"""Summarize a PDF without dumping it.

    python inspect_file.py FILE [--pages N] [--chars C]

Prints page count, metadata, encryption, page size, outline entries, fonts of
the first pages (embedded or not) and the text of the first N pages (C
characters each). A page with almost no text is probably scanned: render it
and look at it. Exit 2 = bad usage, 1 = unreadable file.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

POINTS_PER_CM = 72 / 2.54


def fonts(page: Any) -> dict[str, bool]:
    """Base font name → embedded, for one page."""

    found: dict[str, bool] = {}
    try:
        resources = page.get("/Resources") or {}
        table = resources.get("/Font") or {}
        for reference in table.values():
            font = reference.get_object()
            descendants = font.get("/DescendantFonts")
            target = descendants[0].get_object() if descendants else font
            descriptor = target.get("/FontDescriptor")
            descriptor = descriptor.get_object() if descriptor is not None else {}
            embedded = any(key in descriptor for key in ("/FontFile", "/FontFile2", "/FontFile3"))
            found[str(font.get("/BaseFont", "?")).lstrip("/")] = embedded
    except Exception:  # noqa: BLE001 - fonts are best effort; keep what was found
        return found
    return found


def describe(path: Path, *, pages: int, chars: int) -> list[str]:
    from pypdf import PdfReader

    reader = PdfReader(str(path))
    if reader.is_encrypted and not reader.decrypt(""):
        return [f"{path.name}: encrypted; cannot read without the password"]
    metadata = reader.metadata or {}
    title, author, producer = (str(metadata.get(key, "") or "") for key in ("/Title", "/Author", "/Producer"))
    count = len(reader.pages)
    lines = [f"{path.name}: {count} page(s); title {title!r}; author {author!r}; producer {producer!r}"]
    if count:
        box = reader.pages[0].mediabox
        lines.append(f"page 1 size {float(box.width) / POINTS_PER_CM:.1f}×{float(box.height) / POINTS_PER_CM:.1f} cm")
    try:
        outline = [item.title for item in reader.outline if hasattr(item, "title")]
    except Exception:  # noqa: BLE001 - outline is best effort
        outline = []
    if outline:
        lines.append(f"outline ({len(outline)}): {outline[:10]}")
    used: dict[str, bool] = {}
    for page in reader.pages[: max(pages, 3)]:
        used.update(fonts(page))
    if used:
        lines.append(
            "fonts: " + ", ".join(f"{name}{'' if embedded else ' (NOT embedded)'}" for name, embedded in list(used.items())[:12])
        )
    for number, page in enumerate(reader.pages[:pages], start=1):
        text = " ".join((page.extract_text() or "").split())
        flag = " (little or no text: scanned? render and look)" if len(text) < 20 else ""
        shown = text if len(text) <= chars else f"{text[:chars]}…"
        lines.append(f"--- page {number}{flag}: {shown}")
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Summarize a PDF.")
    parser.add_argument("file", type=Path)
    parser.add_argument("--pages", type=int, default=2, help="pages whose text to show")
    parser.add_argument("--chars", type=int, default=1500, help="characters of text per page")
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"inspect: no such file: {path}", file=sys.stderr)
        return 2
    try:
        lines = describe(path, pages=max(0, args.pages), chars=max(0, args.chars))
    except Exception as exc:  # noqa: BLE001 - one line for any unreadable file
        print(f"inspect: cannot read {path.name}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
