---
name: docx
description: Read, create or edit Word documents (.docx) — outlines, reports, letters, minutes, contracts — with real heading styles, lists and tables, then verify the rendered pages. Use whenever a task reads or produces a Word document.
version: 1.0.0
tags: [office, document, word]
metadata:
  file_extensions: [.docx]
  verify: scripts/verify.py
---

# Word documents

Scripts: `/skills/docx/scripts/`. Deeper recipes (styles, numbering, tables,
margins, headers/footers, page numbers, images, editing existing text):
`/skills/docx/reference/python-docx.md`.

## 1. Inspect cheaply first

```bash
python /skills/docx/scripts/inspect_file.py ~/inputs/report.docx
```

It prints page setup and margins, style usage, the heading outline, list and
empty-paragraph counts, tables (size and header row), images, links and fields.
Read the text you need with python-docx (`document.paragraphs`,
`document.tables`), section by section, instead of dumping everything. For
.doc/.odt/.rtf, convert a copy first:
`soffice --headless --convert-to docx --outdir ~/work ~/inputs/old.doc`.

## 2. Create or edit

- python-docx for both. Start from `Document()` (built-in styles) or from the
  user's document to keep its template: `Document("~/inputs/x.docx")`, then save
  to `~/outputs/x.docx`. `~/inputs` is read-only; never write there.
- Keep the format: a .docx request gets a .docx. When a PDF is also wanted,
  export the finished .docx with LibreOffice (see the pdf skill).
- Build the document from one script under `~/work/` and re-run it after fixes.
- To change existing wording, edit runs inside the paragraph (keeps formatting);
  `paragraph.text = ...` drops run formatting.

## 3. Quality checklist

- [ ] Structure uses real styles: `Title`, `Heading 1..3` (`add_heading`), not
      bold Normal paragraphs; heading levels never skip (1 → 3).
- [ ] Lists use `List Bullet` / `List Number` styles, not typed "-" or "1.".
- [ ] Tables have a header row (bold, repeated on each page:
      `tblHeader`), a table style such as `Table Grid` or `Light Grid Accent 1`,
      column widths that fit the page, and no empty trailing rows.
- [ ] Page margins set deliberately (2–2.5 cm) and the page size the user
      expects (A4 in Vietnam unless told otherwise).
- [ ] Spacing comes from paragraph `space_before/space_after`, never from empty
      paragraphs; page breaks with `add_page_break()`.
- [ ] One body font, readable size (11–12 pt); Vietnamese text renders (Noto
      Sans/Serif, DejaVu, Arial, Times New Roman all have the glyphs).
- [ ] Page numbers in the footer for documents longer than 2 pages.
- [ ] Dates, numbers and names consistent with the sources; no placeholder text.

## 4. Sources and citations

When the document uses knowledge from the conversation's documents, read
`~/sources.json` (`{"sources": [{"id", "title", "file_name", "collection",
"location", "page", "url"}]}`). Cite a document by its human-readable `title`
(with `location`/`page` when set) and link the title to its `url`, e.g. in a
"Sources" / "Tài liệu tham khảo" section. Never write `ref_N`, `[[cite:…]]`,
internal IDs or storage paths into the file.

## 5. Verify before presenting

1. `python /skills/docx/scripts/verify.py ~/outputs/report.docx` — opens the
   file and fails with a one-line reason.
2. `python /skills/docx/scripts/inspect_file.py ~/outputs/report.docx` — check the
   outline, empty-paragraph count and tables are what you intended.
3. `bash /skills/docx/scripts/render.sh ~/outputs/report.docx` — prints PNG
   paths under `~/work/render/report/`; look at the first pages (and any page
   with a table or image) with `read_resource`. Check headings, list
   indentation, table widths, no overflow, Vietnamese diacritics intact.

Then present it with `export_sandbox_file`.
