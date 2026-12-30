"""A parsed AIP list request (AIP-132/158/160) applied to a SQLAlchemy select.

The API boundary parses ``pageSize``, ``pageToken``, ``filter`` and
``orderBy`` (``api.v1.listing.list_query``) into a :class:`ListQuery`; the
service adds its own authorization predicates (e.g.
``ItemVisibility.clause()``) and applies the query. It never sees HTTP
parameters or page tokens.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import ColumnElement, Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True, slots=True)
class ListQuery:
    """WHERE (from ``filter``), ORDER BY (from ``orderBy``) and the row window.

    ``limit`` is one more than the page size, so the boundary can tell whether
    another page exists.
    """

    where: ColumnElement[bool]
    order_by: tuple[ColumnElement[Any], ...]
    offset: int
    limit: int
    show_deleted: bool = False

    def apply[T: Select[Any]](self, statement: T) -> T:
        """``statement`` filtered, ordered and windowed."""
        return (
            statement.where(self.where)
            .order_by(*self.order_by)
            .offset(self.offset)
            .limit(self.limit)
        )

    def count(self, statement: Select[Any]) -> Select[Any]:
        """``SELECT count(*)`` of the filtered ``statement`` (``totalSize``)."""
        return select(func.count()).select_from(statement.where(self.where).subquery())


async def count_each(
    session: AsyncSession, statement: Select[Any], filters: Sequence[ColumnElement[bool]]
) -> list[int]:
    """How many rows of ``statement`` (already limited to what the caller may read) match each of
    ``filters``, in order: one statement of independent counts, each free to use its own index
    (one shared pass over the readable rows measured slower)."""
    if not filters:
        return []
    counts = (
        select(func.count()).select_from(statement.where(where).subquery()).scalar_subquery()
        for where in filters
    )
    return list((await session.execute(select(*counts))).one())


__all__ = ["ListQuery", "count_each"]
