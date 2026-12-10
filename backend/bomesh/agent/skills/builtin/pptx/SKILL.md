---
name: pptx
description: Read, create or edit PowerPoint decks (.pptx) — summaries, pitch or training slides, reports as slides — with one message per slide, real title placeholders and readable text, then verify the rendered slides. Use whenever a task reads or produces a presentation.
version: 1.0.0
tags: [office, presentation, powerpoint]
metadata:
  file_extensions: [.pptx]
  verify: scripts/verify.py
---

# PowerPoint decks

Scripts: `/skills/pptx/scripts/`. Deeper recipes (layouts, placeholders,
bullets and levels, fitting images, tables, charts, notes, editing a template):
`/skills/pptx/reference/python-pptx.md`.

## 1. Inspect cheaply first

```bash
python /skills/pptx/scripts/inspect_file.py ~/inputs/deck.pptx
```

It prints slide size, available layouts and, per slide, the layout, title,
placeholders, text-line count, smallest font size, pictures/tables/charts,
shapes outside the slide and notes. Pull the text you need with python-pptx
(`shape.text_frame.text` per slide) rather than dumping XML. For .ppt/.odp,
convert a copy: `soffice --headless --convert-to pptx --outdir ~/work ~/inputs/old.ppt`.

## 2. Create or edit

- python-pptx. Start from the user's deck or template when there is one
  (`Presentation("~/inputs/template.pptx")`) so layouts, fonts and colours
  match; otherwise `Presentation()` with 16:9 size (`Inches(13.333)` ×
  `Inches(7.5)`). Save to `~/outputs/<name>.pptx`; never write in `~/inputs`.
- Use layouts and their placeholders (`slide_layouts[1]` "Title and Content",
  `slide.shapes.title`, `slide.placeholders[1]`) instead of free text boxes,
  so titles are real titles (accessibility, outline view, navigation).
- Charts: native python-pptx charts for simple series; matplotlib PNGs (dpi
  150–200) for anything complex. Put details in speaker notes, not on slides.
- Build the deck from one script under `~/work/` and re-run it after fixes.

## 3. Quality checklist

- [ ] One message per slide; the title states it ("Doanh thu Q3 tăng 12 %"),
      not just a topic ("Doanh thu").
- [ ] Every slide has its title in the title placeholder.
- [ ] At most 6 bullets per slide, at most ~12 words each, at most 2 levels.
- [ ] Readable sizes: titles ≥ 28 pt, body ≥ 18 pt (never below 14 pt); text
      never overflows its box (split the slide instead of shrinking text).
- [ ] Images and charts fully inside the slide, aspect ratio kept, not
      overlapping text; consistent margins (≥ 0.4 in).
- [ ] Consistent fonts and colours from the template; sufficient contrast.
- [ ] A title slide first; a sources slide last when documents were used.
- [ ] Numbers on slides match the source data.

## 4. Sources and citations

When slides use knowledge from the conversation's documents, read
`~/sources.json` (`{"sources": [{"id", "title", "file_name", "collection",
"location", "page", "url"}]}`). Cite documents by their human-readable `title`
(with `location`/`page` when set) on a final "Sources" slide or in a slide's
footer/notes, with the `url` as a hyperlink (`run.hyperlink.address = url`).
Never write `ref_N`, `[[cite:…]]`, internal IDs or storage paths into the deck.

## 5. Verify before presenting

1. `python /skills/pptx/scripts/verify.py ~/outputs/deck.pptx` — opens the deck;
   fails on no slides or pictures outside the slide.
2. `python /skills/pptx/scripts/inspect_file.py ~/outputs/deck.pptx` — titles
   present, bullet counts and minimum font sizes within the checklist.
3. `bash /skills/pptx/scripts/render.sh ~/outputs/deck.pptx` — prints one PNG
   per slide under `~/work/render/deck/`; look at them with `read_resource`
   (all slides for short decks, otherwise the first, a dense one and the last).
   Check overflowing or clipped text, overlaps, contrast, Vietnamese diacritics.

Then present it with `export_sandbox_file`.
