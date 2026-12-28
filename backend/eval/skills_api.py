"""The API for the skill trigger eval: the normal app with only the sandbox started.

``uvicorn api.app:create_app --lifespan off`` never starts the sandbox, so a
turn has no sandbox tools, no ``/skills`` mount and no ``<skills>`` index, and
no skill can trigger. The normal lifespan (``api/app.py`` ``_lifespan``) is not
safe beside the user's running API on the same database: it marks every
unfinished operation abandoned (``reconcile_abandoned_operations``), records
health probes, and copies artifact revisions to My files. This factory keeps
only the safe step, ``AppRuntime.start()``: the artifact templates (read from
the skill files) and the Docker sandbox. One change to the sandbox start: a
second process on the same Docker must not adopt the user's API's warm
containers (both would claim the same one), so adopting is skipped and this
process starts warm containers of its own pool. Its reaper expires idle
sandbox sessions and removes claimed containers no active session holds, the
same rule the user's API applies. At shutdown it removes its own warm
containers and closes its clients.

    cd backend && set -a && . ../.env && set +a && \\
        uv run uvicorn eval.skills_api:create_app --factory --port 8010
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from api.app import create_app as create_api
from bomesh.runtime import AppRuntime


def create_app() -> FastAPI:
    app = create_api()
    app.router.lifespan_context = _lifespan
    return app


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    runtime: AppRuntime = app.state.runtime
    sandbox = runtime.sandbox()
    # Never take over the warm containers of another API process on this Docker.
    sandbox._adopt_warm = lambda: None  # type: ignore[method-assign]
    await runtime.start()
    try:
        yield
    finally:
        await runtime.aclose()


__all__ = ["create_app"]
