"""Rows of the project lists stiao published as text PDFs (2011–2016 "Danh mục đề tài …" tables).

Only PDFs with a real text layer are read (scanned decisions come out as OCR noise and are left as
documents). The table is rebuilt from positions: the header labels ("Mã số", "Tên đề tài",
"Chủ nhiệm", …) give the column starts, every project code in the code column starts a row, and
each cell is the text inside its rectangle. Pages without a header reuse the previous page's
columns. A PDF yields rows only when at least ``min_rows`` coded rows were found; the caller keeps
the file as a document either way. Cells go through the same field names and personal-data
scrubbing as the Excel lists (``_sheets``).
"""

from __future__ import annotations

import re
from collections.abc import Iterator

from script.ingestion_prod.crawl.sources._sheets import SheetRow, scrub

LABELS: tuple[tuple[str, re.Pattern[str]], ...] = tuple((name, re.compile(pattern, re.IGNORECASE)) for name, pattern in (
    ("code", r"Mã\s*số"),
    ("title", r"Tên\s*đề\s*tài|Tên\s*nhiệm\s*vụ"),
    ("pi", r"Chủ\s*nhiệm"),
    ("members", r"Thành\s*viên"),
    ("supervisor", r"(?:Giáo|Giảng)\s*viên\s*hướng|GVHD|Người\s*hướng\s*dẫn"),
    ("objectives", r"Mục\s*tiêu"),
    ("outputs", r"Dự\s*kiến|Sản\s*phẩm"),
    ("budget", r"Kinh\s*phí"),
    ("grade", r"Xếp\s*loại"),
    ("note", r"Ghi\s*chú"),
))
CODE = re.compile(r"(?<![\w-])((?:SV|T|B)\s?\d{4}\s?[-.]\s?(?:SPK[-.])?\d+[A-ZĐ]*)")
HEADER_BAND = 40.0  # points: labels of one (possibly wrapped) header row


def _cluster(values: list[float]) -> list[float]:
    merged: list[float] = []
    for value in sorted(values):
        if not merged or value - merged[-1] > 3:
            merged.append(value)
    return merged


def _rules(page) -> tuple[list[float], list[float]]:
    """(x of vertical, y of horizontal) table rule lines — thin path objects — clustered."""
    import pypdfium2.raw as pdfium_raw

    xs: list[float] = []
    ys: list[float] = []
    for obj in page.get_objects(max_depth=5):
        if obj.type != pdfium_raw.FPDF_PAGEOBJ_PATH:
            continue
        left, bottom, right, top = obj.get_bounds()
        if right - left < 3 and top - bottom > 5:
            xs.append((left + right) / 2)
        elif top - bottom < 3 and right - left > 5:
            ys.append((top + bottom) / 2)
    return _cluster(xs), _cluster(ys)


def _page_text(textpage) -> tuple[str, list[int]]:
    """The page text and, per text position, the pdfium char index (they differ when a glyph has no
    single-code-unit text, e.g. Wingdings bullets)."""
    count = textpage.count_chars()
    text = textpage.get_text_range()
    if len(text) == count:
        return text, list(range(count))
    parts, index = [], []
    for i in range(count):
        piece = textpage.get_text_range(i, 1)
        parts.append(piece)
        index.extend([i] * len(piece))
    return "".join(parts), index


def _columns(page, textpage, text: str, index: list[int]) -> tuple[list[tuple[str, float, float]], float] | None:
    """[(field, x left, x right)] from the header labels and the rule lines, and the header's bottom y;
    None without a "Mã số" + "Tên đề tài" header between rule lines."""
    found: dict[str, tuple[float, float, float, float]] = {}
    for name, pattern in LABELS:
        match = pattern.search(text)  # the first occurrence is the header (labels recur inside cells)
        if match:
            left, bottom, _, top = textpage.get_charbox(index[match.start()])
            _, _, right, _ = textpage.get_charbox(index[match.end() - 1])
            found[name] = (left, right, top, bottom)
    if "code" not in found or "title" not in found:
        return None
    rules = _rules(page)[0]
    if len(rules) < 3:
        return None
    header_top = found["code"][2]
    columns: list[tuple[str, float, float]] = []
    taken: set[int] = set()
    for name, (left, right, top, _) in sorted(found.items(), key=lambda item: item[1][0]):
        if abs(top - header_top) > HEADER_BAND:
            continue
        centre = (left + right) / 2
        for i in range(len(rules) - 1):
            if rules[i] <= centre < rules[i + 1] and i not in taken:
                taken.add(i)
                columns.append((name, rules[i], rules[i + 1]))
                break
    if not any(name == "code" for name, _, _ in columns) or not any(name == "title" for name, _, _ in columns):
        return None
    bottom = min(found[name][3] for name, _, _ in columns)
    return columns, bottom


def _clean(text: str) -> str:
    return re.sub(r"[ \t]+", " ", re.sub(r"\s*[\r\n]+\s*", "\n", text or "")).strip()


def read_rows(data: bytes, name: str, *, min_rows: int = 3) -> Iterator[SheetRow]:
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(data)
    rows: list[SheetRow] = []
    try:
        columns: list[tuple[str, float, float]] | None = None
        for page_index in range(len(pdf)):
            page = pdf[page_index]
            textpage = page.get_textpage()
            text, index = _page_text(textpage)
            header = _columns(page, textpage, text, index)
            ceiling = page.get_height()
            if header is not None:
                columns, ceiling = header
            if not columns:
                continue
            code_left, code_right = next((left, right) for name, left, right in columns if name == "code")
            starts = []
            for match in CODE.finditer(text):
                left, _, _, top = textpage.get_charbox(index[match.start(1)])
                if code_left - 2 <= left < code_right and top <= ceiling + 2:
                    starts.append((top, match.group(1)))
            starts.sort(reverse=True)
            hlines = _rules(page)[1]
            for i, (top, code) in enumerate(starts):
                # The row ends at its lower border, or (no border) just above the next row's accents.
                below = [y for y in hlines if y < top - 4]
                after_next = starts[i + 1][0] + 5 if i + 1 < len(starts) else None
                if below and after_next is not None:
                    bottom = max(below[-1], after_next)
                else:
                    bottom = below[-1] if below else after_next if after_next is not None else 20.0
                fields: dict[str, str] = {}
                raw: dict[str, str] = {}
                for column, left, right in columns:
                    cell = _clean(textpage.get_text_bounded(left=left, bottom=bottom, right=right, top=top + 3))
                    cell = scrub(column, cell)
                    fields[column] = cell
                    if cell:
                        raw[column] = cell
                fields["code"] = re.sub(r"\s+", "", code)
                fields["title"] = re.sub(r"\s*\n\s*", " ", fields.get("title", "")).strip()
                if len(re.sub(r"\W", "", fields["title"])) < 4:
                    continue
                for person in ("pi", "members", "supervisor"):
                    if fields.get(person):
                        fields[person] = fields[person].replace("\n", " ")
                rows.append(SheetRow(workbook=name, sheet=f"page {page_index + 1}", row=i + 1, fields=fields, raw=raw,
                                     extra={"extraction": "pdf-layout"}))
    finally:
        pdf.close()
    if len(rows) >= min_rows:
        yield from rows


__all__ = ["read_rows"]
