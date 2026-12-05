"""The courses a Document is about, for the course prior (design §7).

A course code ("INPR130285", "MATH 132401") counts in the title, the head and the
metadata part of the classification context (the lines before
``CLASSIFICATION_EXCERPTS_HEADING``: the source catalogue's title and categories),
resolved to a published course notation. A course name counts only in the title,
and only a name of two or more words a single course carries (many courses share
"Khóa luận tốt nghiệp" or "Toán 1"). A Document naming more than
:data:`MAX_COURSES` courses (a curriculum, a timetable) is about none of them.

Courses are not applicability: they never reach ``ExtractedMetadata`` or the
profile. They live apart from ``AuthorityIndex`` so their labels never make an
org-unit or program label ambiguous.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from uuid import UUID

from bomesh.document_index import CLASSIFICATION_EXCERPTS_HEADING
from bomesh.services.taxonomy.authority import course_codes, course_names, course_notations
from bomesh.services.taxonomy.normalize import normalize_label
from bomesh.services.taxonomy.snapshot import TaxonomySnapshot

from .aho import AhoCorasick

#: More distinct courses than this in one Document give no course prior.
MAX_COURSES = 3


@dataclass(frozen=True, slots=True)
class CourseIndex:
    """Published course notations and unique names, built once per plan."""

    notations: Mapping[str, UUID]
    names: AhoCorasick[UUID]

    @classmethod
    def build(cls, taxonomy: TaxonomySnapshot) -> CourseIndex:
        return cls(
            notations=course_notations(taxonomy),
            names=AhoCorasick(course_names(taxonomy).items()),
        )

    def find(self, *, title: str, head: str, context: str) -> frozenset[UUID]:
        """The courses the Document names, or none when it names more than :data:`MAX_COURSES`."""

        if not self.notations:
            return frozenset()
        metadata = context.split(CLASSIFICATION_EXCERPTS_HEADING, 1)[0]
        found = {
            self.notations[notation]
            for text in (title, head, metadata)
            for notation in course_codes(text)
            if notation in self.notations
        }
        found.update(match.payloads[0] for match in self.names.find(normalize_label(title)))
        return frozenset(found) if len(found) <= MAX_COURSES else frozenset()


__all__ = ["MAX_COURSES", "CourseIndex"]
