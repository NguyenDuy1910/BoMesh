"""Dependencies every router uses; interface modules never need to edit this file.

- ``Runtime``: the :class:`~bomesh.runtime.AppRuntime` of the app.
- ``CurrentPrincipal``: the authenticated caller (401 without a valid bearer token).
- ``Context``: the request's :class:`~bomesh.services.kernel.context.RequestContext`
  with one :class:`~bomesh.iam.Authorizer` shared by the whole request. Its
  lookups share one pooled connection until the endpoint function returns
  (``scope="function"``: a streamed body never holds it).
- ``OptionalContext``: ``Context`` for the reads a visitor may make
  (``auth_contract.md`` "Visitor preview"); without a token the principal is
  :data:`~bomesh.iam.authorizer.ANONYMOUS`, and a refusal (PERMISSION_DENIED)
  of an anonymous caller answers UNAUTHENTICATED, as without a token anywhere
  else. Every other route, and every write, uses ``Context``.
- :func:`service`: a dependency building a service from the runtime::

      Items = Annotated[KnowledgeItemService, Depends(service(KnowledgeItemService.from_runtime))]

      @router.get("/workspaces/{workspace:id}/items/{item:id}", name="GetItem")
      async def get_item(workspace: UUID, item: UUID, ctx: Context, items: Items) -> ItemMessage:
          ...
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from typing import Annotated

from fastapi import Depends, Request

from api.auth import current_principal, get_runtime, optional_principal
from bomesh.errors import PermissionDenied, Unauthenticated
from bomesh.iam.authorizer import Principal
from bomesh.runtime import AppRuntime
from bomesh.services.kernel.context import RequestContext

Runtime = Annotated[AppRuntime, Depends(get_runtime)]
CurrentPrincipal = Annotated[Principal, Depends(current_principal)]


def _context(request: Request, principal: Principal, runtime: AppRuntime) -> RequestContext:
    return RequestContext(
        principal=principal,
        authorizer=runtime.authorizer_factory(),
        request_id=request.headers.get("X-Request-Id"),
        ip_address=request.client.host if request.client is not None else None,
    )


async def get_context(
    request: Request, principal: CurrentPrincipal, runtime: Runtime
) -> AsyncIterator[RequestContext]:
    ctx = _context(request, principal, runtime)
    async with ctx.authorizer.keep_connection():
        yield ctx


async def get_optional_context(
    request: Request,
    principal: Annotated[Principal, Depends(optional_principal)],
    runtime: Runtime,
) -> AsyncIterator[RequestContext]:
    ctx = _context(request, principal, runtime)
    async with ctx.authorizer.keep_connection():
        try:
            yield ctx
        except PermissionDenied:
            if not principal.anonymous:
                raise
            raise Unauthenticated("A bearer access token is required.") from None


Context = Annotated[RequestContext, Depends(get_context, scope="function")]
OptionalContext = Annotated[RequestContext, Depends(get_optional_context, scope="function")]


def service[S](factory: Callable[[AppRuntime], S]) -> Callable[[AppRuntime], S]:
    """A FastAPI dependency calling ``factory(runtime)`` once per request."""

    def build(runtime: Runtime) -> S:
        return factory(runtime)

    return build


__all__ = [
    "Context",
    "CurrentPrincipal",
    "OptionalContext",
    "Runtime",
    "get_context",
    "get_optional_context",
    "service",
]
