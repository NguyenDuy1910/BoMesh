"""Terminal output: one live progress line on a TTY, a line every interval otherwise."""

from __future__ import annotations

import logging
import shutil
import sys
import time

log = logging.getLogger("script.ingestion_prod")


class Console:
    def __init__(self, *, interval: float = 30.0) -> None:
        self._tty = sys.stdout.isatty()
        self._interval = interval
        self._shown = 0.0
        self._live = False

    def say(self, line: str = "") -> None:
        """A permanent line (also logged)."""
        self._clear()
        print(line, flush=True)
        if line:
            log.info("%s", line)

    def progress(self, line: str, *, force: bool = False) -> None:
        """The live line: rewritten in place on a TTY, else printed every ``interval``."""
        now = time.monotonic()
        if self._tty:
            width = shutil.get_terminal_size((120, 20)).columns - 1
            sys.stdout.write("\r" + line[:width].ljust(width))
            sys.stdout.flush()
            self._live = True
        elif force or now - self._shown >= self._interval:
            print(line, flush=True)
        if force or now - self._shown >= self._interval:
            log.info("%s", line)
            self._shown = now

    def _clear(self) -> None:
        if self._live:
            width = shutil.get_terminal_size((120, 20)).columns - 1
            sys.stdout.write("\r" + " " * width + "\r")
            sys.stdout.flush()
            self._live = False


def duration(seconds: float | None) -> str:
    if seconds is None:
        return "?"
    seconds = int(seconds)
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    if hours:
        return f"{hours}h{minutes:02d}m"
    if minutes:
        return f"{minutes}m{secs:02d}s"
    return f"{secs}s"


def table(rows: list[tuple[object, ...]], headers: tuple[str, ...]) -> list[str]:
    """A plain aligned text table."""
    cells = [tuple(str(value) for value in row) for row in rows]
    widths = [
        max([len(header)] + [len(row[index]) for row in cells]) for index, header in enumerate(headers)
    ]
    lines = ["  ".join(header.ljust(width) for header, width in zip(headers, widths, strict=True))]
    lines += ["  ".join(value.ljust(width) for value, width in zip(row, widths, strict=True)) for row in cells]
    return lines


__all__ = ["Console", "duration", "table"]
