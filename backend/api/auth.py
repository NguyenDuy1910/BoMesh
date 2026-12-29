"""Bearer authentication: ``Authorization: Bearer <token>`` → :class:`~bomesh.iam.Principal`.

The token must resolve to an ACTIVE, unexpired access session of an ACTIVE
user at the token's version; anything else, or no token, is UNAUTHENTICATED
(``auth_contract.md``). Identity is never taken from any other header or body
field. Public methods simply do not depend on :func:`current_principal`; the
visitor reads (``auth_contract.md`` "Visitor preview") depend on
:func:`optional_principal`, which is :data:`~bomesh.iam.authorizer.ANONYMOUS`
without a token and rejects a token that does not resolve exactly as
:func:`current_principal` does. Resolving the token is the Identity use case
:meth:`~bomesh.services.identity.sessions.SessionService.authenticate`.
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from bomesh.errors import Unauthenticated
from bomesh.iam.authorizer import ANONYMOUS, Principal
from bomesh.runtime import AppRuntime
from bomesh.services.identity.sessions import SessionService

bearer = HTTPBearer(auto_error=False, bearerFormat="JWT")


def get_runtime(request: Request) -> AppRuntime:
    """The application's composition root (``create_app(runtime)``)."""
    return request.app.state.runtime


def _named_workspace(request: Request) -> UUID | None:
    """The workspace of the request's path, when it names one by ID (``workspaces/-`` names none)."""
    value = request.path_params.get("workspace")
    try:
        return value if isinstance(value, UUID) else UUID(str(value))
    except ValueError:
        return None


async def current_principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    runtime: Annotated[AppRuntime, Depends(get_runtime)],
) -> Principal:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise Unauthenticated("A bearer access token is required.")
    return await SessionService.from_runtime(runtime).authenticate(
        credentials.credentials, workspace_id=_named_workspace(request)
    )


async def optional_principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    runtime: Annotated[AppRuntime, Depends(get_runtime)],
) -> Principal:
    """The caller, or :data:`ANONYMOUS` when the request carries no token."""
    if credentials is None:
        return ANONYMOUS
    return await current_principal(request, credentials, runtime)


__all__ = ["bearer", "current_principal", "get_runtime", "optional_principal"]
