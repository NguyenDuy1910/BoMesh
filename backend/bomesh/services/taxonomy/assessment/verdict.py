"""The value-assessment verdict and the publish gate's rules: pure functions, no I/O."""

from __future__ import annotations

from collections.abc import Collection
from typing import TYPE_CHECKING

from .detectors import JUNK, TEST_CONTENT, UNREADABLE

if TYPE_CHECKING:
    from bomesh.db.models import DocumentProfile

OK = "ok"
REVIEW = "review"
REJECT = "reject"
#: Model values that need a person's look.
_LOW_VALUES = frozenset({"low", "none"})


def verdict(flags: Collection[str], value: str | None) -> str:
    """``reject`` for test content, or junk/unreadable text the model valued ``none``;
    ``review`` for any other flag or a ``low``/``none`` value; else ``ok``.

    ``value`` is ``None`` when no model answered: the flags alone decide.
    """

    if TEST_CONTENT in flags:
        return REJECT
    if (JUNK in flags or UNREADABLE in flags) and value == "none":
        return REJECT
    if flags or value in _LOW_VALUES:
        return REVIEW
    return OK


def is_acknowledged(profile: DocumentProfile | None, revision_number: int | None) -> bool:
    """Whether a publisher acknowledged the assessment of ``revision_number``."""

    return (
        profile is not None
        and revision_number is not None
        and profile.assessment_acknowledged_revision == revision_number
    )


def needs_acknowledgement(profile: DocumentProfile | None, revision_number: int | None) -> bool:
    """Whether publishing (and indexing) ``revision_number`` waits for an acknowledgement:
    its assessment is ``review``/``reject`` and nobody acknowledged it. A revision not
    assessed yet needs none (its analysis decides later)."""

    return (
        profile is not None
        and revision_number is not None
        and profile.assessment_revision == revision_number
        and profile.assessment_verdict in (REVIEW, REJECT)
        and not is_acknowledged(profile, revision_number)
    )


def assessment_allows_indexing(
    profile: DocumentProfile | None, revision_number: int | None
) -> bool:
    """Whether a published Document's ``revision_number`` may be indexed: its assessment
    is ``ok``, acknowledged, or not there (call it after ANALYZE wrote the assessment)."""

    return not needs_acknowledgement(profile, revision_number)


__all__ = [
    "OK",
    "REJECT",
    "REVIEW",
    "assessment_allows_indexing",
    "is_acknowledged",
    "needs_acknowledgement",
    "verdict",
]
