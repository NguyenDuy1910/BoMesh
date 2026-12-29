"""Async PostgreSQL engine and unit-of-work helpers."""

from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from contextvars import ContextVar
from functools import lru_cache
from typing import Any, Protocol
from weakref import WeakKeyDictionary

from sqlalchemy import text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.ext.asyncio import (
    AsyncConnection,
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import Pool, QueuePool

DATABASE_URL_ENV = "DATABASE_URL"

#: Connections one process keeps open, and may open beyond them under load.
#: Waiting for a connection while holding one is what deadlocks a pool under a
#: burst of requests, so (database_architecture.md "Database operation
#: lifecycle"): ``transaction_scope`` never takes the pool's last
#: :func:`_reserved` connections, a permission lookup made inside a transaction
#: finds one of them, and a request's kept lookup connection is returned
#: before its transaction waits for a slot (:func:`release_before_waiting`).
DEFAULT_POOL_SIZE = 20
DEFAULT_MAX_OVERFLOW = 20


def _database_url(value: str | None = None) -> URL:
    raw_url = value or os.getenv(DATABASE_URL_ENV)
    if not raw_url:
        raise RuntimeError(f"{DATABASE_URL_ENV} is required")

    try:
        url = make_url(raw_url)
    except ArgumentError as exc:
        raise ValueError("DATABASE_URL is not a valid SQLAlchemy URL") from exc

    if url.drivername in {"postgres", "postgresql"}:
        return url.set(drivername="postgresql+asyncpg")
    if url.drivername != "postgresql+asyncpg":
        raise ValueError("DATABASE_URL must use PostgreSQL with the asyncpg driver")
    return url


@lru_cache(maxsize=8)
def _create_engine(url: URL, echo: bool, pool_size: int, max_overflow: int) -> AsyncEngine:
    return create_async_engine(
        url,
        echo=echo,
        pool_size=pool_size,
        max_overflow=max_overflow,
        # A pooled connection can be cut while idle (server restart, failover,
        # an idle timeout on the network path); the ping replaces it instead of
        # failing the request's first statement. One round trip per checkout.
        pool_pre_ping=True,
        # OLTP statements: JIT compilation costs more than it saves, and the
        # planner's estimates for recursive visibility CTEs trigger it anyway.
        connect_args={"server_settings": {"jit": "off"}},
    )


def get_engine(
    database_url: str | None = None,
    *,
    echo: bool = False,
    pool_size: int = DEFAULT_POOL_SIZE,
    max_overflow: int = DEFAULT_MAX_OVERFLOW,
) -> AsyncEngine:
    """Return a cached async PostgreSQL engine without opening a connection."""

    return _create_engine(_database_url(database_url), echo, pool_size, max_overflow)


def get_session_factory(
    engine: AsyncEngine | None = None,
) -> async_sessionmaker[AsyncSession]:
    """Build a session factory bound to the configured database engine."""

    return async_sessionmaker(
        bind=engine or get_engine(),
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
    )


class SessionFactory(Protocol):
    """Factory surface required by application database operation scopes."""

    def __call__(self, **local_kw: Any) -> AsyncSession: ...

    def begin(self) -> Any: ...


class LazySessionFactory:
    """Stand in for a session factory, opening the engine on first use.

    Building the engine reads ``DATABASE_URL``, so deferring it keeps request
    validation and application wiring independent of database configuration.
    Every other attribute — ``begin``, ``kw``, and the rest of the
    ``async_sessionmaker`` surface callers rely on — is forwarded unchanged.
    """

    __slots__ = ("_factory", "_max_overflow", "_pool_size")

    def __init__(
        self, *, pool_size: int = DEFAULT_POOL_SIZE, max_overflow: int = DEFAULT_MAX_OVERFLOW
    ) -> None:
        self._factory: async_sessionmaker[AsyncSession] | None = None
        self._pool_size = pool_size
        self._max_overflow = max_overflow

    def resolve(self) -> async_sessionmaker[AsyncSession]:
        """Return the real factory, creating the engine the first time."""

        factory = self._factory
        if factory is None:
            factory = get_session_factory(
                get_engine(pool_size=self._pool_size, max_overflow=self._max_overflow)
            )
            self._factory = factory
        return factory

    def __call__(self, **local_kw: Any) -> AsyncSession:
        return self.resolve()(**local_kw)

    def __getattr__(self, name: str) -> Any:
        # ``_factory`` lives in ``__slots__``; reaching here for it would mean
        # the instance was never initialized, and resolving would recurse.
        if name.startswith("_"):
            raise AttributeError(name)
        return getattr(self.resolve(), name)


#: Transaction slots of each pool, per event loop (a semaphore belongs to one loop).
_slots: WeakKeyDictionary[Pool, WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]] = (
    WeakKeyDictionary()
)
#: What the current request returns to the pool before one of its transactions waits for a slot.
_before_waiting: ContextVar[Callable[[], Awaitable[None]] | None] = ContextVar(
    "bomesh_release_before_waiting", default=None
)


def release_before_waiting(release: Callable[[], Awaitable[None]]) -> None:
    """Have the current context's transactions call ``release`` before they wait for a slot.

    The request Authorizer registers the return of its kept connection: a
    request then never holds one connection while it waits for another.
    """
    _before_waiting.set(release)


async def release_held_connection() -> None:
    """Return the current request's kept lookup connection before a long wait outside the
    database (a document conversion): the next lookup opens another."""
    if (release := _before_waiting.get()) is not None:
        await release()


def _reserved(capacity: int) -> int:
    """Connections of a pool of ``capacity`` that transactions leave to permission lookups."""
    return max(1, capacity // 4)


def _transaction_slots(factory: SessionFactory) -> asyncio.Semaphore | None:
    bind = getattr(factory, "kw", {}).get("bind")
    pool = getattr(getattr(bind, "sync_engine", None), "pool", None)
    if not isinstance(pool, QueuePool) or pool._max_overflow < 0:
        return None  # no fixed capacity to share out
    capacity = pool.size() + pool._max_overflow
    if capacity < 2:
        return None
    per_loop = _slots.setdefault(pool, WeakKeyDictionary())
    loop = asyncio.get_running_loop()
    slots = per_loop.get(loop)
    if slots is None:
        slots = per_loop[loop] = asyncio.Semaphore(capacity - _reserved(capacity))
    return slots


@asynccontextmanager
async def transaction_scope(
    session_factory: SessionFactory | None = None,
) -> AsyncIterator[AsyncSession]:
    """Run exactly one database operation scope.

    ``async_sessionmaker.begin()`` owns session creation, transaction start,
    commit/rollback, and connection release. Callers must finish all database
    work inside this scope and perform external or long-running work after it.
    Scopes take a slot of their pool first (see :data:`DEFAULT_POOL_SIZE`).
    """

    factory = session_factory or get_session_factory()
    slots = _transaction_slots(factory)
    if slots is None:
        async with factory.begin() as session:
            yield session
        return
    if slots.locked() and (release := _before_waiting.get()) is not None:
        await release()
    async with slots, factory.begin() as session:
        yield session


@asynccontextmanager
async def get_connection(
    engine: AsyncEngine | None = None,
) -> AsyncIterator[AsyncConnection]:
    """Yield one explicit low-level transaction for health checks/migrations."""

    async with (engine or get_engine()).begin() as connection:
        yield connection


@asynccontextmanager
async def advisory_lock_scope(
    lock_key: int,
    *,
    engine: AsyncEngine | None = None,
) -> AsyncIterator[None]:
    """Hold one PostgreSQL advisory lock without holding a transaction.

    Session-level advisory locks must stay on one connection, but indexing and
    other long-running work must not keep an implicit transaction open. An
    autocommit connection gives the lock session ownership and releases it on
    connection close.
    """

    async with (engine or get_engine()).connect() as connection:
        connection = await connection.execution_options(isolation_level="AUTOCOMMIT")
        await connection.execute(
            text("SELECT pg_advisory_lock(:lock_key)"), {"lock_key": lock_key}
        )
        try:
            yield
        finally:
            await connection.execute(
                text("SELECT pg_advisory_unlock(:lock_key)"), {"lock_key": lock_key}
            )


__all__ = [
    "DEFAULT_MAX_OVERFLOW",
    "DEFAULT_POOL_SIZE",
    "LazySessionFactory",
    "SessionFactory",
    "get_connection",
    "get_engine",
    "get_session_factory",
    "advisory_lock_scope",
    "release_before_waiting",
    "release_held_connection",
    "transaction_scope",
]
