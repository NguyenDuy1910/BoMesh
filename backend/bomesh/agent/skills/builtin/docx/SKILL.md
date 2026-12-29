---
name: docx
description: Create, edit or inspect Word files (.docx; .doc/.odt/.rtf after conversion) with python-docx - reports, essays, letters, CVs with headings, lists, tables, a table of contents, page numbers, comments - and render the pages to check them. Use when the user wants a Word file (file Word, .docx) made or changed, or its layout examined. Not for PDF, slides or spreadsheets (pdf, pptx, xlsx), data analysis, or only answering questions about a document's content. The content rules of a report or quiz come from student-report or quiz-writing.
metadata:
  file_extensions: ".docx"
  verify: scripts/verify.py
---

# Word documents

Everything here is under `/skills/docx/`. Inputs in `~/inputs/` are read-only,
build scripts go in `~/work/`, deliverables in `~/outputs/`.

| File | When |
|---|---|
| [`references/python-docx.md`](references/python-docx.md) | Before writing the build script: page setup and fonts, headings and table of contents, lists, captions, tables, images, landscape pages, headers and page numbers, hyperlinks and the sources list, editing an existing file, comments. Read only the sections the task needs. |
| `scripts/inspect_file.py FILE` | On every .docx you read or edit, and on your output. |
| `scripts/verify.py FILE` | Before export. Export runs it too and refuses the file while it fails. |
| `scripts/render.sh FILE` | To see the pages: PNGs to read with `read_resource`. |

## 1. Inspect

```bash
python /skills/docx/scripts/inspect_file.py ~/inputs/bao-cao.docx
```

It prints page size and margins, header/footer text and page-number fields,
style use, the heading outline, lists, tables (size, style, header row),
images, links, fields, comments, and warnings (typed bullets, skipped heading
levels). Then read only the parts you need with python-docx (`doc.paragraphs`,
`doc.tables`) instead of printing the whole text. Convert a `.doc`, `.odt` or
`.rtf` first:
`soffice --headless --convert-to docx --outdir ~/work ~/inputs/cu.doc`.

## 2. Write

Write one script, `~/work/build_<name>.py`, that makes the whole file, and run
it again after every fix: a rerun always gives a clean file, while patching the
output again and again piles up mistakes.

- New document: `Document()`, then set the page (A4) and fonts first. Editing:
  open the user's file and save it to `~/outputs/` under the same name; its
  styles, numbering and headers come along, so write with its existing styles.
- A .docx request gets a .docx. When a PDF is wanted as well, convert the
  finished file: `soffice --headless --convert-to pdf --outdir ~/outputs ~/outputs/x.docx`.
- Structure with real styles: `Title`, `Heading 1`-`3`, never skipping a
  level. A bold Normal paragraph is not a heading: Word's navigation pane and
  the table of contents only see heading styles.
- Lists with `List Bullet` / `List Number` (`List Bullet 2` for a second
  level), never typed "•", "-" or "1.": typed markers misalign when lines wrap
  and cannot be renumbered.
- Tables: a bold header row repeated on each page, widths that sum to at most
  the usable width (16 cm on A4 with 3 + 2 cm margins), no empty rows.
- Spacing from paragraph settings and `doc.add_page_break()`, never from empty
  paragraphs, which shift when the text above changes.
- Page numbers in the footer when the document is longer than two pages;
  images no wider than the usable width; in reports, captions "Bảng 1.1" above
  tables and "Hình 1.1" below figures.
- Font: keep Times New Roman (the usual Vietnamese school font) for a file the
  user opens in Word. The sandbox draws it as Noto Serif, so line breaks and
  page count in the render are approximate; see the font note in the
  reference.
- No placeholder text ("Lorem", "[Tên]", "TODO") unless the user asked for a
  template. Dates, names and numbers match the sources.
- Tracked changes cannot be made here: say so and offer an edited copy with a
  list of the changes, or comments (reference section 11).

## 3. Sources

When the content comes from the conversation's documents, read
`~/sources.json` (`{"sources": [{"id", "title", "file_name", "collection",
"location", "page", "url", ...}]}`). Cite a document by its `title` (with
`location`/`page` when set), linked to its `url`, in the text or a
"Tài liệu tham khảo" section. Never write `ref_N`, `[[cite:...]]`, resource or
collection ids or storage paths into the file: they mean nothing to the
reader, and export refuses a file that contains them.

## 4. Verify, look, export

1. `python /skills/docx/scripts/verify.py ~/outputs/bao-cao.docx` prints one
   line; a failure names the problem.
2. `python /skills/docx/scripts/inspect_file.py ~/outputs/bao-cao.docx`: the
   outline, lists, tables, page-number field and warnings are what you meant.
3. `bash /skills/docx/scripts/render.sh ~/outputs/bao-cao.docx` prints one PNG
   path per page under `~/work/render/bao-cao/`. Look with `read_resource` at
   the first page, a page with a table or image, and the last page: headings,
   list indents, table widths, nothing cut at the margin, diacritics intact.
   A table of contents shows its placeholder text there; that is expected.
4. Fix the build script, run it again, repeat 1-3, then present the file with
   `export_sandbox_file`. If the file has a table of contents, tell the user to
   update it in Word (right-click it, Update Field).
