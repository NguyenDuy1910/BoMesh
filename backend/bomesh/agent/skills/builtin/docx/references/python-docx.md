# python-docx recipes

Tested with python-docx 1.2 and LibreOffice in the sandbox. Each section shows
one feature; later sections reuse the imports, `doc`, `FONT`, `PAGE_WIDTH`,
`PAGE_HEIGHT`, `usable_width` and `add_field` from sections 1–2.

1. Page setup and body font · 2. Headings and table of contents · 3. Lists ·
4. Captions · 5. Tables · 6. Images · 7. Page breaks and landscape pages ·
8. Headers, footers and page numbers · 9. Hyperlinks and the sources list ·
10. Editing an existing document · 11. Comments · 12. Not supported

## 1. Page setup and body font

```python
from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

FONT = "Times New Roman"   # see the font note below

doc = Document()
first = doc.sections[0]
first.page_width, first.page_height = Cm(21), Cm(29.7)   # A4
first.top_margin = first.bottom_margin = Cm(2)
first.left_margin, first.right_margin = Cm(3), Cm(2)
PAGE_WIDTH, PAGE_HEIGHT = first.page_width, first.page_height
usable_width = PAGE_WIDTH - first.left_margin - first.right_margin       # 16 cm
usable_height = PAGE_HEIGHT - first.top_margin - first.bottom_margin

normal = doc.styles["Normal"]
normal.font.name = FONT
normal.font.size = Pt(13)
normal.paragraph_format.line_spacing = 1.5
normal.paragraph_format.space_after = Pt(6)
```

- `Document()` starts as US Letter, so always set the page. Left 3 cm, right
  2 cm, top and bottom 2 cm, 13 pt and 1.5 line spacing is what most Vietnamese
  universities ask for in reports; a school template or the user's
  instructions win.
- Spacing comes from `space_before`/`space_after` and `line_spacing`, never
  from empty paragraphs (they move when the text above changes).

**Font note.** Times New Roman is the usual font for Vietnamese school work
and is on the reader's computer, so keep it (or Arial) for a file the user will
open in Word. The sandbox does not have it: LibreOffice draws Times New Roman
as Noto Serif and Arial as Noto Sans, both with full Vietnamese diacritics. The
letter widths differ, so line breaks and page count in the render are close to
Word's, not equal: do not cut or pad content to hit a page count seen only in
the render. When the deliverable is the PDF made here, use `Noto Serif` or
`Noto Sans` directly; the PDF embeds them. `pdffonts
~/work/render/<stem>/<stem>.pdf` lists the fonts the render really used.

## 2. Headings and table of contents

The built-in heading styles take their font from the document theme (Calibri
Light, blue), and the theme wins over `font.name` until it is removed:

```python
for name, size in (("Title", 18), ("Heading 1", 16), ("Heading 2", 14), ("Heading 3", 13)):
    style = doc.styles[name]
    style.font.name = FONT
    style.font.size = Pt(size)
    style.font.color.rgb = RGBColor(0, 0, 0)
    fonts = style.element.rPr.rFonts
    for theme in ("w:asciiTheme", "w:hAnsiTheme", "w:eastAsiaTheme", "w:cstheme"):
        fonts.attrib.pop(qn(theme), None)


def add_field(paragraph, code, shown=""):
    """A Word field (PAGE, NUMPAGES, TOC ...); `shown` is its text until it is updated."""
    run = paragraph.add_run()
    for kind, text in (("begin", None), ("instr", f" {code} "), ("separate", None),
                       ("text", shown), ("end", None)):
        if kind == "instr":
            element = OxmlElement("w:instrText")
            element.set(qn("xml:space"), "preserve")
            element.text = text
        elif kind == "text":
            element = OxmlElement("w:t")
            element.text = text
        else:
            element = OxmlElement("w:fldChar")
            element.set(qn("w:fldCharType"), kind)
        run._r.append(element)
    return run


doc.add_paragraph("Báo cáo thực tập tốt nghiệp", style="Title")
doc.add_paragraph("Mục lục", style="TOC Heading")
add_field(doc.add_paragraph(), 'TOC \\o "1-3" \\h \\z \\u',
          "Nhấp chuột phải vào đây và chọn Update Field để tạo mục lục.")
doc.add_page_break()
doc.add_heading("Chương 1. Tổng quan", level=1)
doc.add_heading("1.1. Mục tiêu", level=2)
doc.add_paragraph("Thời gian thực tập: từ tháng 6 năm 2025.")
```

- The table of contents lists `Heading 1`–`3` paragraphs; a bold Normal
  paragraph or a custom style without an outline level never appears in it.
- Neither python-docx nor LibreOffice fills the contents list: the render
  shows the `shown` text. Word fills it when the reader updates the field, so
  say so in the answer.
- Type the numbering into the heading text ("Chương 1.", "1.1."); it then reads
  the same in every program.
- Headings already keep with the next paragraph. To start every chapter on a
  new page: `doc.styles["Heading 1"].paragraph_format.page_break_before = True`.

## 3. Lists

```python
for text in ("Tìm hiểu quy trình phát triển phần mềm.", "Rèn luyện kỹ năng làm việc nhóm."):
    doc.add_paragraph(text, style="List Bullet")
doc.add_paragraph("Ý phụ ở cấp thứ hai.", style="List Bullet 2")
for text in ("Khảo sát yêu cầu.", "Thiết kế cơ sở dữ liệu.", "Lập trình và kiểm thử."):
    doc.add_paragraph(text, style="List Number")
```

Never type "•", "-" or "1." at the start of a Normal paragraph: wrapped lines
do not align, and the reader cannot re-indent or renumber the list.

All `List Number` paragraphs share one count, so a second list would continue
at 4. Give a list that must start at 1 its own numbering instance:

```python
def new_numbered_list(doc):
    """A numbering id whose count starts at 1; pass it to number()."""
    numbering = doc.part.numbering_part.element
    style_num = doc.styles["List Number"].element.pPr.numPr.numId.val
    abstract = numbering.num_having_numId(style_num).abstractNumId.val
    num = numbering.add_num(abstract)
    num.add_lvlOverride(ilvl=0).add_startOverride(1)
    return num.numId


def number(paragraph, num_id, level=0):
    num_pr = paragraph._p.get_or_add_pPr().get_or_add_numPr()
    num_pr.get_or_add_ilvl().val = level
    num_pr.get_or_add_numId().val = num_id


steps = new_numbered_list(doc)
for text in ("Cài đặt môi trường.", "Chạy thử nghiệm."):
    number(doc.add_paragraph(text, style="List Number"), steps)
```

## 4. Captions

```python
caption = doc.styles["Caption"]          # default: 9 pt, bold, blue
caption.font.name = FONT
caption.font.size = Pt(12)
caption.font.color.rgb = RGBColor(0, 0, 0)
caption.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
doc.add_paragraph("Bảng 1.1. Kết quả đánh giá theo tuần", style="Caption")
```

Vietnamese reports number captions by chapter ("Bảng 2.1", "Hình 2.3"): a
table's caption goes above it, a figure's below it. Refer to them by that
number in the text.

## 5. Tables

```python
table_text = doc.styles.add_style("Table Text", WD_STYLE_TYPE.PARAGRAPH)
table_text.base_style = normal
table_text.font.size = Pt(12)
table_text.paragraph_format.line_spacing = 1.0      # the body's 1.5 makes rows tall
table_text.paragraph_format.space_after = Pt(0)


def row_flag(row, tag):
    """w:tblHeader repeats a row at the top of every page; w:cantSplit keeps a row on one page."""
    flag = OxmlElement(tag)
    flag.set(qn("w:val"), "true")
    row._tr.get_or_add_trPr().append(flag)


def shade(cell, fill="D9D9D9"):
    shading = OxmlElement("w:shd")
    shading.set(qn("w:val"), "clear")   # "solid" fills the cell with the pattern colour: black
    shading.set(qn("w:color"), "auto")
    shading.set(qn("w:fill"), fill)
    cell._tc.get_or_add_tcPr().append(shading)


rows = [("STT", "Nội dung công việc", "Điểm"), ("1", "Khảo sát yêu cầu", "8,5"), ("2", "Thiết kế", "9,0")]
widths = [Cm(2), Cm(11), Cm(3)]                       # sum <= usable_width
table = doc.add_table(rows=0, cols=len(widths))
table.style = "Table Grid"
table.alignment = WD_TABLE_ALIGNMENT.CENTER
table.autofit = False
for index, values in enumerate(rows):
    row = table.add_row()
    row_flag(row, "w:cantSplit")
    for column, (cell, value, width) in enumerate(zip(row.cells, values, widths)):
        cell.width = width
        cell.text = value
        paragraph = cell.paragraphs[0]
        paragraph.style = table_text
        if index == 0:
            paragraph.runs[0].font.bold = True
            shade(cell)
        elif column == 2:
            paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT   # numbers align right
for column, width in zip(table.columns, widths):
    column.width = width          # Word reads cell widths, LibreOffice the column grid
row_flag(table.rows[0], "w:tblHeader")
```

- Set widths on both cells and columns with `autofit = False`; with only one
  of them the table looks right in one program and wrong in the other.
- `Table Grid` exists in every document made by python-docx. A user's template
  may lack the other built-in table styles (`Light Grid Accent 1` …); check
  `[s.name for s in doc.styles]` before using one.
- No empty trailing rows, and no table used as a line or a frame.

## 6. Images

```python
from PIL import Image


def add_image(doc, path, max_width, max_height):
    """Insert an image as large as fits, keeping its aspect ratio, centred."""
    with Image.open(path) as image:
        ratio = image.height / image.width
    doc.add_picture(path, width=min(max_width, int(max_height / ratio)))
    doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER


add_image(doc, "/home/sandbox/work/chart.png", usable_width, int(usable_height * 0.6))
doc.add_paragraph("Hình 1.1. Điểm đánh giá theo tuần", style="Caption")
```

For a matplotlib chart, give it the final size (`figsize=(6.3, 3.5)` inches is
16 cm wide) and `dpi=200`, so its text is not shrunk on the page.

## 7. Page breaks and landscape pages

`doc.add_page_break()` starts a new page. A wide table goes in its own
landscape section, followed by a portrait one:

```python
wide = doc.add_section(WD_SECTION.NEW_PAGE)
wide.orientation = WD_ORIENT.LANDSCAPE
wide.page_width, wide.page_height = PAGE_HEIGHT, PAGE_WIDTH
doc.add_paragraph("Bảng ngang ...")
back = doc.add_section(WD_SECTION.NEW_PAGE)
back.orientation = WD_ORIENT.PORTRAIT
back.page_width, back.page_height = PAGE_WIDTH, PAGE_HEIGHT
```

A `Section` object read before `add_section` then stands for the newest
section (python-docx keeps the last section's settings at the end of the
body), so keep sizes in variables as above and use `doc.sections[i]` after
adding sections. New sections reuse the previous header and footer, and page
numbers continue.

## 8. Headers, footers and page numbers

```python
first = doc.sections[0]
first.header.paragraphs[0].text = "Trường Đại học Sư phạm Kỹ thuật TP.HCM"
footer = first.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
footer.add_run("Trang ")
add_field(footer, "PAGE", "1")
footer.add_run(" / ")
add_field(footer, "NUMPAGES", "1")
first.different_first_page_header_footer = True     # a cover page with no header or number
```

PAGE and NUMPAGES are computed when the pages are laid out, so the render
shows real numbers. Documents longer than two pages need them.

## 9. Hyperlinks and the sources list

```python
import docx.opc.constants


def add_hyperlink(paragraph, text, url):
    r_id = paragraph.part.relate_to(url, docx.opc.constants.RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    link = OxmlElement("w:hyperlink")
    link.set(qn("r:id"), r_id)
    run = OxmlElement("w:r")
    properties = OxmlElement("w:rPr")
    color = OxmlElement("w:color")
    color.set(qn("w:val"), "0563C1")
    underline = OxmlElement("w:u")
    underline.set(qn("w:val"), "single")
    properties.extend([color, underline])
    run.append(properties)
    label = OxmlElement("w:t")
    label.text = text
    run.append(label)
    link.append(run)
    paragraph._p.append(link)


import json
from pathlib import Path

manifest = Path("/home/sandbox/sources.json")
sources = json.loads(manifest.read_text(encoding="utf-8"))["sources"] if manifest.exists() else []
doc.add_heading("Tài liệu tham khảo", level=1)
references = new_numbered_list(doc)
for source in sources:
    entry = doc.add_paragraph(style="List Number")
    number(entry, references)
    add_hyperlink(entry, source["title"], source["url"])
    if source.get("page"):
        entry.add_run(f", tr. {source['page']}")
doc.save("/home/sandbox/outputs/bao-cao.docx")
```

Only `title`, `location`/`page` and `url` reach the reader; the manifest's
`id` and the other ids stay out of the file.

## 10. Editing an existing document

Open the user's file and save it under `~/outputs/`. Its styles, numbering,
headers and page setup come along, so new content reuses them instead of
redefining them:

```python
from docx import Document
from docx.oxml import OxmlElement
from docx.text.paragraph import Paragraph

doc = Document("/home/sandbox/inputs/bao-cao.docx")
print(sorted({p.style.name for p in doc.paragraphs if p.style is not None}))   # write with these


def insert_paragraph_after(paragraph, text="", style=None):
    element = OxmlElement("w:p")
    paragraph._p.addnext(element)
    new = Paragraph(element, paragraph._parent)
    if text:
        new.add_run(text)
    new.style = style if style is not None else paragraph.style
    return new


def all_paragraphs(doc):
    """Body, table cells (nested too), headers and footers; each paragraph once."""
    seen = set()

    def walk(container):
        for paragraph in container.paragraphs:
            if id(paragraph._p) not in seen:
                seen.add(id(paragraph._p))
                yield paragraph
        for table in container.tables:
            for row in table.rows:
                for cell in row.cells:      # a merged cell repeats; `seen` skips it
                    yield from walk(cell)

    yield from walk(doc)
    for section in doc.sections:
        for part in (section.header, section.footer, section.first_page_header, section.first_page_footer):
            if not part.is_linked_to_previous:
                yield from walk(part)


def replace_text(paragraph, old, new):
    """Replace every `old` in a paragraph, keeping run formatting; returns the count.

    Word splits text into runs wherever formatting or editing history changes,
    so a visible phrase is often spread over several runs. The new text goes
    into the run where the phrase starts; the rest of the phrase is cut from
    the runs after it.
    """
    count, search_from = 0, 0
    while old:
        runs = paragraph.runs
        start = "".join(run.text for run in runs).find(old, search_from)
        if start < 0:
            break
        end, position = start + len(old), 0
        for run in runs:
            run_start, run_end = position, position + len(run.text)
            position = run_end
            if run_end <= start or run_start >= end:
                continue
            tail = run.text[end - run_start:] if run_end > end else ""
            run.text = (run.text[: start - run_start] + new + tail) if run_start <= start else tail
        count += 1
        search_from = start + len(new)
    return count


changed = sum(replace_text(p, "năm 2025", "năm 2026") for p in all_paragraphs(doc))
print(f"{changed} replacements")
doc.save("/home/sandbox/outputs/bao-cao.docx")
```

- `paragraph.text = ...` and `cell.text = ...` replace every run and lose bold,
  italic and links; use them only on new paragraphs.
- Text inside a link is not in `paragraph.runs`;
  `paragraph.iter_inner_content()` yields runs and links.
- Delete a paragraph with `p._p.getparent().remove(p._p)`.
- Print the replacement count and inspect again: the outline and tables should
  change only where intended.

## 11. Comments

For "góp ý", "nhận xét" or review requests, comment on the user's text instead
of rewriting it:

```python
paragraph = next(p for p in doc.paragraphs if "năm 2026" in p.text)
doc.add_comment(paragraph.runs, text="Nên nêu rõ ngày bắt đầu và kết thúc.",
                author="BoMesh", initials="BM")
```

The comment covers the runs given (one run for a phrase, all runs for the
paragraph). The render does not show comments; the inspect script counts them.

## 12. Not supported

- Tracked changes (redlining): python-docx and the sandbox tools cannot
  write them. Say so, then offer an edited copy with a list of the changes,
  or comments on the original (section 11).
- Fields other than PAGE and NUMPAGES (TOC, cross-references) are filled only
  when the reader updates them in Word.
- `.doc`, `.odt`, `.rtf`: convert a copy to `.docx` first, as SKILL.md shows.
