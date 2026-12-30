"""The BoMesh HTTP application: ``/api/v1``, ``/upload/api/v1`` and ``/health``."""

from __future__ import annotations

import asyncio
import gc
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.routing import APIRoute

from api.aip.errors import register_error_handlers
from api.timing import ApiTimingMiddleware
from api.v1 import (
    ai_usage,
    artifacts,
    collaboration,
    conversations,
    identity,
    ingestion,
    knowledge_curation,
    knowledge_items,
    library,
    operations,
    resource_counts,
    samples,
    taxonomy,
    taxonomy_assignments,
    workspaces,
)
from bomesh.health import HealthRecorder
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts.library_copy import keep_library_copies
from bomesh.services.operations.operations import reconcile_abandoned_operations

API_PREFIX = "/api/v1"
UPLOAD_PREFIX = "/upload/api/v1"

#: One router per interface slice, mounted under ``API_PREFIX``.
ROUTERS: tuple[APIRouter, ...] = (
    identity.router,
    workspaces.router,
    resource_counts.router,
    ai_usage.router,
    library.router,
    knowledge_items.router,
    knowledge_curation.router,
    taxonomy.router,
    taxonomy_assignments.router,
    ingestion.router,
    conversations.router,
    artifacts.router,
    samples.router,
    collaboration.router,
    operations.router,
)
#: Media-upload routers, mounted under ``UPLOAD_PREFIX``.
UPLOAD_ROUTERS: tuple[APIRouter, ...] = (knowledge_items.upload_router,)

log = logging.getLogger(__name__)


def create_app(runtime: AppRuntime | None = None) -> FastAPI:
    """Build the application around ``runtime`` (a new :class:`AppRuntime` by default)."""

    runtime = runtime or AppRuntime()
    app = FastAPI(
        title="BoMesh API",
        version="1.0.0",
        description="Enterprise knowledge and BI assistant.",
        lifespan=_lifespan,
        generate_unique_id_function=_operation_id,
    )
    app.state.runtime = runtime
    register_error_handlers(app)
    origins = runtime.config.server.web_origins
    app.add_middleware(
        CORSMiddleware,
        # Unset = any origin (local development); deployments list their web origins.
        allow_origins=list(origins) or ["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        # Browsers reuse a preflight for two hours (Starlette's default is 10 minutes).
        max_age=7200,
    )
    # Outermost, so its headers reach every response, CORS preflights included.
    app.add_middleware(ApiTimingMiddleware, origins=origins)
    for router in ROUTERS:
        app.include_router(router, prefix=API_PREFIX)
    for router in UPLOAD_ROUTERS:
        app.include_router(router, prefix=UPLOAD_PREFIX)
    # The OAuth provider redirect target is a protocol endpoint, not an API method.
    app.include_router(ingestion.oauth_router)

    @app.get("/health", tags=["Health"], name="GetHealth")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    return app


def _operation_id(route: APIRoute) -> str:
    """The contract ``operationId`` is the route ``name``."""
    return route.name


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Mark abandoned operations, start the sandbox and the health recorder, warm the
    search clients, keep artifacts' My-files copies, write AI use, close clients at
    shutdown. Ingestion repairs belong to the ingestion worker."""

    runtime: AppRuntime = app.state.runtime
    started = datetime.now(UTC)
    # Every artifact revision this process writes reaches its owner's My files (item_model.md §4.5).
    keep_library_copies(runtime)
    # Single replica: every operation unfinished from before this process lost its worker.
    abandoning = asyncio.create_task(_reconcile_operations(runtime, started))
    # The sandbox never delays startup: until Docker answers, chat runs without it.
    sandbox = asyncio.create_task(_start_sandbox(runtime))
    # Components and incidents are derived from the probe history it records.
    recording = asyncio.create_task(
        HealthRecorder(runtime.health_service(), runtime.sessions()).run()
    )
    warming = asyncio.create_task(_warm_up(runtime))
    # What the model calls of this process use (its last counts are written by ``aclose``).
    metering = asyncio.create_task(runtime.ai_usage_ledger().run())
    try:
        yield
    finally:
        for task in (abandoning, sandbox, recording, warming, metering):
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        await runtime.aclose()


async def _reconcile_operations(runtime: AppRuntime, started: datetime) -> None:
    try:
        await reconcile_abandoned_operations(runtime, started_before=started)
    except Exception:  # noqa: BLE001 - best effort; the next start retries
        log.warning("abandoned operations could not be reconciled", exc_info=True)


async def _start_sandbox(runtime: AppRuntime) -> None:
    try:
        await runtime.start()
    except Exception:  # noqa: BLE001 - chat works without the sandbox
        log.warning("the sandbox could not be started", exc_info=True)


async def _warm_up(runtime: AppRuntime) -> None:
    await _warm_search(runtime)
    # What startup built (modules, models, mappers: over a million objects) lives as long as the
    # process. Left to the collector, each full collection walks all of it and stops every request
    # for a fifth of a second, about once in twenty requests; set aside, it takes milliseconds.
    gc.collect()
    gc.freeze()


async def _warm_search(runtime: AppRuntime) -> None:
    """Open the embedding and index connections so the first text search does not pay for them."""
    try:
        await runtime.item_index().warm_up()
    except Exception as exc:  # noqa: BLE001 - best effort; the first search connects instead
        log.info("search clients were not warmed: %s", type(exc).__name__)


__all__ = ["API_PREFIX", "ROUTERS", "UPLOAD_PREFIX", "UPLOAD_ROUTERS", "create_app"]
