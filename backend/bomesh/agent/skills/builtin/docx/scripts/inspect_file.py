"""Summarize a Word document's structure without dumping it.

    python inspect_file.py FILE [--outline N]

Prints page setup, core properties, style usage, the heading outline (up to N
headings), list/empty paragraph counts, tables (size and header row), images,
headers/footers and fields. Exit 2 = bad usage, 1 = unreadable file.
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def cut(value: object, limit: int = 80) -> str:
    text = " ".join(str(value or "").split())
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def cm(length: object) -> str:
    return f"{length.cm:.1f}" if length is not None and hasattr(length, "cm") else "?"


def describe(path: Path, *, outline: int) -> list[str]:
    from docx import Document

    document = Document(str(path))
    properties = document.core_properties
    lines = [f"{path.name}: title {cut(properties.title, 60)!r}, author {cut(properties.author, 40)!r}"]
    for number, section in enumerate(document.sections, start=1):
        lines.append(
            f"section {number}: page {cm(section.page_width)}×{cm(section.page_height)} cm, "
            f"margins T{cm(section.top_margin)} B{cm(section.bottom_margin)} "
            f"L{cm(section.left_margin)} R{cm(section.right_margin)} cm, "
            f"header {'yes' if any(p.text.strip() for p in section.header.paragraphs) else 'no'}, "
            f"footer {'yes' if any(p.text.strip() for p in section.footer.paragraphs) else 'no'}"
        )
    paragraphs = document.paragraphs
    styles = Counter(paragraph.style.name if paragraph.style is not None else "?" for paragraph in paragraphs)
    empty = sum(1 for paragraph in paragraphs if not paragraph.text.strip())
    listed = sum(
        1
        for paragraph in paragraphs
        if (paragraph._p.pPr is not None and paragraph._p.pPr.numPr is not None)
        or (paragraph.style is not None and "List" in paragraph.style.name)
    )
    lines.append(
        f"paragraphs {len(paragraphs)} (empty {empty}, list items {listed}); "
        f"styles: {', '.join(f'{name} {count}' for name, count in styles.most_common(8))}"
    )
    headings = [
        paragraph
        for paragraph in paragraphs
        if paragraph.style is not None
        and (paragraph.style.name.startswith("Heading") or paragraph.style.name == "Title")
        and paragraph.text.strip()
    ]
    lines.append(f"outline ({len(headings)} headings):")
    for paragraph in headings[:outline]:
        name = paragraph.style.name if paragraph.style is not None else ""
        level = name.removeprefix("Heading").strip() or "0"
        indent = "  " * (int(level) if level.isdigit() else 0)
        lines.append(f"  {indent}{name}: {cut(paragraph.text)}")
    if len(headings) > outline:
        lines.append(f"  … {len(headings) - outline} more headings")
    if not headings:
        lines.append("  (no heading styles used)")
    lines.append(f"tables {len(document.tables)}:")
    for number, table in enumerate(document.tables[:10], start=1):
        header = [cut(cell.text, 20) for cell in table.rows[0].cells] if table.rows else []
        lines.append(
            f"  table {number}: {len(table.rows)}×{len(table.columns)}, "
            f"style {table.style.name if table.style is not None else 'none'}, header {header[:8]}"
        )
    body = document.element.body
    images = len(body.findall(f".//{_W}drawing"))
    fields = [cut(node.text, 30) for node in body.iter(f"{_W}instrText") if node.text and node.text.strip()]
    links = len(body.findall(f".//{_W}hyperlink"))
    lines.append(f"images {images}; hyperlinks {links}; fields {len(fields)}{' ' + str(fields[:5]) if fields else ''}")
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Summarize a .docx document.")
    parser.add_argument("file", type=Path)
    parser.add_argument("--outline", type=int, default=60, help="headings to list")
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"inspect: no such file: {path}", file=sys.stderr)
        return 2
    try:
        lines = describe(path, outline=max(0, args.outline))
    except Exception as exc:  # noqa: BLE001 - one line for any unreadable file
        print(f"inspect: cannot read {path.name}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
