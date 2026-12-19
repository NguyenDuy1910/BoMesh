"""Summarize a PowerPoint deck's structure without dumping it.

    python inspect_file.py FILE [--slides N]

Prints the slide size, the available layouts, and for each of the first N
slides: layout, title, placeholders, bullet count, smallest font size set,
pictures/tables/charts, shapes outside the slide and whether it has notes.
Exit 2 = bad usage, 1 = unreadable file.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

EMU_PER_CM = 360_000


def cut(value: object, limit: int = 70) -> str:
    text = " ".join(str(value or "").split())
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def outside(shape: object, width: int, height: int) -> bool:
    box = [getattr(shape, name, None) for name in ("left", "top", "width", "height")]
    if not all(isinstance(value, int) for value in box):
        return False
    left, top, shape_width, shape_height = (int(value) for value in box)  # type: ignore[arg-type]
    tolerance = int(0.01 * max(width, height))
    return (
        left < -tolerance
        or top < -tolerance
        or left + shape_width > width + tolerance
        or top + shape_height > height + tolerance
    )


def describe(path: Path, *, slides: int) -> list[str]:
    from pptx import Presentation

    deck = Presentation(str(path))
    width, height = deck.slide_width or 0, deck.slide_height or 0
    layouts = [layout.name for layout in deck.slide_layouts]
    lines = [
        f"{path.name}: {len(deck.slides)} slides, {width / EMU_PER_CM:.1f}×{height / EMU_PER_CM:.1f} cm",
        f"layouts: {', '.join(layouts[:12])}{' …' if len(layouts) > 12 else ''}",
    ]
    for number, slide in enumerate(deck.slides, start=1):
        if number > slides:
            lines.append(f"… {len(deck.slides) - slides} more slides")
            break
        title_shape = slide.shapes.title
        title = cut(title_shape.text_frame.text) if title_shape is not None and title_shape.has_text_frame else ""
        placeholders = [
            f"{placeholder.placeholder_format.idx}:{str(placeholder.placeholder_format.type).split('.')[-1].split(' ')[0]}"
            for placeholder in slide.placeholders
        ]
        bullets = 0
        sizes: list[float] = []
        pictures = tables = charts = 0
        out = 0
        for shape in slide.shapes:
            if outside(shape, width, height):
                out += 1
            if shape.shape_type is not None and "PICTURE" in str(shape.shape_type):
                pictures += 1
            if getattr(shape, "has_table", False) and shape.has_table:
                tables += 1
            if getattr(shape, "has_chart", False) and shape.has_chart:
                charts += 1
            if shape.has_text_frame and (title_shape is None or shape.shape_id != title_shape.shape_id):
                for paragraph in shape.text_frame.paragraphs:
                    if paragraph.text.strip():
                        bullets += 1
                    for run in paragraph.runs:
                        if run.font.size is not None:
                            sizes.append(run.font.size.pt)
        notes = slide.has_notes_slide and bool(slide.notes_slide.notes_text_frame.text.strip())
        details = [
            f"placeholders {placeholders}",
            f"text lines {bullets}",
            *([f"min font {min(sizes):g}pt"] if sizes else []),
            f"pictures {pictures}",
            f"tables {tables}",
            f"charts {charts}",
            *([f"OUTSIDE SLIDE {out}"] if out else []),
            *(["notes"] if notes else []),
        ]
        lines.append(f"slide {number} [{slide.slide_layout.name}] title {title!r}: {', '.join(details)}")
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Summarize a .pptx deck.")
    parser.add_argument("file", type=Path)
    parser.add_argument("--slides", type=int, default=40, help="slides to list")
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"inspect: no such file: {path}", file=sys.stderr)
        return 2
    try:
        lines = describe(path, slides=max(0, args.slides))
    except Exception as exc:  # noqa: BLE001 - one line for any unreadable file
        print(f"inspect: cannot read {path.name}: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
