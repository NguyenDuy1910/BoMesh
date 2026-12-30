"""Workspaces interface — CountWorkspaceResources: the totals of several lists in one call.

Each query is a List method's ``filter`` and answers its ``totalSize`` under the
same authorization, or the error that method would answer; the other queries are
unaffected. Queries of one collection are authorized once and counted in one
statement, and no page is read.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import ColumnElement

from api.aip.filtering import FilterSchema
from api.dto.collaboration.requests import filtered_spaces, request_filters
from api.dto.ingestion.connections import CONNECTION_FILTERS
from api.dto.ingestion.sources import source_filters
from api.dto.knowledge_curation import contribution_filters, referenced_collections
from api.dto.knowledge_items import caller_assessment_scope, item_filters, referenced_items
from api.dto.library import NOTIFICATION_FILTERS
from api.dto.workspaces.context import (
    CountedCollection,
    CountWorkspaceResourcesRequest,
    CountWorkspaceResourcesResponse,
    ResourceCountMessage,
    failed_count,
)
from api.v1.deps import Context, Runtime
from bomesh.errors import ServiceError
from bomesh.iam.authorizer import WorkspaceRef
from bomesh.runtime import AppRuntime
from bomesh.services.collaboration.requests import RequestService
from bomesh.services.ingestion.connections import ConnectionService
from bomesh.services.ingestion.sources import SourceService
from bomesh.services.kernel.context import RequestContext
from bomesh.services.kernel.workspaces import WorkspaceResolver
from bomesh.services.knowledge_curation.contributions import ContributionService
from bomesh.services.knowledge_items.items import KnowledgeItemService
from bomesh.services.library.notifications import NotificationService
from bomesh.services.workspaces.records import ME

router = APIRouter(tags=["Workspaces"])

type Filters = Sequence[ColumnElement[bool]]


async def _nothing_to_check(_: str | None) -> None:
    """The collection's filter names no resource that has to be readable."""


@dataclass(frozen=True, slots=True)
class _Counter:
    schema: FilterSchema
    count: Callable[[Filters], Awaitable[list[int]]]
    #: Refuses a filter naming a resource the caller cannot read, as the List method does.
    check: Callable[[str | None], Awaitable[Any]] = _nothing_to_check


@router.post("/workspaces/{workspace:id}:countResources", name="CountWorkspaceResources")
async def count_workspace_resources(
    workspace: UUID, body: CountWorkspaceResourcesRequest, ctx: Context, runtime: Runtime
) -> CountWorkspaceResourcesResponse:
    await WorkspaceResolver().open(ctx, WorkspaceRef(workspace), "workspaces.get", write=False)
    texts: dict[CountedCollection, list[str | None]] = {}
    for query in body.queries:
        texts.setdefault(query.collection, []).append(query.filter)
    answers = {
        collection: iter(await _counts(runtime, ctx, workspace, collection, filters))
        for collection, filters in texts.items()
    }
    return CountWorkspaceResourcesResponse(
        counts=[next(answers[query.collection]) for query in body.queries]
    )


async def _counts(
    runtime: AppRuntime,
    ctx: RequestContext,
    workspace: UUID,
    collection: CountedCollection,
    texts: Sequence[str | None],
) -> list[ResourceCountMessage]:
    """One answer per filter of ``texts``, in order."""
    counter = await _counter(runtime, ctx, workspace, collection, texts)
    answers: list[ResourceCountMessage | None] = []
    filters: list[ColumnElement[bool]] = []
    for text in texts:
        try:
            compiled = counter.schema.compile(text)
            await counter.check(text)
        except ServiceError as error:
            answers.append(failed_count(error))
        else:
            answers.append(None)
            filters.append(compiled)
    try:
        totals = iter(await counter.count(filters))
    except ServiceError as error:
        return [answer or failed_count(error) for answer in answers]
    return [answer or ResourceCountMessage(total_size=next(totals)) for answer in answers]


async def _counter(
    runtime: AppRuntime,
    ctx: RequestContext,
    workspace: UUID,
    collection: CountedCollection,
    texts: Sequence[str | None],
) -> _Counter:
    match collection:
        case "ITEMS":
            items = KnowledgeItemService.from_runtime(runtime)
            return _Counter(
                item_filters(
                    workspace,
                    runtime.processing_version(),
                    assessment_scope=await caller_assessment_scope(ctx, workspace, *texts),
                ),
                lambda filters: items.count(ctx, workspace, filters),
                lambda text: items.require_referenced(
                    ctx, workspace, referenced_items(text, workspace)
                ),
            )
        case "CONTRIBUTIONS":
            contributions = ContributionService.from_runtime(runtime)
            return _Counter(
                contribution_filters(workspace, ctx.user_id, runtime.processing_version()),
                lambda filters: contributions.count(ctx, workspace, filters),
                lambda text: contributions.require_referenced(
                    ctx, workspace, referenced_collections(text, workspace)
                ),
            )
        case "REQUESTS":
            requests = RequestService.from_runtime(runtime)
            return _Counter(
                request_filters(workspace),
                lambda filters: requests.count(ctx, workspace, filters),
                lambda text: requests.require_spaces(ctx, workspace, filtered_spaces(text, workspace)),
            )
        case "SOURCES":
            sources = SourceService.from_runtime(runtime)
            return _Counter(
                source_filters(workspace), lambda filters: sources.count(ctx, workspace, filters)
            )
        case "CONNECTIONS":
            connections = ConnectionService.from_runtime(runtime)
            return _Counter(
                CONNECTION_FILTERS, lambda filters: connections.count(ctx, workspace, filters)
            )
        case "NOTIFICATIONS":
            notifications = NotificationService.from_runtime(runtime)
            return _Counter(
                NOTIFICATION_FILTERS,
                lambda filters: notifications.count(ctx, workspace, ME, filters),
            )


__all__ = ["router"]
