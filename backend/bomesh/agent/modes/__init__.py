"""Assistant modes: what a conversation is for, as data (``conversation_loop.md`` "Assistant modes").

A mode is one Markdown file ``<name>.md``: YAML frontmatter, then the mode's
instructions. The frontmatter names what New chat shows (``title``,
``description``, ``placeholder``, ``order``), the workspace modules the mode
needs (``requires``), the agent tools it offers (``tools``, still narrowed by
the turn's own gates), the skills whose full instructions every turn of it
carries (``skills``) and what waits under its composer: the artifact kind whose
templates are its starters (``templates``), or example questions of its own
(``examples``). The body, when there is one, is placed unchanged in every
turn's instructions; a mode without a body adds nothing to them.

A ``ModeRegistry`` merges ``ModeSource``s like the ``SkillRegistry`` does
(an earlier source wins a name clash; a malformed file is logged and skipped)
and caches until ``reload()``. Adding a mode is adding a file: nothing in code
names a mode other than :data:`DEFAULT_MODE`.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol, get_args

import yaml

_log = logging.getLogger(__name__)

#: The modes shipped with BoMesh.
BUILTIN_MODES_DIR = Path(__file__).resolve().parent / "builtin"
#: The mode of a conversation created without one.
DEFAULT_MODE = "ask"
#: ``Conversation.mode``: a lowercase key, at most 63 characters.
MODE_NAME_PATTERN = r"^[a-z][a-z0-9-]{0,62}$"
MAX_TITLE_LENGTH = 40
MAX_DESCRIPTION_LENGTH = 300
MAX_PLACEHOLDER_LENGTH = 120
MAX_EXAMPLES = 6
MAX_EXAMPLE_PROMPT_LENGTH = 300

TemplateKind = Literal["DRAFT", "QUIZ"]
TEMPLATE_KINDS: tuple[TemplateKind, ...] = get_args(TemplateKind)

_NAME = re.compile(MODE_NAME_PATTERN)
_KEY = re.compile(r"^[a-z][a-z0-9_-]{0,63}$")
_FIELDS = frozenset(
    {
        "name", "title", "description", "placeholder", "order",
        "requires", "tools", "skills", "templates", "examples",
    }  # fmt: skip
)
_EXAMPLE_FIELDS = frozenset({"title", "prompt", "icon", "tone"})


class ModeValidationError(ValueError):
    """A mode file or its frontmatter is malformed, or names what the runtime lacks."""


@dataclass(frozen=True, slots=True)
class ModeExample:
    """An example question New chat offers in a mode; pressing it fills the composer."""

    title: str
    prompt: str
    #: Icon and tone names of the client's set (like a template's); it falls back when it has none.
    icon: str | None = None
    tone: str | None = None


@dataclass(frozen=True, slots=True)
class AssistantMode:
    """One validated mode."""

    name: str
    title: str
    description: str
    placeholder: str
    order: int
    #: The mode's instructions (the file's body; may be empty), the turn's ``<mode>`` section.
    instructions: str
    #: Agent tools the mode offers, before the turn's gates (file work, Work module).
    tools: tuple[str, ...]
    #: Skills whose ``SKILL.md`` instructions every turn of the mode carries.
    skills: tuple[str, ...] = ()
    #: Workspace modules the mode needs (``WorkspaceSettings.modules``).
    requires: tuple[str, ...] = ()
    #: The artifact kind whose ``ListArtifactTemplates`` entries are the mode's starters.
    templates: TemplateKind | None = None
    #: Example questions, for a mode without templates.
    examples: tuple[ModeExample, ...] = ()
    source: str = "builtin"


class ModeSource(Protocol):
    """A provider of modes: the built-in files, later an organization's own."""

    name: str

    def list(self) -> list[AssistantMode]: ...


class FilesystemModeSource:
    """Modes stored as ``<root>/<name>.md`` files, parsed once per change."""

    def __init__(self, root: Path, *, name: str = "builtin") -> None:
        if not name:
            raise ValueError("mode source name must not be blank")
        self.root = root
        self.name = name
        # file -> (mtime_ns, size, parsed mode)
        self._cache: dict[Path, tuple[int, int, AssistantMode]] = {}

    def list(self, *, strict: bool = False) -> list[AssistantMode]:
        """Valid modes by file name; a malformed one raises when ``strict``, else is skipped."""

        if not self.root.is_dir():
            if strict:
                raise ModeValidationError(f"{self.root}: mode root is not a directory")
            _log.warning("mode_root_missing source=%s root=%s", self.name, self.root)
            return []
        modes: list[AssistantMode] = []
        seen: set[Path] = set()
        for path in sorted(self.root.glob("*.md")):
            seen.add(path)
            try:
                modes.append(self._load(path))
            except ModeValidationError as exc:
                if strict:
                    raise
                _log.warning("mode_skipped source=%s reason=%s", self.name, exc)
        for stale in set(self._cache) - seen:
            del self._cache[stale]
        return modes

    def _load(self, path: Path) -> AssistantMode:
        try:
            stat = path.stat()
        except OSError as exc:
            raise ModeValidationError(f"{path}: cannot read the mode file") from exc
        cached = self._cache.get(path)
        if cached is not None and cached[:2] == (stat.st_mtime_ns, stat.st_size):
            return cached[2]
        mode = parse_mode(path, source=self.name)
        self._cache[path] = (stat.st_mtime_ns, stat.st_size, mode)
        return mode


class ModeRegistry:
    """Modes merged from several sources; an earlier source wins on a name clash.

    Results are cached until ``reload()``.
    """

    def __init__(self, sources: Sequence[ModeSource]) -> None:
        self._sources = tuple(sources)
        self._modes: tuple[AssistantMode, ...] | None = None

    def modes(self) -> tuple[AssistantMode, ...]:
        """Every merged mode, by ``order`` then name."""

        if self._modes is None:
            merged: dict[str, AssistantMode] = {}
            for source in self._sources:
                try:
                    listed = source.list()
                except (OSError, ModeValidationError) as exc:
                    _log.warning("mode_source_failed source=%s reason=%s", source.name, exc)
                    continue
                for mode in listed:
                    if mode.name in merged:
                        _log.info(
                            "mode_shadowed mode=%s kept=%s dropped=%s",
                            mode.name,
                            merged[mode.name].source,
                            source.name,
                        )
                        continue
                    merged[mode.name] = mode
            self._modes = tuple(sorted(merged.values(), key=lambda mode: (mode.order, mode.name)))
        return self._modes

    def get(self, name: str) -> AssistantMode | None:
        return next((mode for mode in self.modes() if mode.name == name), None)

    def reload(self) -> None:
        """Forget cached results; sources re-read only what changed."""

        self._modes = None

    def validate(self, *, tools: Collection[str], skills: Collection[str]) -> None:
        """Refuse a registry the runtime cannot serve: no default mode, or a mode
        naming a tool that is not registered or a skill that does not exist."""

        if self.get(DEFAULT_MODE) is None:
            raise ModeValidationError(f"the default mode {DEFAULT_MODE!r} is missing")
        for mode in self.modes():
            unknown = [name for name in mode.tools if name not in tools]
            if unknown:
                raise ModeValidationError(f"mode {mode.name!r} offers unknown tools: {', '.join(unknown)}")
            missing = [name for name in mode.skills if name not in skills]
            if missing:
                raise ModeValidationError(f"mode {mode.name!r} preloads unknown skills: {', '.join(missing)}")


def parse_mode(path: Path, *, source: str) -> AssistantMode:
    """Validate ``path`` (``<name>.md``) and return its mode."""

    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise ModeValidationError(f"{path}: the mode file is not UTF-8 text") from exc
    except OSError as exc:
        raise ModeValidationError(f"{path}: cannot read the mode file: {exc.strerror}") from exc
    frontmatter, body = _split_frontmatter(text, path)
    try:
        data = yaml.safe_load(frontmatter)
    except yaml.YAMLError as exc:
        reason = " ".join(str(exc).split())
        raise ModeValidationError(f"{path}: frontmatter is not valid YAML: {reason}") from exc
    if not isinstance(data, dict):
        raise ModeValidationError(f"{path}: frontmatter must be a YAML mapping")
    unknown = sorted(set(data) - _FIELDS, key=str)
    if unknown:
        raise ModeValidationError(f"{path}: unknown frontmatter keys: {', '.join(map(str, unknown))}")

    name = data.get("name")
    if not isinstance(name, str) or not _NAME.match(name):
        raise ModeValidationError(f"{path}: 'name' must match {MODE_NAME_PATTERN}")
    if name != path.stem:
        raise ModeValidationError(f"{path}: name {name!r} must match its file name {path.stem!r}")
    order = data.get("order")
    if isinstance(order, bool) or not isinstance(order, int):
        raise ModeValidationError(f"{path}: 'order' must be a whole number")
    templates = data.get("templates")
    if templates is not None and templates not in TEMPLATE_KINDS:
        raise ModeValidationError(f"{path}: 'templates' must be one of {', '.join(TEMPLATE_KINDS)}")
    tools = _keys(data, "tools", path)
    if not tools:
        raise ModeValidationError(f"{path}: 'tools' must name at least one tool")
    instructions = body.strip()
    return AssistantMode(
        name=name,
        title=_text(data, "title", MAX_TITLE_LENGTH, path),
        description=_text(data, "description", MAX_DESCRIPTION_LENGTH, path),
        placeholder=_text(data, "placeholder", MAX_PLACEHOLDER_LENGTH, path),
        order=order,
        instructions=instructions,
        tools=tools,
        skills=_keys(data, "skills", path),
        requires=_keys(data, "requires", path),
        templates=templates,
        examples=_examples(data, path),
        source=source,
    )


def _text(data: dict[object, object], key: str, limit: int, path: Path) -> str:
    value = data.get(key)
    text = " ".join(value.split()) if isinstance(value, str) else ""
    if not 1 <= len(text) <= limit:
        raise ModeValidationError(f"{path}: '{key}' must be text of 1-{limit} characters")
    return text


def _keys(data: dict[object, object], key: str, path: Path) -> tuple[str, ...]:
    value = data.get(key) or []
    if not isinstance(value, list) or not all(isinstance(entry, str) and _KEY.match(entry) for entry in value):
        raise ModeValidationError(f"{path}: '{key}' must be a list of lowercase keys")
    if len(set(value)) != len(value):
        raise ModeValidationError(f"{path}: '{key}' names an entry twice")
    return tuple(value)


def _examples(data: dict[object, object], path: Path) -> tuple[ModeExample, ...]:
    value = data.get("examples") or []
    if not isinstance(value, list) or len(value) > MAX_EXAMPLES:
        raise ModeValidationError(f"{path}: 'examples' must be a list of at most {MAX_EXAMPLES} entries")
    if value and data.get("templates") is not None:
        raise ModeValidationError(f"{path}: a mode has 'templates' or 'examples', not both")
    examples: list[ModeExample] = []
    for entry in value:
        if not isinstance(entry, dict) or set(entry) - _EXAMPLE_FIELDS:
            raise ModeValidationError(f"{path}: an example takes {', '.join(sorted(_EXAMPLE_FIELDS))}")
        look = {key: entry.get(key) for key in ("icon", "tone")}
        if not all(name is None or (isinstance(name, str) and _NAME.fullmatch(name)) for name in look.values()):
            raise ModeValidationError(f"{path}: an example's 'icon' and 'tone' must be lowercase keys")
        examples.append(
            ModeExample(
                title=_text(entry, "title", MAX_TITLE_LENGTH, path),
                prompt=_text(entry, "prompt", MAX_EXAMPLE_PROMPT_LENGTH, path),
                **look,
            )
        )
    return tuple(examples)


def _split_frontmatter(text: str, path: Path) -> tuple[str, str]:
    lines = text.lstrip("\ufeff").splitlines(keepends=True)
    if not lines or lines[0].strip() != "---":
        raise ModeValidationError(f"{path}: missing YAML frontmatter (the file must start with a '---' line)")
    for index in range(1, len(lines)):
        if lines[index].strip() == "---":
            return "".join(lines[1:index]), "".join(lines[index + 1 :])
    raise ModeValidationError(f"{path}: frontmatter is not closed by a '---' line")


__all__ = [
    "BUILTIN_MODES_DIR",
    "DEFAULT_MODE",
    "MODE_NAME_PATTERN",
    "TEMPLATE_KINDS",
    "AssistantMode",
    "FilesystemModeSource",
    "ModeExample",
    "ModeRegistry",
    "ModeSource",
    "ModeValidationError",
    "TemplateKind",
    "parse_mode",
]
