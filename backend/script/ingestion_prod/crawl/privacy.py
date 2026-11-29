"""Personal-data markers in stored files: Google Form response sheets, student-number columns.

Such files are still recorded (so the report shows them) but carry ``"excluded": {"reason": …}``;
the importer skips them. Only spreadsheet headers and file names are read — never whole files.
"""

from __future__ import annotations

import csv
import logging
import os
import re
import warnings
from pathlib import Path

from script.ingestion_prod.crawl.text import slugify

log = logging.getLogger(__name__)

RESPONSE_NAME = re.compile(
    r"(?:^|-)(?:cau-tra-loi|responses?|file-responses|form-responses)(?:-|$)"
)
TIMESTAMP = frozenset({"dau-thoi-gian", "timestamp", "thoi-gian-gui"})
EMAIL = frozenset(
    {"dia-chi-email", "email-address", "email", "e-mail", "dia-chi-e-mail"}
)
STUDENT_NUMBER = frozenset(
    {
        "mssv",
        "ma-sinh-vien",
        "ma-so-sinh-vien",
        "ma-sv",
        "ma-so-sv",
        "student-id",
        "student-number",
        "msv",
        "ma-hoc-vien",
        "mshv",
        "ma-so-hoc-vien",
    }
)
HEADER_ROWS = 6
MAX_SHEETS = 12


def _headers_xlsx(path: Path) -> list[list[str]]:
    from openpyxl import load_workbook

    with (
        warnings.catch_warnings()
    ):  # broken print areas, unknown extensions: irrelevant to headers
        warnings.simplefilter("ignore")
        workbook = load_workbook(path, read_only=True, data_only=True)
        try:
            sheets = []
            for sheet in workbook.worksheets[:MAX_SHEETS]:
                rows = []
                for row in sheet.iter_rows(max_row=HEADER_ROWS, values_only=True):
                    rows.append(
                        [str(cell) for cell in row[:60] if cell not in (None, "")]
                    )
                sheets.append([cell for row in rows for cell in row])
            return sheets
        finally:
            workbook.close()


def _headers_xls(path: Path) -> list[list[str]]:
    import xlrd

    with open(os.devnull, "w") as quiet:
        book = xlrd.open_workbook(path, on_demand=True, logfile=quiet)
        try:
            sheets = []
            for index in range(min(book.nsheets, MAX_SHEETS)):
                sheet = book.sheet_by_index(index)
                cells = []
                for row in range(min(sheet.nrows, HEADER_ROWS)):
                    cells.extend(
                        str(value)
                        for value in sheet.row_values(row)[:60]
                        if value not in (None, "")
                    )
                sheets.append(cells)
            return sheets
        finally:
            book.release_resources()


def _headers_csv(path: Path) -> list[list[str]]:
    with path.open(encoding="utf-8", errors="replace", newline="") as handle:
        reader = csv.reader(handle)
        cells: list[str] = []
        for index, row in enumerate(reader):
            if index >= HEADER_ROWS:
                break
            cells.extend(row[:60])
        return [cells]


def sheet_headers(path: Path) -> list[list[str]]:
    """Cells of the first rows of every sheet (empty when the file is not a readable spreadsheet)."""
    suffix = path.suffix.lower()
    try:
        if suffix in (".xlsx", ".xlsm"):
            return _headers_xlsx(path)
        if suffix == ".xls":
            return _headers_xls(path)
        if suffix == ".csv":
            return _headers_csv(path)
    except Exception as error:  # noqa: BLE001  unreadable sheet: no content verdict
        log.debug("cannot read headers of %s: %s", path, error)
    return []


def personal_data_reason(path: Path | None, *names: str) -> str | None:
    """Why the file must not be imported, or None. ``names``: file name, title, link text."""
    for name in names:
        if name and RESPONSE_NAME.search(slugify(name, 300)):
            return "Google Form responses (name)"
    if path is None or not path.is_file():
        return None
    for cells in sheet_headers(path):
        slugs = {slugify(cell, 60) for cell in cells if cell and len(cell) <= 80}
        if slugs & TIMESTAMP and slugs & EMAIL:
            return "Google Form response sheet (timestamp + e-mail columns)"
        if slugs & STUDENT_NUMBER:
            return "student numbers column"
    return None


__all__ = ["personal_data_reason", "sheet_headers"]
