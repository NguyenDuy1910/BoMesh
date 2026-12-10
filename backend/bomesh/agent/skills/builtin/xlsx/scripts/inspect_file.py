"""Summarize a workbook's structure without dumping it.

    python inspect_file.py FILE [--sheet NAME] [--rows N]

Per sheet: used range, freeze panes, autofilter, merged cells, formula and
hyperlink counts, the header row, every used column's width and wrap state,
and the first N data rows (values cut to 40 characters). Exit 2 = bad usage.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

DEFAULT_WIDTH = 8.43


def cut(value: object, limit: int = 40) -> str:
    text = "" if value is None else " ".join(str(value).split())
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def describe(path: Path, *, sheet_name: str | None, rows: int) -> list[str]:
    from openpyxl import load_workbook
    from openpyxl.utils import column_index_from_string, get_column_letter

    workbook = load_workbook(path)
    lines = [f"{path.name}: {len(workbook.worksheets)} sheet(s): {', '.join(ws.title for ws in workbook.worksheets)}"]
    if workbook.defined_names:
        lines.append(f"defined names: {', '.join(list(workbook.defined_names)[:10])}")
    sheets = [workbook[sheet_name]] if sheet_name else workbook.worksheets
    for sheet in sheets:
        lines.append("")
        lines.append(
            f"[{sheet.title}] range {sheet.dimensions} ({sheet.max_row} rows × {sheet.max_column} cols), "
            f"state {sheet.sheet_state}"
        )
        formulas = hyperlinks = 0
        used: set[int] = set()
        wrapped: set[int] = set()
        for row in sheet.iter_rows():
            for cell in row:
                if cell.value is None:
                    continue
                used.add(cell.column)
                if cell.data_type == "f":
                    formulas += 1
                if cell.hyperlink is not None:
                    hyperlinks += 1
                if cell.alignment is not None and cell.alignment.wrap_text:
                    wrapped.add(cell.column)
        merged = [str(ranges) for ranges in sheet.merged_cells.ranges]
        lines.append(
            f"freeze {sheet.freeze_panes or 'none'}; autofilter {sheet.auto_filter.ref or 'none'}; "
            f"merged {len(merged)}{' (' + ', '.join(merged[:5]) + ')' if merged else ''}; "
            f"formulas {formulas}; hyperlinks {hyperlinks}; "
            f"charts {len(getattr(sheet, '_charts', []))}; images {len(getattr(sheet, '_images', []))}; "
            f"conditional formats {len(sheet.conditional_formatting)}; "
            f"data validations {len(sheet.data_validations.dataValidation)}"
        )
        if not used:
            lines.append("(empty sheet)")
            continue
        default = sheet.sheet_format.defaultColWidth or DEFAULT_WIDTH
        widths: dict[int, float] = {}
        hidden: set[int] = set()
        for key, dimension in sheet.column_dimensions.items():
            start = dimension.min or dimension.max or column_index_from_string(key)
            for index in range(start, (dimension.max or start) + 1):
                widths[index] = float(dimension.width or default)
                if dimension.hidden:
                    hidden.add(index)
        header = [cell for cell in sheet[sheet.min_row] if cell.value is not None]
        bold = sum(1 for cell in header if cell.font is not None and cell.font.bold)
        filled = sum(1 for cell in header if cell.fill is not None and cell.fill.fill_type)
        lines.append(f"header row {sheet.min_row} ({bold}/{len(header)} bold, {filled} filled):")
        columns = []
        for index in sorted(used)[:40]:
            letter = get_column_letter(index)
            title = cut(sheet.cell(row=sheet.min_row, column=index).value, 30)
            flags = "".join(
                [" wrap" if index in wrapped else "", " hidden" if index in hidden else ""]
            )
            columns.append(f"  {letter} {title!r} width {widths.get(index, default):g}{flags}")
        lines.extend(columns)
        if len(used) > 40:
            lines.append(f"  … {len(used) - 40} more columns")
        if rows > 0:
            lines.append(f"first {rows} data rows:")
            for values in sheet.iter_rows(
                min_row=sheet.min_row + 1, max_row=sheet.min_row + rows, values_only=True
            ):
                lines.append("  " + " | ".join(cut(value) for value in values[:20]))
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Summarize an .xlsx workbook.")
    parser.add_argument("file", type=Path)
    parser.add_argument("--sheet", help="only this sheet")
    parser.add_argument("--rows", type=int, default=5, help="data rows to show per sheet")
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"inspect: no such file: {path}", file=sys.stderr)
        return 2
    try:
        lines = describe(path, sheet_name=args.sheet, rows=max(0, args.rows))
    except KeyError:
        print(f"inspect: no sheet named {args.sheet!r}", file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001 - one line for any unreadable file
        print(f"inspect: cannot read {path.name}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
