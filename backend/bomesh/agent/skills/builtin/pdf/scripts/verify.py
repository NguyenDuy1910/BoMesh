"""Check that a PDF opens, has pages and is not locked.

    python verify.py FILE

Fails (exit 1, one line on stderr) when pypdf cannot open FILE, it is
encrypted without an empty password, it has no pages, or its first page cannot
be parsed. Exit 0 prints a one-line summary; 2 = bad usage.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path


def problem(path: Path) -> tuple[str | None, str]:
    """The first problem found (or ``None``) and a summary of the document."""

    try:
        from pypdf import PdfReader

        reader = PdfReader(str(path))
        if reader.is_encrypted and not reader.decrypt(""):
            return "the PDF is encrypted", ""
        count = len(reader.pages)
        if count == 0:
            return "the PDF has no pages", ""
        text = reader.pages[0].extract_text() or ""
    except Exception as exc:  # noqa: BLE001 - any failure means it does not open
        return f"pypdf cannot read the PDF: {type(exc).__name__}: {exc}", ""
    return None, f"{count} page(s), first page has {len(text.split())} words"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify a PDF.")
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
