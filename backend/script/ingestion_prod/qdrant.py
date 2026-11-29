"""The Qdrant collection's configuration: preflight checks and the ``--qdrant-bulk`` threshold.

``--qdrant-bulk`` sets ``optimizers_config.indexing_threshold`` to 0 while the
script processes (Qdrant stores points without building HNSW) and restores the
value it found afterwards — also on Ctrl-C. The value to restore is kept in the
ledger until restored, so a process that died mid-run is repaired by the next command.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx

from config import AppConfig
from script.ingestion_prod.ledger import Ledger
from script.ingestion_prod.lock import BulkLaneLock

log = logging.getLogger(__name__)

RESTORE_KEY = "qdrant_indexing_threshold_restore"
#: Payload fields the Makefile's qdrant-init indexes (filters of every search).
PAYLOAD_INDEXES = (
    "tenant_id",
    "collection_item_id",
    "item_id",
    "chunk_id",
    "chunk_index",
    "published",
    "is_deleted",
    "schema_version",
)
VECTOR = "content"
SPARSE_VECTOR = "content_bm25"


def _client(config: AppConfig) -> httpx.AsyncClient:
    index = config.vector_index
    headers = {"api-key": index.api_key} if index.api_key else {}
    return httpx.AsyncClient(
        base_url=(index.url or "http://127.0.0.1:6333").rstrip("/"),
        headers=headers,
        timeout=30,
        trust_env=False,
    )


async def collection_info(config: AppConfig) -> dict[str, Any] | None:
    """``GET /collections/{name}``'s result; ``None`` when the collection does not exist."""
    async with _client(config) as qdrant:
        response = await qdrant.get(f"/collections/{config.vector_index.collection}")
        if response.status_code == 404:
            return None
        response.raise_for_status()
        return dict(response.json()["result"])


def configuration_problems(info: dict[str, Any], dimensions: int | None) -> list[str]:
    """What differs from the Makefile's qdrant-init collection (empty: as expected)."""
    problems = []
    params = info.get("config", {}).get("params", {})
    vectors = params.get("vectors", {})
    vector = vectors.get(VECTOR) if isinstance(vectors, dict) else None
    if not vector:
        problems.append(f"no named vector {VECTOR!r}")
    elif dimensions is not None and vector.get("size") != dimensions:
        problems.append(f"vector size {vector.get('size')} ≠ embedding dimensions {dimensions}")
    if SPARSE_VECTOR not in (params.get("sparse_vectors") or {}):
        problems.append(f"no sparse vector {SPARSE_VECTOR!r}")
    indexed = set((info.get("payload_schema") or {}).keys())
    missing = [field for field in PAYLOAD_INDEXES if field not in indexed]
    if missing:
        problems.append("payload indexes missing: " + ", ".join(missing))
    return problems


def indexing_threshold(info: dict[str, Any]) -> int | None:
    value = info.get("config", {}).get("optimizer_config", {}).get("indexing_threshold")
    return None if value is None else int(value)


async def set_indexing_threshold(config: AppConfig, threshold: int) -> None:
    async with _client(config) as qdrant:
        response = await qdrant.patch(
            f"/collections/{config.vector_index.collection}",
            json={"optimizers_config": {"indexing_threshold": threshold}},
        )
        response.raise_for_status()
    log.info("qdrant indexing_threshold=%s", threshold)


async def restore_stale_threshold(config: AppConfig, ledger: Ledger) -> int | None:
    """Restore a threshold an interrupted ``--qdrant-bulk`` run left at 0; the value restored.

    Every command on the stack calls it first (``process``/``run --qdrant-bulk`` keep the
    value and restore it at their end). Only while the bulk lane is free: a running
    ``--qdrant-bulk`` command owns the threshold. Call it without holding the lane.
    """
    saved = ledger.meta(RESTORE_KEY)
    if saved is None:
        return None
    lane = BulkLaneLock(config)
    if not await lane.acquire():
        return None
    try:
        await set_indexing_threshold(config, int(saved))
        ledger.set_meta(RESTORE_KEY, None)
    finally:
        await lane.release()
    return int(saved)


@asynccontextmanager
async def bulk_indexing(config: AppConfig, ledger: Ledger, *, enabled: bool) -> AsyncIterator[None]:
    """Threshold 0 for the block when ``enabled``; the original value restored on the way out."""
    if not enabled:
        yield
        return
    info = await collection_info(config)
    if info is None:
        raise RuntimeError(f"Qdrant collection {config.vector_index.collection!r} does not exist")
    original = indexing_threshold(info)
    if original is None:
        raise RuntimeError("the collection reports no indexing_threshold to restore")
    if ledger.meta(RESTORE_KEY) is None:
        ledger.set_meta(RESTORE_KEY, str(original))
    restore = int(ledger.meta(RESTORE_KEY) or original)
    await set_indexing_threshold(config, 0)
    try:
        yield
    finally:
        await set_indexing_threshold(config, restore)
        ledger.set_meta(RESTORE_KEY, None)


__all__ = [
    "bulk_indexing",
    "collection_info",
    "configuration_problems",
    "indexing_threshold",
    "restore_stale_threshold",
    "set_indexing_threshold",
]
