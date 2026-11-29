"""A bulk ingestion profile: ``<profile>/profile.toml`` and where its runtime state lives.

One profile per workspace (``utex`` = HCM-UTE, ``ftu`` = FTU HCMC). The TOML
is committed; the runtime state lives under the corpus root (the data root):
the ledger in ``ingest/state.sqlite`` and reports and logs in ``reports/``.
See ``README.md`` for every key.
"""

from __future__ import annotations

import re
import tomllib
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

PACKAGE_ROOT = Path(__file__).resolve().parent
#: The model-call profile both workspace profiles share (git-ignored).
LLM_PROFILE = PACKAGE_ROOT / ".env.ingestion"
#: What a profile's corpus root reads until the operator sets it.
PLACEHOLDER = "SET-ME"
#: Process settings a profile may set for its own process (``[environment]``):
#: worker capacity only — never resources, models or keys.
ENVIRONMENT_PREFIXES = ("BOMESH_INGESTION_",)
ENVIRONMENT_NAMES = frozenset(
    {"BOMESH_MODEL_CONCURRENCY", "BOMESH_VISION_CONCURRENCY", "BOMESH_EMBEDDING_CONCURRENCY"}
)
MAX_COHORT = 1000  # MAX_SELECTED_ITEMS of an ingestion run


class ProfileError(ValueError):
    """The profile is missing, malformed or not filled in."""


@dataclass(frozen=True, slots=True)
class MappingRule:
    """``folder`` for files matching every condition the rule names."""

    folder: str
    sites: frozenset[str] = frozenset()
    units: bool = False
    kinds: frozenset[str] = frozenset()
    exts: frozenset[str] = frozenset()
    words: re.Pattern[str] | None = None
    path: re.Pattern[str] | None = None
    #: Record sources (``records/<source>.jsonl``); records layout only.
    sources: frozenset[str] = frozenset()
    #: ``file`` (a downloaded file) or ``record`` (a generated record document).
    record: str | None = None
    #: File roles of the record (``fulltext``, ``syllabus``, …).
    roles: frozenset[str] = frozenset()


@dataclass(frozen=True, slots=True)
class FolderMapping:
    """Where each corpus file goes, relative to the profile's collection ("" = its root)."""

    rules: tuple[MappingRule, ...] = ()
    #: Site → its unit folder (``{unit}`` in a rule's folder).
    units: Mapping[str, str] = field(default_factory=dict)
    #: The path part naming the site (0-based, under the corpus root); ``None``: no sites.
    #: A record's own site (``source_metadata.site``) wins over its path.
    site_segment: int | None = None
    site_suffix: str = ""
    #: Faculty name as sources print it (folded: no case, accents or spacing) → its site,
    #: so a record naming its faculty finds the faculty's unit folder.
    faculties: Mapping[str, str] = field(default_factory=dict)
    #: Folder of a file no rule matches; ``None`` leaves it out ("no target folder").
    default: str | None = None


@dataclass(frozen=True, slots=True)
class HoldRule:
    reason: str
    pattern: re.Pattern[str]


@dataclass(frozen=True, slots=True)
class Exclusions:
    """Files held back before upload (likely personal data), with their reason."""

    rules: tuple[HoldRule, ...] = ()
    unless: re.Pattern[str] | None = None
    #: Hold file names holding a student number (8 digits that are not a date).
    student_numbers: bool = False


@dataclass(frozen=True, slots=True)
class Limits:
    """Pre-filter limits; ``None`` = the backend's own (``UploadConfig``, the parser's page cap)."""

    max_upload_bytes: int | None = None
    max_processing_bytes: int | None = None
    max_pdf_pages: int | None = None


@dataclass(frozen=True, slots=True)
class Processing:
    cohort_size: int = MAX_COHORT
    max_in_flight: int = 300
    import_concurrency: int = 4
    read_images: bool = False
    min_free_gib: float = 20.0
    poll_seconds: float = 5.0


#: File roles imported as documents (``catalogue`` files are the source's own listing).
IMPORTED_ROLES = frozenset({"fulltext", "summary", "abstract", "syllabus", "attachment"})
#: Crawler kinds whose source faculty is the document's issuer: what a unit issues.
ISSUER_KINDS = frozenset(
    {"quy_che_van_ban", "ke_hoach_thong_bao", "bieu_mau", "chuong_trinh_dao_tao", "de_cuong"}
)
#: Crawler kinds whose source program/faculty is the audience the document applies to.
#: Research outputs (theses, articles, projects) name their authors' unit, not an audience.
APPLICABILITY_KINDS = frozenset(
    {"quy_che_van_ban", "ke_hoach_thong_bao", "bieu_mau", "chuong_trinh_dao_tao", "de_cuong", "de_thi"}
)
#: Source category kinds → the concept schemes they are matched against.
MATCH_SCHEMES: Mapping[str, tuple[str, ...]] = {
    "subject": ("domain",),
    "course": ("domain",),
    "keyword": ("domain",),
    "organization": ("org-unit",),
    "program": ("program",),
    "document_type": ("document-type",),
}
#: Unresolved source category kinds → the scheme a concept proposal is made in.
PROPOSAL_SCHEMES: Mapping[str, str] = {"subject": "domain", "course": "domain", "program": "program"}


@dataclass(frozen=True, slots=True)
class ImportSettings:
    """``[import]``: how the records of ``<root>/records/`` become documents (records layout)."""

    #: Record sources imported, in this order: a file several records share takes the
    #: metadata of the first source's record. Empty: every ``records/*.jsonl``, by name.
    sources: tuple[str, ...] = ()
    roles: frozenset[str] = IMPORTED_ROLES
    #: Metadata-only records become one generated Markdown document each.
    record_documents: bool = True
    issuer_kinds: frozenset[str] = ISSUER_KINDS
    applicability_kinds: frozenset[str] = APPLICABILITY_KINDS
    #: An unresolved subject/program/course category is proposed from this many imported records.
    proposal_min_records: int = 5
    match_schemes: Mapping[str, tuple[str, ...]] = field(default_factory=lambda: dict(MATCH_SCHEMES))
    proposal_schemes: Mapping[str, str] = field(default_factory=lambda: dict(PROPOSAL_SCHEMES))


@dataclass(frozen=True, slots=True)
class Profile:
    name: str
    directory: Path
    workspace: str
    member: str
    collection: str
    corpus_root: Path | None
    #: ``records``: the records of ``<root>/records/`` (crawl output); ``tree``: every file.
    layout: str
    include: tuple[str, ...]
    display_name_strip: re.Pattern[str] | None
    mapping: FolderMapping
    exclusions: Exclusions
    limits: Limits
    processing: Processing
    environment: Mapping[str, str]
    imports: ImportSettings = field(default_factory=ImportSettings)
    #: The parsed ``profile.toml``, for sections other modules own (``[crawl]``).
    raw: Mapping[str, Any] = field(default_factory=dict)

    @property
    def ledger_path(self) -> Path:
        return self.require_corpus() / "ingest" / "state.sqlite"

    @property
    def reports(self) -> Path:
        """``<root>/reports``; the profile folder's while the root is not set."""
        return (self.corpus_root or self.directory) / "reports"

    @property
    def generated(self) -> Path:
        """Where the generated Markdown of metadata-only records is written."""
        return self.require_corpus() / "ingest" / "generated"

    def require_corpus(self) -> Path:
        """The corpus root, or :class:`ProfileError` while it is the placeholder."""
        if self.corpus_root is None:
            raise ProfileError(
                f"profile {self.name!r}: [corpus] root is not set — edit "
                f"{self.directory / 'profile.toml'} and replace {PLACEHOLDER!r} with the corpus folder"
            )
        return self.corpus_root

    def target_folders(self) -> tuple[str, ...]:
        """Every folder the mapping can name (``{unit}`` expanded; ``{dir}`` rules skipped)."""
        folders: set[str] = set()
        if self.mapping.default is not None:
            folders.add(self.mapping.default)
        for rule in self.mapping.rules:
            if "{dir}" in rule.folder:
                continue
            if "{unit}" in rule.folder:
                units = (
                    {self.mapping.units[site] for site in rule.sites if site in self.mapping.units}
                    if rule.sites
                    else set(self.mapping.units.values())
                )
                folders.update(rule.folder.replace("{unit}", unit) for unit in units)
            else:
                folders.add(rule.folder)
        return tuple(sorted(folders))


def profile_directory(name: str) -> Path:
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", name):
        raise ProfileError(f"profile name {name!r}: lower-case letters, digits, - and _ only")
    directory = PACKAGE_ROOT / name
    if not (directory / "profile.toml").is_file():
        known = sorted(path.parent.name for path in PACKAGE_ROOT.glob("*/profile.toml"))
        raise ProfileError(f"no profile {name!r} (known: {', '.join(known) or 'none'})")
    return directory


def load_profile(name: str) -> Profile:
    directory = profile_directory(name)
    try:
        data = tomllib.loads((directory / "profile.toml").read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as error:
        raise ProfileError(f"{directory / 'profile.toml'}: {error}") from None
    return parse_profile(name, directory, data)


def parse_profile(name: str, directory: Path, data: Mapping[str, Any]) -> Profile:
    """The profile in ``data`` (the parsed TOML); :class:`ProfileError` names what is wrong."""
    workspace = _table(data, "workspace")
    corpus = _table(data, "corpus")
    root_text = _text(corpus, "root", "corpus")
    corpus_root = None if PLACEHOLDER in root_text else Path(root_text).expanduser()
    if "manifest" in corpus:
        raise ProfileError("[corpus] manifest is gone: crawl output is read from records/ (layout = \"records\")")
    layout = str(corpus.get("layout", "tree"))
    if layout not in ("records", "tree"):
        raise ProfileError("[corpus] layout is records or tree")
    strip = corpus.get("display_name_strip")
    processing = _processing(data.get("processing", {}))
    return Profile(
        name=name,
        directory=directory,
        workspace=_text(workspace, "code", "workspace"),
        member=_text(workspace, "member", "workspace"),
        collection=_text(workspace, "collection", "workspace"),
        corpus_root=corpus_root,
        layout=layout,
        include=tuple(_prefix(value) for value in corpus.get("include", ())),
        display_name_strip=_regex(strip, "corpus.display_name_strip") if strip else None,
        mapping=_mapping(data.get("mapping", {})),
        exclusions=_exclusions(data.get("exclude", {})),
        limits=Limits(**{key: int(value) for key, value in data.get("limits", {}).items()}),
        processing=processing,
        environment=_environment(data.get("environment", {})),
        imports=_imports(data.get("import", {})),
        raw=data,
    )


def fold_name(text: str) -> str:
    """A name without case, accents, punctuation or spacing differences
    (``Khoa Điện – Điện tử`` = ``khoa dien dien tu``)."""
    decomposed = unicodedata.normalize("NFKD", (text or "").replace("đ", "d").replace("Đ", "D"))
    plain = "".join(c for c in decomposed if not unicodedata.combining(c)).casefold()
    return " ".join(re.sub(r"[^0-9a-z]+", " ", plain).split())


def _table(data: Mapping[str, Any], name: str) -> Mapping[str, Any]:
    value = data.get(name)
    if not isinstance(value, Mapping):
        raise ProfileError(f"[{name}] is required")
    return value


def _text(table: Mapping[str, Any], key: str, section: str) -> str:
    value = table.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ProfileError(f"[{section}] {key} is required")
    return value.strip()


def _prefix(value: str) -> str:
    return str(value).strip("/") + "/"


def _regex(value: Any, where: str) -> re.Pattern[str]:
    try:
        return re.compile(str(value))
    except re.error as error:
        raise ProfileError(f"{where}: {error}") from None


def _strings(value: Any) -> frozenset[str]:
    if isinstance(value, str):
        return frozenset({value})
    return frozenset(str(item) for item in value or ())


def _mapping(data: Mapping[str, Any]) -> FolderMapping:
    rules = []
    for number, rule in enumerate(data.get("rules", ()), start=1):
        if "folder" not in rule:
            raise ProfileError(f"mapping rule {number} has no folder")
        units = bool(rule.get("units", False))
        if "{unit}" in rule["folder"] and not units and not rule.get("sites"):
            raise ProfileError(f"mapping rule {number}: {{unit}} needs units = true or sites")
        rules.append(
            MappingRule(
                folder=str(rule["folder"]).strip("/"),
                sites=_strings(rule.get("sites")),
                units=units,
                kinds=_strings(rule.get("kinds")),
                exts=frozenset(ext.lower() for ext in _strings(rule.get("exts"))),
                words=_regex(rule["words"], f"mapping rule {number} words") if "words" in rule else None,
                path=_regex(rule["path"], f"mapping rule {number} path") if "path" in rule else None,
                sources=_strings(rule.get("sources")),
                record=_record_condition(rule.get("record"), number),
                roles=_strings(rule.get("roles")),
            )
        )
    units_map = dict(data.get("units", {}))
    # A unit folder's own name, and each name [mapping.faculties] lists, finds its site.
    faculties = {fold_name(folder): site for site, folder in units_map.items()}
    for site, names in data.get("faculties", {}).items():
        if site not in units_map:
            raise ProfileError(f"[mapping.faculties] {site}: not a site of [mapping.units]")
        for faculty in _strings(names):
            faculties[fold_name(faculty)] = site
    default = data.get("default")
    return FolderMapping(
        rules=tuple(rules),
        units=units_map,
        site_segment=data.get("site_segment"),
        site_suffix=str(data.get("site_suffix", "")),
        faculties=faculties,
        default=str(default).strip("/") if default is not None else None,
    )


def _record_condition(value: Any, number: int) -> str | None:
    if value is None:
        return None
    if value not in ("file", "record"):
        raise ProfileError(f"mapping rule {number}: record is file or record")
    return str(value)


def _imports(data: Mapping[str, Any]) -> ImportSettings:
    known = {
        "sources", "roles", "record_documents", "issuer_kinds", "applicability_kinds",
        "proposal_min_records", "match_schemes", "proposal_schemes",
    }
    unknown = set(data) - known
    if unknown:
        raise ProfileError(f"[import]: unknown keys {', '.join(sorted(unknown))}")
    defaults = ImportSettings()
    minimum = int(data.get("proposal_min_records", defaults.proposal_min_records))
    if minimum < 1:
        raise ProfileError("[import] proposal_min_records must be positive")
    return ImportSettings(
        sources=tuple(str(source) for source in data.get("sources", ())),
        roles=_strings(data["roles"]) if "roles" in data else defaults.roles,
        record_documents=bool(data.get("record_documents", defaults.record_documents)),
        issuer_kinds=_strings(data["issuer_kinds"]) if "issuer_kinds" in data else defaults.issuer_kinds,
        applicability_kinds=(
            _strings(data["applicability_kinds"]) if "applicability_kinds" in data else defaults.applicability_kinds
        ),
        proposal_min_records=minimum,
        match_schemes={
            **defaults.match_schemes,
            **{kind: tuple(_strings(codes)) for kind, codes in data.get("match_schemes", {}).items()},
        },
        proposal_schemes={**defaults.proposal_schemes, **dict(data.get("proposal_schemes", {}))},
    )


def _exclusions(data: Mapping[str, Any]) -> Exclusions:
    return Exclusions(
        rules=tuple(
            HoldRule(str(rule["reason"]), _regex(rule["pattern"], f"exclude rule {rule['reason']}"))
            for rule in data.get("rules", ())
        ),
        unless=_regex(data["unless"], "exclude.unless") if data.get("unless") else None,
        student_numbers=bool(data.get("student_numbers", False)),
    )


def _processing(data: Mapping[str, Any]) -> Processing:
    try:
        processing = Processing(**data)
    except TypeError as error:
        raise ProfileError(f"[processing]: {error}") from None
    if not 1 <= processing.cohort_size <= MAX_COHORT:
        raise ProfileError(f"processing.cohort_size must be between 1 and {MAX_COHORT}")
    if processing.max_in_flight < 1 or processing.import_concurrency < 1:
        raise ProfileError("processing.max_in_flight and import_concurrency must be positive")
    return processing


def _environment(data: Mapping[str, Any]) -> dict[str, str]:
    environment = {}
    for name, value in data.items():
        if not (name.startswith(ENVIRONMENT_PREFIXES) or name in ENVIRONMENT_NAMES):
            raise ProfileError(
                f"[environment] {name}: only worker capacity settings "
                "(BOMESH_INGESTION_*, BOMESH_*_CONCURRENCY) belong in a profile"
            )
        if name in {"BOMESH_INGESTION_RUN_LANE", "BOMESH_INGESTION_LOCK_DATABASE_URL"}:
            raise ProfileError(f"[environment] {name} is set by the script, not the profile")
        environment[name] = str(value)
    return environment


def known_profiles() -> Sequence[str]:
    return sorted(path.parent.name for path in PACKAGE_ROOT.glob("*/profile.toml"))


__all__ = [
    "APPLICABILITY_KINDS",
    "IMPORTED_ROLES",
    "ISSUER_KINDS",
    "LLM_PROFILE",
    "MAX_COHORT",
    "PLACEHOLDER",
    "Exclusions",
    "FolderMapping",
    "HoldRule",
    "ImportSettings",
    "Limits",
    "MappingRule",
    "Processing",
    "Profile",
    "ProfileError",
    "fold_name",
    "known_profiles",
    "load_profile",
    "parse_profile",
]
