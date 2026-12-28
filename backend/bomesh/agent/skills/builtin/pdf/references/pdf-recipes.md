# PDF recipes

## reportlab report with Vietnamese fonts and page numbers

```python
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

FONTS = "/usr/share/fonts/truetype/noto"
pdfmetrics.registerFont(TTFont("NotoSans", f"{FONTS}/NotoSans-Regular.ttf"))
pdfmetrics.registerFont(TTFont("NotoSans-Bold", f"{FONTS}/NotoSans-Bold.ttf"))
pdfmetrics.registerFont(TTFont("NotoSans-Italic", f"{FONTS}/NotoSans-Italic.ttf"))
pdfmetrics.registerFontFamily("NotoSans", normal="NotoSans", bold="NotoSans-Bold", italic="NotoSans-Italic")

styles = getSampleStyleSheet()
for name in ("Normal", "BodyText", "Title", "Heading1", "Heading2", "Heading3"):
    styles[name].fontName = "NotoSans" if name in {"Normal", "BodyText"} else "NotoSans-Bold"
body = ParagraphStyle("Body", parent=styles["BodyText"], fontSize=10.5, leading=15)
cell = ParagraphStyle("Cell", parent=body, fontSize=9, leading=12)

def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("NotoSans", 9)
    canvas.drawCentredString(A4[0] / 2, 1.2 * cm, f"Trang {doc.page}")
    canvas.restoreState()

doc = SimpleDocTemplate(
    "/home/sandbox/outputs/report.pdf", pagesize=A4, title="Báo cáo tháng 11",
    leftMargin=2.2 * cm, rightMargin=2.2 * cm, topMargin=2 * cm, bottomMargin=2 * cm,
)
story = [Paragraph("Báo cáo tháng 11", styles["Title"]), Paragraph("Tổng quan", styles["Heading1"]),
         Paragraph("Nội dung có dấu tiếng Việt…", body), Spacer(1, 0.4 * cm)]

data = [["Mã", "Diễn giải", "Số tiền"]] + [
    [code, Paragraph(text, cell), f"{amount:,.0f}"] for code, text, amount in rows
]
table = Table(data, colWidths=[2.5 * cm, 10 * cm, 4 * cm], repeatRows=1)
table.setStyle(TableStyle([
    ("FONTNAME", (0, 0), (-1, 0), "NotoSans-Bold"),
    ("FONTNAME", (0, 1), (-1, -1), "NotoSans"),
    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#DDEBF7")),
    ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
    ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ("ALIGN", (2, 1), (2, -1), "RIGHT"),
]))
story.append(table)
doc.build(story, onFirstPage=footer, onLaterPages=footer)
```

"Trang X/Y" needs two passes; a simple "Trang X" is usually enough. If
`NotoSans-Italic.ttf` is missing, register the regular font for italic.

## Links

```python
Paragraph(f'Nguồn: <link href="{source["url"]}" color="blue">{source["title"]}</link>', body)
```

## Images

```python
from reportlab.lib.utils import ImageReader

reader = ImageReader("/home/sandbox/work/chart.png")
width, height = reader.getSize()
max_width = doc.width
story.append(Image("/home/sandbox/work/chart.png", width=max_width, height=max_width * height / width))
```

## Office file → PDF

```bash
soffice --headless --convert-to pdf --outdir ~/outputs ~/outputs/report.docx
```

xlsx → PDF prints every sheet with its print setup; set
`ws.page_setup.orientation = "landscape"` and
`ws.page_setup.fitToWidth = 1; ws.sheet_properties.pageSetUpPr.fitToPage = True`
first when a wide sheet should fit one page width.

## Merge, split, rotate (pypdf)

```python
from pypdf import PdfReader, PdfWriter

writer = PdfWriter()
for path in ["/home/sandbox/inputs/a.pdf", "/home/sandbox/inputs/b.pdf"]:
    writer.append(path)
writer.write("/home/sandbox/outputs/merged.pdf")

reader = PdfReader("/home/sandbox/inputs/big.pdf")
part = PdfWriter()
for page in reader.pages[9:20]:      # pages 10-20
    part.add_page(page)
part.pages[0].rotate(90)
part.write("/home/sandbox/outputs/pages-10-20.pdf")
```

## Extracting text and tables

- `page.extract_text()` returns reading-order text; columns and tables come out
  as lines. `page.extract_text(extraction_mode="layout")` keeps horizontal
  positions, which makes simple tables splittable on runs of spaces.
- Check extracted numbers against a rendered page image before using them.
- Scanned pages have no text layer; read them visually (`read_resource` with
  `pages`) and transcribe only what is needed, saying it was read from a scan.
