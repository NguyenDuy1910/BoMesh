"""Check that a Word document opens and has content.

    python verify.py FILE

Fails (exit 1, one line on stderr) when python-docx cannot open FILE or it has
no text and no tables. Exit 0 prints a one-line summary; 2 = bad usage.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path


def problem(path: Path) -> tuple[str | None, str]:
    """The first problem found (or ``None``) and a summary of the document."""

    from docx import Document

    try:
        document = Document(str(path))
    except Exception as exc:  # noqa: BLE001 - any failure means it does not open
        return f"python-docx cannot open the document: {type(exc).__name__}: {exc}", ""
    paragraphs = [paragraph for paragraph in document.paragraphs if paragraph.text.strip()]
    tables = document.tables
    if not paragraphs and not tables:
        return "the document has no text and no tables", ""
    headings = sum(
        1
        for paragraph in paragraphs
        if paragraph.style is not None and paragraph.style.name.startswith(("Heading", "Title"))
    )
    return None, f"{len(paragraphs)} paragraphs, {headings} headings, {len(tables)} tables"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify a .docx document.")
    parser.add_argument("file", type=Path)
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"verify: no such file: {path}", file=sys.stderr)
        return 2
    found, summary = problem(path)
    if found is not None:
        print(f"{path.name}: {found}", file=sys.stderr)
        return 1
    print(f"ok: {path.name}: {summary}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
