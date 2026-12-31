"""What Collaboration holds for one caller: read by ``WorkspaceContext`` (``hasSpaces``, ``hasRequests``)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import exists, or_, select

from bomesh.db.engine import SessionFactory, transaction_scope
from bomesh.db.models import Request, RequestType, Space, Tenant
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.workspaces import module_enabled


async def collaboration_offers(
    sessions: SessionFactory, ctx: RequestContext, workspace: Tenant
) -> tuple[bool, bool]:
    """Whether the caller can see a live space, and whether Requests has anything for them:
    such a space has a request type, or they have sent a request. A module that is off has nothing."""
    spaces: frozenset[UUID] = frozenset()
    if module_enabled(workspace, "spaces"):
        spaces = await ctx.authorizer.allowed_spaces(ctx.principal, workspace.id, "spaces.get")
    live = select(Space.id).where(Space.id.in_(spaces), Space.deleted_at.is_(None))
    taken = exists().where(RequestType.space_id.in_(live), RequestType.deleted_at.is_(None))
    sent = exists().where(
        Request.tenant_id == workspace.id, Request.requester_user_id == ctx.user_id
    )
    async with transaction_scope(sessions) as session:
        has_spaces, has_requests = (
            await session.execute(select(live.exists(), or_(taken, sent)))
        ).one()
    return has_spaces, has_requests and module_enabled(workspace, "requests")


__all__ = ["collaboration_offers"]
