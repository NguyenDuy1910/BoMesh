"""Thin async boundary over OpenRouter's native API.

OpenRouter serves ``POST /responses`` in OpenResponses format and is
OpenAI-compatible on the wire, so the model path is the official OpenAI SDK
pointed at OpenRouter's base URL. That keeps this class thin — no hand-rolled
SSE reader, no chat-completions reconstruction — and gives the agent one set of
transport error types for every provider, which is what
:mod:`bomesh.agent.sampling` classifies for retries.

Four things are genuinely OpenRouter-specific and are normalized here:

* the base URL and the optional ``HTTP-Referer`` / ``X-Title`` attribution
  headers;
* request options outside the specification (``provider`` routing preferences,
  ``plugins``, ``top_k``, ``models``, …), which ride in ``extra_body`` and are
  therefore never named by the agent;
* ``session_id``, OpenRouter's sticky-routing key, which mirrors the request's
  ``prompt_cache_key`` so every request of one conversation reaches the
  provider endpoint holding its warm prompt cache — sent only when the base URL
  is OpenRouter's own; any other OpenAI-compatible endpoint (a local proxy) gets
  the plain OpenAI request; and
* embeddings, which are a separate API with a separate client and a raw payload
  contract, deliberately not routed through the Responses client.

Every request is asked again while it fails transiently, and an exhausted key
or a provider that stays down raises
:class:`~bomesh.provider_gate.ProviderUnavailableError`
(:func:`~bomesh.provider_gate.call_with_retries`); opening a stream has a
smaller budget and the agent's sampling loop owns what follows. The usage each
response reports, its ``cost`` included (OpenRouter always sends both), is
counted here (:mod:`bomesh.services.ai_usage.metering`), except a stream's,
which ends in :mod:`bomesh.agent.transports.responses_adapter`.
"""

from __future__ import annotations

import math
import os
from typing import Any, cast

import httpx
from openai import AsyncOpenAI, AsyncStream
from openai.types.responses import (
    Response,
    ResponseInputParam,
    ResponseStreamEvent,
)

from bomesh.document_index import EmbeddingRejectedError
from bomesh.provider_gate import (
    DEFAULT_RETRY_POLICY,
    STREAM_RETRY_POLICY,
    RetryPolicy,
    call_with_retries,
)
from bomesh.services.ai_usage.metering import record_usage

#: Embedding responses no retry can change: bad request, unknown model, a
#: refused input. (A rejected key or spent credit is ProviderUnavailableError.)
_REJECTED_EMBEDDING_STATUSES = frozenset({400, 403, 404, 413, 422})
#: Idle seconds an embedding connection stays open (httpx defaults to 5): a
#: search a minute after the last one reuses it instead of a new TLS handshake.
_EMBEDDING_KEEPALIVE_SECONDS = 60.0
#: Every search embeds its queries on this client; httpx's default of 100
#: connections would queue the concurrent searches of a busy process. Same
#: ceiling as the OpenAI SDK's client the chat model streams on.
_EMBEDDING_LIMITS = httpx.Limits(
    max_connections=1000,
    max_keepalive_connections=100,
    keepalive_expiry=_EMBEDDING_KEEPALIVE_SECONDS,
)


class OpenRouterTransport:
    """Expose OpenRouter Responses and embedding operations."""

    DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"
    provider = "openrouter"

    def __init__(
        self,
        *,
        api_key: str | None = None,
        model: str | None = None,
        embedding_model: str | None = None,
        base_url: str = DEFAULT_BASE_URL,
        site_url: str | None = None,
        app_name: str | None = None,
        timeout: float = 60.0,
        client: httpx.AsyncClient | None = None,
        responses_client: AsyncOpenAI | None = None,
        retry_policy: RetryPolicy = DEFAULT_RETRY_POLICY,
    ) -> None:
        self.api_key = api_key or os.getenv("OPENROUTER_API_KEY")
        self.model = model or os.getenv("OPENROUTER_MODEL")
        self.embedding_model = (
            embedding_model or os.getenv("EMBEDDING_MODEL") or ""
        ).strip()
        if not self.api_key:
            raise ValueError("OpenRouter API key is required")
        if timeout <= 0:
            raise ValueError("timeout must be greater than zero")
        self._base_url = base_url.rstrip("/")
        # OpenRouter's own request fields only where OpenRouter answers.
        self._openrouter = (httpx.URL(self._base_url).host or "").endswith("openrouter.ai")
        self._headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        attribution: dict[str, str] = {}
        if site_url:
            attribution["HTTP-Referer"] = site_url
        if app_name:
            attribution["X-Title"] = app_name
        self._headers.update(attribution)
        self._attribution = attribution
        self._timeout = timeout
        self._client = client or httpx.AsyncClient(timeout=timeout, limits=_EMBEDDING_LIMITS)
        self._owns_client = client is None
        # Built on first model call: a transport created only for embeddings
        # should not open a second connection pool it never uses.
        self._responses_client = responses_client
        self._owns_responses_client = responses_client is None
        self._single_attempt_client: AsyncOpenAI | None = None
        self._retry_policy = retry_policy

    def _responses(self) -> AsyncOpenAI:
        if self._responses_client is None:
            self._responses_client = AsyncOpenAI(
                api_key=self.api_key,
                base_url=self._base_url,
                default_headers=self._attribution or None,
                timeout=self._timeout,
            )
        return self._responses_client

    def _single_attempt(self) -> AsyncOpenAI:
        """The Responses client without SDK retries: :func:`call_with_retries` owns them."""

        if self._single_attempt_client is None:
            self._single_attempt_client = self._responses().with_options(max_retries=0)
        return self._single_attempt_client

    async def responses(
        self,
        *,
        input: str | ResponseInputParam,
        model: str | None = None,
        **params: Any,
    ) -> Response:
        """Create a non-streaming response and return the payload unchanged."""

        if "stream" in params:
            raise ValueError("use stream_response for streaming Responses requests")
        selected_model = self._model(model)
        session_params = self._with_session(params)
        response = await call_with_retries(
            self.provider,
            lambda: self._single_attempt().responses.create(
                model=selected_model, input=input, **session_params
            ),
            policy=self._retry_policy,
        )
        record_usage(self.provider, response.usage, model=response.model or selected_model)
        return cast(Response, response)

    async def stream_response(
        self,
        *,
        input: str | ResponseInputParam,
        model: str | None = None,
        **params: Any,
    ) -> AsyncStream[ResponseStreamEvent]:
        """Create a streaming response over OpenRouter's OpenResponses endpoint."""

        if "stream" in params:
            raise ValueError("stream_response controls the stream parameter")
        selected_model = self._model(model)
        session_params = self._with_session(params)
        stream = await call_with_retries(
            self.provider,
            lambda: self._single_attempt().responses.create(
                model=selected_model, input=input, stream=True, **session_params
            ),
            policy=STREAM_RETRY_POLICY,
        )
        return cast(AsyncStream[ResponseStreamEvent], stream)

    async def embeddings(
        self,
        *,
        input: object,
        model: str | None = None,
        **params: Any,
    ) -> dict[str, Any]:
        """Return one native OpenRouter embedding payload.

        Embeddings stay on their own HTTP client and keep their raw payload
        contract: they are a different API from the model path and share none of
        its semantics.
        """

        selected_model = model or self.embedding_model
        if not selected_model:
            raise ValueError("OpenRouter embedding model is required")

        async def post() -> httpx.Response:
            response = await self._client.post(
                f"{self._base_url}/embeddings",
                headers=self._headers,
                json={"model": selected_model, "input": input, **params},
            )
            return response.raise_for_status()

        try:
            response = await call_with_retries(self.provider, post, policy=self._retry_policy)
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            if status in _REJECTED_EMBEDDING_STATUSES:
                raise EmbeddingRejectedError(status, _error_detail(exc.response)) from exc
            raise
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("OpenRouter returned a non-object response")
        record_usage(
            self.provider, payload.get("usage"), model=payload.get("model") or selected_model
        )
        return payload

    async def embed_query(self, query: str) -> list[float]:
        """Embed one non-empty query for document retrieval."""

        normalized = query.strip()
        if not normalized:
            raise ValueError("query must not be empty")
        return (await self._embed([normalized]))[0]

    async def embed_documents(self, documents: list[str]) -> list[list[float]]:
        """Embed non-empty document texts in provider response order."""

        normalized = [document.strip() for document in documents]
        if not normalized or any(not document for document in normalized):
            raise ValueError("documents must contain non-empty text")
        return await self._embed(normalized)

    async def aclose(self) -> None:
        """Close the internally-created clients when the app shuts down."""

        if self._owns_client:
            await self._client.aclose()
        if self._owns_responses_client and self._responses_client is not None:
            await self._responses_client.close()

    def _with_session(self, params: dict[str, Any]) -> dict[str, Any]:
        """``session_id`` (OpenRouter's sticky route) only on OpenRouter; elsewhere the plain request."""

        return _with_session(params) if self._openrouter else params

    def _model(self, model: str | None) -> str:
        selected_model = model or self.model
        if not selected_model:
            raise ValueError("OpenRouter model is required")
        return selected_model

    async def _embed(self, inputs: list[str]) -> list[list[float]]:
        payload = await self.embeddings(
            input=inputs[0] if len(inputs) == 1 else inputs,
        )
        data = payload.get("data")
        if not isinstance(data, list) or len(data) != len(inputs):
            raise ValueError("embedding response does not contain all vectors")
        indexed: list[tuple[int, list[float]]] = []
        for fallback_index, item in enumerate(data):
            if not isinstance(item, dict):
                raise ValueError("embedding response vector is invalid")
            raw_vector = item.get("embedding")
            if not isinstance(raw_vector, list) or not raw_vector:
                raise ValueError("embedding response vector is invalid")
            if any(
                isinstance(value, bool) or not isinstance(value, (int, float))
                for value in raw_vector
            ):
                raise ValueError("embedding response vector is invalid")
            vector = [float(value) for value in raw_vector]
            if any(not math.isfinite(value) for value in vector):
                raise ValueError("embedding response vector is invalid")
            raw_index = item.get("index", fallback_index)
            if isinstance(raw_index, bool) or not isinstance(raw_index, int):
                raise ValueError("embedding response index is invalid")
            indexed.append((raw_index, vector))
        indexed.sort(key=lambda item: item[0])
        if [index for index, _ in indexed] != list(range(len(inputs))):
            raise ValueError("embedding response indexes are invalid")
        return [vector for _, vector in indexed]


def _with_session(params: dict[str, Any]) -> dict[str, Any]:
    """Pin the request to the conversation's sticky provider route.

    An explicit ``session_id`` in ``extra_body`` wins; the stateless Responses
    API still receives no ``previous_response_id`` or ``store``.
    """

    key = params.get("prompt_cache_key")
    if not key:
        return params
    extra_body = dict(params.get("extra_body") or {})
    extra_body.setdefault("session_id", key)
    return {**params, "extra_body": extra_body}


def _error_detail(response: httpx.Response) -> str:
    """OpenRouter's own error message, for operators' logs."""

    try:
        error = response.json().get("error")
    except (ValueError, AttributeError):
        error = None
    message = error.get("message") if isinstance(error, dict) else None
    if isinstance(message, str) and message.strip():
        return message.strip()[:500]
    return response.reason_phrase or "request rejected"


__all__ = ["OpenRouterTransport"]
