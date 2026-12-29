"""Catch up artifacts' copies in their owners' My files (``item_model.md`` §4.5).

    cd backend && uv run python -m script.artifact_copies <workspace id> [--member <user id | login name>]

The API keeps every copy current as artifact revisions are written; syncs
pending when it stops, and artifacts written before copies existed, are
caught up here. Every live artifact of the workspace (or of one member) is
synced in this process with the API's own services and the root ``.env``;
an up-to-date or deleted copy is left as it is, so a second run writes
nothing. No API restart is needed.
"""

from __future__ import annotations

import argparse
import asyncio
from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import func, select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import User
from bomesh.runtime import AppRuntime
from bomesh.services.artifacts.library_copy import sync_workspace_copies
from bomesh.services.artifacts.support import ArtifactDeps


def _parse(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m script.artifact_copies", description=__doc__)
    parser.add_argument("workspace", type=UUID, help="workspace ID")
    parser.add_argument("--member", help="only this member's artifacts: a user ID or login name")
    return parser.parse_args(argv)


async def _member(runtime: AppRuntime, value: str) -> UUID:
    try:
        return UUID(value)
    except ValueError:
        pass
    async with transaction_scope(runtime.sessions()) as session:
        user_id = await session.scalar(
            select(User.id).where(func.lower(User.login_name) == value.lower())
        )
    if user_id is None:
        raise SystemExit(f"no user with login name {value!r}")
    return user_id


async def _main(args: argparse.Namespace) -> None:
    runtime = AppRuntime()
    try:
        owner_id = await _member(runtime, args.member) if args.member else None
        written, checked = await sync_workspace_copies(
            ArtifactDeps.from_runtime(runtime), args.workspace, owner_id=owner_id
        )
    finally:
        await runtime.aclose()
    print(f"artifacts checked {checked} · copy revisions written {written}")


if __name__ == "__main__":
    asyncio.run(_main(_parse(None)))
