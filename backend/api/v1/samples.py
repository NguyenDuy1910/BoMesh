"""Assistant interface — Samples slice: the finished examples shipped with BoMesh, and copying one.

The reads are public: no token is read and no database asked. Routes are
mounted under ``/api/v1``; ``name`` is the contract ``operationId``.
"""

from __future__ import annotations

from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import Response

from api.aip.paging import PageRequest, query_fingerprint
from api.dto.samples import (
    CopySampleRequest,
    CopySampleResponse,
    ListSamplesResponse,
    SampleMessage,
    parse_sample_name,
    sample_message,
)
from api.v1.deps import Context, service
from bomesh.samples import DOCX, PDF, WEBP
from bomesh.services.samples import SampleFileKind, SampleService

router = APIRouter(tags=["Assistant"])

Samples = Annotated[SampleService, Depends(service(SampleService.from_runtime))]

#: A file keeps its address when a new version of BoMesh changes it: caches ask again after an hour.
_CACHE_CONTROL = "public, max-age=3600"


@router.get("/samples", name="ListSamples")
async def list_samples(
    page_size: Annotated[int | None, Query(alias="pageSize")] = None,
    page_token: Annotated[str | None, Query(alias="pageToken")] = None,
) -> ListSamplesResponse:
    paging = PageRequest.from_params(page_size, page_token, query_fingerprint(parent="samples"))
    rows = SampleService.list()[paging.offset : paging.offset + paging.fetch_limit]
    page = paging.page(rows)
    return ListSamplesResponse(
        samples=[sample_message(sample, full=False) for sample in page.items],
        next_page_token=page.next_page_token or None,
    )


@router.get("/samples/{sample:id}", name="GetSample")
async def get_sample(sample: str) -> SampleMessage:
    return sample_message(SampleService.get(sample), full=True)


@router.get(
    "/samples/{sample:id}:readFile",
    name="ReadSampleFile",
    response_class=Response,
    responses={200: {"content": {WEBP: {}, PDF: {}, DOCX: {}}}},
)
def read_sample_file(
    sample: str,
    file: Annotated[SampleFileKind, Query()],
    if_none_match: Annotated[str | None, Header()] = None,
) -> Response:
    found = SampleService.read_file(sample, file)
    etag = f'"{found.version}"'
    headers = {"ETag": etag, "Cache-Control": _CACHE_CONTROL}
    if if_none_match is not None and etag in (
        value.strip().removeprefix("W/") for value in if_none_match.split(",")
    ):
        return Response(status_code=304, headers=headers)
    headers["Content-Disposition"] = f"inline; filename*=UTF-8''{quote(found.file_name)}"
    return Response(content=found.data, media_type=found.mime_type, headers=headers)


@router.post("/workspaces/{workspace:id}:copySample", name="CopySample")
async def copy_sample(
    workspace: UUID, body: CopySampleRequest, ctx: Context, samples: Samples
) -> CopySampleResponse:
    copy = await samples.copy(
        ctx, workspace, parse_sample_name(body.sample), include_result=body.include_result
    )
    return CopySampleResponse(source_item=copy.source_item, artifact=copy.artifact)
