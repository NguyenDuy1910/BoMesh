---
name: pdf
description: Read, extract from, create, merge, split or convert PDF files — text and tables out of a PDF, a new PDF report with Vietnamese text, or an office file exported to PDF — and verify the rendered pages. Use whenever a task reads or produces a PDF.
version: 1.0.0
tags: [document, pdf]
metadata:
  file_extensions: [.pdf]
  verify: scripts/verify.py
---

# PDF files

Scripts: `/skills/pdf/scripts/`. Deeper recipes (reportlab layouts with
Vietnamese fonts, tables, page numbers, links, merging/splitting, extracting
tables): `/skills/pdf/reference/pdf-recipes.md`.

## 1. Inspect cheaply first

```bash
python /skills/pdf/scripts/inspect_file.py ~/inputs/file.pdf             # 2 pages of text
python /skills/pdf/scripts/inspect_file.py ~/inputs/file.pdf --pages 5 --chars 800
```

It prints page count, metadata, page size, outline, fonts (embedded or not)
and the text of the first pages. To see a page, read the PDF itself with
`read_resource` (`pages: "3"` or `"2-4"`, at most 4 per read) or render it:
`bash /skills/pdf/scripts/render.sh -f 3 -l 5 ~/inputs/file.pdf`. A page with
little or no extractable text is a scan: read it visually; there is no OCR in
the sandbox. For long PDFs extract page ranges with pypdf
(`reader.pages[i].extract_text()`) into `~/work/*.txt` and search those with
`grep -n`, instead of printing everything.

## 2. Create, convert or change

- Office → PDF (preferred when a .docx/.xlsx/.pptx exists or is wanted too):
  `soffice --headless --convert-to pdf --outdir ~/outputs ~/outputs/report.docx`.
- New PDF from data or text: reportlab platypus (`SimpleDocTemplate`,
  `Paragraph`, `Table`, `Image`) with a registered TrueType font — the built-in
  Helvetica has no Vietnamese glyphs. Noto fonts live in
  `/usr/share/fonts/truetype/noto/` (`NotoSans-Regular.ttf`,
  `NotoSans-Bold.ttf`, `NotoSerif-Regular.ttf`); DejaVu in
  `/usr/share/fonts/truetype/dejavu/`. Check with `fc-list | grep -i noto`.
- Merge, split, rotate, extract pages: pypdf (`PdfWriter`, `writer.append`).
- Write results to `~/outputs/`; never modify files in `~/inputs`.
- Build from one script under `~/work/`; re-run it after fixes.

## 3. Quality checklist (PDFs you create)

- [ ] Fonts embedded (reportlab embeds registered TTFs; LibreOffice embeds by
      default) and Vietnamese diacritics render (look at a page).
- [ ] Page size A4 unless told otherwise; margins ≥ 2 cm; page numbers in the
      footer ("Trang 2/5" or "2"); a title and date on the first page.
- [ ] Real headings and paragraph spacing; tables with a bold header row that
      repeats on each page (`repeatRows=1`), column widths that fit the page,
      long cell text wrapped (put `Paragraph` objects in cells).
- [ ] Images scaled within the frame, sharp (≥ 150 dpi source).
- [ ] Document title metadata set (`SimpleDocTemplate(..., title=...)`).

## 4. Sources and citations

When the PDF uses knowledge from the conversation's documents, read
`~/sources.json` (`{"sources": [{"id", "title", "file_name", "collection",
"location", "page", "url"}]}`) and cite documents by their human-readable
`title` (with `location`/`page` when set), linked to `url`
(`<link href="URL">Title</link>` in a reportlab `Paragraph`). Never write
`ref_N`, `[[cite:…]]`, internal IDs or storage paths into the file.

## 5. Verify before presenting

1. `python /skills/pdf/scripts/verify.py ~/outputs/report.pdf` — opens with
   pypdf; fails on no pages, encryption or an unreadable first page.
2. `python /skills/pdf/scripts/inspect_file.py ~/outputs/report.pdf` — page count as
   expected; no font marked "NOT embedded"; extracted text has intact
   diacritics (boxes or "?" mean a missing font).
3. Look at it: `read_resource` on the PDF (`pages: "1-2"`, and any page with a
   table or chart), or `bash /skills/pdf/scripts/render.sh ~/outputs/report.pdf`
   and read the PNGs. Check layout, wrapping, page numbers.

Then present it with `export_sandbox_file`.
