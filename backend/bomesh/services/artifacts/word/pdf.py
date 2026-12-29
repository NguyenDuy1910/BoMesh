"""A Word file as PDF, through the document converter (Gotenberg's LibreOffice).

The PDF of an export is its Word file converted, so both always show the
same document. A converter that cannot be reached and a file it cannot
convert are told apart and both are errors the caller sees: an export never
answers with another, poorer file in their place.
"""

from __future__ import annotations

import asyncio
import logging
import tempfile
from pathlib import Path

from bomesh.errors import FailedPrecondition, Unavailable
from bomesh.services.previews.gotenberg import GotenbergClient
from bomesh.services.previews.results import ConversionFailed, ConverterUnavailable

log = logging.getLogger(__name__)

CONVERTER_UNAVAILABLE = "The document converter is not available; try again later."
CONVERSION_FAILED = "The document could not be converted to PDF; export it as Word instead."


async def docx_to_pdf(converter: GotenbergClient, data: bytes) -> bytes:
    """``data`` (a ``.docx``) as PDF bytes.

    UNAVAILABLE when the converter does not answer (trying again may work),
    FAILED_PRECONDITION when it refuses this file (trying again will not).
    The converter reads a file, so the bytes pass through a temporary one
    that is removed whatever happens. The file is printed as written: what
    its contents and lists say is what this server put there.
    """
    with tempfile.TemporaryDirectory(prefix="bomesh-export-") as directory:
        source = Path(directory) / "document.docx"
        await asyncio.to_thread(source.write_bytes, data)
        try:
            output = await converter.office_to_pdf(source, "docx", as_written=True)
        except ConverterUnavailable as exc:
            log.warning("export_converter_unavailable detail=%s", exc)
            raise Unavailable(CONVERTER_UNAVAILABLE) from exc
        except ConversionFailed as exc:
            log.warning("export_conversion_failed reason=%s detail=%s", exc.reason, exc)
            raise FailedPrecondition(CONVERSION_FAILED) from exc
    return output.data


__all__ = ["CONVERSION_FAILED", "CONVERTER_UNAVAILABLE", "docx_to_pdf"]
