"""Model answers kept with the file they were made from (``document_contract.md``
"Classification reuse", "Reuse").

Each answer is one immutable object under the file, purged with it:

* ``workspaces/{code}/files/{content_id}/classification-v2/{key}.json`` — a
  classification answer. The key (made by the contextualizer) names
  everything it depends on: model, the request's fingerprint (scheme
  versions, active rules, classifier), prompt (instructions, note, schemes)
  and the document's part.
* ``workspaces/{code}/files/{content_id}/context-v1/{key}.json`` — the
  contexts one window call wrote, stored as soon as it answered. The key
  (made by contextualization) names the model, prompt version, title,
  overview, the window and the chunks asked for.
"""

from __future__ import annotations

import asyncio
from uuid import UUID

from bomesh.document_index import ClassificationCache, ContextCache
from bomesh.storage import DocumentStorage, ObjectNotFoundError
from bomesh.storage.keys import CLASSIFICATION, CONTEXT, IMMUTABLE_CACHE_CONTROL, derived_key

#: A stored answer is a small JSON object; anything larger is not one.
MAX_CLASSIFICATION_BYTES = 256 * 1024
#: A window's contexts: at most 24 short contexts.
MAX_CONTEXT_BYTES = 256 * 1024


class StoredClassifications:
    """The classification answers of every file, in object storage."""

    def __init__(self, storage: DocumentStorage) -> None:
        self._storage = storage

    def of(self, workspace: str, content_id: UUID) -> ClassificationCache:
        """The answers of one file (its ``content_id`` in ``workspace``)."""

        return _FileAnswers(
            self._storage, workspace, content_id, CLASSIFICATION, 2, MAX_CLASSIFICATION_BYTES
        )


class StoredContexts:
    """The window contexts of every file, in object storage."""

    def __init__(self, storage: DocumentStorage) -> None:
        self._storage = storage

    def of(self, workspace: str, content_id: UUID) -> ContextCache:
        """The window contexts of one file (its ``content_id`` in ``workspace``)."""

        return _FileAnswers(self._storage, workspace, content_id, CONTEXT, 1, MAX_CONTEXT_BYTES)


class _FileAnswers:
    """A :class:`~bomesh.document_index.ClassificationCache` or
    :class:`~bomesh.document_index.ContextCache` of one file."""

    def __init__(
        self,
        storage: DocumentStorage,
        workspace: str,
        content_id: UUID,
        product: str,
        version: int,
        max_bytes: int,
    ) -> None:
        self._storage = storage
        self._workspace = workspace
        self._content_id = content_id
        self._product = product
        self._version = version
        self._max_bytes = max_bytes

    def object_key(self, key: str) -> str:
        return derived_key(
            self._workspace, self._content_id, self._product, self._version, part=f"{key}.json"
        )

    async def get(self, key: str) -> str | None:
        try:
            data = await self._storage.read(self.object_key(key), max_bytes=self._max_bytes)
        except ObjectNotFoundError:
            return None
        return data.decode("utf-8")

    async def put(self, key: str, answer: str) -> None:
        await asyncio.to_thread(
            self._storage.put_bytes,
            answer.encode("utf-8"),
            self.object_key(key),
            content_type="application/json",
            cache_control=IMMUTABLE_CACHE_CONTROL,
        )


__all__ = ["MAX_CLASSIFICATION_BYTES", "MAX_CONTEXT_BYTES", "StoredClassifications", "StoredContexts"]
