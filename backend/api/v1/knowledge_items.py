"""Knowledge interface — KnowledgeItems slice: Items (collections and documents): uploads, preview, content, revisions, rollback, move, publish, verify, merge, folder import, item IAM, item shortcuts and `items:search` (`item_model.md`).

Routes are mounted under ``/api/v1`` and ``upload_router`` under ``/upload/api/v1``
(media upload of CreateItem); ``name`` is the contract ``operationId``.
"""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile
from fastapi.responses import RedirectResponse
from pydantic import ValidationError

from api.aip.errors import validation_violations
from api.aip.fieldmask import MutableFields, apply
from api.aip.filtering import parse
from api.aip.paging import PageRequest, query_fingerprint
from api.dto.knowledge_items import (
    FACET_FILTER_FIELDS,
    ITEM_ORDER,
    SHORTCUT_ORDER,
    EtagRequest,
    caller_assessment_scope,
    PublishItemRequest,
    GetIamPolicyRequest,
    ImportCollectionsRequest,
    ImportCollectionsResponse,
    ItemShortcutMessage,
    ItemContent,
    ItemMessage,
    ItemPreview,
    ItemRevisionMessage,
    ListItemShortcutsResponse,
    ListItemRevisionsResponse,
    ListItemsResponse,
    MergeItemRequest,
    MoveItemRequest,
    PolicyMessage,
    SearchItemsFacetSpec,
    SearchItemsRequest,
    SearchItemsResponse,
    SetIamPolicyRequest,
    TestIamPermissionsRequest,
    TestIamPermissionsResponse,
    View,
    collection_import_response,
    collection_import_rows,
    content_message,
    facet_schemes,
    item_changes,
    item_filters,
    item_message,
    shortcut_message,
    new_item,
    policy_message,
    preview_message,
    referenced_items,
    revision_message,
    search_response,
    without_field,
)
from api.v1.deps import Context, OptionalContext, Runtime, service
from api.v1.listing import ListParams, list_query
from bomesh.errors import InvalidArgument
from bomesh.services.kernel.workspaces import workspace_name
from bomesh.services.knowledge_items.content import ItemContentService
from bomesh.services.knowledge_items.iam import ItemIamService
from bomesh.services.knowledge_items.items import KnowledgeItemService
from bomesh.services.knowledge_items.shortcuts import ItemShortcutService
from bomesh.services.knowledge_items.names import item_name, parse_item, parse_revision
from bomesh.services.knowledge_items.records import (
    FacetRequest,
    Interval,
    SearchRequest,
    UploadedFile,
)
from bomesh.services.knowledge_items.search import (
    FACET_FIELDS,
    INTERVAL_FACET_FIELDS,
    ItemSearchService,
)

router = APIRouter(tags=["Knowledge"])
upload_router = APIRouter(tags=["Knowledge"])

Items = Annotated[KnowledgeItemService, Depends(service(KnowledgeItemService.from_runtime))]
Contents = Annotated[ItemContentService, Depends(service(ItemContentService.from_runtime))]
Shortcuts = Annotated[ItemShortcutService, Depends(service(ItemShortcutService.from_runtime))]
Policies = Annotated[ItemIamService, Depends(service(ItemIamService.from_runtime))]
Searches = Annotated[ItemSearchService, Depends(service(ItemSearchService.from_runtime))]

RequestId = Annotated[UUID | None, Query(alias="requestId")]
Etag = Annotated[str | None, Query()]

_ITEM_FIELDS = MutableFields(
    (
        "displayName",
        "collection.description",
        "collection.discoverable",
        "collection.acceptsContributions",
        "collection.inheritAccess",
        "document.concepts",
        "document.issuance",
        "document.applicability",
        "document.summary",
        "document.languageCode",
        "document.owner",
    )
)

_ITEM = "/workspaces/{workspace:id}/items/{item:id}"


# -- Items ------------------------------------------------------------------------


@router.post("/workspaces/{workspace:id}/items", name="CreateItem")
async def create_item(
    workspace: UUID, body: ItemMessage, ctx: Context, items: Items, request_id: RequestId = None
) -> ItemMessage:
    record = await items.create(ctx, workspace, new_item(body, workspace), request_id=request_id)
    return item_message(record)


@upload_router.post("/workspaces/{workspace:id}/items", name="CreateItemMedia")
async def create_item_media(
    workspace: UUID,
    ctx: Context,
    items: Items,
    metadata: Annotated[str, Form()],
    file: Annotated[UploadFile, File()],
    request_id: RequestId = None,
) -> ItemMessage:
    try:
        message = ItemMessage.model_validate_json(metadata)
    except ValidationError as exc:
        raise InvalidArgument(
            "The metadata part is not a valid Item.",
            field_violations=validation_violations(exc.errors()),
        ) from None
    upload = UploadedFile(
        data=await file.read(), file_name=file.filename, content_type=file.content_type
    )
    record = await items.create_media(
        ctx, workspace, new_item(message, workspace, field="metadata"), upload, request_id=request_id
    )
    return item_message(record)


@router.get("/workspaces/{workspace:id}/items", name="ListItems")
async def list_items(
    workspace: UUID,
    params: Annotated[ListParams, Depends()],
    ctx: OptionalContext,
    items: Items,
    runtime: Runtime,
    view: Annotated[View, Query()] = "BASIC",
    show_locked: Annotated[bool, Query(alias="showLocked")] = False,
) -> ListItemsResponse:
    query, paging = list_query(
        params,
        parent=workspace_name(workspace),
        filters=item_filters(
            workspace,
            runtime.processing_version(),
            assessment_scope=await caller_assessment_scope(ctx, workspace, params.filter),
        ),
        order=ITEM_ORDER,
        view=view,
        show_locked=show_locked,
    )
    result = await items.list(
        ctx,
        workspace,
        query,
        full=view == "FULL",
        show_locked=show_locked,
        referenced=referenced_items(params.filter, workspace),
    )
    page = paging.page(result.items)
    return ListItemsResponse(
        items=[item_message(record) for record in page.items],
        next_page_token=page.next_page_token or None,
        total_size=result.total_size,
    )


@router.get(_ITEM, name="GetItem", response_model=ItemMessage)
async def get_item(
    workspace: UUID,
    item: UUID,
    ctx: Context,
    items: Items,
    view: Annotated[View, Query()] = "FULL",
    alt: Annotated[str, Query(pattern="^(json|media)$")] = "json",
) -> Any:
    if alt == "media":
        return RedirectResponse(await items.media_url(ctx, workspace, item), status_code=302)
    return item_message(await items.get(ctx, workspace, item, full=view == "FULL"))


@router.patch(_ITEM, name="UpdateItem")
async def update_item(
    workspace: UUID,
    item: UUID,
    body: ItemMessage,
    ctx: Context,
    items: Items,
    update_mask: Annotated[str | None, Query(alias="updateMask")] = None,
) -> ItemMessage:
    mask = _ITEM_FIELDS.parse(update_mask, body)
    changes = item_changes(apply(mask, body), workspace)
    record = await items.update(ctx, workspace, item, changes, etag=body.etag)
    return item_message(record)


@router.delete(_ITEM, name="DeleteItem")
async def delete_item(
    workspace: UUID,
    item: UUID,
    ctx: Context,
    items: Items,
    etag: Etag = None,
    force: Annotated[bool, Query()] = False,
) -> ItemMessage:
    return item_message(await items.delete(ctx, workspace, item, force=force, etag=etag))


@router.post(f"{_ITEM}:undelete", name="UndeleteItem")
async def undelete_item(
    workspace: UUID, item: UUID, body: EtagRequest, ctx: Context, items: Items
) -> ItemMessage:
    return item_message(await items.undelete(ctx, workspace, item, etag=body.etag))


@router.post(f"{_ITEM}:completeUpload", name="CompleteItemUpload")
async def complete_item_upload(
    workspace: UUID, item: UUID, body: EtagRequest, ctx: Context, items: Items
) -> ItemMessage:
    return item_message(await items.complete_upload(ctx, workspace, item, etag=body.etag))


@router.post(f"{_ITEM}:move", name="MoveItem")
async def move_item(
    workspace: UUID, item: UUID, body: MoveItemRequest, ctx: Context, items: Items
) -> ItemMessage:
    destination = (
        None
        if body.destination_parent == workspace_name(workspace)
        else parse_item(body.destination_parent, workspace, field="destinationParent")
    )
    return item_message(await items.move(ctx, workspace, item, destination, etag=body.etag))


@router.post(f"{_ITEM}:publish", name="PublishItem")
async def publish_item(
    workspace: UUID, item: UUID, body: PublishItemRequest, ctx: Context, items: Items
) -> ItemMessage:
    return item_message(
        await items.publish(
            ctx,
            workspace,
            item,
            etag=body.etag,
            acknowledge_assessment=body.acknowledge_assessment,
            assessment_note=body.assessment_note,
        )
    )


@router.post(f"{_ITEM}:unpublish", name="UnpublishItem")
async def unpublish_item(
    workspace: UUID, item: UUID, body: EtagRequest, ctx: Context, items: Items
) -> ItemMessage:
    return item_message(await items.unpublish(ctx, workspace, item, etag=body.etag))


@router.post(f"{_ITEM}:verify", name="VerifyItem")
async def verify_item(
    workspace: UUID, item: UUID, body: EtagRequest, ctx: Context, items: Items
) -> ItemMessage:
    return item_message(await items.verify(ctx, workspace, item, etag=body.etag))


@router.post(f"{_ITEM}:merge", name="MergeItem")
async def merge_item(
    workspace: UUID, item: UUID, body: MergeItemRequest, ctx: Context, items: Items
) -> ItemMessage:
    target = parse_item(body.target_item, workspace, field="targetItem")
    return item_message(await items.merge(ctx, workspace, item, target, etag=body.etag))


@router.post(f"{_ITEM}:importCollections", name="ImportCollections")
async def import_collections(
    workspace: UUID, item: UUID, body: ImportCollectionsRequest, ctx: Context, items: Items
) -> ImportCollectionsResponse:
    result = await items.import_collections(
        ctx, workspace, item, collection_import_rows(body), validate_only=body.validate_only
    )
    return collection_import_response(workspace, result)


# -- Preview, content and revisions ----------------------------------------------------


@router.get(f"{_ITEM}/preview", name="GetItemPreview")
async def get_item_preview(
    workspace: UUID,
    item: UUID,
    ctx: Context,
    contents: Contents,
    revision: Annotated[str | None, Query()] = None,
) -> ItemPreview:
    number = parse_revision(revision, workspace, item, field="revision") if revision else None
    return preview_message(await contents.get_preview(ctx, workspace, item, revision=number))


@router.get(f"{_ITEM}/content", name="GetItemContent")
async def get_item_content(
    workspace: UUID,
    item: UUID,
    ctx: Context,
    contents: Contents,
    response: Response,
    revision: Annotated[int | None, Query(ge=1, le=2_147_483_647)] = None,
    version: Annotated[str | None, Query()] = None,
    anchor: Annotated[str | None, Query()] = None,
    view: Annotated[str, Query()] = "FULL",
    page_size: Annotated[int | None, Query(alias="pageSize")] = None,
    page_token: Annotated[str | None, Query(alias="pageToken")] = None,
) -> ItemContent:
    record = await contents.get_content(
        ctx,
        workspace,
        item,
        revision=revision,
        version=version,
        anchor=anchor,
        view=view,
        page_size=page_size,
        page_token=page_token,
    )
    response.headers["Cache-Control"] = "private, no-cache"
    response.headers["ETag"] = record.etag
    return content_message(record)


@router.get(f"{_ITEM}/revisions", name="ListItemRevisions")
async def list_item_revisions(
    workspace: UUID,
    item: UUID,
    ctx: Context,
    items: Items,
    page_size: Annotated[int | None, Query(alias="pageSize")] = None,
    page_token: Annotated[str | None, Query(alias="pageToken")] = None,
) -> ListItemRevisionsResponse:
    paging = PageRequest.from_params(
        page_size, page_token, query_fingerprint(parent=item_name(workspace, item))
    )
    rows = await items.list_revisions(
        ctx, workspace, item, offset=paging.offset, limit=paging.fetch_limit
    )
    page = paging.page(rows)
    return ListItemRevisionsResponse(
        revisions=[revision_message(record) for record in page.items],
        next_page_token=page.next_page_token or None,
    )


@router.get(f"{_ITEM}/revisions/{{revision:id}}", name="GetItemRevision")
async def get_item_revision(
    workspace: UUID, item: UUID, revision: str, ctx: Context, items: Items
) -> ItemRevisionMessage:
    number = parse_revision(revision, workspace, item, field="revision")
    return revision_message(await items.get_revision(ctx, workspace, item, number))


@router.post(f"{_ITEM}/revisions/{{revision:id}}:rollback", name="RollbackItem")
async def rollback_item(
    workspace: UUID, item: UUID, revision: str, body: EtagRequest, ctx: Context, items: Items
) -> ItemMessage:
    number = parse_revision(revision, workspace, item, field="revision")
    return item_message(await items.rollback(ctx, workspace, item, number, etag=body.etag))


# -- IAM ---------------------------------------------------------------------------


@router.post(f"{_ITEM}:getIamPolicy", name="GetItemIamPolicy")
async def get_item_iam_policy(
    workspace: UUID, item: UUID, body: GetIamPolicyRequest, ctx: Context, policies: Policies
) -> PolicyMessage:
    return policy_message(await policies.get_policy(ctx, workspace, item))


@router.post(f"{_ITEM}:setIamPolicy", name="SetItemIamPolicy")
async def set_item_iam_policy(
    workspace: UUID, item: UUID, body: SetIamPolicyRequest, ctx: Context, policies: Policies
) -> PolicyMessage:
    if body.update_mask and set(body.update_mask.split(",")) - {"bindings", "etag"}:
        raise InvalidArgument.for_field("updateMask", "Only bindings and etag can be set.")
    record = await policies.set_policy(
        ctx,
        workspace,
        item,
        [(binding.role, binding.members) for binding in body.policy.bindings or ()],
        etag=body.policy.etag,
    )
    return policy_message(record)


@router.post(f"{_ITEM}:testIamPermissions", name="TestItemIamPermissions")
async def test_item_iam_permissions(
    workspace: UUID, item: UUID, body: TestIamPermissionsRequest, ctx: Context, policies: Policies
) -> TestIamPermissionsResponse:
    held = await policies.test_permissions(ctx, workspace, item, body.permissions)
    return TestIamPermissionsResponse(permissions=held)


# -- Shortcuts ----------------------------------------------------------------------


@router.post(f"{_ITEM}/shortcuts", name="CreateItemShortcut")
async def create_item_shortcut(
    workspace: UUID,
    item: UUID,
    body: ItemShortcutMessage,
    ctx: Context,
    shortcuts: Shortcuts,
    request_id: RequestId = None,
) -> ItemShortcutMessage:
    if not body.target_item:
        raise InvalidArgument.for_field("targetItem", "targetItem is required.")
    target = parse_item(body.target_item, workspace, field="targetItem")
    return shortcut_message(await shortcuts.create(ctx, workspace, item, target, request_id=request_id))


@router.get(f"{_ITEM}/shortcuts", name="ListItemShortcuts")
async def list_item_shortcuts(
    workspace: UUID,
    item: UUID,
    ctx: Context,
    shortcuts: Shortcuts,
    page_size: Annotated[int | None, Query(alias="pageSize")] = None,
    page_token: Annotated[str | None, Query(alias="pageToken")] = None,
    order_by: Annotated[str | None, Query(alias="orderBy")] = None,
) -> ListItemShortcutsResponse:
    paging = PageRequest.from_params(
        page_size,
        page_token,
        query_fingerprint(parent=item_name(workspace, item), order_by=order_by or ""),
    )
    rows = await shortcuts.list(
        ctx,
        workspace,
        item,
        order_by=SHORTCUT_ORDER.compile(order_by),
        offset=paging.offset,
        limit=paging.fetch_limit,
    )
    page = paging.page(rows)
    return ListItemShortcutsResponse(
        shortcuts=[shortcut_message(record) for record in page.items],
        next_page_token=page.next_page_token or None,
    )


@router.get(f"{_ITEM}/shortcuts/{{shortcut:id}}", name="GetItemShortcut")
async def get_item_shortcut(
    workspace: UUID, item: UUID, shortcut: UUID, ctx: Context, shortcuts: Shortcuts
) -> ItemShortcutMessage:
    return shortcut_message(await shortcuts.get(ctx, workspace, item, shortcut))


@router.delete(f"{_ITEM}/shortcuts/{{shortcut:id}}", name="DeleteItemShortcut")
async def delete_item_shortcut(
    workspace: UUID, item: UUID, shortcut: UUID, ctx: Context, shortcuts: Shortcuts, etag: Etag = None
) -> ItemShortcutMessage:
    return shortcut_message(await shortcuts.delete(ctx, workspace, item, shortcut, etag=etag))


# -- Search ------------------------------------------------------------------------


@router.post("/workspaces/{workspace:id}/items:search", name="SearchItems")
async def search_items(
    workspace: UUID,
    body: SearchItemsRequest,
    ctx: OptionalContext,
    searches: Searches,
    runtime: Runtime,
) -> SearchItemsResponse:
    filters = item_filters(
        workspace,
        runtime.processing_version(),
        assessment_scope=await caller_assessment_scope(ctx, workspace, body.filter),
    )
    node = parse(body.filter)
    facet_specs = body.facet_specs or []
    for spec in facet_specs:
        if spec.field not in FACET_FIELDS:
            raise InvalidArgument.for_field("facetSpecs.field", f"Unknown facet field {spec.field!r}.")
    paging = PageRequest.from_params(
        body.page_size,
        body.page_token,
        query_fingerprint(
            parent=workspace_name(workspace),
            filter=body.filter or "",
            order_by=body.order_by or "",
            query=body.query or "",
            related_item=body.related_item or "",
        ),
    )
    page = await searches.search(
        ctx,
        workspace,
        SearchRequest(
            query=body.query or "",
            where=filters.compile(node),
            order_by=tuple(ITEM_ORDER.compile(body.order_by)) if body.order_by else (),
            offset=paging.offset,
            limit=paging.fetch_limit,
            facets=[
                FacetRequest(
                    field=spec.field,
                    where=filters.compile(facet_node),
                    limit=spec.limit or 0,
                    intervals=_facet_intervals(spec),
                    matches_request=facet_node == node,
                    prefixes=schemes,
                )
                for spec in facet_specs
                for schemes in (facet_schemes(spec, workspace),)
                for facet_node in (
                    without_field(node, FACET_FILTER_FIELDS[spec.field], frozenset(schemes))
                    if spec.excluded_from_filter
                    else node,
                )
            ],
            related_item_id=(
                parse_item(body.related_item, workspace, field="relatedItem")
                if body.related_item
                else None
            ),
            snippets=bool(body.content_search_spec and body.content_search_spec.snippets),
            references=(
                (body.content_search_spec.references or 0) if body.content_search_spec else 0
            ),
            referenced_items=referenced_items(body.filter, workspace),
        ),
    )
    window = paging.page(page.results)
    return search_response(workspace, page, window.items, window.next_page_token)


def _facet_intervals(spec: SearchItemsFacetSpec) -> tuple[Interval, ...]:
    """``FacetSpec.intervals``: required for interval fields, refused for the others."""
    intervals = spec.intervals or []
    if (spec.field in INTERVAL_FACET_FIELDS) != bool(intervals):
        raise InvalidArgument.for_field(
            "facetSpecs.intervals",
            f"Facet {spec.field!r} needs intervals."
            if spec.field in INTERVAL_FACET_FIELDS
            else f"Facet {spec.field!r} takes no intervals.",
        )
    for interval in intervals:
        if interval.minimum is None and interval.maximum is None:
            raise InvalidArgument.for_field("facetSpecs.intervals", "An interval needs a bound.")
        if interval.minimum is not None and interval.maximum is not None and interval.minimum > interval.maximum:
            raise InvalidArgument.for_field(
                "facetSpecs.intervals", "An interval's minimum is after its maximum."
            )
    return tuple(Interval(minimum=i.minimum, maximum=i.maximum) for i in intervals)
