"""Profile a tabular file (CSV/TSV, Excel sheet, JSON/JSON Lines) before analysing it.

    python profile_data.py FILE [--sheet NAME] [--rows N]

Prints shape, each column's dtype, null count, distinct count and an example,
likely type problems (numbers or dates stored as text), duplicate rows and the
first N rows. Exit 2 = bad usage, 1 = unreadable file.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any


def load(path: Path, sheet: str | None) -> Any:
    import pandas as pd

    suffix = path.suffix.lower()
    if suffix in {".xlsx", ".xlsm", ".xls"}:
        return pd.read_excel(path, sheet_name=sheet or 0)
    if suffix == ".json":
        return pd.read_json(path)
    if suffix in {".jsonl", ".ndjson"}:
        return pd.read_json(path, lines=True)
    separator = "\t" if suffix in {".tsv", ".tab"} else None
    for encoding in ("utf-8-sig", "cp1258", "latin-1"):
        try:
            return pd.read_csv(path, sep=separator, engine="python", encoding=encoding)
        except UnicodeDecodeError:
            continue
    raise ValueError("cannot decode the file as text")


def cut(value: object, limit: int = 30) -> str:
    text = " ".join(str(value).split())
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def describe(path: Path, *, sheet: str | None, rows: int) -> list[str]:
    import pandas as pd

    frame = load(path, sheet)
    lines = [f"{path.name}: {frame.shape[0]} rows × {frame.shape[1]} columns"]
    issues: list[str] = []
    for column in frame.columns[:60]:
        series = frame[column]
        non_null = series.dropna()
        example = cut(non_null.iloc[0]) if len(non_null) else ""
        lines.append(
            f"  {cut(column, 40)!r}: {series.dtype}, nulls {int(series.isna().sum())}, "
            f"distinct {int(series.nunique(dropna=True))}, e.g. {example!r}"
        )
        if (series.dtype == object or pd.api.types.is_string_dtype(series)) and len(non_null):
            sample = non_null.astype(str).head(200)
            numeric = pd.to_numeric(sample.str.replace(r"[,\s%]", "", regex=True), errors="coerce").notna().mean()
            if numeric > 0.9:
                issues.append(f"{column!r} looks numeric but is text (thousand separators or units?)")
            else:
                dates = pd.to_datetime(sample, errors="coerce", dayfirst=True, format="mixed").notna().mean()
                if dates > 0.9:
                    issues.append(f"{column!r} looks like dates stored as text (check day/month order)")
    if frame.shape[1] > 60:
        lines.append(f"  … {frame.shape[1] - 60} more columns")
    duplicates = int(frame.duplicated().sum())
    if duplicates:
        issues.append(f"{duplicates} fully duplicated rows")
    if issues:
        lines.append("possible issues:")
        lines.extend(f"  - {issue}" for issue in issues)
    if rows > 0:
        with pd.option_context("display.width", 160, "display.max_columns", 12, "display.max_colwidth", 30):
            lines.append(f"first {rows} rows:")
            lines.append(frame.head(rows).to_string())
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Profile a tabular data file.")
    parser.add_argument("file", type=Path)
    parser.add_argument("--sheet", help="Excel sheet name (default: the first)")
    parser.add_argument("--rows", type=int, default=5, help="rows to show")
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"profile: no such file: {path}", file=sys.stderr)
        return 2
    try:
        lines = describe(path, sheet=args.sheet, rows=max(0, args.rows))
    except Exception as exc:  # noqa: BLE001 - one line for any unreadable file
        print(f"profile: cannot read {path.name}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
