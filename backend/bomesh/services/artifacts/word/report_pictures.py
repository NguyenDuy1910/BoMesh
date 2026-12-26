"""Pictures of a report: which addresses are read, and what is fit to be put in a Word file.

A figure or a logo names a document of the library (``/doc/{uuid}``); any
other address is never fetched. What comes back is judged by its content,
not by its name: Pillow must read it as a picture, and it must stay within
limits that keep one export from holding the server's memory. PNG and JPEG of
an ordinary size go into the file as they are; every other picture (another
format, a huge photograph, a turned or CMYK photograph) is redrawn as PNG or
JPEG, so Word and the converter always get a format they read.

Everything here is CPU work on bytes: call it off the event loop.
"""

from __future__ import annotations

import io
import re
import struct
import warnings
from dataclasses import dataclass
from uuid import UUID

from docx.image.exceptions import InvalidImageStreamError, UnexpectedEndOfFileError, UnrecognizedImageError
from docx.image.image import Image as WordImage
from PIL import Image, ImageOps

#: A file larger than this is not opened.
MAX_PICTURE_BYTES = 20 * 1024 * 1024
#: A picture of more pixels than this is not decoded.
MAX_PICTURE_PIXELS = 60_000_000
#: A picture of more pixels than this is redrawn smaller: print needs no more on an A4 page.
_EMBEDDED_PIXELS = 8_000_000
#: EXIF orientations that swap width and height.
_TURNED = frozenset({5, 6, 7, 8})
#: The longer side of a redrawn picture (about 300 dots per inch across the page).
_EMBEDDED_SIDE = 2400
#: Formats that go into the file as they are, and the colour modes Word and the converter read.
_KEPT_FORMATS = frozenset({"PNG", "JPEG"})
_KEPT_MODES = frozenset({"1", "L", "LA", "P", "RGB", "RGBA"})
_EXIF_ORIENTATION = 0x0112
_DEFAULT_DPI = 96.0
_CM_PER_INCH = 2.54
_ADDRESS = re.compile(
    r"/doc/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:[?#][^\s]*)?"
)


@dataclass(frozen=True, slots=True)
class Picture:
    """A picture fit for the file: PNG or JPEG bytes and its natural size on paper (cm)."""

    data: bytes
    width: float
    height: float

    def within(self, width: float, height: float) -> tuple[float, float]:
        """Its size (cm) scaled down, never up, to fit ``width`` × ``height``."""
        scale = min(1.0, width / self.width, height / self.height)
        return self.width * scale, self.height * scale


def picture_item(address: str) -> UUID | None:
    """The library document a picture's address names; ``None`` for any other address."""
    match = _ADDRESS.fullmatch(address.strip())
    return UUID(match[1]) if match else None


def fit_picture(data: bytes) -> Picture | None:
    """``data`` as a picture fit for the file, or ``None`` when it is not one or is beyond the limits."""
    if not data or len(data) > MAX_PICTURE_BYTES:
        return None
    try:
        with warnings.catch_warnings():
            # Pillow's own size warning is this module's limit, checked below.
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                return _fit(image, data)
    except (OSError, ValueError, SyntaxError, EOFError, Image.DecompressionBombError):
        # Pillow says "not a picture" in all these ways (a truncated file, a broken header …).
        return None


def _fit(image: Image.Image, data: bytes) -> Picture | None:
    width, height = image.size
    if width < 1 or height < 1 or width * height > MAX_PICTURE_PIXELS:
        return None
    orientation = image.getexif().get(_EXIF_ORIENTATION, 1)
    # A photograph stored on its side is as wide on paper as it is high in the file.
    upright = (height, width) if orientation in _TURNED else (width, height)
    size = _paper_size(*upright, _dpi(image))
    kept = (
        image.format in _KEPT_FORMATS
        and image.mode in _KEPT_MODES
        and orientation in (None, 1)
        and width * height <= _EMBEDDED_PIXELS
        and getattr(image, "n_frames", 1) == 1
    )
    if kept:
        image.load()  # a header alone is not a picture: a truncated body is refused here
        if _embeddable(data):
            return Picture(data, *size)
    return Picture(_redraw(image, size[0]), *size)


#: How python-docx says it cannot read a picture's header.
_NOT_EMBEDDABLE = (
    InvalidImageStreamError, UnexpectedEndOfFileError, UnrecognizedImageError, struct.error, LookupError, ValueError,
)  # fmt: skip


def _embeddable(data: bytes) -> bool:
    """Whether python-docx reads the file's header itself (it must, to put the picture in)."""
    try:
        WordImage.from_blob(data)
    except _NOT_EMBEDDABLE:
        return False
    return True


def _redraw(image: Image.Image, width: float) -> bytes:
    """The first frame, upright, in a mode every reader knows, at most ``_EMBEDDED_SIDE`` long.

    ``width`` (cm) is its natural width on paper: the file states the
    resolution that keeps it, so the picture reads the same when opened again.
    """
    photograph = image.format == "JPEG"
    if photograph:
        image.draft("RGB", (_EMBEDDED_SIDE, _EMBEDDED_SIDE))  # decode a large photograph at a fraction
    frame = ImageOps.exif_transpose(image) or image
    frame = frame.convert("RGBA" if not photograph and frame.mode in ("RGBA", "LA", "P") else "RGB")
    frame.thumbnail((_EMBEDDED_SIDE, _EMBEDDED_SIDE), Image.Resampling.LANCZOS)
    dpi = max(1.0, frame.width / (width / _CM_PER_INCH))
    buffer = io.BytesIO()
    if photograph:
        frame.save(buffer, "JPEG", quality=88, optimize=True, dpi=(dpi, dpi))
    else:
        frame.save(buffer, "PNG", optimize=True, dpi=(dpi, dpi))
    return buffer.getvalue()


def _dpi(image: Image.Image) -> float:
    """Dots per inch the picture states for its width; screen resolution when it states none that makes sense."""
    stated = image.info.get("dpi")
    try:
        value = float(stated[0]) if stated else 0.0
    except (TypeError, ValueError, IndexError, ZeroDivisionError):
        value = 0.0
    return value if 1.0 <= value <= 10_000.0 else _DEFAULT_DPI


def _paper_size(width: int, height: int, dpi: float) -> tuple[float, float]:
    return width / dpi * _CM_PER_INCH, height / dpi * _CM_PER_INCH


__all__ = ["MAX_PICTURE_BYTES", "MAX_PICTURE_PIXELS", "Picture", "fit_picture", "picture_item"]
