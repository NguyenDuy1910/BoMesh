# python-docx recipes

## Skeleton with page setup and fonts

```python
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

doc = Document()
section = doc.sections[0]
section.page_width, section.page_height = Cm(21), Cm(29.7)      # A4
section.top_margin = section.bottom_margin = Cm(2.0)
section.left_margin, section.right_margin = Cm(2.5), Cm(2.0)
# Landscape: section.orientation = WD_ORIENT.LANDSCAPE and swap width/height.

normal = doc.styles["Normal"]
normal.font.name = "Noto Sans"
normal.font.size = Pt(11)
normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Noto Sans")
normal.paragraph_format.space_after = Pt(6)

doc.add_heading("Báo cáo tháng 11", level=0)   # Title style
doc.add_heading("1. Tổng quan", level=1)
doc.add_paragraph("Nội dung…")
doc.save("/home/sandbox/outputs/report.docx")
```

## Lists

```python
doc.add_paragraph("First point", style="List Bullet")
doc.add_paragraph("Sub point", style="List Bullet 2")
doc.add_paragraph("Step one", style="List Number")
```

Numbering restarts are awkward in python-docx; for several independent numbered
lists, use `List Number` for the first and plain paragraphs with "a)", "b)" or
a table for the others, or build the document from a template that has them.

## Tables with a repeating header row

```python
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement

table = doc.add_table(rows=1, cols=3)
table.style = "Light Grid Accent 1"   # or "Table Grid"
table.alignment = WD_TABLE_ALIGNMENT.CENTER
for cell, text in zip(table.rows[0].cells, ["Mã", "Tên", "Số lượng"]):
    cell.text = text
    cell.paragraphs[0].runs[0].font.bold = True
header = table.rows[0]._tr.get_or_add_trPr()
repeat = OxmlElement("w:tblHeader")
repeat.set(qn("w:val"), "true")
header.append(repeat)
for code, name, qty in rows:
    cells = table.add_row().cells
    cells[0].text, cells[1].text, cells[2].text = code, name, f"{qty:,}"
widths = [Cm(3), Cm(9), Cm(4)]
for row in table.rows:
    for cell, width in zip(row.cells, widths):
        cell.width = width
```

Usable width = page width − left − right margin (A4 with 2.5/2.0 cm: 16.5 cm).

## Page numbers in the footer

```python
def add_page_number(paragraph):
    run = paragraph.add_run()
    for kind, text in (("begin", None), (None, "PAGE"), ("end", None)):
        if kind:
            element = OxmlElement("w:fldChar")
            element.set(qn("w:fldCharType"), kind)
        else:
            element = OxmlElement("w:instrText")
            element.set(qn("xml:space"), "preserve")
            element.text = text
        run._r.append(element)

footer = doc.sections[0].footer.paragraphs[0]
footer.alignment = 1  # center
add_page_number(footer)
```

## Hyperlinks

```python
import docx

def add_hyperlink(paragraph, text, url):
    part = paragraph.part
    r_id = part.relate_to(url, docx.opc.constants.RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    link = OxmlElement("w:hyperlink")
    link.set(qn("r:id"), r_id)
    run = OxmlElement("w:r")
    properties = OxmlElement("w:rPr")
    style = OxmlElement("w:rStyle")
    style.set(qn("w:val"), "Hyperlink")
    properties.append(style)
    run.append(properties)
    label = OxmlElement("w:t")
    label.text = text
    run.append(label)
    link.append(run)
    paragraph._p.append(link)

add_hyperlink(doc.add_paragraph(), source["title"], source["url"])
```

If the document has no "Hyperlink" character style (a fresh `Document()` does
not), also set colour and underline on the run properties (`w:color`, `w:u`).

## Images

```python
doc.add_picture("/home/sandbox/work/chart.png", width=Cm(15))  # ≤ usable width
doc.paragraphs[-1].alignment = 1
```

## Editing an existing document

- Replace text while keeping formatting: walk `paragraph.runs` and change
  `run.text`; a phrase split across runs needs joining the runs first.
- Text in tables, headers and footers is not in `doc.paragraphs`: also walk
  `doc.tables[*].rows[*].cells[*].paragraphs` and `section.header/footer`.
- Deleting a paragraph: `p._element.getparent().remove(p._element)`.
- Tracked changes and comments are not supported by python-docx; say so if the
  user asks for them.
