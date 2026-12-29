"""Thin async boundary over the official OpenAI Python SDK.

Every request is asked again while it fails transiently, and an exhausted key
or a provider that stays down raises
:class:`~bomesh.provider_gate.ProviderUnavailableError`
(:func:`~bomesh.provider_gate.call_with_retries`); opening a stream has a
smaller budget, because someone is waiting for it. The usage each response
reports is counted here (:mod:`bomesh.services.ai_usage.metering`), except a
stream's, which ends in :mod:`bomesh.agent.transports.responses_adapter`.
"""

from __future__ import annotations

import math
import os
from collections.abc import Sequence
from os import PathLike
from typing import Any, TypeVar, cast

from openai import APIStatusError, AsyncOpenAI, AsyncStream
from openai.pagination import AsyncCursorPage
from openai.types import CreateEmbeddingResponse, FileDeleted, FileObject, FilePurpose
from openai.types.responses import (
    ParsedResponse,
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

TextFormat = TypeVar("TextFormat")

#: Embedding responses no retry can change: bad request, unknown model, a
#: refused input. (A rejected key or spent credit is ProviderUnavailableError.)
_REJECTED_EMBEDDING_STATUSES = frozenset({400, 403, 404, 413, 422})


class OpenAITransport:
    """Expose OpenAI Responses, embeddings, and files unnormalized."""

    provider = "openai"

    def __init__(
        self,
        *,
        api_key: str | None = None,
        base_url: str | None = None,
        model: str | None = None,
        embedding_model: str | None = None,
        timeout: float = 60.0,
        client: AsyncOpenAI | None = None,
        retry_policy: RetryPolicy = DEFAULT_RETRY_POLICY,
    ) -> None:
        if timeout <= 0:
            raise ValueError("timeout must be greater than zero")
        self.model = model or os.getenv("OPENAI_MODEL")
        self.embedding_model = (
            embedding_model or os.getenv("OPENAI_EMBEDDING_MODEL") or ""
        ).strip()
        self._client = client or AsyncOpenAI(
            api_key=api_key or os.getenv("OPENAI_API_KEY"),
            base_url=base_url or os.getenv("OPENAI_BASE_URL") or None,
            timeout=timeout,
        )
        self._owns_client = client is None
        # SDK retries off: call_with_retries owns them.
        self._single_attempt = self._client.with_options(max_retries=0)
        self._retry_policy = retry_policy

    async def responses(
        self,
        *,
        input: str | ResponseInputParam,
        model: str | None = None,
        **params: Any,
    ) -> Response:
        """Create a normal OpenAI Response and return the SDK object unchanged."""

        selected_model = self._model(model)
        if "stream" in params:
            raise ValueError("use stream_response for streaming Responses requests")
        response = await call_with_retries(
            self.provider,
            lambda: self._single_attempt.responses.create(
                model=selected_model, input=input, **params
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
        """Create a streaming Response using the SDK's typed event stream."""

        selected_model = self._model(model)
        if "stream" in params:
            raise ValueError("stream_response controls the stream parameter")
        stream = await call_with_retries(
            self.provider,
            lambda: self._single_attempt.responses.create(
                model=selected_model, input=input, stream=True, **params
            ),
            policy=STREAM_RETRY_POLICY,
        )
        return cast(AsyncStream[ResponseStreamEvent], stream)

    async def parse_response(
        self,
        *,
        input: str | ResponseInputParam,
        text_format: type[TextFormat],
        model: str | None = None,
        **params: Any,
    ) -> ParsedResponse[TextFormat]:
        """Use the SDK's native structured-output parser."""

        selected_model = self._model(model)
        if "stream" in params:
            raise ValueError("structured response parsing is non-streaming")
        response = await self._client.responses.parse(
            model=selected_model,
            input=input,
            text_format=text_format,
            **params,
        )
        record_usage(self.provider, response.usage, model=response.model or selected_model)
        return response

    async def embeddings(
        self,
        *,
        input: str | Sequence[str] | Sequence[int] | Sequence[Sequence[int]],
        model: str | None = None,
        **params: Any,
    ) -> CreateEmbeddingResponse:
        """Create embeddings and return the SDK response unchanged."""

        selected_model = model or self.embedding_model
        if not selected_model:
            raise ValueError("OpenAI embedding model is required")
        response = await call_with_retries(
            self.provider,
            lambda: self._single_attempt.embeddings.create(
                model=selected_model, input=input, **params
            ),
            policy=self._retry_policy,
        )
        record_usage(self.provider, response.usage, model=response.model or selected_model)
        return response

    async def embed_query(self, query: str) -> list[float]:
        """Embed one non-empty query for document retrieval."""

        normalized = query.strip()
        if not normalized:
            raise ValueError("query must not be empty")
        return (await self._embed([normalized]))[0]

    async def embed_documents(self, documents: list[str]) -> list[list[float]]:
        """Embed non-empty document texts in input order."""

        normalized = [document.strip() for document in documents]
        if not normalized or any(not document for document in normalized):
            raise ValueError("documents must contain non-empty text")
        return await self._embed(normalized)

    async def upload_file(
        self,
        *,
        file: bytes | PathLike[str] | tuple[str, bytes] | tuple[str, bytes, str],
        purpose: FilePurpose,
        **params: Any,
    ) -> FileObject:
        """Upload a file through the native Files API."""

        return await self._client.files.create(
            file=file,
            purpose=purpose,
            **params,
        )

    async def retrieve_file(self, file_id: str, **params: Any) -> FileObject:
        return await self._client.files.retrieve(file_id, **params)

    async def list_files(self, **params: Any) -> AsyncCursorPage[FileObject]:
        return await self._client.files.list(**params)

    async def file_content(self, file_id: str, **params: Any) -> Any:
        """Return the SDK's binary file-content response."""

        return await self._client.files.content(file_id, **params)

    async def delete_file(self, file_id: str, **params: Any) -> FileDeleted:
        return await self._client.files.delete(file_id, **params)

    async def aclose(self) -> None:
        if self._owns_client:
            await self._client.close()

    def _model(self, model: str | None) -> str:
        selected_model = model or self.model
        if not selected_model:
            raise ValueError("OpenAI model is required")
        return selected_model

    async def _embed(self, inputs: list[str]) -> list[list[float]]:
        """Embed through the native id of ``embedding_model``.

        ``embedding_model`` stays the model identity index points record
        (``openai/text-embedding-3-small``), so serving the same model here
        instead of through OpenRouter keeps every stored vector reusable.
        """

        try:
            response = await self.embeddings(
                input=inputs, model=openai_model_id(self.embedding_model)
            )
        except APIStatusError as exc:
            if exc.status_code in _REJECTED_EMBEDDING_STATUSES:
                raise EmbeddingRejectedError(exc.status_code, exc.message) from exc
            raise
        return ordered_vectors(response, len(inputs))


def ordered_vectors(response: CreateEmbeddingResponse, count: int) -> list[list[float]]:
    """The ``count`` vectors of an OpenAI-format embedding response, in input order."""

    if len(response.data) != count:
        raise ValueError("embedding response does not contain all vectors")
    ordered = sorted(response.data, key=lambda item: item.index)
    if [item.index for item in ordered] != list(range(count)):
        raise ValueError("embedding response indexes are invalid")
    vectors = [[float(value) for value in item.embedding] for item in ordered]
    if any(
        not vector or not all(math.isfinite(value) for value in vector)
        for vector in vectors
    ):
        raise ValueError("embedding response vector is invalid")
    return vectors


def openai_model_id(model: str | None) -> str:
    """The OpenAI API id of a model named ``openai/<id>`` or ``<id>``."""

    if not model:
        raise ValueError("OpenAI embedding model is required")
    vendor, _, model_id = model.rpartition("/")
    if vendor not in {"", "openai"}:
        raise ValueError(f"{model!r} is not an OpenAI model")
    return model_id


__all__ = ["OpenAITransport", "openai_model_id", "ordered_vectors"]
