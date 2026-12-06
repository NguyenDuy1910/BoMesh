---
name: data-analysis
description: Analyse tabular data (CSV/TSV, Excel sheets, JSON) with pandas — profiling, cleaning, filtering, aggregating, reconciling totals and charting — and report results with stated assumptions. Use for any calculation, comparison, statistic or chart over data files.
version: 1.0.0
tags: [data, pandas, analysis, charts]
---

# Data analysis

Scripts: `/skills/data-analysis/scripts/`. Chart conventions and recipes:
`/skills/data-analysis/reference/charts.md`. For producing a formatted Excel
deliverable also read `/skills/xlsx/SKILL.md`.

## 1. Profile before computing

```bash
python /skills/data-analysis/scripts/profile_data.py ~/inputs/sales.csv
python /skills/data-analysis/scripts/profile_data.py ~/inputs/book.xlsx --sheet Data --rows 10
```

It prints shape, dtypes, nulls, distinct counts, examples, likely type problems
(numbers or dates stored as text) and duplicate rows. Then, in pandas:

- Load only what you need (`usecols`, `nrows`, `sheet_name`, `dtype=`); never
  print a whole frame — use `df.head()`, `df.shape`, `df.describe()`,
  `value_counts().head(20)`.
- Fix types explicitly: `pd.to_numeric(s.str.replace(r"[.,\s]", "", regex=True))`
  (Vietnamese files often use `.` as thousands separator and `,` as decimal —
  check a few raw values first), `pd.to_datetime(s, dayfirst=True)`.
- Encoding: try `utf-8-sig`, then `cp1258`; JSON: `pd.json_normalize`.
- Header rows below a title, merged headers, subtotal rows inside the data:
  look at the raw first rows and drop or skip them deliberately.

## 2. Compute

- Write the analysis as one script under `~/work/` (re-runnable), printing
  only compact results. Keep `~/inputs` untouched.
- Prefer exact operations (filters, `groupby`, `merge` with `validate=`,
  `pivot_table`) over eyeballing; check join cardinality and rows lost.
- Keep units and currencies explicit in column names (`revenue_vnd_million`).

## 3. Quality checklist

- [ ] dtypes checked after loading; no numeric column left as text.
- [ ] Assumptions written down: filters applied, rows excluded (with counts),
      how missing values and duplicates were treated, date ranges, units.
- [ ] Totals reconciled: grand totals and row counts of your result match the
      source (or the difference is explained). Recompute one figure a second
      way (e.g. sum of groups = overall sum).
- [ ] Percentages state their base; rounding only at presentation time.
- [ ] Charts have a title, axis labels with units, readable tick labels,
      a legend only when there are several series, sorted bars, a zero
      baseline for bars; saved as PNG at dpi 150 under `~/work` or `~/outputs`.
- [ ] Vietnamese labels render: use the font family "Noto Sans" or
      "DejaVu Sans" in matplotlib.

## 4. Sources and citations

When the analysis uses knowledge from the conversation's documents, read
`~/sources.json` (`{"sources": [{"id", "title", "file_name", "collection",
"location", "page", "url"}]}`) and cite documents by their human-readable
`title` (with `location`/`page`), linked to `url`, in any file you produce
(a "Sources" sheet, section or chart caption). Never write `ref_N`,
`[[cite:…]]`, internal IDs or storage paths into a file.

## 5. Verify before presenting

1. Re-run the script from scratch; results must be identical.
2. Print the reconciliation (source total vs. result total, rows in vs. out).
3. Look at every chart with `read_resource` on its PNG: labels readable, no
   overlap, correct units, Vietnamese diacritics intact.
4. Files produced: follow the verify section of the matching format skill
   (xlsx, docx, pptx, pdf), then present them with `export_sandbox_file`.

In the answer, give the key numbers, the assumptions and the caveats briefly.
