"""The stored form of a Structured Document: deterministic gzip JSON.

Identical documents encode to identical bytes (no gzip timestamp, stable key
order from pydantic), so concurrent or repeated writes of one key are
harmless.
"""

from __future__ import annotations

import gzip
import json
import re
from typing import Any

from docling_core.types.doc import DoclingDocument
from pydantic import BaseModel

MEDIA_TYPE = "application/vnd.docling.document+json"
_GZIP_LEVEL = 6
_SURROGATE = re.compile("[\ud800-\udfff]")


class StructureDecodeError(ValueError):
    """A stored Structured Document that cannot be read (corrupt or of an unknown schema)."""


def well_formed(document: DoclingDocument) -> int:
    """Rewrite every string of ``document`` holding UTF-16 surrogates; the number rewritten.

    A surrogate pair becomes the character it encodes, a lone surrogate
    U+FFFD. Extractors can leave them (a PDF's math italic letters read one
    UTF-16 unit at a time), and no JSON encoder or model provider accepts them.
    """

    return _repair(document)


def _repair(value: object) -> int:
    repaired = 0
    if isinstance(value, BaseModel):
        for name in type(value).model_fields:
            field = getattr(value, name, None)
            if isinstance(field, str):
                if _SURROGATE.search(field):
                    setattr(value, name, _well_formed(field))
                    repaired += 1
            else:
                repaired += _repair(field)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            if isinstance(item, str):
                if _SURROGATE.search(item):
                    value[index] = _well_formed(item)
                    repaired += 1
            else:
                repaired += _repair(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            if isinstance(item, str):
                if _SURROGATE.search(item):
                    value[key] = _well_formed(item)
                    repaired += 1
            else:
                repaired += _repair(item)
    return repaired


def _well_formed(text: str) -> str:
    return text.encode("utf-16", "surrogatepass").decode("utf-16", "replace")


def encode(document: DoclingDocument) -> bytes:
    try:
        text = document.model_dump_json(exclude_none=True)
    except ValueError:
        # Surrogates the extractor left (pydantic cannot encode them): repaired once.
        if not well_formed(document):
            raise
        text = document.model_dump_json(exclude_none=True)
    return gzip.compress(text.encode("utf-8"), compresslevel=_GZIP_LEVEL, mtime=0)


def decode_json(data: bytes) -> dict[str, Any]:
    """The raw JSON (for :class:`~bomesh.document_structure.view.StructureView`)."""

    try:
        value = json.loads(gzip.decompress(data))
    except (OSError, EOFError, ValueError) as exc:
        raise StructureDecodeError("the stored Structured Document is unreadable") from exc
    if not isinstance(value, dict):
        raise StructureDecodeError("the stored Structured Document is not an object")
    return value


def decode_document(data: bytes) -> DoclingDocument:
    """A validated ``DoclingDocument`` (for chunking and Docling's serializers)."""

    try:
        return DoclingDocument.model_validate_json(gzip.decompress(data))
    except (OSError, EOFError, ValueError) as exc:
        raise StructureDecodeError("the stored Structured Document is unreadable") from exc


__all__ = [
    "MEDIA_TYPE",
    "StructureDecodeError",
    "decode_document",
    "decode_json",
    "encode",
    "well_formed",
]
