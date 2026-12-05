"""The value assessment of Documents (``document_profiles.assessment_*``).

Deterministic detectors (:mod:`.detectors`: Vietnamese personal data, junk,
unreadable and test content), a simhash near-duplicate search (:mod:`.simhash`)
and the classification call's ``value``/``flags``/``reasons`` give one revision
its flags and verdict (:mod:`.verdict`, pure); :mod:`.service` records it
during ANALYZE and runs the publish gate (soft block with acknowledgement).
"""

from __future__ import annotations

from .detectors import (
    DEFAULT_THRESHOLDS,
    DUPLICATE,
    JUNK,
    LOW_VALUE,
    PERSONAL_DATA,
    TEST_CONTENT,
    UNREADABLE,
    DetectorReport,
    Thresholds,
    detect,
)
from .service import (
    ASSESSMENT_REVIEW_REQUIRED,
    assessment_contribution_flags,
    carry_acknowledgement,
    contribution_flags,
    current_revision_number,
    near_duplicates,
    record_acknowledgement,
    record_assessment,
    require_assessment_acknowledged,
)
from .simhash import distance, simhash
from .verdict import (
    OK,
    REJECT,
    REVIEW,
    assessment_allows_indexing,
    is_acknowledged,
    needs_acknowledgement,
    verdict,
)

__all__ = [
    "ASSESSMENT_REVIEW_REQUIRED",
    "DEFAULT_THRESHOLDS",
    "DUPLICATE",
    "JUNK",
    "LOW_VALUE",
    "OK",
    "PERSONAL_DATA",
    "REJECT",
    "REVIEW",
    "TEST_CONTENT",
    "UNREADABLE",
    "DetectorReport",
    "Thresholds",
    "assessment_allows_indexing",
    "assessment_contribution_flags",
    "carry_acknowledgement",
    "contribution_flags",
    "current_revision_number",
    "detect",
    "distance",
    "is_acknowledged",
    "near_duplicates",
    "needs_acknowledgement",
    "record_acknowledgement",
    "record_assessment",
    "require_assessment_acknowledged",
    "simhash",
    "verdict",
]
