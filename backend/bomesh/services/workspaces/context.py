"""WorkspaceContext: a workspace as its caller opens it, in one read (``api_design.md`` §4).

It composes the reads a client makes before it can draw a workspace, each by the
service that owns it and under that method's own rules: GetWorkspace, GetMember
``me``, GetWorkspaceSettings, GetWorkspaceAssistant and the caller's permissions.
The request's Authorizer is shared, so its lookups run once for all of them.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING
from uuid import UUID

from bomesh.db.engine import SessionFactory
from bomesh.iam.authorizer import WorkspaceRef
from bomesh.iam.catalog import get_predefined_role
from bomesh.services.collaboration.offers import collaboration_offers
from bomesh.services.kernel.context import RequestContext
from bomesh.services.workspaces.members import DEFAULT_MEMBER_ROLE, MemberService
from bomesh.services.workspaces.records import (
    ME,
    AssistantSettings,
    MemberRecord,
    WorkspaceRecord,
    WorkspaceSettings,
)
from bomesh.services.workspaces.settings import SettingsService
from bomesh.services.workspaces.workspaces import WorkspaceService

if TYPE_CHECKING:
    from bomesh.runtime import AppRuntime


@dataclass(frozen=True, slots=True)
class WorkspaceContext:
    workspace: WorkspaceRecord
    #: ``None`` for a visitor.
    member: MemberRecord | None
    settings: WorkspaceSettings
    assistant: AssistantSettings
    #: Held on the workspace, sorted; a visitor's are those a new member gets.
    permissions: tuple[str, ...]
    #: The caller can see a space.
    has_spaces: bool
    #: A space the caller can see takes requests, or they have sent one.
    has_requests: bool


class WorkspaceContextService:
    def __init__(
        self,
        sessions: SessionFactory,
        workspaces: WorkspaceService,
        members: MemberService,
        settings: SettingsService,
    ) -> None:
        self._sessions = sessions
        self._workspaces = workspaces
        self._members = members
        self._settings = settings

    @classmethod
    def from_runtime(cls, runtime: AppRuntime) -> WorkspaceContextService:
        return cls(
            runtime.sessions(),
            WorkspaceService.from_runtime(runtime),
            MemberService.from_runtime(runtime),
            SettingsService.from_runtime(runtime),
        )

    async def get(self, ctx: RequestContext, workspace_id: UUID) -> WorkspaceContext:
        """GetWorkspaceContext: a member's, or a visitor's reduced one (``auth_contract.md``)."""
        visitor = await ctx.authorizer.is_visitor(ctx.principal, workspace_id)
        workspace = await self._workspaces.get(ctx, workspace_id)
        member = None if visitor else await self._members.get(ctx, workspace_id, ME)
        settings = await self._settings.get_settings(ctx, workspace_id)
        assistant = await self._settings.get_assistant(ctx, workspace_id)
        if visitor:
            permissions = get_predefined_role(DEFAULT_MEMBER_ROLE).permissions
            has_spaces = has_requests = False
        else:
            permissions = await ctx.authorizer.permissions(ctx.principal, WorkspaceRef(workspace_id))
            has_spaces, has_requests = await collaboration_offers(
                self._sessions, ctx, workspace.workspace
            )
        return WorkspaceContext(
            workspace=workspace,
            member=member,
            settings=settings,
            assistant=assistant,
            permissions=tuple(sorted(permissions)),
            has_spaces=has_spaces,
            has_requests=has_requests,
        )


__all__ = ["WorkspaceContext", "WorkspaceContextService"]
