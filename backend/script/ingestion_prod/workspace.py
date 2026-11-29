"""The workspace a profile imports into, the member it acts as, and the target folders."""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import or_, select

from bomesh.db.engine import transaction_scope
from bomesh.db.models import Item, Tenant, TenantMembership, User
from bomesh.iam.authorizer import ItemRef, Principal
from bomesh.runtime import AppRuntime
from bomesh.services.kernel.context import RequestContext
from script.ingestion_prod.profile import Profile

#: What the acting member needs on the collection: upload, process, publish.
REQUIRED_PERMISSIONS = ("items.create", "ingestionRuns.create", "items.publish")


class TargetError(RuntimeError):
    """The workspace, member or collection of the profile is not usable."""


@dataclass(frozen=True, slots=True)
class Target:
    workspace_id: UUID
    workspace_code: str
    user_id: UUID
    member: str
    collection_id: UUID
    #: Folder path under the collection ("" = the collection itself) → its Item id.
    folders: dict[str, UUID]

    def context(self, runtime: AppRuntime) -> RequestContext:
        """A request context of the acting member, as the API builds one per request."""
        return RequestContext(
            principal=Principal(self.user_id),
            authorizer=runtime.authorizer_factory(),
            request_id="bulk-ingestion",
        )

    def missing(self, folders: list[str]) -> list[str]:
        return [folder for folder in folders if folder not in self.folders]


async def resolve_target(runtime: AppRuntime, profile: Profile) -> Target:
    """Read the workspace, the member and the collection tree; :class:`TargetError` names a gap."""
    async with transaction_scope(runtime.sessions()) as session:
        workspace = await session.scalar(select(Tenant).where(Tenant.code == profile.workspace))
        if workspace is None:
            raise TargetError(f"workspace {profile.workspace!r} does not exist (make seed?)")
        user = await session.scalar(
            select(User).where(or_(User.login_name == profile.member, User.email == profile.member))
        )
        if user is None:
            raise TargetError(f"member {profile.member!r} does not exist")
        membership = await session.get(TenantMembership, (user.id, workspace.id))
        if membership is None or membership.deleted_at is not None or membership.status != "active":
            raise TargetError(f"{profile.member!r} is not an active member of {profile.workspace!r}")
        root = await session.scalar(
            select(Item).where(
                Item.tenant_id == workspace.id,
                Item.parent_item_id.is_(None),
                Item.item_kind == "collection",
                Item.item_type == "standard",
                Item.item_name == profile.collection,
                Item.deleted_at.is_(None),
            )
        )
        if root is None:
            raise TargetError(f"collection {profile.collection!r} does not exist in {profile.workspace!r}")
        rows = (
            await session.execute(
                select(Item.id, Item.parent_item_id, Item.item_name).where(
                    Item.tenant_id == workspace.id,
                    Item.item_kind == "collection",
                    Item.deleted_at.is_(None),
                    Item.parent_item_id.is_not(None),
                )
            )
        ).all()
        workspace_id, code, user_id, root_id = workspace.id, workspace.code, user.id, root.id
    children: dict[UUID, list[tuple[UUID, str]]] = {}
    for item_id, parent_id, name in rows:
        children.setdefault(parent_id, []).append((item_id, name))
    folders = {"": root_id}
    pending = [("", root_id)]
    while pending:
        path, parent = pending.pop()
        for item_id, name in children.get(parent, ()):
            child = f"{path}/{name}" if path else name
            folders.setdefault(child, item_id)
            pending.append((child, item_id))
    return Target(workspace_id, code, user_id, profile.member, root_id, folders)


async def missing_permissions(runtime: AppRuntime, target: Target) -> list[str]:
    """What the acting member lacks on the collection of :data:`REQUIRED_PERMISSIONS`."""
    ctx = target.context(runtime)
    async with ctx.authorizer.keep_connection():
        held = await ctx.authorizer.permissions(
            ctx.principal, ItemRef(target.workspace_id, target.collection_id)
        )
    return [permission for permission in REQUIRED_PERMISSIONS if permission not in held]


__all__ = ["REQUIRED_PERMISSIONS", "Target", "TargetError", "missing_permissions", "resolve_target"]
