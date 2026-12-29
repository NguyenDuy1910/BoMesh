"""AI quotas (Workspaces interface) and AI providers (Operations interface).

Routes are mounted under ``/api/v1``; ``name`` is the contract ``operationId``.
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from api.aip import fieldmask
from api.aip.paging import PageRequest, query_fingerprint
from api.dto.ai_usage import (
    MEMBER_AI_QUOTA_FIELDS,
    WORKSPACE_AI_QUOTA_FIELDS,
    AiProviderMessage,
    ListAiProvidersResponse,
    ListMemberAiQuotasResponse,
    MemberAiQuotaMessage,
    RefreshAiProviderRequest,
    SummarizeAiUsageResponse,
    WorkspaceAiQuotaMessage,
    ai_provider_message,
    member_ai_quota_filters,
    member_ai_quota_message,
    member_ai_quota_order,
    summarize_ai_usage_response,
    workspace_ai_quota_message,
)
from api.v1.deps import Context, service
from api.v1.listing import ListParams, list_query
from bomesh.services.ai_usage.providers import AiProviderService
from bomesh.services.ai_usage.quotas import AiQuotaService

router = APIRouter()

Quotas = Annotated[AiQuotaService, Depends(service(AiQuotaService.from_runtime))]
Providers = Annotated[AiProviderService, Depends(service(AiProviderService.from_runtime))]
Listing = Annotated[ListParams, Depends()]
UpdateMask = Annotated[str | None, Query(alias="updateMask")]

_WORKSPACE_QUOTA = "/workspaces/{workspace:id}/aiQuota"
_MEMBER_QUOTA = "/workspaces/{workspace:id}/members/{member:id}/aiQuota"


# -- Quotas -----------------------------------------------------------------------


@router.get(_WORKSPACE_QUOTA, name="GetWorkspaceAiQuota", tags=["Workspaces"])
async def get_workspace_ai_quota(
    workspace: UUID, ctx: Context, quotas: Quotas
) -> WorkspaceAiQuotaMessage:
    return workspace_ai_quota_message(await quotas.get_workspace(ctx, workspace))


@router.patch(_WORKSPACE_QUOTA, name="UpdateWorkspaceAiQuota", tags=["Workspaces"])
async def update_workspace_ai_quota(
    workspace: UUID,
    body: WorkspaceAiQuotaMessage,
    ctx: Context,
    quotas: Quotas,
    update_mask: UpdateMask = None,
) -> WorkspaceAiQuotaMessage:
    changes = fieldmask.apply(WORKSPACE_AI_QUOTA_FIELDS.parse(update_mask, body), body)
    return workspace_ai_quota_message(await quotas.update_workspace(ctx, workspace, changes))


@router.get(_MEMBER_QUOTA, name="GetMemberAiQuota", tags=["Workspaces"])
async def get_member_ai_quota(
    workspace: UUID, member: str, ctx: Context, quotas: Quotas
) -> MemberAiQuotaMessage:
    return member_ai_quota_message(await quotas.get_member(ctx, workspace, member))


@router.patch(_MEMBER_QUOTA, name="UpdateMemberAiQuota", tags=["Workspaces"])
async def update_member_ai_quota(
    workspace: UUID,
    member: str,
    body: MemberAiQuotaMessage,
    ctx: Context,
    quotas: Quotas,
    update_mask: UpdateMask = None,
) -> MemberAiQuotaMessage:
    changes = fieldmask.apply(MEMBER_AI_QUOTA_FIELDS.parse(update_mask, body), body)
    return member_ai_quota_message(await quotas.update_member(ctx, workspace, member, changes))


@router.get(
    "/workspaces/{workspace:id}/members:listAiQuotas",
    name="BrowseMemberAiQuotas",
    tags=["Workspaces"],
)
async def browse_member_ai_quotas(
    workspace: UUID, params: Listing, ctx: Context, quotas: Quotas
) -> ListMemberAiQuotasResponse:
    table = quotas.members_table(workspace)
    query, paging = list_query(
        params,
        parent=f"workspaces/{workspace}",
        filters=member_ai_quota_filters(table),
        order=member_ai_quota_order(table),
    )
    records, total = await quotas.list_members(ctx, workspace, query, table)
    page = paging.page(records, total_size=total)
    return ListMemberAiQuotasResponse(
        member_ai_quotas=[member_ai_quota_message(record) for record in page.items],
        next_page_token=page.next_page_token or None,
        total_size=page.total_size,
    )


@router.get("/workspaces:summarizeAiUsage", name="SummarizeAiUsage", tags=["Workspaces"])
async def summarize_ai_usage(ctx: Context, quotas: Quotas) -> SummarizeAiUsageResponse:
    return summarize_ai_usage_response(await quotas.summarize(ctx))


# -- Providers -----------------------------------------------------------------------


@router.get("/aiProviders", name="ListAiProviders", tags=["Operations"])
async def list_ai_providers(
    ctx: Context,
    providers: Providers,
    page_size: Annotated[int | None, Query(alias="pageSize")] = None,
    page_token: Annotated[str | None, Query(alias="pageToken")] = None,
) -> ListAiProvidersResponse:
    # Always one page: the parameters are only validated.
    PageRequest.from_params(page_size, page_token, query_fingerprint(parent="aiProviders"))
    return ListAiProvidersResponse(
        ai_providers=[ai_provider_message(report) for report in await providers.list(ctx)]
    )


@router.get("/aiProviders/{aiProvider:id}", name="GetAiProvider", tags=["Operations"])
async def get_ai_provider(
    aiProvider: str,  # noqa: N803 - the contract's path variable
    ctx: Context,
    providers: Providers,
) -> AiProviderMessage:
    return ai_provider_message(await providers.get(ctx, aiProvider))


@router.post("/aiProviders/{aiProvider:id}:refresh", name="RefreshAiProvider", tags=["Operations"])
async def refresh_ai_provider(
    aiProvider: str,  # noqa: N803 - the contract's path variable
    _: RefreshAiProviderRequest,
    ctx: Context,
    providers: Providers,
) -> AiProviderMessage:
    return ai_provider_message(await providers.refresh(ctx, aiProvider))
