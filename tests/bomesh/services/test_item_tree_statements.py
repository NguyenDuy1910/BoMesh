"""Tree filters are the same statement whatever item they are about."""

from __future__ import annotations

from uuid import uuid4

from sqlalchemy import select

from bomesh.db.models import Item
from bomesh.services.knowledge_items.item_store import in_subtree


def test_a_tree_filter_reuses_the_statement_prepared_for_another_item() -> None:
    """A name that changes per call would make PostgreSQL plan every request anew."""
    first, second = (select(Item.id).where(in_subtree(Item, uuid4())) for _ in range(2))

    assert first._generate_cache_key() == second._generate_cache_key()
    assert str(first) == str(second)
