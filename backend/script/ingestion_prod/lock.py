"""The bulk lane lock: one script process imports or processes against a database at a time.

A session-level PostgreSQL advisory lock held on a dedicated connection for the
whole command (``ingestion_runs`` claims use their own per-run locks); PostgreSQL
frees it when the process dies. ``preflight`` only tests it.
"""

from __future__ import annotations

import os
from types import TracebackType
from typing import Self

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, create_async_engine
from sqlalchemy.pool import NullPool

from bomesh.db.engine import DATABASE_URL_ENV
from bomesh.services.ingestion.run_engine import advisory_lock_key
from config import AppConfig

LANE_LOCK = advisory_lock_key("bulk-ingestion", "lane")


class LaneBusy(RuntimeError):
    pass


def lock_database_url(config: AppConfig) -> str:
    url = config.ingestion_worker.lock_database_url or os.getenv(DATABASE_URL_ENV)
    if not url:
        raise RuntimeError(f"{DATABASE_URL_ENV} is not configured")
    return url


class BulkLaneLock:
    def __init__(self, config: AppConfig) -> None:
        self._url = lock_database_url(config)
        self._engine: AsyncEngine | None = None
        self._connection: AsyncConnection | None = None

    async def acquire(self) -> bool:
        """Take the lock; ``False`` when another process holds it."""
        self._engine = create_async_engine(self._url, poolclass=NullPool)
        self._connection = await self._engine.connect()
        held = bool(
            await self._connection.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": LANE_LOCK})
        )
        await self._connection.commit()
        if not held:
            await self.release()
        return held

    async def release(self) -> None:
        if self._connection is not None:
            await self._connection.close()  # closing the session frees its advisory locks
            self._connection = None
        if self._engine is not None:
            await self._engine.dispose()
            self._engine = None

    async def __aenter__(self) -> Self:
        if not await self.acquire():
            raise LaneBusy(
                "another bulk ingestion process holds the bulk lane on this database "
                "(only one import/process/run at a time)"
            )
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        await self.release()


async def lane_is_free(config: AppConfig) -> bool:
    lock = BulkLaneLock(config)
    try:
        return await lock.acquire()
    finally:
        await lock.release()


__all__ = ["LANE_LOCK", "BulkLaneLock", "LaneBusy", "lane_is_free"]
