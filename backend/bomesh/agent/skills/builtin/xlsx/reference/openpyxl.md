# openpyxl recipes

## A formatted table from a DataFrame

```python
import pandas as pd
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.utils.dataframe import dataframe_to_rows

df = pd.read_csv("~/inputs/data.csv")
wb = Workbook()
ws = wb.active
ws.title = "Data"
for row in dataframe_to_rows(df, index=False, header=True):
    ws.append(row)

header_font = Font(bold=True)
header_fill = PatternFill("solid", fgColor="DDEBF7")
for cell in ws[1]:
    cell.font = header_font
    cell.fill = header_fill
    cell.alignment = Alignment(vertical="center", wrap_text=True)
ws.freeze_panes = "A2"
ws.auto_filter.ref = ws.dimensions
```

## Fit column widths (and wrap long text)

```python
LONG_TEXT = 60  # characters

for index, column in enumerate(ws.iter_cols(min_row=1, max_row=min(ws.max_row, 500)), start=1):
    lengths = [len(str(cell.value)) for cell in column if cell.value is not None]
    longest = max(lengths, default=0)
    letter = get_column_letter(index)
    if longest > LONG_TEXT:
        ws.column_dimensions[letter].width = 50
        for cell in column[1:]:
            cell.alignment = Alignment(wrap_text=True, vertical="top")
    else:
        ws.column_dimensions[letter].width = max(8, min(longest + 2, 60))
```

Vietnamese text with diacritics is about as wide as its character count; CJK
characters count double.

## Number and date formats

```python
for cell in ws["C"][1:]:
    cell.number_format = "#,##0"        # integers with thousands separator
for cell in ws["D"][1:]:
    cell.number_format = "0.0%"         # a ratio stored as 0.153
for cell in ws["E"][1:]:
    cell.number_format = "dd/mm/yyyy"   # real datetime/date values
```

Convert text to real types before writing: `pd.to_numeric(df[c].str.replace(",", ""))`,
`pd.to_datetime(df[c], dayfirst=True)`.

## Formulas instead of hardcoded totals

```python
last = ws.max_row
ws.cell(row=last + 1, column=1, value="Total").font = Font(bold=True)
ws.cell(row=last + 1, column=3, value=f"=SUM(C2:C{last})").number_format = "#,##0"
ws["F2"] = '=IF(C2=0,"",D2/C2)'  # guard divisions
```

openpyxl stores formulas without results: run `recalc_check.py` to compute and
check them. Use English function names and `,` separators in formulas.

## Hyperlinks

```python
cell = ws.cell(row=r, column=c, value=source["title"])
cell.hyperlink = source["url"]
cell.style = "Hyperlink"
```

Internal link to another sheet: `cell.hyperlink = "#'Summary'!A1"`.

## Conditional formatting and data bars

```python
from openpyxl.formatting.rule import CellIsRule, DataBarRule

ws.conditional_formatting.add(
    f"D2:D{last}", CellIsRule(operator="lessThan", formula=["0"], font=Font(color="9C0006"))
)
ws.conditional_formatting.add(f"C2:C{last}", DataBarRule(start_type="min", end_type="max", color="5B9BD5"))
```

## Charts

```python
from openpyxl.chart import BarChart, Reference

chart = BarChart()
chart.title = "Revenue by region"
chart.y_axis.title = "Revenue (VND million)"
chart.x_axis.title = "Region"
data = Reference(ws, min_col=3, min_row=1, max_row=last)
labels = Reference(ws, min_col=1, min_row=2, max_row=last)
chart.add_data(data, titles_from_data=True)
chart.set_categories(labels)
chart.width, chart.height = 18, 9
ws.add_chart(chart, "H2")
```

## Editing an existing workbook safely

- `load_workbook(path)` keeps styles, merged cells, defined names and data
  validation; it loses pivot tables' caches, some charts and images it cannot
  parse, and every cached formula result. Check `inspect_file.py` before and after.
- `load_workbook(path, data_only=True)` reads cached results instead of
  formulas — never save a workbook opened this way (formulas would be lost).
- Inserting rows (`ws.insert_rows`) does not update formulas or merged ranges:
  prefer appending, or rebuild the sheet.
- Large files: `load_workbook(path, read_only=True)` to read,
  `Workbook(write_only=True)` to write; neither supports column widths edits
  after the fact, so plan the formatting.

## Multiple sheets with pandas

```python
with pd.ExcelWriter("~/outputs/report.xlsx", engine="openpyxl") as writer:
    summary.to_excel(writer, sheet_name="Summary", index=False)
    detail.to_excel(writer, sheet_name="Detail", index=False)
# then load_workbook() and apply the formatting pass to each sheet
```
