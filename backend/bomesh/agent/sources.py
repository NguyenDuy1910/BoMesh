"""The turn's sources manifest (``~/sources.json``) and internal-ID detection in outputs."""

from __future__ import annotations

import io
import json
import logging
import re
import zipfile
from typing import Any

from bomesh.agent import SandboxRuntime, TurnContext
from bomesh.agent.execution import SOURCES_FILE
from bomesh.knowledge import Evidence

_log = logging.getLogger(__name__)

#: Identifiers that mean something to the runtime and nothing to a reader of a file.
INTERNAL_ID_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\bref_\d+\b"),
    re.compile(r"\[\[cite:"),
    re.compile(r"workspaces/[0-9a-f-]{36}/items/"),
)
#: Zip members of an OOXML/ODF container that hold its text.
_ZIP_TEXT_SUFFIXES = (".xml", ".rels")
#: Uncompressed bytes scanned in one zip container (a guard against zip bombs).
_MAX_ZIP_SCAN_BYTES = 64 * 1024 * 1024
_MAX_FINDINGS = 5


def sources_manifest(turn: TurnContext, *, web_base_url: str) -> dict[str, Any]:
    """Every passage the turn's retrieval returned, as a file author cites it.

    ``id`` is the in-chat reference (``ref_3``) so the model can map what it
    read to a title and a link; the file itself shows title and link only.
    """

    base = web_base_url.rstrip("/")
    seen: set[str] = set()
    sources: list[dict[str, Any]] = []
    for evidence in sorted(_all_evidence(turn), key=_reference_order):
        if evidence.id in seen:
            continue
        seen.add(evidence.id)
        facts = evidence.document
        sources.append({
            "id": evidence.id,
            "resource_id": str(evidence.item_id),
            "title": evidence.title,
            "file_name": facts.file_name if facts else None,
            "collection_id": facts.collection_id if facts else None,
            "collection": facts.collection_title if facts else None,
            "location": evidence.target.location,
            "page": evidence.target.page,
            "url": f"{base}/doc/{evidence.item_id}",
        })
    return {"sources": sources}


async def write_sources_manifest(
    sandbox: SandboxRuntime | None, turn: TurnContext, *, web_base_url: str, claim: bool = False
) -> str | None:
    """Write ``~/sources.json`` when the turn found evidence it does not hold yet.

    Without ``claim`` it writes only into a container already bound, so a search
    alone never claims one; ``claim`` is for the moment a sandbox tool is about
    to run (it binds the container anyway), so its first command finds the file.
    """

    if sandbox is None or not turn.evidence or turn.sources_written == len(turn.evidence):
        return None
    if not (claim or sandbox.bound):
        return None
    count = len(turn.evidence)
    content = json.dumps(
        sources_manifest(turn, web_base_url=web_base_url), ensure_ascii=False, indent=2
    )
    try:
        path = await sandbox.write_file(f"~/{SOURCES_FILE}", content.encode("utf-8"))
    except Exception as exc:  # noqa: BLE001 - the manifest is a convenience, never a failure
        _log.warning("sources_manifest_write_failed turn_id=%s error=%s", turn.id, type(exc).__name__)
        return None
    turn.sources_written = count
    return path


def internal_ids(data: bytes) -> tuple[str, ...]:
    """Internal identifiers found in a file, at most five, in first-seen order.

    Zip containers (OOXML/ODF) are scanned through their ``.xml``/``.rels``
    members, PDFs through their text when ``pypdf`` is installed (else not at
    all), anything else as UTF-8 with undecodable bytes ignored.
    """

    found: list[str] = []
    for text in _texts(data):
        for pattern in INTERNAL_ID_PATTERNS:
            for match in pattern.finditer(text):
                if match.group(0) not in found:
                    found.append(match.group(0))
                if len(found) >= _MAX_FINDINGS:
                    return tuple(found)
    return tuple(found)


def _texts(data: bytes) -> list[str]:
    if data.startswith(b"PK\x03\x04"):
        return _zip_texts(data)
    if data.startswith(b"%PDF"):
        return _pdf_texts(data)
    return [data.decode("utf-8", errors="ignore")]


def _zip_texts(data: bytes) -> list[str]:
    texts: list[str] = []
    budget = _MAX_ZIP_SCAN_BYTES
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for member in archive.infolist():
                if not member.filename.lower().endswith(_ZIP_TEXT_SUFFIXES):
                    continue
                if member.file_size > budget:
                    break
                budget -= member.file_size
                texts.append(archive.read(member).decode("utf-8", errors="ignore"))
    except (zipfile.BadZipFile, OSError, RuntimeError, ValueError):
        return [data.decode("utf-8", errors="ignore")]
    return texts


def _pdf_texts(data: bytes) -> list[str]:
    try:
        from pypdf import PdfReader  # type: ignore[import-not-found]
    except ImportError:
        return []
    try:
        reader = PdfReader(io.BytesIO(data))
        return [page.extract_text() or "" for page in reader.pages]
    except Exception:  # noqa: BLE001 - an unreadable PDF is simply not scanned
        return []


def _all_evidence(turn: TurnContext) -> list[Evidence]:
    evidence: list[Evidence] = []
    for item in turn.evidence.values():
        evidence.extend((*item.context_before, item, *item.context_after))
    return evidence


def _reference_order(evidence: Evidence) -> tuple[int, str]:
    match = re.fullmatch(r"ref_(\d+)", evidence.id)
    return (int(match.group(1)), "") if match else (1 << 30, evidence.id)


__all__ = [
    "INTERNAL_ID_PATTERNS",
    "internal_ids",
    "sources_manifest",
    "write_sources_manifest",
]
