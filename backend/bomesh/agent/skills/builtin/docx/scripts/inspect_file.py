"""Summarize a Word document's structure without dumping it.

    python inspect_file.py FILE [--outline N]

Prints page setup, header/footer text and their fields (PAGE = page numbers),
core properties, style usage, the heading outline (up to N headings),
list/empty paragraph counts, tables (size, style, header row and whether it
repeats), images, links, fields, comments, and warnings for typed list
markers, bold Normal paragraphs used as headings and skipped heading levels.
Exit 2 = bad usage, 1 = unreadable file.
"""

from __future__ import annotations

import argparse
import re
import sys
from collections import Counter
from pathlib import Path

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
#: "•", "-", "1.", "a)" typed at the start of a paragraph instead of a list style.
_TYPED_MARKER = re.compile(r"\s*(?:[•●▪◦‣\-–*+]\s|\d{1,2}[.)]\s|[a-zđ]\)\s)")


def cut(value: object, limit: int = 80) -> str:
    text = " ".join(str(value or "").split())
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def cm(length: object) -> str:
    return f"{length.cm:.1f}" if length is not None and hasattr(length, "cm") else "?"


def field_names(element: object) -> list[str]:
    """The field codes (PAGE, NUMPAGES, TOC …) used inside an XML element."""

    codes = [node.text for node in element.iter(f"{_W}instrText") if node.text and node.text.strip()]
    codes += [node.get(f"{_W}instr") or "" for node in element.iter(f"{_W}fldSimple")]
    return [code.split()[0] for code in codes if code.strip()]


def header_footer(part: object) -> str:
    text = cut(" ".join(paragraph.text for paragraph in part.paragraphs), 50)
    fields = field_names(part._element)
    if not text and not fields:
        return "none"
    return f"{text!r}" + (f" fields {fields}" if fields else "")


def heading_level(name: str) -> int | None:
    if name == "Title":
        return 0
    level = name.removeprefix("Heading").strip()
    return int(level) if name.startswith("Heading") and level.isdigit() else None


def is_list_item(paragraph: object) -> bool:
    return (paragraph._p.pPr is not None and paragraph._p.pPr.numPr is not None) or (
        paragraph.style is not None and "List" in paragraph.style.name
    )


def warnings(paragraphs: list, headings: list) -> list[str]:
    """Mechanical signs that structure was typed instead of styled."""

    found = []
    plain = [
        paragraph
        for paragraph in paragraphs
        if paragraph.text.strip()
        and not is_list_item(paragraph)
        and heading_level(paragraph.style.name if paragraph.style is not None else "") is None
    ]
    typed = [paragraph for paragraph in plain if _TYPED_MARKER.match(paragraph.text)]
    if typed:
        found.append(
            f"{len(typed)} paragraphs start with a typed list marker, e.g. {cut(typed[0].text, 40)!r}: "
            "use List Bullet / List Number"
        )
    bold = [
        paragraph
        for paragraph in plain
        if len(paragraph.text) <= 100 and paragraph.runs and all(run.bold for run in paragraph.runs if run.text.strip())
    ]
    if bold:
        found.append(
            f"{len(bold)} bold Normal paragraphs look like headings, e.g. {cut(bold[0].text, 40)!r}: use Heading styles"
        )
    previous, previous_name = 0, "the start"
    for paragraph in headings:
        level = heading_level(paragraph.style.name)
        if level is None:
            continue
        if level > previous + 1:
            found.append(f"heading level skipped: {paragraph.style.name} after {previous_name} at {cut(paragraph.text, 40)!r}")
            break
        previous, previous_name = level, paragraph.style.name
    return found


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
            f"header {header_footer(section.header)}, footer {header_footer(section.footer)}"
            + (", different first page" if section.different_first_page_header_footer else "")
        )
    paragraphs = document.paragraphs
    styles = Counter(paragraph.style.name if paragraph.style is not None else "?" for paragraph in paragraphs)
    empty = sum(1 for paragraph in paragraphs if not paragraph.text.strip())
    listed = sum(1 for paragraph in paragraphs if is_list_item(paragraph))
    lines.append(
        f"paragraphs {len(paragraphs)} (empty {empty}, list items {listed}); "
        f"styles: {', '.join(f'{name} {count}' for name, count in styles.most_common(8))}"
    )
    headings = [
        paragraph
        for paragraph in paragraphs
        if paragraph.style is not None and heading_level(paragraph.style.name) is not None and paragraph.text.strip()
    ]
    lines.append(f"outline ({len(headings)} headings):")
    for paragraph in headings[:outline]:
        name = paragraph.style.name
        lines.append(f"  {'  ' * (heading_level(name) or 0)}{name}: {cut(paragraph.text)}")
    if len(headings) > outline:
        lines.append(f"  … {len(headings) - outline} more headings")
    if not headings:
        lines.append("  (no heading styles used)")
    lines.append(f"tables {len(document.tables)}:")
    for number, table in enumerate(document.tables[:10], start=1):
        header = [cut(cell.text, 20) for cell in table.rows[0].cells] if table.rows else []
        repeats = bool(table.rows) and table.rows[0]._tr.find(f"{_W}trPr/{_W}tblHeader") is not None
        lines.append(
            f"  table {number}: {len(table.rows)}×{len(table.columns)}, "
            f"style {table.style.name if table.style is not None else 'none'}, header {header[:8]}"
            f"{' (repeats on each page)' if repeats else ''}"
        )
    body = document.element.body
    images = len(body.findall(f".//{_W}drawing"))
    fields = [cut(node.text, 30) for node in body.iter(f"{_W}instrText") if node.text and node.text.strip()]
    links = len(body.findall(f".//{_W}hyperlink"))
    comments = len(list(document.comments))
    lines.append(
        f"images {images}; hyperlinks {links}; comments {comments}; "
        f"fields {len(fields)}{' ' + str(fields[:5]) if fields else ''}"
    )
    found = warnings(paragraphs, headings)
    lines.append("warnings: " + ("; ".join(found) if found else "none"))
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
