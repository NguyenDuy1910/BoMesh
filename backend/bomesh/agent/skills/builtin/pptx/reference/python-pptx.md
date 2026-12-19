# python-pptx recipes

## A 16:9 deck from layouts

```python
from pptx import Presentation
from pptx.util import Inches, Pt

prs = Presentation()
prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)

title_layout, content_layout, title_only = prs.slide_layouts[0], prs.slide_layouts[1], prs.slide_layouts[5]

slide = prs.slides.add_slide(title_layout)
slide.shapes.title.text = "Kết quả kinh doanh Q3"
slide.placeholders[1].text = "Phòng Kế hoạch · 12/2026"

slide = prs.slides.add_slide(content_layout)
slide.shapes.title.text = "Doanh thu tăng 12 % so với Q2"
body = slide.placeholders[1].text_frame
body.text = "Miền Nam đóng góp 48 %"
for text, level in [("Kênh online +30 %", 1), ("Chi phí giữ nguyên", 0)]:
    paragraph = body.add_paragraph()
    paragraph.text, paragraph.level = text, level
prs.save("/home/sandbox/outputs/deck.pptx")
```

Default-template layouts: 0 Title, 1 Title and Content, 2 Section Header,
3 Two Content, 5 Title Only, 6 Blank. A user template may differ — list them
with `inspect_file.py` or `[l.name for l in prs.slide_layouts]`.

## Font sizes

```python
for paragraph in body.paragraphs:
    for run in paragraph.runs:
        run.font.size = Pt(20)
slide.shapes.title.text_frame.paragraphs[0].runs[0].font.size = Pt(32)
```

The default template sizes body text from its master (often 28/24/20 pt by
level); when text does not fit, split the content over two slides.

## Fit an image inside a region (keep aspect ratio)

```python
from PIL import Image

def add_picture_fit(slide, path, left, top, max_width, max_height):
    with Image.open(path) as image:
        width, height = image.size
    scale = min(max_width / width, max_height / height)
    w, h = int(width * scale), int(height * scale)
    return slide.shapes.add_picture(
        path, left + (max_width - w) // 2, top + (max_height - h) // 2, width=w, height=h
    )

slide = prs.slides.add_slide(title_only)
slide.shapes.title.text = "Doanh thu theo miền"
add_picture_fit(slide, "/home/sandbox/work/chart.png",
                Inches(0.6), Inches(1.5), prs.slide_width - Inches(1.2), prs.slide_height - Inches(2.0))
```

## Native chart

```python
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION

data = CategoryChartData()
data.categories = ["Bắc", "Trung", "Nam"]
data.add_series("Doanh thu (tỷ đồng)", (12.5, 8.1, 19.7))
frame = slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.6), Inches(1.5),
                               Inches(12), Inches(5.5), data)
chart = frame.chart
chart.has_legend = True
chart.legend.position = XL_LEGEND_POSITION.BOTTOM
chart.value_axis.has_title = True
chart.value_axis.axis_title.text_frame.text = "tỷ đồng"
```

## Table

```python
rows, cols = len(records) + 1, 3
shape = slide.shapes.add_table(rows, cols, Inches(0.6), Inches(1.5), Inches(12), Inches(0.4) * rows)
table = shape.table
for col, text in enumerate(["Mã", "Tên", "Số lượng"]):
    table.cell(0, col).text = text
for row, (code, name, qty) in enumerate(records, start=1):
    table.cell(row, 0).text, table.cell(row, 1).text, table.cell(row, 2).text = code, name, f"{qty:,}"
```

Keep tables to ~8 rows per slide; split longer ones or move them to an appendix.

## Hyperlinks and notes

```python
run = body.add_paragraph().add_run()
run.text = source["title"]
run.hyperlink.address = source["url"]

slide.notes_slide.notes_text_frame.text = "Speaker notes: details and sources."
```

## Editing an existing deck

- Change text run by run to keep formatting (`run.text = ...`).
- Delete a slide:
  ```python
  slide_id = prs.slides._sldIdLst[index]
  prs.part.drop_rel(slide_id.rId)
  prs.slides._sldIdLst.remove(slide_id)
  ```
- python-pptx cannot duplicate slides reliably or edit SmartArt; rebuild such
  slides from a layout instead and say so.
