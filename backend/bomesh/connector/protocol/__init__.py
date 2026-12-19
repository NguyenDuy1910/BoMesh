"""Canonical source, chunk, access, and connector contracts."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from .access import AccessEffect, AccessPolicy, AccessRule, DirectAccess, EffectiveAccess, Principal
from .changes import ChangeType, ItemChange
from .checkpoint import ConnectorCheckpoint, SourceCheckpoint
from .chunks import Chunk
from .hierarchy import Hierarchy
from .items import AnyItem, CollectionItem, CollectionKind, ConnectorFailure, DocumentItem, DocumentKind, Item, ItemFailure, SlimItem
from .scope import ConnectorScope
from .source import SourceIdentity, SourceProvider
from .storage import RawObjectStore, StorageObject


@dataclass(frozen=True, slots=True)
class ProviderCacheEntry:
    """Bounded provider reference associated with canonical source content."""

    provider: str
    provider_version: str
    reference: Mapping[str, Any]
    expires_at: datetime | None = None

    @property
    def is_expired(self) -> bool:
        return self.expires_at is not None and self.expires_at <= datetime.now(UTC)


__all__ = [
    "AccessEffect", "AccessPolicy", "AccessRule", "AnyItem",
    "ChangeType", "Chunk",
    "CollectionItem", "CollectionKind", "ConnectorCheckpoint",
    "ConnectorFailure",
    "ConnectorScope", "DirectAccess", "DocumentItem", "DocumentKind",
    "EffectiveAccess", "Hierarchy", "Item", "ItemChange",
    "ItemFailure", "Principal", "ProviderCacheEntry",
    "SourceCheckpoint",
    "SlimItem", "SourceIdentity", "SourceProvider",
    "RawObjectStore", "StorageObject",
]
