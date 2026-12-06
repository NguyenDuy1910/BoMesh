---
name: xlsx
description: Read, analyse, create or edit Excel workbooks (.xlsx/.xlsm) — inspecting sheets, building formatted tables with formulas, fixing a workbook, and verifying it renders without formula errors. Use whenever a task reads or produces a spreadsheet.
version: 1.0.0
tags: [office, spreadsheet, excel]
metadata:
  file_extensions: [.xlsx, .xlsm]
  verify: scripts/verify.py
---

# Excel workbooks

Scripts: `/skills/xlsx/scripts/`. Deeper recipes (styles, widths, hyperlinks,
charts, conditional formatting, pandas → openpyxl): `/skills/xlsx/reference/openpyxl.md`.

## 1. Inspect cheaply first

Never print a whole workbook. Start with the structure summary:

```bash
python /skills/xlsx/scripts/inspect_file.py ~/inputs/book.xlsx            # every sheet
python /skills/xlsx/scripts/inspect_file.py ~/inputs/book.xlsx --sheet Data --rows 10
```

It reports used range, header row, column widths and wrap state, freeze panes,
autofilter, merged cells, formula/hyperlink counts and a few sample rows. For
analysis, load only what you need: `pd.read_excel(path, sheet_name="Data",
usecols=..., nrows=...)`, then `df.dtypes`, `df.shape`, `df.isna().sum()`.
Merged cells and multi-row headers break `read_excel`: look at the first rows
with openpyxl, then pass `header=`/`skiprows=`.

## 2. Create or edit

- New workbook: openpyxl (formatting, formulas) or pandas `to_excel` followed
  by an openpyxl formatting pass. xlsxwriter is fine for write-only output.
- Editing: `load_workbook(src)` from `~/inputs`, save to `~/outputs/<name>.xlsx`.
  `~/inputs` is read-only; never write there. Keep the format (.xlsx stays .xlsx;
  .xlsm needs `load_workbook(src, keep_vba=True)` and a .xlsm name).
- openpyxl drops charts/images it cannot read and never computes formulas: keep
  edits targeted and verify (section 5).
- Write one script under `~/work/` (e.g. `~/work/build.py`) and re-run it after
  each fix rather than patching the output by hand.

## 3. Quality checklist (every deliverable)

- [ ] Header row bold with a light fill, frozen (`ws.freeze_panes = "A2"`), and
      an autofilter over the table (`ws.auto_filter.ref = ws.dimensions`).
- [ ] Column widths fitted to content: about `max(len(text)) + 2`, minimum 8,
      capped at ~60. Long-text columns (descriptions, notes) get width 40–60 and
      `Alignment(wrap_text=True, vertical="top")` — never a 150-wide or a
      1-character column.
- [ ] Numbers stored as numbers, dates as dates, with formats
      (`"#,##0"`, `"#,##0.00"`, `"0.0%"`, `"dd/mm/yyyy"`); no numbers-as-text.
- [ ] Totals and derived values are formulas (`=SUM(C2:C99)`), not hardcoded
      results; references point at the right rows after inserting data.
- [ ] Links are real hyperlinks: `cell.hyperlink = url; cell.style = "Hyperlink"`
      with a readable label as the value — not a raw URL string.
- [ ] No `#REF!`, `#DIV/0!`, `#NAME?`, `#VALUE!`, `#N/A` after recalculation
      (guard divisions: `=IF(B2=0,"",A2/B2)`).
- [ ] Sheet names meaningful (≤ 31 chars); no leftover default empty "Sheet".
- [ ] Row count matches the source data (state any rows you filtered out).

## 4. Sources and citations

When the workbook uses knowledge from the conversation's documents, read
`~/sources.json` (`{"sources": [{"id", "title", "file_name", "collection",
"location", "page", "url"}]}`) and add a "Sources" column or sheet that cites
each document by its human-readable `title` (plus `location`/`page` when set),
hyperlinked to its `url`. Never write `ref_N`, `[[cite:…]]` or internal IDs or
paths into the file.

## 5. Verify before presenting

1. Formulas: `python /skills/xlsx/scripts/recalc_check.py ~/outputs/book.xlsx`
   — LibreOffice recalculates a temporary copy and every error cell is listed
   as `Sheet!A1: #DIV/0!` (exit 1). Fix the cause in your script and re-run.
2. Structure: `python /skills/xlsx/scripts/verify.py ~/outputs/book.xlsx`
   (opens the file; fails on error values, on data columns narrower than 4
   or wider than 80, and on wrapped-text columns narrower than 12 — every
   sheet, notes and source sheets included).
3. Look at it: `bash /skills/xlsx/scripts/render.sh ~/outputs/book.xlsx` prints
   PNG paths under `~/work/render/book/`, one or more pages per sheet; read
   the first page of every sheet with `read_resource` and check headers,
   widths, wrapping and number formats.
4. Re-open with openpyxl/pandas and compare row counts and key totals with the
   source.

Then present the file with `export_sandbox_file`.
