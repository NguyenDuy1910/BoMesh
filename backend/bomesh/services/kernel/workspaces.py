"""Resolve the workspace a request names and apply its state and module rules.

State rules (``api_design.md`` §4): inside a workspace that is CREATING every
method fails FAILED_PRECONDITION ``WORKSPACE_CREATING``; SUSPENDED fails
``WORKSPACE_SUSPENDED``; ARCHIVED is read-only, so writes fail
``WORKSPACE_ARCHIVED``. Workspace lifecycle methods (Get, Suspend, Activate,
Archive) read the workspace with :meth:`WorkspaceResolver.get` and are not
subject to them. A module switched off in ``WorkspaceSettings.modules`` fails
FAILED_PRECONDITION ``MODULE_DISABLED``; a module not mentioned is on.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bomesh.db.models import Tenant
from bomesh.errors import FailedPrecondition, InvalidArgument
from bomesh.iam.authorizer import (
    ItemRef,
    SpaceRef,
    WorkspaceRef,
    not_found,
    permission_denied,
)
from bomesh.services.kernel.context import RequestContext

if TYPE_CHECKING:
    from bomesh.agent.modes import AssistantMode

Module = Literal["spaces", "work", "requests"]

_STATE_REASONS = {
    "creating": ("The workspace is still being created.", "WORKSPACE_CREATING"),
    "suspended": ("The workspace is suspended.", "WORKSPACE_SUSPENDED"),
}


def workspace_name(workspace_id: UUID) -> str:
    return f"workspaces/{workspace_id}"


def parse_workspace_name(name: str, *, field: str = "name") -> UUID:
    """The ID of ``workspaces/{workspace}``; INVALID_ARGUMENT for anything else."""
    collection, _, value = name.partition("/")
    if collection == "workspaces" and "/" not in value:
        try:
            return UUID(value)
        except ValueError:
            pass
    raise InvalidArgument.for_field(field, f"'{name}' is not a workspace name.")


class WorkspaceResolver:
    """Load workspaces for services, through the request's memoized
    :meth:`Authorizer.workspace`: one read of the row per request."""

    async def get(self, ctx: RequestContext, workspace_id: UUID) -> Tenant:
        """The workspace row whatever its state; NOT_FOUND if absent (check permission first)."""
        workspace = await ctx.authorizer.workspace(workspace_id)
        if workspace is None:
            raise not_found(WorkspaceRef(workspace_id))
        return workspace

    async def open(
        self,
        ctx: RequestContext,
        resource: WorkspaceRef | ItemRef | SpaceRef,
        permission: str,
        *,
        write: bool,
    ) -> Tenant:
        """Gate a request inside a workspace, then apply the state rules.

        On a :class:`WorkspaceRef` this enforces ``permission`` itself. On an
        item or space it only requires an ACTIVE membership (PERMISSION_DENIED
        naming ``resource`` otherwise); the caller then checks ``permission``
        on the resource (``Authorizer.require``, ``require_visible_item``).
        The row is the request's memoized :meth:`Authorizer.workspace`.
        """
        if isinstance(resource, WorkspaceRef):
            await ctx.authorizer.require(ctx.principal, permission, resource)
        elif not await ctx.authorizer.is_active_member(ctx.principal, resource.workspace_id):
            raise permission_denied(permission, resource)
        workspace = await self.get(ctx, resource.workspace_id)
        require_usable(workspace, write=write)
        return workspace

    async def preview(
        self, ctx: RequestContext, workspace_id: UUID, permission: str
    ) -> tuple[Tenant, bool]:
        """Gate a read a visitor may make (``auth_contract.md`` "Visitor preview").

        A caller holding ``permission`` on the workspace passes as with
        :meth:`open` (``False``); a visitor (:meth:`Authorizer.is_visitor`: no
        ACTIVE membership of an ACTIVE PUBLIC workspace) passes with ``True`` and
        the method then serves the visitor's reduced read. Anyone else is
        refused exactly as :meth:`open` refuses.
        """
        ref = WorkspaceRef(workspace_id)
        if permission not in await ctx.authorizer.permissions(
            ctx.principal, ref
        ) and await ctx.authorizer.is_visitor(ctx.principal, workspace_id):
            return await self.get(ctx, workspace_id), True
        return await self.open(ctx, ref, permission, write=False), False


async def workspace_code(session: AsyncSession, workspace_id: UUID) -> str:
    """The workspace's immutable ``code``: the scope of its object keys (``bomesh.storage.keys``).

    For callers that hold only the ID; a loaded Item or Operation carries it
    as ``workspace_code``.
    """
    code = await session.scalar(select(Tenant.code).where(Tenant.id == workspace_id))
    if code is None:
        raise not_found(WorkspaceRef(workspace_id))
    return code



def require_usable(workspace: Tenant, *, write: bool) -> None:
    """Apply the workspace state rules of the module docstring."""
    if workspace.status in _STATE_REASONS:
        message, reason = _STATE_REASONS[workspace.status]
        raise FailedPrecondition(message, reason=reason)
    if write and workspace.status == "archived":
        raise FailedPrecondition("The workspace is archived.", reason="WORKSPACE_ARCHIVED")


def module_enabled(workspace: Tenant, module: Module) -> bool:
    """Whether ``WorkspaceSettings.modules[module]`` is on (a module not mentioned is)."""
    modules = workspace.settings.get("modules") or {}
    return modules.get(module, True) is not False


def require_module(workspace: Tenant, module: Module) -> None:
    """MODULE_DISABLED when ``WorkspaceSettings.modules[module]`` is false."""
    if not module_enabled(workspace, module):
        raise FailedPrecondition(
            f"The {module} module is turned off in this workspace.",
            reason="MODULE_DISABLED",
            metadata={"module": module},
        )


def workflow_enabled(workspace: Tenant, workflow: str) -> bool:
    """Whether ``WorkspaceSettings.workflows`` has ``workflow`` on; a workspace that
    lists no workflow has every one on."""
    listed = workspace.settings.get("workflows") or []
    if not listed:
        return True
    return any(
        entry.get("key") == workflow and entry.get("enabled", True) is not False for entry in listed
    )


def available_modes(modes: Iterable[AssistantMode], workspace: Tenant) -> tuple[AssistantMode, ...]:
    """The assistant modes the workspace offers now, in their order: every module a mode
    requires is on and, for a mode with templates, the workflow of their kind
    (``quiz``, ``draft``) is on."""
    return tuple(
        mode
        for mode in modes
        if all(module_enabled(workspace, module) for module in mode.requires)  # type: ignore[arg-type]
        and (mode.templates is None or workflow_enabled(workspace, mode.templates.lower()))
    )


__all__ = [
    "Module",
    "WorkspaceResolver",
    "available_modes",
    "module_enabled",
    "parse_workspace_name",
    "require_module",
    "require_usable",
    "workflow_enabled",
    "workspace_code",
    "workspace_name",
]
