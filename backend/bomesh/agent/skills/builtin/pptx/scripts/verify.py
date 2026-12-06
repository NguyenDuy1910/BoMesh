"""Check that a PowerPoint deck opens, has slides and keeps pictures on the slide.

    python verify.py FILE

Fails (exit 1, one line on stderr) when python-pptx cannot open FILE, it has
no slides, or a picture extends beyond the slide. Exit 0 prints a one-line
summary; 2 = bad usage.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path


def problem(path: Path) -> tuple[str | None, str]:
    """The first problem found (or ``None``) and a summary of the deck."""

    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    try:
        deck = Presentation(str(path))
    except Exception as exc:  # noqa: BLE001 - any failure means it does not open
        return f"python-pptx cannot open the deck: {type(exc).__name__}: {exc}", ""
    if len(deck.slides) == 0:
        return "the deck has no slides", ""
    width, height = deck.slide_width or 0, deck.slide_height or 0
    tolerance = int(0.01 * max(width, height))
    outside: list[str] = []
    for number, slide in enumerate(deck.slides, start=1):
        for shape in slide.shapes:
            if shape.shape_type != MSO_SHAPE_TYPE.PICTURE:
                continue
            if None in (shape.left, shape.top, shape.width, shape.height):
                continue
            if (
                shape.left < -tolerance
                or shape.top < -tolerance
                or shape.left + shape.width > width + tolerance
                or shape.top + shape.height > height + tolerance
            ):
                outside.append(f"slide {number} '{shape.name}'")
    if outside:
        more = f" (+{len(outside) - 3} more)" if len(outside) > 3 else ""
        return f"picture outside the slide bounds: {', '.join(outside[:3])}{more}", ""
    return None, f"{len(deck.slides)} slides"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify a .pptx deck.")
    parser.add_argument("file", type=Path)
    args = parser.parse_args(argv)
    path: Path = args.file.expanduser()
    if not path.is_file():
        print(f"verify: no such file: {path}", file=sys.stderr)
        return 2
    found, summary = problem(path)
    if found is not None:
        print(f"{path.name}: {found}", file=sys.stderr)
        return 1
    print(f"ok: {path.name}: {summary}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
