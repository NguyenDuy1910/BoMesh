"""The file-work eval's workbook checks, on in-memory workbooks."""

from __future__ import annotations

import io
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))

from eval.filework import Check, check_workbook


def _book(
    rows: int = 3,
    *,
    link: bool = True,
    widths: dict[str, float] | None = None,
    freeze: str | None = "A2",
    note: str = "Hiểu nguyên lý",
    wrap: bool = True,
) -> bytes:
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.title = "Học phần"
    sheet.append(["Mã", "Tên", "Tín chỉ", "Mục tiêu", "Nguồn"])
    for index in range(rows):
        url = f"https://bomesh.example/doc/00000000-0000-4000-8000-{index:012d}"
        sheet.append([f"HP{index:03}", f"Học phần {index}", 3, note, url])
        if link:
            sheet.cell(row=index + 2, column=5).hyperlink = url
        if wrap:
            sheet.cell(row=index + 2, column=4).alignment = Alignment(wrap_text=True)
    for letter, width in (widths or {"A": 10, "B": 30, "C": 8, "D": 50, "E": 40}).items():
        sheet.column_dimensions[letter].width = width
    sheet.freeze_panes = freeze
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _by_name(checks: list[Check]) -> dict[str, Check]:
    return {check.name: check for check in checks}


def test_a_good_workbook_passes_every_check() -> None:
    checks = check_workbook(_book(3), 3)

    assert [check.name for check in checks] == [
        "row_count", "no_internal_ids", "hyperlinks", "source_links", "column_widths", "header_frozen",
    ]
    assert all(check.passed for check in checks), checks


def test_links_that_are_not_source_documents_fail() -> None:
    # A real hyperlink to a guessed site is not a link to the source document.
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.append(["Mã", "Nguồn"])
    sheet.append(["HP001", "https://sao.hcmute.edu.vn/"])
    sheet["B2"].hyperlink = "https://sao.hcmute.edu.vn/"
    buffer = io.BytesIO()
    book.save(buffer)

    check = _by_name(check_workbook(buffer.getvalue(), 1))["source_links"]

    assert not check.passed
    assert "0 distinct" in check.detail


def test_row_count_ignores_blank_rows_and_compares_with_expected() -> None:
    data = _book(3)

    assert not _by_name(check_workbook(data, 4))["row_count"].passed
    assert "3 data rows" in _by_name(check_workbook(data, 4))["row_count"].detail


def test_internal_identifiers_fail() -> None:
    for leak in ("xem ref_12", "[[cite:ref_3]]", "workspaces/0b6f1c1e-1111-4222-8333-944455556666/items/x"):
        check = _by_name(check_workbook(_book(2, note=leak), 2))["no_internal_ids"]
        assert not check.passed, leak


def test_url_text_without_a_hyperlink_fails() -> None:
    check = _by_name(check_workbook(_book(2, link=False), 2))["hyperlinks"]

    assert not check.passed
    assert "Học phần!E2" in check.detail


def test_unset_extreme_or_narrow_wrapped_widths_fail() -> None:
    unset = _by_name(check_workbook(_book(2, widths={"A": 10, "B": 30, "C": 8, "D": 50}), 2))["column_widths"]
    wide = _by_name(check_workbook(_book(2, widths={"A": 10, "B": 120, "C": 8, "D": 50, "E": 40}), 2))[
        "column_widths"
    ]
    narrow_wrap = _by_name(check_workbook(_book(2, widths={"A": 10, "B": 30, "C": 8, "D": 8, "E": 40}), 2))[
        "column_widths"
    ]

    assert not unset.passed and "E width not set" in unset.detail
    assert not wide.passed and "B width 120" in wide.detail
    assert not narrow_wrap.passed and "D wraps text" in narrow_wrap.detail


def test_header_must_be_frozen() -> None:
    assert not _by_name(check_workbook(_book(2, freeze=None), 2))["header_frozen"].passed
    assert not _by_name(check_workbook(_book(2, freeze="B1"), 2))["header_frozen"].passed


def test_an_unreadable_file_is_one_failed_check() -> None:
    checks = check_workbook(b"not a workbook", 1)

    assert len(checks) == 1 and checks[0].name == "workbook_opens" and not checks[0].passed
