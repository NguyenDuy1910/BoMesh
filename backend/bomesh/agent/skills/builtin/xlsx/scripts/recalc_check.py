"""Recalculate a workbook with LibreOffice and report every formula error cell.

    python recalc_check.py FILE [--no-recalc] [--timeout SECONDS]

The original file is never changed: LibreOffice recalculates a temporary copy,
then openpyxl scans its cached values for #REF!, #DIV/0!, #NAME?, #VALUE!,
#N/A, #NUM!, #NULL! (and LibreOffice's Err:NNN). ``--no-recalc`` only scans the
values already cached in FILE. Exit codes: 0 no errors, 1 errors found,
2 the check could not run.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ERROR_VALUES = frozenset({"#REF!", "#DIV/0!", "#NAME?", "#VALUE!", "#N/A", "#NUM!", "#NULL!", "#SPILL!", "#CALC!"})
PROFILE = Path.home() / ".cache" / "bomesh-libreoffice"
_RECALC_SETTINGS = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>0</value></prop></item>
</oor:items>
"""


def is_error_value(value: object) -> bool:
    return isinstance(value, str) and (value in ERROR_VALUES or value.startswith("Err:"))


def scan_errors(path: Path) -> list[tuple[str, str]]:
    """``(Sheet!A1, value)`` for every cached error value in the workbook."""

    from openpyxl import load_workbook
    from openpyxl.utils import get_column_letter

    workbook = load_workbook(path, data_only=True, read_only=True)
    try:
        errors: list[tuple[str, str]] = []
        for sheet in workbook.worksheets:
            for row in sheet.iter_rows():
                for cell in row:
                    value = getattr(cell, "value", None)
                    if is_error_value(value):
                        column = getattr(cell, "column", None)
                        coordinate = f"{get_column_letter(column)}{cell.row}" if isinstance(column, int) else "?"
                        errors.append((f"{sheet.title}!{coordinate}", str(value)))
        return errors
    finally:
        workbook.close()


def count_formulas(path: Path) -> int:
    from openpyxl import load_workbook

    workbook = load_workbook(path, read_only=True)
    try:
        return sum(
            1
            for sheet in workbook.worksheets
            for row in sheet.iter_rows()
            for cell in row
            if getattr(cell, "data_type", None) == "f"
        )
    finally:
        workbook.close()


def recalculate(path: Path, workdir: Path, *, timeout: int) -> Path:
    """A LibreOffice-recalculated .xlsx copy of ``path`` inside ``workdir``."""

    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if soffice is None:
        raise RuntimeError("LibreOffice (soffice) is not installed; rerun with --no-recalc to scan cached values only")
    settings = PROFILE / "user" / "registrymodifications.xcu"
    if not settings.exists():
        settings.parent.mkdir(parents=True, exist_ok=True)
        settings.write_text(_RECALC_SETTINGS, encoding="utf-8")
    source = workdir / "in" / path.name
    source.parent.mkdir()
    shutil.copy2(path, source)
    out = workdir / "out"
    completed = subprocess.run(
        [
            soffice,
            f"-env:UserInstallation={PROFILE.as_uri()}",
            "--headless",
            "--calc",
            "--convert-to",
            "xlsx:Calc MS Excel 2007 XML",
            "--outdir",
            str(out),
            str(source),
        ],
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )
    result = out / f"{source.stem}.xlsx"
    if completed.returncode != 0 or not result.is_file():
        detail = (completed.stderr or completed.stdout).strip().splitlines()[-1:] or ["no output"]
        raise RuntimeError(f"LibreOffice could not recalculate the workbook: {detail[0]}")
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Recalculate a workbook and report formula errors.")
    parser.add_argument("file", type=Path)
    parser.add_argument("--no-recalc", action="store_true", help="scan the cached values only")
    parser.add_argument("--timeout", type=int, default=100, help="LibreOffice time limit in seconds")
    parser.add_argument("--max-report", type=int, default=20, help="error cells to list")
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"recalc_check: no such file: {path}", file=sys.stderr)
        return 2
    try:
        formulas = count_formulas(path)
        if args.no_recalc:
            errors = scan_errors(path)
            how = "cached values scanned (no recalculation)"
        else:
            with tempfile.TemporaryDirectory(prefix="recalc-") as workdir:
                errors = scan_errors(recalculate(path, Path(workdir), timeout=args.timeout))
            how = "recalculated with LibreOffice"
    except subprocess.TimeoutExpired:
        print(f"recalc_check: LibreOffice took longer than {args.timeout}s", file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001 - report any failure as one line
        print(f"recalc_check: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    if not errors:
        print(f"ok: {how}; {formulas} formulas; no error values")
        return 0
    print(f"{len(errors)} error value(s) after {how} ({formulas} formulas):")
    for coordinate, value in errors[: args.max_report]:
        print(f"  {coordinate}: {value}")
    if len(errors) > args.max_report:
        print(f"  … {len(errors) - args.max_report} more")
    return 1


if __name__ == "__main__":
    sys.exit(main())
