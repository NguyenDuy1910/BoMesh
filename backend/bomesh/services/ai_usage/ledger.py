"""Write the process's AI use to ``ai_usage_days``: one upsert per counter, every few seconds.

The API and the ingestion worker each run one :class:`AiUsageLedger`. A failed write keeps
its counts and is tried again; no model call ever waits for one.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Mapping
from itertools import batched
from uuid import uuid4

from sqlalchemy import case, func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.engine import SessionFactory, transaction_scope
from bomesh.db.models import AiUsageDay
from bomesh.services.ai_usage.metering import AI_USAGE, UsageCount, UsageKey

log = logging.getLogger(__name__)

#: The longest a count waits in memory before it is written.
FLUSH_INTERVAL_SECONDS = 5.0
#: Counters per statement (PostgreSQL takes at most 32767 parameters).
_ROWS_PER_STATEMENT = 1_000


class AiUsageLedger:
    """The one writer of this process's :data:`~.metering.AI_USAGE`."""

    def __init__(self, sessions: SessionFactory) -> None:
        self._sessions = sessions
        self._writing = asyncio.Lock()
        self._wake = asyncio.Event()

    async def run(self) -> None:
        """Flush every :data:`FLUSH_INTERVAL_SECONDS`, and at once when a turn or
        operation ends, until cancelled."""

        AI_USAGE.on_flush_soon(self._wake.set)
        try:
            while True:
                try:
                    async with asyncio.timeout(FLUSH_INTERVAL_SECONDS):
                        await self._wake.wait()
                except TimeoutError:
                    pass
                self._wake.clear()
                await self.flush()
        finally:
            AI_USAGE.on_flush_soon(None)

    async def flush(self) -> None:
        """Write everything counted so far. Never raises a write failure: the counts are kept."""

        # Shielded: a write cut between its commit and the bookkeeping would count twice.
        await asyncio.shield(asyncio.ensure_future(self._flush()))

    async def _flush(self) -> None:
        async with self._writing:
            counts = AI_USAGE.take()
            if not counts:
                return
            try:
                async with transaction_scope(self._sessions) as session:
                    await _write(session, counts)
            except Exception as exc:  # noqa: BLE001 - tried again with the next flush
                AI_USAGE.back()
                log.warning("AI usage could not be written; it is kept: %s", type(exc).__name__)
            except BaseException:
                AI_USAGE.back()
                raise
            else:
                AI_USAGE.written()


async def _write(session: AsyncSession, counts: Mapping[UsageKey, UsageCount]) -> None:
    # In key order, so two processes raising the same counters never deadlock.
    rows = sorted(counts.items(), key=lambda entry: tuple(map(str, entry[0])))
    for batch in batched(rows, _ROWS_PER_STATEMENT):
        try:
            async with session.begin_nested():
                await _raise_counters(session, batch)
        except IntegrityError:
            # A workspace or person this database does not have: leave out that
            # counter alone, or it would hold back every other one forever.
            for row in batch:
                try:
                    async with session.begin_nested():
                        await _raise_counters(session, (row,))
                except IntegrityError:
                    log.warning("AI usage of an unknown workspace or person was dropped")


async def _raise_counters(
    session: AsyncSession, rows: tuple[tuple[UsageKey, UsageCount], ...]
) -> None:
    statement = insert(AiUsageDay).values(
        [
            {
                "id": uuid4(),
                **key._asdict(),
                "request_count": count.requests,
                "input_tokens": count.input_tokens,
                "cached_input_tokens": count.cached_input_tokens,
                "output_tokens": count.output_tokens,
                "cost_usd": count.cost_usd,
            }
            for key, count in rows
        ]
    )
    added = statement.excluded
    await session.execute(
        statement.on_conflict_do_update(
            index_elements=["tenant_id", "usage_date", "user_id", "provider", "model", "purpose"],
            set_={
                "request_count": AiUsageDay.request_count + added.request_count,
                "input_tokens": AiUsageDay.input_tokens + added.input_tokens,
                "cached_input_tokens": AiUsageDay.cached_input_tokens + added.cached_input_tokens,
                "output_tokens": AiUsageDay.output_tokens + added.output_tokens,
                "cost_usd": case(
                    (added.cost_usd.is_(None), AiUsageDay.cost_usd),
                    else_=func.coalesce(AiUsageDay.cost_usd, 0) + added.cost_usd,
                ),
                "updated_at": func.now(),
            },
        )
    )


__all__ = ["FLUSH_INTERVAL_SECONDS", "AiUsageLedger"]
