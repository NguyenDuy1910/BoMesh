"""Agent Skills: discover, validate, index and bundle skill folders for the sandbox."""

from __future__ import annotations

import logging
import re
import shlex
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from types import MappingProxyType
from typing import Any, Protocol

import yaml

from bomesh.agent.execution import SKILLS_ROOT

_log = logging.getLogger(__name__)

#: The skills shipped with BoMesh.
BUILTIN_SKILLS_DIR = Path(__file__).resolve().parent / "builtin"
SKILL_FILE = "SKILL.md"
MAX_NAME_LENGTH = 64
MAX_DESCRIPTION_LENGTH = 1024

_NAME = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
_EXTENSION = re.compile(r"^\.[a-z0-9][a-z0-9._-]*$")
# Commands whose path arguments are read by the model (progressive disclosure).
_READ_COMMANDS = frozenset({"cat", "head", "less", "more", "bat", "sed"})
_COMMAND_SEPARATORS = frozenset({";", "&&", "||", "|", "&", "(", ")", "\n"})


class SkillValidationError(ValueError):
    """A skill folder or its ``SKILL.md`` frontmatter is malformed."""


@dataclass(frozen=True, slots=True)
class SkillMeta:
    """The validated frontmatter of one skill and where it lives."""

    name: str
    description: str
    source: str
    root: Path
    version: str | None = None
    tags: tuple[str, ...] = ()
    # Optional frontmatter ``metadata``; recognized keys: ``file_extensions``
    # (normalized to a tuple of lower-case ``.ext``) and ``verify`` (a script
    # path relative to the skill root).
    metadata: Mapping[str, Any] = field(default_factory=lambda: MappingProxyType({}))

    def __post_init__(self) -> None:
        if len(self.name) > MAX_NAME_LENGTH or not _NAME.match(self.name):
            raise SkillValidationError(
                f"skill name {self.name!r} must be kebab-case "
                f"([a-z0-9] words joined by '-') and at most {MAX_NAME_LENGTH} characters"
            )
        if not 1 <= len(self.description) <= MAX_DESCRIPTION_LENGTH:
            raise SkillValidationError(
                f"skill description must be 1-{MAX_DESCRIPTION_LENGTH} characters"
            )
        if not self.source:
            raise SkillValidationError("skill source must not be blank")

    @property
    def file_extensions(self) -> tuple[str, ...]:
        value = self.metadata.get("file_extensions", ())
        return tuple(value)

    @property
    def verify(self) -> str | None:
        value = self.metadata.get("verify")
        return value if isinstance(value, str) else None


class Skill:
    """A skill's metadata plus lazily read instructions and files."""

    __slots__ = ("_body", "_files", "meta")

    def __init__(self, meta: SkillMeta) -> None:
        self.meta = meta
        self._body: str | None = None
        self._files: tuple[Path, ...] | None = None

    def body(self) -> str:
        """The markdown instructions after the frontmatter."""

        if self._body is None:
            path = self.meta.root / SKILL_FILE
            _, self._body = _split_frontmatter(_read_text(path), path)
        return self._body

    def files(self) -> tuple[Path, ...]:
        """Every bundled file of the skill, sorted; hidden files and caches excluded."""

        if self._files is None:
            self._files = tuple(_skill_files(self.meta.root))
        return self._files


class SkillSource(Protocol):
    """A provider of skills: built-in folders, an organization store, a user's own."""

    name: str

    def list(self) -> list[SkillMeta]: ...

    def materialize(self, name: str) -> Path:
        """A host directory containing the skill's files."""
        ...


class FilesystemSkillSource:
    """Skills stored as ``<root>/<skill>/SKILL.md`` folders, parsed once per change."""

    def __init__(self, root: Path, *, name: str = "builtin") -> None:
        if not name:
            raise ValueError("skill source name must not be blank")
        self.root = root
        self.name = name
        # skill folder -> (SKILL.md mtime_ns, size, parsed metadata)
        self._cache: dict[Path, tuple[int, int, SkillMeta]] = {}

    def list(self, *, strict: bool = False) -> list[SkillMeta]:
        """Valid skills sorted by name; a malformed one raises when ``strict``, else is skipped."""

        if not self.root.is_dir():
            if strict:
                raise SkillValidationError(f"{self.root}: skill root is not a directory")
            _log.warning("skill_root_missing source=%s root=%s", self.name, self.root)
            return []
        skills: list[SkillMeta] = []
        seen: set[Path] = set()
        for folder in sorted(self.root.iterdir()):
            if folder.name.startswith(".") or folder.name == "__pycache__" or not folder.is_dir():
                continue
            seen.add(folder)
            try:
                skills.append(self._load(folder))
            except SkillValidationError as exc:
                if strict:
                    raise
                _log.warning("skill_skipped source=%s reason=%s", self.name, exc)
        for stale in set(self._cache) - seen:
            del self._cache[stale]
        return skills

    def materialize(self, name: str) -> Path:
        folder = self.root / name
        if not _NAME.match(name) or not (folder / SKILL_FILE).is_file():
            raise KeyError(name)
        return folder

    def _load(self, folder: Path) -> SkillMeta:
        path = folder / SKILL_FILE
        try:
            stat = path.stat()
        except OSError as exc:
            raise SkillValidationError(f"{path}: missing {SKILL_FILE}") from exc
        cached = self._cache.get(folder)
        if cached is not None and cached[:2] == (stat.st_mtime_ns, stat.st_size):
            return cached[2]
        meta = parse_skill(folder, source=self.name)
        self._cache[folder] = (stat.st_mtime_ns, stat.st_size, meta)
        return meta


class SkillRegistry:
    """Skills merged from several sources; an earlier source wins on a name clash.

    Callers pass the user's, the organization's and the built-in sources in
    that order. Results are cached until ``reload()``.
    """

    def __init__(self, sources: Sequence[SkillSource]) -> None:
        self._sources = tuple(sources)
        self._merged: dict[str, tuple[SkillSource, SkillMeta]] | None = None
        self._skills: tuple[SkillMeta, ...] | None = None
        self._bundle: tuple[tuple[str, bytes], ...] | None = None

    def skills(self) -> tuple[SkillMeta, ...]:
        """Every merged skill, sorted by name."""

        if self._skills is None:
            self._skills = tuple(meta for _, meta in sorted(self._merge().values(), key=lambda pair: pair[1].name))
        return self._skills

    def get(self, name: str) -> Skill | None:
        entry = self._merge().get(name)
        if entry is None:
            return None
        source, meta = entry
        try:
            root = source.materialize(name)
        except (KeyError, OSError, SkillValidationError) as exc:
            _log.warning("skill_unavailable source=%s skill=%s reason=%s", source.name, name, exc)
            return None
        return Skill(meta if root == meta.root else _with_root(meta, root))

    def bundle(self) -> tuple[tuple[str, bytes], ...]:
        """``(f"{name}/{relative path}", bytes)`` for every file of every merged skill."""

        if self._bundle is None:
            entries: list[tuple[str, bytes]] = []
            for meta in self.skills():
                skill = self.get(meta.name)
                if skill is None:
                    continue
                root = skill.meta.root
                for path in skill.files():
                    entries.append((f"{meta.name}/{path.relative_to(root).as_posix()}", path.read_bytes()))
            self._bundle = tuple(entries)
        return self._bundle

    def reload(self) -> None:
        """Forget cached results; sources re-read only what changed."""

        self._merged = None
        self._skills = None
        self._bundle = None

    def _merge(self) -> dict[str, tuple[SkillSource, SkillMeta]]:
        if self._merged is None:
            merged: dict[str, tuple[SkillSource, SkillMeta]] = {}
            for source in self._sources:
                try:
                    listed = source.list()
                except (OSError, SkillValidationError) as exc:
                    _log.warning("skill_source_failed source=%s reason=%s", source.name, exc)
                    continue
                for meta in listed:
                    if meta.name in merged:
                        _log.info(
                            "skill_shadowed skill=%s kept=%s dropped=%s",
                            meta.name,
                            merged[meta.name][0].name,
                            source.name,
                        )
                        continue
                    merged[meta.name] = (source, meta)
            self._merged = merged
        return self._merged


def parse_skill(folder: Path, *, source: str) -> SkillMeta:
    """Validate ``<folder>/SKILL.md`` and return its metadata."""

    path = folder / SKILL_FILE
    if not path.is_file():
        raise SkillValidationError(f"{path}: missing {SKILL_FILE}")
    frontmatter, _ = _split_frontmatter(_read_text(path), path)
    try:
        data = yaml.safe_load(frontmatter)
    except yaml.YAMLError as exc:
        reason = " ".join(str(exc).split())
        raise SkillValidationError(f"{path}: frontmatter is not valid YAML: {reason}") from exc
    if not isinstance(data, dict):
        raise SkillValidationError(f"{path}: frontmatter must be a YAML mapping")

    name = data.get("name")
    if not isinstance(name, str) or not name:
        raise SkillValidationError(f"{path}: 'name' is required and must be a string")
    if len(name) > MAX_NAME_LENGTH or not _NAME.match(name):
        raise SkillValidationError(
            f"{path}: name {name!r} must be kebab-case ([a-z0-9] words joined by '-') "
            f"and at most {MAX_NAME_LENGTH} characters"
        )
    if name != folder.name:
        raise SkillValidationError(f"{path}: name {name!r} must match its folder {folder.name!r}")

    description = data.get("description")
    if not isinstance(description, str) or not description.strip():
        raise SkillValidationError(f"{path}: 'description' is required and must be a string")
    description = " ".join(description.split())
    if len(description) > MAX_DESCRIPTION_LENGTH:
        raise SkillValidationError(
            f"{path}: description has {len(description)} characters; "
            f"at most {MAX_DESCRIPTION_LENGTH} are allowed"
        )

    version = data.get("version")
    if version is not None:
        if isinstance(version, bool) or not isinstance(version, (str, int, float)):
            raise SkillValidationError(f"{path}: 'version' must be a string")
        version = str(version)

    tags = data.get("tags", [])
    if tags is None:
        tags = []
    if not isinstance(tags, list) or not all(isinstance(tag, str) and tag for tag in tags):
        raise SkillValidationError(f"{path}: 'tags' must be a list of strings")

    metadata = _metadata(data.get("metadata"), folder, path)
    return SkillMeta(
        name=name,
        description=description,
        source=source,
        root=folder,
        version=version,
        tags=tuple(tags),
        metadata=metadata,
    )


def render_skill_index(
    skills: Sequence[SkillMeta], *, max_tokens: int, root: str = SKILLS_ROOT
) -> str:
    """The model-facing list of skills, cut by whole lines to ``max_tokens``.

    Tokens are estimated as characters / 4. Returns ``""`` when there are no skills.
    """

    if not skills:
        return ""
    lead = (
        "Skills hold tested instructions and scripts for specific kinds of work. "
        "Before such work, read the matching SKILL.md with read_resource and follow it."
    )
    base = root.rstrip("/")
    lines = [f"- {meta.name}: {meta.description} ({base}/{meta.name}/{SKILL_FILE})" for meta in skills]
    budget = max(0, max_tokens) * 4

    def render(kept: int) -> str:
        omitted = len(lines) - kept
        parts = [lead, *lines[:kept]]
        if omitted:
            parts.append(f"({omitted} more skills not listed)")
        return "\n".join(parts)

    kept = len(lines)
    text = render(kept)
    while kept and len(text) > budget:
        kept -= 1
        text = render(kept)
    if kept < len(lines):
        _log.warning(
            "skills_index_truncated listed=%d omitted=%d max_tokens=%d",
            kept,
            len(lines) - kept,
            max_tokens,
        )
    return text


def skill_name_from_path(path: str, *, root: str = SKILLS_ROOT) -> str | None:
    """``/skills/xlsx/SKILL.md`` → ``xlsx``; ``None`` for any other path."""

    parts = [part for part in PurePosixPath(path.strip()).parts if part not in {"", "."}]
    root_parts = [part for part in PurePosixPath(root).parts if part not in {"", "."}]
    if len(parts) != len(root_parts) + 2 or parts[: len(root_parts)] != root_parts:
        return None
    name, file_name = parts[-2], parts[-1]
    if file_name != SKILL_FILE or not _NAME.match(name):
        return None
    return name


def skill_names_in_command(command: str, *, root: str = SKILLS_ROOT) -> tuple[str, ...]:
    """Skills whose ``SKILL.md`` a shell command reads with cat/head/sed -n/less/more/bat."""

    names: list[str] = []
    for argv in _simple_commands(command):
        program = PurePosixPath(argv[0]).name
        if program not in _READ_COMMANDS:
            continue
        if program == "sed" and not any(arg == "-n" or (arg.startswith("-") and not arg.startswith("--") and "n" in arg) for arg in argv[1:]):
            continue
        for argument in argv[1:]:
            name = skill_name_from_path(argument, root=root)
            if name is not None and name not in names:
                names.append(name)
    return tuple(names)


def _simple_commands(command: str) -> Iterator[list[str]]:
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()")
    lexer.whitespace_split = True
    try:
        tokens = list(lexer)
    except ValueError:
        tokens = command.split()
    current: list[str] = []
    for token in tokens:
        if token in _COMMAND_SEPARATORS or set(token) <= set(";&|()"):
            if current:
                yield current
            current = []
            continue
        current.append(token)
    if current:
        yield current


def _metadata(value: object, folder: Path, path: Path) -> Mapping[str, Any]:
    if value is None:
        return MappingProxyType({})
    if not isinstance(value, dict) or not all(isinstance(key, str) for key in value):
        raise SkillValidationError(f"{path}: 'metadata' must be a mapping with string keys")
    metadata: dict[str, Any] = dict(value)
    if "file_extensions" in metadata:
        extensions = metadata["file_extensions"]
        if not isinstance(extensions, list) or not all(isinstance(item, str) for item in extensions):
            raise SkillValidationError(f"{path}: 'metadata.file_extensions' must be a list of strings")
        normalized: list[str] = []
        for item in extensions:
            extension = item.strip().lower()
            if not extension.startswith("."):
                extension = f".{extension}"
            if not _EXTENSION.match(extension):
                raise SkillValidationError(f"{path}: file extension {item!r} is invalid")
            if extension not in normalized:
                normalized.append(extension)
        metadata["file_extensions"] = tuple(normalized)
    if "verify" in metadata:
        verify = metadata["verify"]
        if not isinstance(verify, str) or not verify.strip():
            raise SkillValidationError(f"{path}: 'metadata.verify' must be a script path")
        relative = PurePosixPath(verify.strip())
        if relative.is_absolute() or any(part in {"", ".", ".."} for part in verify.strip().split("/")):
            raise SkillValidationError(
                f"{path}: 'metadata.verify' must be a path inside the skill, like scripts/verify.py"
            )
        if not (folder / relative).is_file():
            raise SkillValidationError(f"{path}: verify script {verify!r} does not exist")
        metadata["verify"] = relative.as_posix()
    return MappingProxyType(metadata)


def _split_frontmatter(text: str, path: Path) -> tuple[str, str]:
    lines = text.lstrip("\ufeff").splitlines(keepends=True)
    if not lines or lines[0].strip() != "---":
        raise SkillValidationError(f"{path}: missing YAML frontmatter (the file must start with a '---' line)")
    for index in range(1, len(lines)):
        if lines[index].strip() == "---":
            return "".join(lines[1:index]), "".join(lines[index + 1 :]).lstrip("\n")
    raise SkillValidationError(f"{path}: frontmatter is not closed by a '---' line")


def _read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise SkillValidationError(f"{path}: {SKILL_FILE} is not UTF-8 text") from exc
    except OSError as exc:
        raise SkillValidationError(f"{path}: cannot read {SKILL_FILE}: {exc.strerror}") from exc


def _skill_files(root: Path) -> Iterator[Path]:
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root).parts
        if any(part.startswith(".") or part == "__pycache__" for part in relative):
            continue
        if path.is_symlink() or not path.is_file():
            continue
        yield path


def _with_root(meta: SkillMeta, root: Path) -> SkillMeta:
    return SkillMeta(
        name=meta.name,
        description=meta.description,
        source=meta.source,
        root=root,
        version=meta.version,
        tags=meta.tags,
        metadata=meta.metadata,
    )


__all__ = [
    "BUILTIN_SKILLS_DIR",
    "MAX_DESCRIPTION_LENGTH",
    "MAX_NAME_LENGTH",
    "SKILL_FILE",
    "FilesystemSkillSource",
    "Skill",
    "SkillMeta",
    "SkillRegistry",
    "SkillSource",
    "SkillValidationError",
    "parse_skill",
    "render_skill_index",
    "skill_name_from_path",
    "skill_names_in_command",
]
