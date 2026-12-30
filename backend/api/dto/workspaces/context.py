"""WorkspaceContext and CountWorkspaceResources messages."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import Field

from api.aip.messages import ProtoMessage
from api.dto.workspaces.people import MemberMessage, member_message
from api.dto.workspaces.workspace import (
    WorkspaceAssistantMessage,
    WorkspaceMessage,
    WorkspaceSettingsMessage,
    assistant_message,
    settings_message,
    workspace_message,
)
from bomesh.errors import ServiceError, error_details
from bomesh.services.workspaces.context import WorkspaceContext
from bomesh.services.workspaces.records import workspace_name

#: Collections CountWorkspaceResources counts, by the List method whose rules apply.
CountedCollection = Literal[
    "ITEMS", "CONTRIBUTIONS", "REQUESTS", "SOURCES", "CONNECTIONS", "NOTIFICATIONS"
]
MAX_COUNTS = 100


class WorkspaceContextMessage(ProtoMessage):
    name: str
    workspace: WorkspaceMessage
    member: MemberMessage | None = None
    settings: WorkspaceSettingsMessage
    assistant: WorkspaceAssistantMessage
    permissions: list[str]
    has_spaces: bool
    has_requests: bool


def context_message(context: WorkspaceContext) -> WorkspaceContextMessage:
    return WorkspaceContextMessage(
        name=f"{workspace_name(context.workspace.workspace.id)}/context",
        workspace=workspace_message(context.workspace),
        member=member_message(context.member) if context.member is not None else None,
        settings=settings_message(context.settings),
        assistant=assistant_message(context.assistant),
        permissions=list(context.permissions),
        has_spaces=context.has_spaces,
        has_requests=context.has_requests,
    )


class ResourceCountQuery(ProtoMessage):
    collection: CountedCollection
    filter: str | None = None


class CountWorkspaceResourcesRequest(ProtoMessage):
    queries: list[ResourceCountQuery] = Field(min_length=1, max_length=MAX_COUNTS)


class ResourceCountMessage(ProtoMessage):
    """The answer to one query: ``totalSize``, or the ``error`` its List method would answer."""

    total_size: int | None = None
    error: dict[str, Any] | None = None


class CountWorkspaceResourcesResponse(ProtoMessage):
    counts: list[ResourceCountMessage]


def failed_count(error: ServiceError) -> ResourceCountMessage:
    return ResourceCountMessage(
        error={
            "code": int(error.code),
            "message": error.message,
            "details": error_details(
                reason=error.reason,
                metadata=error.metadata,
                field_violations=error.field_violations,
            ),
        }
    )


__all__ = [
    "CountWorkspaceResourcesRequest",
    "CountWorkspaceResourcesResponse",
    "CountedCollection",
    "ResourceCountMessage",
    "WorkspaceContextMessage",
    "context_message",
    "failed_count",
]
