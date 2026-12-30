"""Artifact templates: the ready starts the app offers for a report or a quiz.

A template is static per deployment and comes from the skills' files, read
once when the runtime is composed: every type profile of the
``student-report`` skill (``references/types/*.md``) is a DRAFT template, and
every file of the ``quiz-writing`` skill's ``assets/templates/`` is a
QUIZ template. Adding a template is adding a file; nothing here is read per
request.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from bomesh.services.artifacts.report_plan import (
    ICON_PATTERN,
    TONES,
    Assist,
    Profile,
    Tone,
    front_matter,
    read_profiles,
)

TemplateKind = Literal["DRAFT", "QUIZ"]
TEMPLATE_KINDS: tuple[TemplateKind, ...] = ("DRAFT", "QUIZ")

#: Where each kind's files live, by skill.
_REPORT_SKILL = "student-report"
_REPORT_TYPES = "references/types"
_QUIZ_SKILL = "quiz-writing"
_QUIZ_TEMPLATES = "assets/templates"


@dataclass(frozen=True, slots=True)
class Outline:
    """The parts a DRAFT template's document has (from its profile)."""

    cover: tuple[str, ...]
    front: tuple[str, ...]
    chapters: tuple[int, int]


@dataclass(frozen=True, slots=True)
class ArtifactTemplate:
    """One template: ``id`` is ``<kind lowercase>-<key>``."""

    kind: TemplateKind
    key: str
    title: Mapping[str, str]
    description: Mapping[str, str]
    #: The ``generationInstructions`` lines the client sends before the user's text.
    instructions: str
    examples: tuple[Mapping[str, str], ...]
    #: The look: a name from the client's icon set and one of :data:`TONES`; the client falls back by kind.
    icon: str | None = None
    tone: Tone | None = None
    outline: Outline | None = None
    options: Mapping[str, str] | None = None
    #: The quick requests offered while a document of the type is edited (its profile's).
    assists: tuple[Assist, ...] = ()

    @property
    def id(self) -> str:
        return f"{self.kind.lower()}-{self.key}"


class _QuizTemplate(BaseModel):
    """The header of one ``quiz-writing/assets/templates/<key>.md`` file."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    key: str = Field(pattern=r"^[a-z][a-z0-9_-]{0,31}$")
    title: dict[str, str] = Field(min_length=1)
    description: dict[str, str] = Field(min_length=1)
    instructions: str = Field(min_length=1)
    options: dict[str, str] = Field(min_length=1)
    examples: tuple[dict[str, str], ...] = Field(min_length=1)
    #: Where the start stands among the templates the app offers; unordered ones follow, by key.
    order: int | None = None
    icon: str | None = Field(default=None, pattern=ICON_PATTERN)
    tone: Tone | None = None


def _draft_template(profile: Profile) -> ArtifactTemplate:
    return ArtifactTemplate(
        kind="DRAFT",
        key=profile.key,
        title=profile.label,
        description=profile.description,
        instructions=f"Report: {profile.key}",
        examples=profile.examples,
        icon=profile.icon,
        tone=profile.tone,
        outline=Outline(cover=profile.cover, front=profile.front, chapters=profile.chapters),
        assists=profile.assists,
    )


def _quiz_templates(folder: Path) -> list[tuple[int | None, ArtifactTemplate]]:
    templates: list[tuple[int | None, ArtifactTemplate]] = []
    for path in sorted(folder.glob("*.md")):
        data, _ = front_matter(path, what="template")
        try:
            header = _QuizTemplate.model_validate(data)
        except ValidationError as exc:
            raise ValueError(f"{path.name} is not a valid quiz template: {exc}") from exc
        if header.key != path.stem:
            raise ValueError(f"{path.name} declares the key {header.key!r}")
        template = ArtifactTemplate(
            kind="QUIZ",
            key=header.key,
            title=header.title,
            description=header.description,
            instructions=header.instructions.strip(),
            examples=header.examples,
            icon=header.icon,
            tone=header.tone,
            options=header.options,
        )
        templates.append((header.order, template))
    if not templates:
        raise ValueError("the quiz-writing skill has no template")
    return templates


def _ordered(templates: list[tuple[int | None, ArtifactTemplate]]) -> list[ArtifactTemplate]:
    """By the files' ``order``, the unordered ones after them by key."""
    return [
        template
        for _, template in sorted(templates, key=lambda pair: (pair[0] is None, pair[0] or 0, pair[1].key))
    ]


def read_templates(skill_root: Callable[[str], Path]) -> tuple[ArtifactTemplate, ...]:
    """Every template of the built-in skills, DRAFT ones first, each kind in its files' ``order``.

    ``skill_root`` gives a skill's folder by name; a missing skill or an
    invalid file is an error, so a broken deployment fails when composed.
    """
    profiles = read_profiles(skill_root(_REPORT_SKILL) / _REPORT_TYPES)
    drafts = _ordered([(profile.order, _draft_template(profile)) for profile in profiles.values()])
    quizzes = _ordered(_quiz_templates(skill_root(_QUIZ_SKILL) / _QUIZ_TEMPLATES))
    return (*drafts, *quizzes)


__all__ = ["TEMPLATE_KINDS", "TONES", "ArtifactTemplate", "Outline", "TemplateKind", "Tone", "read_templates"]
