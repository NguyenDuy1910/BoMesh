"""Check that a workbook opens and has no error values or unusable column widths.

    python verify.py FILE

Fails (exit 1, one line on stderr) when openpyxl cannot open FILE, it has no
data, a cached cell value is an error (#REF!, #DIV/0!, #NAME?, #VALUE!, …), or
a visible data column is narrower than 4 or wider than 80 characters. Formulas
written by openpyxl have no cached values until recalculated: run
recalc_check.py for those. Exit 0 prints a one-line summary; 2 = bad usage.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ERROR_VALUES = frozenset({"#REF!", "#DIV/0!", "#NAME?", "#VALUE!", "#N/A", "#NUM!", "#NULL!", "#SPILL!", "#CALC!"})
MIN_WIDTH = 4.0
MAX_WIDTH = 80.0
#: A column whose text wraps must be wide enough to read: narrower, it shows a few letters per line.
MIN_WRAP_WIDTH = 12.0
DEFAULT_WIDTH = 8.43


def problems(path: Path) -> tuple[list[str], str]:
    """Problems found (most important first) and a summary of the workbook."""

    from openpyxl import load_workbook
    from openpyxl.utils import column_index_from_string, get_column_letter

    try:
        workbook = load_workbook(path, data_only=True)
    except Exception as exc:  # noqa: BLE001 - any failure means it does not open
        return [f"openpyxl cannot open the workbook: {type(exc).__name__}: {exc}"], ""
    found: list[str] = []
    cells = 0
    for sheet in workbook.worksheets:
        used_columns: set[int] = set()
        wrapped_columns: set[int] = set()
        for row in sheet.iter_rows():
            for cell in row:
                value = cell.value
                if value is None or value == "":
                    continue
                cells += 1
                used_columns.add(cell.column)
                if isinstance(value, str) and cell.alignment is not None and cell.alignment.wrap_text:
                    wrapped_columns.add(cell.column)
                if isinstance(value, str) and (value in ERROR_VALUES or value.startswith("Err:")):
                    found.append(f"error value {value} in {sheet.title}!{cell.coordinate}")
        default = sheet.sheet_format.defaultColWidth or DEFAULT_WIDTH
        widths: dict[int, tuple[float, bool]] = {}
        for key, dimension in sheet.column_dimensions.items():
            start = dimension.min or dimension.max or column_index_from_string(key)
            for index in range(start, (dimension.max or start) + 1):
                widths[index] = (float(dimension.width or default), bool(dimension.hidden))
        for index in sorted(used_columns):
            width, hidden = widths.get(index, (float(default), False))
            if hidden:
                continue
            letter = get_column_letter(index)
            if width < MIN_WIDTH:
                found.append(f"column {sheet.title}!{letter} is {width:g} wide (< {MIN_WIDTH:g}); fit it to its content")
            elif width > MAX_WIDTH:
                found.append(
                    f"column {sheet.title}!{letter} is {width:g} wide (> {MAX_WIDTH:g}); cap the width and wrap the text"
                )
            elif index in wrapped_columns and width < MIN_WRAP_WIDTH:
                found.append(
                    f"column {sheet.title}!{letter} wraps text at {width:g} wide (< {MIN_WRAP_WIDTH:g}); widen it"
                )
    if cells == 0:
        found.append("the workbook has no data")
    summary = f"{len(workbook.worksheets)} sheet(s), {cells} non-empty cells"
    return found, summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify an .xlsx workbook.")
    parser.add_argument("file", type=Path)
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"verify: no such file: {path}", file=sys.stderr)
        return 2
    found, summary = problems(path)
    if found:
        shown = "; ".join(found[:3])
        extra = f" (+{len(found) - 3} more)" if len(found) > 3 else ""
        print(f"{path.name}: {shown}{extra}", file=sys.stderr)
        return 1
    print(f"ok: {path.name}: {summary}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
