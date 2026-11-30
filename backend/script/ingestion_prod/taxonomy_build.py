"""``<profile> taxonomy [--apply]``: the workspace's classification fixtures rebuilt from its
curriculum catalogue (``item_model.md`` §4.13).

Reads ``<root>/records/libopac.jsonl`` and ``<root>/categories/libopac.jsonl`` (the library
guidebook: faculties → programs with MOET code and start year → courses with reading lists and
syllabus facts), ``<root>/records/aao.jsonl`` when present (curriculum course names, credits and
descriptions), and the workspace's fixtures (``seed_fixtures/<fixtures>/{domain,org-unit,program,
course}.csv``). It writes reviewed fixture CSVs and ``reports/taxonomy-<ts>.md`` (every decision
with its evidence) plus ``reports/taxonomy-<ts>/`` (the CSVs it would write); ``--apply`` writes
them into the fixture directory with ``taxonomy-build-report.csv`` (one row per change). ``init``
then publishes the changed schemes.

Steps, deterministic first:

* org-unit — each guidebook faculty matched by folded label; the rest adjudicated by the model
  among the existing units (a match gains the guidebook name as altVi), else added.
* program — reconciled by MOET code (``p-<code>``): guidebook names become altVi, the start year a
  scope-note sentence; missing programs (master's, doctoral) are added with their faculty and the
  domain concept their specialised courses share.
* course (authority, flat) — one concept per course code: ``notation`` the lowercased code,
  ``prefVi`` the name, ``altVi`` its variants, ``altEn`` the syllabus English name, ``definition``
  the first sentence of the syllabus description (else a factual template), mappings
  ``program:<p>:broad``, ``domain:<d>:close`` and ``ddc:<class>:related`` (the dominant Dewey
  class of its textbooks).
* domain — each course's concept: an exact label match decides; else label containment, Dewey
  statistics, the course-code prefix and the program's domain score candidates, and a clear
  winner decides; the rest go to the model in batches (structured JSON; only existing concepts or
  explicitly proposed ones). Proposed concepts are consolidated once by the model and kept when ≥ 3
  courses back them under a level-1/2 parent with a definition and no label clash; a new top concept
  (a broad field no top covers) only with level-2 children, ≥ 5 courses and fewer than 20 tops.
  Course names that name a discipline become an altLabel of its concept when they pass the gates (no
  clash, no digits, no course-title words) and the model confirms they are a synonym of the whole
  concept. Every concept gets ``ddc:<class>:close`` mappings for the Dewey classes its courses'
  reading lists dominate (≥ 60 % share, ≥ 2 courses; the narrowest exception wins), each confirmed
  by the model as a closeMatch.
* validation — notations, labels disjoint within a concept (I2), depth (I6), definitions (I7),
  cycles (I3), mapping targets; warnings W1 (shared labels) and W3 (top count) are reported.

Model answers are cached in ``<root>/state/taxonomy-llm.jsonl`` — per batch and per course line, so
a re-run asks only for courses whose evidence changed.
"""

from __future__ import annotations

import asyncio
import csv
import hashlib
import json
import logging
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx

from bomesh.services.taxonomy.normalize import normalize_label
from script.ingestion_prod.console import Console, table
from script.ingestion_prod.crawl.store import iter_jsonl
from script.ingestion_prod.crawl.text import slugify
from script.ingestion_prod.profile import Profile, fold_name
from script.llm_profile import LlmProfile

log = logging.getLogger(__name__)

#: The model the profile names for its text calls (never switched).
MODEL_VARIABLE = "BOMESH_CONTEXTUALIZATION_MODEL"
SCHEMES = ("domain", "org-unit", "program", "course")
CODE = re.compile(r"^[a-z][a-z0-9-]{0,62}$")
COURSE_CODE = re.compile(r"^[A-Z]{2,6}\d{4,8}[A-Z]?$")
DDC = re.compile(r"\d{3}(?:\.\d+)?")
#: Letters only Vietnamese uses: a description without them (an English syllabus) is never a definition.
VIETNAMESE = re.compile(r"[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]", re.IGNORECASE)
#: Dewey class lengths compared: 621, 621.3, 621.31.
DDC_LEVELS = (3, 5, 6)
DDC_SHARE = 0.6
DDC_MIN_COURSES = 2
DDC_MIN_WEIGHT = 4
DDC_PER_CONCEPT = 8
TEXTBOOK_WEIGHT, REFERENCE_WEIGHT = 2, 1
MAX_DEPTH = 3
TOPS = (8, 20)
MAX_LABEL = 255
#: A proposed concept is kept when this many courses back it.
NEW_CONCEPT_MIN_COURSES = 3
#: A new top concept (with level-2 children: the domain scheme never labels a top concept) needs this many.
NEW_TOP_MIN_COURSES = 5
BATCH = 25
CONCURRENCY = 4
DEFINITION_MAX = 400
#: Course-title words: a name starting with one never becomes a discipline label.
TITLE_WORDS = (
    "nhap mon", "do an", "thuc tap", "khoa luan", "luan van", "luan an", "chuyen de", "thi nghiem",
    "thuc hanh", "tieu luan", "seminar", "de an", "bao cao", "kien tap", "thuc te", "tot nghiep",
    "co so", "ung dung", "phan tich", "thiet ke", "ky nang", "tieng anh", "anh van", "nguyen ly",
    "chuyen nganh", "mot so", "cac van de", "van de", "chuyen sau", "nang cao", "dai cuong",
)
LEVELS = {"7": "đại học", "8": "thạc sĩ", "9": "tiến sĩ"}
LEVEL_PREFIX = {"8": "Thạc sĩ", "9": "Tiến sĩ"}


# =========================================================================== fixtures


@dataclass
class Fixture:
    """One ``{scheme}.csv``: its columns (kept in order) and rows by notation."""

    scheme: str
    path: Path
    columns: list[str]
    rows: dict[str, dict[str, str]]
    before: int = 0

    @classmethod
    def load(cls, scheme: str, path: Path, columns: Sequence[str]) -> Fixture:
        if not path.exists():
            return cls(scheme, path, list(columns), {})
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            rows = {row["notation"]: {k: (v or "").strip() for k, v in row.items()} for row in reader}
            header = list(reader.fieldnames or columns)
        return cls(scheme, path, header, rows, before=len(rows))

    def write(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=self.columns, lineterminator="\n")
            writer.writeheader()
            for row in self.rows.values():
                writer.writerow({column: row.get(column, "") for column in self.columns})


def split(value: str) -> list[str]:
    return [part.strip() for part in (value or "").split("|") if part.strip()]


def join(values: Iterable[str]) -> str:
    return "|".join(dict.fromkeys(value for value in values if value))


CONCEPT_COLUMNS = ["notation", "broader", "prefVi", "prefEn", "altVi", "altEn", "hidden", "definition", "scopeNote",
                   "examples", "color", "icon", "matchPatterns", "timeSensitive", "mappings", "related"]


def labels_of(row: Mapping[str, str]) -> list[tuple[str, str]]:
    """(language, text) of a fixture row's labels (pref, alt, hidden)."""
    found = [("vi", row.get("prefVi", "")), ("en", row.get("prefEn", ""))]
    found += [("vi", text) for text in split(row.get("altVi", ""))]
    found += [("en", text) for text in split(row.get("altEn", ""))]
    found += [("vi", text) for text in split(row.get("hidden", ""))]
    return [(language, text) for language, text in found if text]


def mappings_of(row: Mapping[str, str], system: str) -> list[tuple[str, str]]:
    """(target, match) of ``system`` mappings in ``mappings`` and the program fixture's
    ``faculty``/``domainMatch`` cells."""
    found = []
    cells = split(row.get("mappings", "")) + split(row.get("faculty", "")) + split(row.get("domainMatch", ""))
    for cell in cells:
        parts = cell.split(":")
        if parts[0] == system and len(parts) >= 2:
            found.append((parts[1], parts[2] if len(parts) > 2 else ""))
    return found


def label_case(name: str) -> str:
    """A course name as an altLabel: lowercase except acronyms (``Học máy`` → ``học máy``)."""
    return " ".join(word if word.isupper() and len(word) > 1 else word.lower() for word in name.split())


def first_sentence(text: str) -> str:
    """Up to the first sentence end followed by a capital; never after an abbreviation such as
    ``TP.`` or ``ThS.``."""
    text = " ".join((text or "").split())
    sentence = text
    for match in re.finditer(r"(?<=[.!?])\s+(?=[A-ZÀ-ỸĐ\"“(])", text):
        word = text[: match.start() - 1].rsplit(" ", 1)[-1]
        if 2 <= len(word) <= 4 and word[0].isupper() and not word[1:].islower():
            continue
        sentence = text[: match.start()]
        break
    return sentence if sentence.endswith((".", "!", "?")) else f"{sentence}."


def moet_base(code: str) -> str:
    """The national program code of a catalogue code; ``7310403V``/``7510201TA`` are admission
    variants of ``7310403``/``7510201``. "" when there is none."""
    found = re.fullmatch(r"([789]\d{6})[A-Z]{0,3}", (code or "").strip())
    return found.group(1) if found else ""


def ddc_number(value: str) -> str:
    """The Dewey number of a catalogue cell ("005.133 K39" → "005.133")."""
    match = DDC.search(value or "")
    return match.group(0) if match else ""


def ddc_class(number: str, length: int) -> str:
    if len(number) < length:
        return ""
    return number[:length].rstrip(".")


# =========================================================================== source data


@dataclass
class Membership:
    program_id: str
    program: str
    moet: str
    start_year: str
    faculty_id: str
    faculty: str


@dataclass
class Course:
    code: str
    names: Counter[str] = field(default_factory=Counter)
    names_en: Counter[str] = field(default_factory=Counter)
    descriptions: list[str] = field(default_factory=list)
    credits: Counter[int] = field(default_factory=Counter)
    memberships: list[Membership] = field(default_factory=list)
    #: (Dewey number, weight, title)
    reading: list[tuple[str, int, str]] = field(default_factory=list)
    sources: set[str] = field(default_factory=set)

    @property
    def notation(self) -> str:
        return self.code.lower()

    @property
    def name(self) -> str:
        return self.names.most_common(1)[0][0] if self.names else self.code

    @property
    def name_en(self) -> str:
        return self.names_en.most_common(1)[0][0] if self.names_en else ""

    @property
    def moets(self) -> list[str]:
        return list(dict.fromkeys(m.moet for m in self.memberships if m.moet))

    def classes(self, length: int, *, textbooks_only: bool = False) -> Counter[str]:
        counts: Counter[str] = Counter()
        for number, weight, _title in self.reading:
            if textbooks_only and weight != TEXTBOOK_WEIGHT:
                continue
            if klass := ddc_class(number, length):
                counts[klass] += weight
        return counts

    def dominant_ddc(self) -> str:
        for textbooks_only in (True, False):
            for length in (5, 3):
                counts = self.classes(length, textbooks_only=textbooks_only)
                if counts:
                    return min(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0]
        return ""


@dataclass
class Guidebook:
    faculties: dict[str, str] = field(default_factory=dict)
    #: program id → {name, moet, start_year, faculty_id}
    programs: dict[str, dict[str, str]] = field(default_factory=dict)
    courses: dict[str, Course] = field(default_factory=dict)
    #: (record id, reason)
    skipped: list[tuple[str, str]] = field(default_factory=list)
    syllabus: Counter[str] = field(default_factory=Counter)


def load_guidebook(root: Path) -> Guidebook:
    book = Guidebook()
    for category in iter_jsonl(root / "categories" / "libopac.jsonl"):
        local = category["id"].partition(":")[2]
        kind, _, number = local.partition("/")
        if kind == "faculty":
            book.faculties[number] = category.get("name", "")
        elif kind == "program":
            book.programs[number] = {
                "name": category.get("name", ""),
                "moet": str(category.get("notation") or "").strip(),
                "start_year": str(category.get("start_year") or "").strip(),
                "faculty_id": str(category.get("parent") or "").rpartition("/")[2],
            }
    for record in iter_jsonl(root / "records" / "libopac.jsonl"):
        local = record["id"].partition(":")[2]
        if not local.startswith("course/"):
            continue
        normalized = record.get("normalized") or {}
        course_meta = normalized.get("course") or {}
        # "MATH 133101", "TVMU331563.", a soft hyphen inside: the code as printed, cleaned.
        code = re.sub(r"[\s.\u00ad]", "", str(course_meta.get("code") or "")).upper()
        if not COURSE_CODE.fullmatch(code):
            book.skipped.append((record["id"], f"no course code ({code or 'empty'})"))
            continue
        course = book.courses.setdefault(code, Course(code))
        course.sources.add("libopac")
        if name := str(course_meta.get("name") or "").strip():
            course.names[name] += 2
        for membership in (record.get("source_metadata") or {}).get("tree") or []:
            if tree_name := str(membership.get("tree_name") or "").strip():
                course.names[tree_name] += 1
            entry = Membership(
                str(membership.get("program_id", "")), str(membership.get("program", "")),
                moet_base(str(membership.get("moet_code", ""))), str(membership.get("start_year", "")),
                str(membership.get("faculty_id", "")), str(membership.get("faculty", "")),
            )
            if all(m.program_id != entry.program_id for m in course.memberships):
                course.memberships.append(entry)
        if name_en := str(course_meta.get("name_en") or "").strip():
            course.names_en[name_en] += 1
        if isinstance(course_meta.get("credits"), int):
            course.credits[course_meta["credits"]] += 1
        if abstract := str(normalized.get("abstract") or "").strip():
            course.descriptions.append(abstract)
        book.syllabus[str(normalized.get("syllabus_parse") or "none")] += 1
        for item in normalized.get("reading_list") or []:
            if number := ddc_number(str(item.get("ddc") or "")):
                weight = TEXTBOOK_WEIGHT if item.get("type") == "textbook" else REFERENCE_WEIGHT
                course.reading.append((number, weight, str(item.get("title") or "")))
    return book


def merge_aao(root: Path, book: Guidebook) -> int:
    """Names, credits and descriptions of the curriculum course cards for the guidebook's codes."""
    path = root / "records" / "aao.jsonl"
    merged = 0
    for record in iter_jsonl(path) if path.exists() else ():
        if not record["id"].startswith("aao:course/"):
            continue
        normalized = record.get("normalized") or {}
        code = str((normalized.get("course") or {}).get("code") or "").strip().upper()
        course = book.courses.get(code)
        if course is None:
            continue
        merged += 1
        course.sources.add("aao")
        for occurrence in (record.get("source_metadata") or {}).get("occurrences") or []:
            for name in occurrence.get("names") or []:
                if name := str(name).strip():
                    course.names[name] += 1
        credits = (normalized.get("course") or {}).get("credits")
        if isinstance(credits, int):
            course.credits[credits] += 1
        if abstract := str(normalized.get("abstract") or "").strip():
            course.descriptions.append(abstract)
    return merged


# =========================================================================== model


class Model:
    """The profile's model through its OpenAI-compatible endpoint; answers cached by prompt."""

    def __init__(self, llm: LlmProfile, cache: Path) -> None:
        self.model = llm.environment.get(MODEL_VARIABLE, "")
        self.endpoint = llm.endpoint.rstrip("/")
        self._api_key = llm.environment.get("OPENROUTER_API_KEY", "")
        self.cache_path = cache
        self.cache: dict[str, Any] = {}
        if cache.exists():
            for line in cache.read_text(encoding="utf-8").splitlines():
                try:
                    entry = json.loads(line)
                except ValueError:
                    continue
                self.cache[entry["key"]] = entry["answer"]
        self.calls = 0
        self.cached = 0
        self._semaphore = asyncio.Semaphore(CONCURRENCY)

    @property
    def available(self) -> bool:
        return bool(self.model and self._api_key)

    def _key(self, *parts: str) -> str:
        return hashlib.sha256("\x00".join((self.model, *parts)).encode()).hexdigest()

    def _store(self, key: str, answer: Any) -> None:
        self.cache[key] = answer
        self.cache_path.parent.mkdir(parents=True, exist_ok=True)
        with self.cache_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps({"key": key, "answer": answer}, ensure_ascii=False) + "\n")

    def recall(self, system: str, item: str) -> Any:
        """The cached answer for one item of a batched prompt (None when not asked yet)."""
        return self.cache.get(self._key("item", system, item))

    def remember(self, system: str, item: str, answer: Any) -> None:
        key = self._key("item", system, item)
        if self.cache.get(key) != answer:
            self._store(key, answer)

    async def ask(self, client: httpx.AsyncClient, system: str, user: str) -> dict[str, Any]:
        key = self._key(system, user)
        if key in self.cache:
            self.cached += 1
            return self.cache[key]
        async with self._semaphore:
            answer = await self._call(client, system, user)
        self.calls += 1
        self._store(key, answer)
        return answer

    async def _call(self, client: httpx.AsyncClient, system: str, user: str) -> dict[str, Any]:
        body: dict[str, Any] = {
            "model": self.model,
            "temperature": 0,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "response_format": {"type": "json_object"},
        }
        error: Exception | None = None
        for attempt in range(4):
            try:
                response = await client.post(
                    f"{self.endpoint}/chat/completions", json=body,
                    headers={"Authorization": f"Bearer {self._api_key}"}, timeout=600,
                )
                if response.status_code == 400 and "response_format" in body:
                    body.pop("response_format")
                    continue
                response.raise_for_status()
                content = response.json()["choices"][0]["message"]["content"] or ""
                return parse_json(content)
            except (httpx.HTTPError, KeyError, IndexError, ValueError) as caught:
                error = caught
                log.warning("model call failed (attempt %d): %s", attempt + 1, type(caught).__name__)
                await asyncio.sleep(2 ** attempt * 3)
        raise RuntimeError(f"model call failed: {type(error).__name__}")


def parse_json(content: str) -> dict[str, Any]:
    text = content.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    start, end = text.find("{"), text.rfind("}")
    value = json.loads(text[start : end + 1])
    if not isinstance(value, dict):
        raise ValueError("not an object")  # noqa: TRY004 - a model answer, parsed like any JSON value
    return value


# =========================================================================== the build


@dataclass
class Change:
    target: str
    action: str
    value: str
    before: str = ""
    reason: str = ""
    evidence: str = ""


@dataclass
class Decision:
    code: str
    concept: str = ""
    method: str = ""
    evidence: str = ""
    reason: str = ""
    discipline_name: bool = False
    proposal: dict[str, str] | None = None


class Domain:
    """The domain fixture's hierarchy and labels."""

    def __init__(self, fixture: Fixture) -> None:
        self.fixture = fixture
        self.refresh()

    def refresh(self) -> None:
        rows = self.fixture.rows
        self.parents = {notation: [p for p in split(row.get("broader", "")) if p in rows] for notation, row in rows.items()}
        self.children: dict[str, list[str]] = defaultdict(list)
        for notation, parents in self.parents.items():
            for parent in parents:
                self.children[parent].append(notation)
        self.labels: dict[str, set[str]] = defaultdict(set)
        for notation, row in rows.items():
            for _language, text in labels_of(row):
                self.labels[normalize_label(text)].add(notation)

    def depth(self, notation: str, seen: frozenset[str] = frozenset()) -> int:
        parents = [p for p in self.parents.get(notation, []) if p not in seen]
        return 1 + max((self.depth(p, seen | {notation}) for p in parents), default=0)

    def ancestors(self, notation: str) -> set[str]:
        found: set[str] = set()
        stack = list(self.parents.get(notation, []))
        while stack:
            parent = stack.pop()
            if parent not in found:
                found.add(parent)
                stack.extend(self.parents.get(parent, []))
        return found

    def top(self, notation: str) -> str:
        tops = [n for n in (*self.ancestors(notation), notation) if not self.parents.get(n)]
        return min(tops) if tops else notation

    def path(self, notation: str) -> str:
        names = []
        current = notation
        seen = set()
        while current and current not in seen:
            seen.add(current)
            names.append(self.fixture.rows[current]["prefVi"])
            current = (self.parents.get(current) or [""])[0]
        return " › ".join(reversed(names))

    @property
    def tops(self) -> list[str]:
        return [n for n in self.fixture.rows if not self.parents.get(n)]


class Build:
    def __init__(self, profile: Profile, fixtures: Path, console: Console) -> None:
        self.profile = profile
        self.console = console
        self.fixture_dir = fixtures
        self.fixtures = {
            "domain": Fixture.load("domain", fixtures / "domain.csv", CONCEPT_COLUMNS),
            "org-unit": Fixture.load("org-unit", fixtures / "org-unit.csv", CONCEPT_COLUMNS),
            "program": Fixture.load("program", fixtures / "program.csv", [*CONCEPT_COLUMNS, "faculty", "domainMatch"]),
            "course": Fixture.load("course", fixtures / "course.csv", CONCEPT_COLUMNS),
        }
        self.domain = Domain(self.fixtures["domain"])
        self.changes: list[Change] = []
        self.decisions: dict[str, Decision] = {}
        self.notes: dict[str, list[str]] = defaultdict(list)
        self.human: list[str] = []
        self.unmapped: list[tuple[str, str, str]] = []
        self.faculty_units: dict[str, str] = {}
        self.new_concepts: list[dict[str, Any]] = []
        self.alt_added: list[tuple[str, str, str]] = []
        self.ddc_mappings: dict[str, list[tuple[str, float, int]]] = {}

    # ------------------------------------------------------------------ change log
    def change(self, scheme: str, notation: str, action: str, value: str, *, before: str = "",
               reason: str = "", evidence: str = "") -> None:
        self.changes.append(Change(f"{scheme}:{notation}", action, value, before, reason, evidence))

    def set_cell(self, scheme: str, notation: str, column: str, value: str, *, reason: str, evidence: str = "") -> None:
        row = self.fixtures[scheme].rows[notation]
        before = row.get(column, "")
        if before != value:
            row[column] = value
            self.change(scheme, notation, column, value, before=before, reason=reason, evidence=evidence)

    def add_labels(self, scheme: str, notation: str, column: str, texts: Iterable[str], *, reason: str,
                   evidence: str = "") -> list[str]:
        """Append labels absent from the concept (I2: never a label twice in a concept and language)."""
        row = self.fixtures[scheme].rows[notation]
        language = "en" if column.endswith("En") else "vi"
        held = {normalize_label(text) for lang, text in labels_of(row) if lang == language}
        added = []
        for text in texts:
            text = " ".join(text.split())
            key = normalize_label(text)
            if not key or key in held or len(text) > MAX_LABEL:
                continue
            held.add(key)
            added.append(text)
        if added:
            self.set_cell(scheme, notation, column, join([*split(row.get(column, "")), *added]), reason=reason,
                          evidence=evidence)
        return added

    def scheme_labels(self, scheme: str, *, exclude: str = "") -> dict[str, set[str]]:
        found: dict[str, set[str]] = defaultdict(set)
        for notation, row in self.fixtures[scheme].rows.items():
            if notation == exclude:
                continue
            for _language, text in labels_of(row):
                found[normalize_label(text)].add(notation)
        return found


# =========================================================================== org-unit


ORG_SYSTEM = """Bạn đối chiếu tên khoa/viện trong danh mục giáo trình của Thư viện một trường đại học với \
danh mục đơn vị (org-unit) hiện có. Tên trong Thư viện có thể là tên cũ, tên viết tắt hoặc tên đã đổi. \
Chỉ chọn một notation có trong danh sách khi chắc chắn là cùng đơn vị (dựa trên tên, định nghĩa và các ngành \
đào tạo được liệt kê); nếu không có đơn vị tương ứng thì trả match = null. Trả JSON: \
{"matches":[{"faculty":"<tên Thư viện>","match":"<notation>|null","reason":"<ngắn, tiếng Việt>"}]}"""


async def reconcile_units(build: Build, book: Guidebook, model: Model, client: httpx.AsyncClient) -> None:
    units = build.fixtures["org-unit"]
    by_label: dict[str, set[str]] = defaultdict(set)
    for notation, row in units.rows.items():
        for _language, text in labels_of(row):
            by_label[fold_name(text)].add(notation)
    pending: list[str] = []
    for faculty_id, name in sorted(book.faculties.items(), key=lambda kv: kv[1]):
        found = by_label.get(fold_name(name), set())
        if len(found) == 1:
            notation = next(iter(found))
            build.faculty_units[faculty_id] = notation
            how = "prefVi" if fold_name(units.rows[notation]["prefVi"]) == fold_name(name) else "altVi"
            build.notes["org-unit"].append(f"`{name}` = `{notation}` (exact {how})")
        else:
            pending.append(faculty_id)
    if not pending:
        return
    listing = "\n".join(
        f"- {notation}: {row['prefVi']} | tên khác: {row.get('altVi', '')} | {row.get('definition', '')}"
        for notation, row in units.rows.items()
        if notation.startswith(("khoa", "vien", "tt-", "trung-tam")) or "đào tạo" in row.get("definition", "")
    )
    lines = []
    for faculty_id in pending:
        programs = sorted({p["name"] for p in book.programs.values() if p["faculty_id"] == faculty_id})
        lines.append(f"- {book.faculties[faculty_id]} — ngành: {'; '.join(programs[:12])}")
    if not model.available:
        answer: dict[str, Any] = {}
    else:
        answer = await model.ask(client, ORG_SYSTEM, f"Đơn vị hiện có:\n{listing}\n\nTên trong Thư viện:\n"
                                 + "\n".join(lines))
    answers = {fold_name(str(entry.get("faculty", ""))): entry for entry in answer.get("matches") or []}
    for faculty_id in pending:
        name = book.faculties[faculty_id]
        entry = answers.get(fold_name(name)) or {}
        match = str(entry.get("match") or "")
        reason = str(entry.get("reason") or "")
        if match in units.rows:
            build.faculty_units[faculty_id] = match
            added = build.add_labels("org-unit", match, "altVi", [name], reason="tên trong danh mục giáo trình của "
                                     "Thư viện (tên cũ/khác)", evidence=f"model: {reason}")
            build.notes["org-unit"].append(f"`{name}` → `{match}` (model: {reason}){' + altVi' if added else ''}")
            build.human.append(f"org-unit: confirm `{name}` is `{match}` ({reason})")
            continue
        notation = unique_notation(slugify(name, 60), units.rows)
        programs = sorted({p["name"] for p in book.programs.values() if p["faculty_id"] == faculty_id})
        units.rows[notation] = {
            "notation": notation, "prefVi": name, "timeSensitive": "false",
            "definition": f"Đơn vị đào tạo có tên '{name}' trong danh mục giáo trình theo đề cương của Thư viện; "
                          f"quản lý các chương trình: {', '.join(programs[:6])}"
                          + (f" và {len(programs) - 6} chương trình khác." if len(programs) > 6 else "."),
        }
        build.faculty_units[faculty_id] = notation
        build.change("org-unit", notation, "add-concept", name, reason="khoa/viện trong danh mục Thư viện chưa có",
                     evidence=f"model: {reason or 'no match'}")
        build.human.append(f"org-unit: new unit `{notation}` ({name}) — no existing unit matched ({reason})")


def unique_notation(base: str, taken: Mapping[str, Any]) -> str:
    base = re.sub(r"[^a-z0-9-]", "-", base.lower()).strip("-")[:60] or "x"
    if not base[0].isalpha():
        base = f"x-{base}"[:60]
    notation, number = base, 2
    while notation in taken:
        notation, number = f"{base[:57]}-{number}", number + 1
    return notation


# =========================================================================== course → domain


DOMAIN_SYSTEM = """Bạn là chuyên gia phân loại tri thức của một trường đại học kỹ thuật. Với mỗi học phần, chọn \
MỘT khái niệm của bộ phân loại Lĩnh vực (D) bên dưới mô tả đúng nhất kiến thức chuyên môn của học phần: khái \
niệm SÂU NHẤT có định nghĩa bao trùm nội dung học phần (đọc kỹ scopeNote). Quy tắc:
- Giáo dục đại cương: lý luận chính trị → nhánh pl; giáo dục thể chất, quốc phòng → nhánh pe; ngoại ngữ (kỹ \
năng, luyện thi) → nhánh fl; toán, vật lý, hóa đại cương → nhánh as; kỹ năng mềm, phương pháp nghiên cứu, khởi \
nghiệp → nhánh sk.
- Thực tập, đồ án, khóa luận, luận văn, chuyên đề tốt nghiệp không có chủ đề riêng → khái niệm của ngành \
(program_concepts) đã cho; nếu tên nêu chủ đề cụ thể thì theo chủ đề.
- Chỉ dùng notation có trong danh sách. Nếu KHÔNG khái niệm nào phù hợp tốt, vẫn chọn khái niệm gần nhất trong \
"concept" và thêm "new_concept": {"parent": "<notation cấp 1 hoặc 2>", "prefVi": "...", "prefEn": "...", \
"definition": "<1 câu tiếng Việt: kiến thức chuyên môn gì>", "scopeNote": "<tùy chọn: phân biệt với khái niệm \
gần>"}; chỉ đề xuất khi đó là một lĩnh vực chuyên môn thực sự mà nhiều học phần có thể thuộc về.
- "discipline_name": true chỉ khi tên học phần chính là tên một lĩnh vực/chuyên ngành (vd "Học máy", "Kỹ thuật \
điện", "Cơ học đất"), không phải tên một môn cụ thể (vd "Nhập môn ...", "Đồ án ...", "... 1", "Thực hành ...").
- "confidence": high | medium | low.
Trả JSON: {"decisions":[{"code":"...","concept":"<notation>","confidence":"...","discipline_name":false,\
"new_concept":null,"reason":"<ngắn, tiếng Việt>"}]}

Bộ phân loại Lĩnh vực (notation | đường dẫn | định nghĩa | scopeNote):
"""

CONSOLIDATE_SYSTEM = """Bạn hợp nhất các đề xuất khái niệm mới cho bộ phân loại Lĩnh vực (D) của một trường đại \
học, mục tiêu là bộ phân loại ĐẦY ĐỦ và chuẩn: mọi học phần có nội dung chuyên môn đều có khái niệm phù hợp. Mỗi \
đề xuất kèm khái niệm cha, các học phần đề xuất nó và các khái niệm con hiện có của cha. Hợp nhất các đề xuất \
trùng ý (cùng lĩnh vực, khác cách gọi, kể cả khác cha) và chọn cha đúng nhất; loại đề xuất trùng với khái niệm hiện \
có hoặc quá hẹp (chỉ một môn học). Giữ một khái niệm khi nó là một lĩnh vực chuyên môn rõ ràng (theo cách phân ngành \
chuẩn như ISCED-F/DDC), có từ 3 học phần trở lên, và khác các khái niệm con hiện có của cha (cha là notation cấp 1 \
hoặc 2). Khi nhiều đề xuất thuộc một ngành lớn mà KHÔNG khái niệm cấp 1 nào bao trùm (vd khoa học xã hội và nhân \
văn đại cương), đề xuất một khái niệm cấp 1 mới: "parent": "", "notation": "<2–4 chữ cái>", kèm "children" là các \
khái niệm cấp 2 (mỗi con ≥ 2 học phần). prefVi ngắn gọn theo cách gọi chuẩn của lĩnh vực (không trùng nhãn hiện \
có), definition là 1 câu nêu phạm vi kiến thức, scopeNote phân biệt với khái niệm gần nhất. Trả JSON: \
{"concepts":[{"parent":"<notation hoặc rỗng>","notation":"<chỉ cho cấp 1>","prefVi":"...","prefEn":"...",\
"definition":"...","scopeNote":"...","courses":["<mã học phần>", ...],"children":[{"prefVi":"...","prefEn":"...",\
"definition":"...","scopeNote":"...","courses":["..."]}],"reason":"..."}]}"""


def strip_course_name(name: str) -> str:
    """``Toán 1`` → ``Toán``; ``Mạch điện (TN)`` → ``Mạch điện``."""
    name = re.sub(r"\([^)]*\)", " ", name)
    name = re.sub(r"[\s-]+(?:\d+|[IVX]+|[A-D])\s*$", "", name.strip())
    return " ".join(name.split())


class Classifier:
    """Course → domain concept, deterministic signals first, then the model."""

    def __init__(self, build: Build, book: Guidebook) -> None:
        self.build = build
        self.book = book
        self.domain = build.domain
        rows = self.domain.fixture.rows
        self.label_entries: list[tuple[str, str]] = sorted(
            ((normalize_label(text), notation) for notation, row in rows.items() for _l, text in labels_of(row)
             if len(normalize_label(text).split()) >= 2 or len(normalize_label(text)) >= 6),
            key=lambda entry: -len(entry[0]),
        )
        self.program_domain: dict[str, list[str]] = {}
        for notation, row in build.fixtures["program"].rows.items():
            moets = [target for target, _match in mappings_of(row, "moet-program")] or [notation.removeprefix("p-")]
            for moet in moets:
                self.program_domain[moet] = [t for t, _m in mappings_of(row, "domain") if t in rows]
        self.ddc_prior: dict[str, Counter[str]] = {}
        self.prefix_prior: dict[str, Counter[str]] = {}

    def exact(self, course: Course) -> list[str]:
        names = {normalize_label(strip_course_name(name)) for name in course.names} | {
            normalize_label(name) for name in course.names}
        found: set[str] = set()
        for name in names:
            found |= self.domain.labels.get(name, set())
        return sorted(found)

    def scores(self, course: Course) -> tuple[dict[str, float], dict[str, list[str]]]:
        score: dict[str, float] = defaultdict(float)
        evidence: dict[str, list[str]] = defaultdict(list)
        name = normalize_label(course.name)
        best: dict[str, float] = {}
        for label, notation in self.label_entries:
            if re.search(rf"(?<!\w){re.escape(label)}(?!\w)", name):
                best[notation] = max(best.get(notation, 0.0), 0.4 + 0.4 * min(1.0, len(label) / max(len(name), 1)))
        for notation, value in best.items():
            score[notation] += value
            evidence[notation].append(f"label {value:.2f}")
        if self.ddc_prior:
            total = 0
            votes: Counter[str] = Counter()
            for number, weight, _title in course.reading:
                for length in (6, 5, 3):
                    shares = self.ddc_prior.get(ddc_class(number, length))
                    if shares:
                        whole = sum(shares.values())
                        for notation, count in shares.items():
                            votes[notation] += weight * count / whole
                        total += weight
                        break
            for notation, vote in votes.items():
                value = 0.5 * vote / total
                score[notation] += value
                evidence[notation].append(f"ddc {value:.2f}")
        prefix = re.match(r"[A-Z]+", course.code).group(0)
        shares = self.prefix_prior.get(prefix)
        if shares and sum(shares.values()) >= 3:
            whole = sum(shares.values())
            for notation, count in shares.items():
                value = 0.4 * count / whole
                score[notation] += value
                evidence[notation].append(f"prefix {prefix} {value:.2f}")
        program_concepts = {d for moet in course.moets for d in self.program_domain.get(moet, [])}
        for notation in list(score):
            if program_concepts & ({notation} | self.domain.ancestors(notation)):
                score[notation] += 0.15
                evidence[notation].append("program +0.15")
        return dict(score), dict(evidence)

    def learn(self, decided: Mapping[str, str]) -> None:
        """Dewey-class and code-prefix statistics of the decided courses."""
        ddc: dict[str, Counter[str]] = defaultdict(Counter)
        prefix: dict[str, Counter[str]] = defaultdict(Counter)
        for code, notation in decided.items():
            course = self.book.courses[code]
            prefix[re.match(r"[A-Z]+", code).group(0)][notation] += 1
            for number, weight, _title in course.reading:
                for length in DDC_LEVELS:
                    if klass := ddc_class(number, length):
                        ddc[klass][notation] += weight
        self.ddc_prior = {k: v for k, v in ddc.items() if sum(v.values()) >= DDC_MIN_WEIGHT}
        self.prefix_prior = dict(prefix)

    def prompt_line(self, course: Course, candidates: Sequence[str]) -> dict[str, Any]:
        classes = Counter()
        for number, weight, _title in course.reading:
            if klass := ddc_class(number, 5) or ddc_class(number, 3):
                classes[klass] += weight
        return {
            "code": course.code,
            "name": course.name,
            "name_en": course.name_en,
            "other_names": [n for n in course.names if n != course.name][:3],
            "description": " ".join(course.descriptions[0].split())[:DEFINITION_MAX] if course.descriptions else "",
            "programs": sorted({m.program for m in course.memberships})[:5],
            "program_concepts": sorted({d for moet in course.moets for d in self.program_domain.get(moet, [])}),
            "ddc": [f"{k} ×{v}" for k, v in classes.most_common(4)],
            "textbooks": [title for _n, weight, title in course.reading if weight == TEXTBOOK_WEIGHT][:3],
            "candidates": list(candidates),
        }

    def listing(self) -> str:
        rows = self.domain.fixture.rows
        return "\n".join(
            f"{notation} | {self.domain.path(notation)} | {row.get('definition', '')[:160]}"
            + (f" | {row['scopeNote'][:160]}" if row.get("scopeNote") else "")
            for notation, row in rows.items()
        )

    async def run(self, model: Model, client: httpx.AsyncClient) -> None:
        build, book = self.build, self.book
        decided: dict[str, str] = {}
        for code, course in sorted(book.courses.items()):
            found = self.exact(course)
            if len(found) == 1:
                decided[code] = found[0]
                build.decisions[code] = Decision(code, found[0], "exact-label", f"name = label of {found[0]}")
        self.learn(decided)
        pending: list[tuple[Course, list[str]]] = []
        for code, course in sorted(book.courses.items()):
            if code in decided:
                continue
            score, evidence = self.scores(course)
            ranked = sorted(score.items(), key=lambda kv: (-kv[1], kv[0]))
            top = ranked[0] if ranked else None
            second = ranked[1][1] if len(ranked) > 1 else 0.0
            kinds = {item.split()[0] for item in evidence.get(top[0], [])} if top else set()
            if top and top[1] >= 0.8 and top[1] - second >= 0.3 and len(kinds - {"program"}) >= 2:
                decided[code] = top[0]
                build.decisions[code] = Decision(code, top[0], "signals", "; ".join(evidence[top[0]])
                                                 + f"; runner-up {second:.2f}")
            else:
                pending.append((course, [notation for notation, _s in ranked[:6]]))
        if not model.available:
            for course, candidates in pending:
                build.unmapped.append((course.code, course.name, "no model configured; signals ambiguous: "
                                       + ", ".join(candidates[:3])))
            return
        system = DOMAIN_SYSTEM + self.listing()
        lines = {course.code: json.dumps(self.prompt_line(course, cands), ensure_ascii=False) for course, cands in pending}
        # A course's answer is cached on its own line: a re-run asks only for the courses whose line changed.
        answered: dict[str, dict[str, Any]] = {}
        todo: list[tuple[Course, list[str]]] = []
        for course, cands in pending:
            if (hit := model.recall(system, lines[course.code])) is not None:
                answered[course.code] = hit
            else:
                todo.append((course, cands))
        batches = [todo[i : i + BATCH] for i in range(0, len(todo), BATCH)]
        self.build.console.say(f"  domain: {len(decided)} courses decided by signals; {len(pending)} to the model "
                               f"({len(answered)} cached, {len(todo)} in {len(batches)} batches)")
        failed: dict[str, str] = {}

        async def one(batch: list[tuple[Course, list[str]]]) -> None:
            payload = "\n".join(lines[course.code] for course, _ in batch)
            try:
                answer = await model.ask(client, system, "Học phần (JSON lines):\n" + payload)
            except RuntimeError as error:
                failed.update((course.code, f"model failed: {error}") for course, _ in batch)
                return
            by_code = {str(d.get("code", "")).upper(): d for d in answer.get("decisions") or [] if isinstance(d, dict)}
            for course, _ in batch:
                if (entry := by_code.get(course.code)) is not None:
                    answered[course.code] = entry
                    model.remember(system, lines[course.code], entry)

        await asyncio.gather(*(one(batch) for batch in batches))
        for course, candidates in pending:
            entry = answered.get(course.code)
            if entry is None:
                build.unmapped.append((course.code, course.name, failed.get(course.code, "model gave no decision")))
                continue
            concept = str(entry.get("concept") or "")
            proposal = entry.get("new_concept") if isinstance(entry.get("new_concept"), dict) else None
            if concept not in self.domain.fixture.rows:
                build.unmapped.append((course.code, course.name, f"model chose unknown concept '{concept}'"))
                continue
            build.decisions[course.code] = Decision(
                course.code, concept, f"model ({entry.get('confidence', '?')})",
                "candidates " + ", ".join(candidates), str(entry.get("reason") or ""),
                bool(entry.get("discipline_name")), proposal,
            )

    async def consolidate(self, model: Model, client: httpx.AsyncClient) -> None:
        """Proposed concepts → reviewed new concepts (≥ 3 courses, valid parent, no clash)."""
        build = self.build
        rows = self.domain.fixture.rows
        proposals = [(code, d.proposal) for code, d in sorted(build.decisions.items()) if d.proposal]
        if not proposals or not model.available:
            return
        grouped: dict[tuple[str, str], list[str]] = defaultdict(list)
        details: dict[tuple[str, str], dict[str, str]] = {}
        for code, proposal in proposals:
            key = (str(proposal.get("parent", "")), str(proposal.get("prefVi", "")).strip())
            grouped[key].append(code)
            details.setdefault(key, {k: str(v or "") for k, v in proposal.items()})
        lines = []
        for (parent, name), codes in sorted(grouped.items()):
            siblings = [rows[c]["prefVi"] for c in self.domain.children.get(parent, [])]
            lines.append(json.dumps({
                "parent": parent, "parent_name": rows.get(parent, {}).get("prefVi", "?"), "prefVi": name,
                "prefEn": details[(parent, name)].get("prefEn", ""),
                "definition": details[(parent, name)].get("definition", ""),
                "courses": [f"{c} {self.book.courses[c].name}" for c in codes], "existing_children": siblings,
            }, ensure_ascii=False))
        tops = "\n".join(f"- {n}: {rows[n]['prefVi']} — {rows[n].get('definition', '')[:140]}" for n in self.domain.tops)
        answer = await model.ask(client, CONSOLIDATE_SYSTEM, f"Khái niệm cấp 1 hiện có:\n{tops}\n\n"
                                 "Đề xuất (JSON lines):\n" + "\n".join(lines))
        labels = self.build.scheme_labels("domain")
        for entry in answer.get("concepts") or []:
            self.accept(entry, labels)

    def accept(self, entry: Mapping[str, Any], labels: dict[str, set[str]], parent_notation: str | None = None) -> None:
        """One consolidated concept (and its children, for a new top concept) after the invariants' checks."""
        build = self.build
        rows = self.domain.fixture.rows
        parent = str(entry.get("parent") or "") if parent_notation is None else parent_notation
        name = " ".join(str(entry.get("prefVi") or "").split())
        definition = " ".join(str(entry.get("definition") or "").split())
        codes = [c for c in (str(x).split()[0].upper() for x in entry.get("courses") or []) if c in build.decisions]
        children = [child for child in entry.get("children") or [] if isinstance(child, Mapping)]
        child_codes = [c for child in children for c in (str(x).split()[0].upper() for x in child.get("courses") or [])
                       if c in build.decisions]
        reason = ""
        if parent and parent not in rows:
            reason = f"parent '{parent}' unknown"
        elif parent and self.domain.depth(parent) >= MAX_DEPTH:
            reason = f"parent '{parent}' is at level {self.domain.depth(parent)} (max depth {MAX_DEPTH})"
        elif not parent and (not children or len(set(codes + child_codes)) < NEW_TOP_MIN_COURSES):
            reason = f"a new top concept needs children and ≥ {NEW_TOP_MIN_COURSES} courses"
        elif not parent and len(self.domain.tops) >= TOPS[1]:
            reason = f"already {len(self.domain.tops)} top concepts"
        elif parent and len(codes) < (NEW_CONCEPT_MIN_COURSES if parent_notation is None else 2):
            reason = f"{len(codes)} course(s) < {NEW_CONCEPT_MIN_COURSES if parent_notation is None else 2}"
        elif not name or not definition:
            reason = "no name or definition"
        elif labels.get(normalize_label(name)):
            reason = f"label clashes with {sorted(labels[normalize_label(name)])}"
        if reason:
            build.notes["rejected-concepts"].append(f"`{name}` under `{parent or '(top)'}`: {reason}")
            return
        hint = str(entry.get("notation") or "").strip().lower()
        base = hint if not parent and CODE.fullmatch(hint) and len(hint) <= 4 else (
            f"{parent}-{slugify(name, 40)}" if parent else slugify(name, 20))
        notation = unique_notation(base, rows)
        rows[notation] = {"notation": notation, "broader": parent, "prefVi": name,
                          "prefEn": " ".join(str(entry.get("prefEn") or "").split()), "definition": definition,
                          "scopeNote": " ".join(str(entry.get("scopeNote") or "").split()), "timeSensitive": "false"}
        labels[normalize_label(name)].add(notation)
        self.domain.refresh()
        build.change("domain", notation, "add-concept", name, reason="cụm học phần chưa có khái niệm phù hợp",
                     evidence=f"{len(codes)} courses: {', '.join(codes[:10])}; model: {entry.get('reason', '')}")
        build.new_concepts.append({"notation": notation, **rows[notation], "courses": codes,
                                   "reason": str(entry.get("reason") or "")})
        build.human.append(f"domain: new {'top ' if not parent else ''}concept `{notation}` '{name}' under "
                           f"`{parent or '(top)'}` ({len(codes)} courses) — review label, definition, scope note")
        for code in codes:
            decision = build.decisions[code]
            decision.evidence += f"; was {decision.concept}"
            decision.concept, decision.method = notation, decision.method + " → new concept"
        for child in children:
            self.accept(child, labels, parent_notation=notation)


# =========================================================================== steps


def reconcile_programs(build: Build, book: Guidebook) -> None:
    programs = build.fixtures["program"]
    by_moet: dict[str, list[dict[str, str]]] = defaultdict(list)
    for program_id, program in sorted(book.programs.items(), key=lambda kv: int(kv[0]) if kv[0].isdigit() else 0):
        if moet := moet_base(program["moet"]):
            by_moet[moet].append({**program, "id": program_id})
        else:
            build.notes["program"].append(f"guidebook program {program_id} '{program['name']}' has no MOET code "
                                          f"('{program['moet']}') — not reconciled")
            build.human.append(f"program: '{program['name']}' (guidebook {program_id}) has no MOET code")
    for moet, entries in sorted(by_moet.items()):
        notation = f"p-{moet}"
        existing = notation in programs.rows or any(
            moet == target for row in programs.rows.values() for target, _m in mappings_of(row, "moet-program"))
        if not existing:
            add_program(build, moet, entries)
            continue
        if notation not in programs.rows:
            notation = next(n for n, row in programs.rows.items()
                            if any(t == moet for t, _m in mappings_of(row, "moet-program")))
        labels = build.scheme_labels("program", exclude=notation)
        names = [e["name"] for e in entries if not labels.get(normalize_label(e["name"]))]
        added = build.add_labels("program", notation, "altVi", names, reason="tên CTĐT trong danh mục Thư viện",
                                 evidence=f"guidebook programs {', '.join(e['id'] for e in entries)}")
        clashes = [e["name"] for e in entries if labels.get(normalize_label(e["name"]))]
        for name in clashes:
            build.human.append(f"program: guidebook name '{name}' of {moet} is a label of "
                               f"{sorted(labels[normalize_label(name)])} — not added")
        note = start_year_note(entries)
        row = programs.rows[notation]
        if note and note not in row.get("scopeNote", ""):
            build.set_cell("program", notation, "scopeNote", " ".join(filter(None, [row.get("scopeNote", ""), note])),
                           reason="năm bắt đầu học theo danh mục Thư viện")
        faculties = {build.faculty_units.get(e["faculty_id"], "") for e in entries} - {""}
        held = {t for t, _m in mappings_of(row, "org-unit")}
        if faculties and not faculties & held:
            build.human.append(f"program: {notation} faculty {sorted(held)} but the guidebook lists it under "
                               f"{sorted(faculties)}")
        build.notes["program"].append(f"`{notation}` = {', '.join(repr(e['name']) for e in entries)}"
                                      + (f" (+altVi {added})" if added else ""))


def start_year_note(entries: Sequence[Mapping[str, str]]) -> str:
    years = sorted({e["start_year"] for e in entries if re.fullmatch(r"\d{4}", e.get("start_year", ""))})
    if not years:
        return ""
    return f"Danh mục giáo trình của Thư viện: CTĐT bắt đầu học năm {', '.join(years)}."


def add_program(build: Build, moet: str, entries: Sequence[Mapping[str, str]]) -> None:
    programs = build.fixtures["program"]
    units = build.fixtures["org-unit"]
    notation = f"p-{moet}"
    level = moet[0]
    name = entries[0]["name"]
    prefix = LEVEL_PREFIX.get(level, "")
    pref = name if not prefix or fold_name(name).startswith(fold_name(prefix)) else f"{prefix} {name}"
    bare = re.sub(rf"^{re.escape(prefix)}\s+", "", pref, flags=re.IGNORECASE) if prefix else ""
    labels = build.scheme_labels("program")
    alts = [n for n in [*(e["name"] for e in entries), bare] if n and not labels.get(normalize_label(n))]
    faculty = next((build.faculty_units[e["faculty_id"]] for e in entries if e["faculty_id"] in build.faculty_units), "")
    unit_name = units.rows[faculty]["prefVi"] if faculty in units.rows else ""
    programs.rows[notation] = {
        "notation": notation, "prefVi": pref, "altVi": join(a for a in alts if normalize_label(a) != normalize_label(pref)),
        "definition": f"Ngành đào tạo trình độ {LEVELS.get(level, '')}, mã ngành {moet}"
                      + (f", do {unit_name} quản lý." if unit_name else "."),
        "scopeNote": start_year_note(entries), "timeSensitive": "false",
        "mappings": f"moet-program:{moet}:exact", "faculty": f"org-unit:{faculty}" if faculty else "",
        "domainMatch": "",
    }
    build.change("program", notation, "add-concept", pref, reason=f"ngành trình độ {LEVELS.get(level, '?')} có trong "
                 "danh mục Thư viện, chưa có trong program.csv", evidence=f"guidebook {', '.join(e['id'] for e in entries)}")
    build.notes["program"].append(f"`{notation}` added: {pref} (faculty `{faculty or '?'}`)")
    if not faculty:
        build.human.append(f"program: new {notation} '{pref}' has no faculty mapping")


def program_domains(build: Build, book: Guidebook) -> None:
    """The domain concept a program's specialised courses share: added for new programs, compared for others."""
    programs = build.fixtures["program"]
    domain = build.domain
    sharing: Counter[str] = Counter()
    for course in book.courses.values():
        for moet in course.moets:
            sharing[course.code] += 1
    shared_limit = max(5, len({m for c in book.courses.values() for m in c.moets}) // 5)
    by_moet: dict[str, list[str]] = defaultdict(list)
    for code, decision in build.decisions.items():
        if not decision.concept or sharing[code] >= shared_limit:
            continue
        for moet in book.courses[code].moets:
            by_moet[moet].append(decision.concept)
    for notation, row in programs.rows.items():
        moets = [t for t, _m in mappings_of(row, "moet-program")] or [notation.removeprefix("p-")]
        concepts = [c for moet in moets for c in by_moet.get(moet, [])]
        if not concepts:
            continue
        coverage: Counter[str] = Counter()
        for concept in concepts:
            for held in {concept} | domain.ancestors(concept):
                coverage[held] += 1
        qualified = [c for c, n in coverage.items() if n >= 0.5 * len(concepts)]
        best = max(qualified, key=lambda c: (domain.depth(c), coverage[c], c)) if qualified else \
            max(coverage, key=lambda c: (coverage[c], -domain.depth(c), c))
        evidence = ", ".join(f"{c} {n}" for c, n in coverage.most_common(4)) + f" of {len(concepts)} specialised courses"
        held = [t for t, _m in mappings_of(row, "domain")]
        if not held:
            build.set_cell("program", notation, "domainMatch", f"domain:{best}:close",
                           reason="lĩnh vực chung của các học phần chuyên môn", evidence=evidence)
        elif best not in held and not any(best in domain.ancestors(h) or h in domain.ancestors(best) for h in held):
            build.notes["program-domain"].append(f"`{notation}` holds {held}; its courses suggest `{best}` ({evidence})")


def build_courses(build: Build, book: Guidebook) -> None:
    courses = build.fixtures["course"]
    program_rows = build.fixtures["program"].rows
    moet_program = {}
    for notation, row in program_rows.items():
        for target, _m in mappings_of(row, "moet-program"):
            moet_program[target] = notation
        moet_program.setdefault(notation.removeprefix("p-"), notation)
    seen: set[str] = set()
    for code, course in sorted(book.courses.items()):
        notation = course.notation
        seen.add(notation)
        name = course.name
        decision = build.decisions.get(code)
        program_names = sorted({m.program for m in course.memberships})
        credits = course.credits.most_common(1)[0][0] if course.credits else None
        description = next((d for d in course.descriptions if VIETNAMESE.search(d)), "")
        sentence = first_sentence(description) if description else ""
        if sentence and len(sentence) <= DEFINITION_MAX:
            definition = sentence
        else:
            listed = ", ".join(program_names[:3]) + (f" và {len(program_names) - 3} CTĐT khác" if len(program_names) > 3 else "")
            definition = f"Học phần {name}" + (f", {credits} tín chỉ" if credits else "") + \
                (f", thuộc CTĐT {listed}." if listed else ".")
        mappings = [f"program:{moet_program[m]}:broad" for m in course.moets if m in moet_program]
        if decision and decision.concept:
            mappings.append(f"domain:{decision.concept}:close")
        if klass := course.dominant_ddc():
            mappings.append(f"ddc:{klass}:related")
        alts_vi = [n for n in course.names if normalize_label(n) != normalize_label(name)]
        row = {
            "notation": notation, "prefVi": name, "altVi": "", "altEn": "", "definition": definition,
            "timeSensitive": "false", "mappings": join(mappings),
        }
        old = courses.rows.get(notation)
        if old is None:
            courses.rows[notation] = row
            build.change("course", notation, "add-concept", name, reason="học phần trong danh mục Thư viện",
                         evidence=f"programs: {', '.join(course.moets)}")
        else:
            for column in ("prefVi", "definition", "mappings"):
                build.set_cell("course", notation, column, row[column], reason="dữ liệu danh mục Thư viện")
        build.add_labels("course", notation, "altVi", alts_vi, reason="tên khác của học phần (CTĐT, Thư viện, PĐT)")
        if course.name_en:
            build.add_labels("course", notation, "altEn", [course.name_en], reason="tên tiếng Anh trong đề cương")
    for notation in courses.rows:
        if notation not in seen:
            build.notes["course"].append(f"`{notation}` kept: not in the guidebook")


def unique_course_labels(build: Build, book: Guidebook) -> None:
    """No label shared by two courses (W1): every course carrying a shared label gets its code in its
    prefVi ("Anh văn 2 (ENGL230137)") and loses the label from its alternatives; the main course (most
    programs; a Vietnamese-taught code before its ``…E`` variant) keeps the plain label as an altLabel."""
    rows = build.fixtures["course"].rows
    for _pass in range(10):
        holders: dict[str, list[str]] = defaultdict(list)
        texts: dict[str, str] = {}
        for notation, row in rows.items():
            for _language, text in labels_of(row):
                key = normalize_label(text)  # W1 compares labels in any language
                if notation not in holders[key]:
                    holders[key].append(notation)
                texts.setdefault(key, text)
        shared = {key: owners for key, owners in holders.items() if len(owners) > 1}
        if not shared:
            return
        for label, owners in sorted(shared.items()):
            def rank(notation: str) -> tuple[int, bool, str]:
                course = book.courses.get(notation.upper())
                return (len(course.memberships) if course else 0, not notation.endswith("e"), notation)
            main = max(owners, key=rank)
            for notation in owners:
                row = rows[notation]
                for column in ("altVi", "altEn"):
                    kept = [t for t in split(row.get(column, "")) if normalize_label(t) != label]
                    if kept != split(row.get(column, "")):
                        build.set_cell("course", notation, column, join(kept), reason="nhãn trùng với học phần khác (W1)")
                if normalize_label(row["prefVi"]) == label:
                    build.set_cell("course", notation, "prefVi", f"{row['prefVi']} ({notation.upper()})",
                                   reason="tên trùng với học phần khác (W1): thêm mã học phần",
                                   evidence=", ".join(o.upper() for o in owners))
            text = texts[label]
            build.add_labels("course", main, "altVi" if VIETNAMESE.search(text) else "altEn", [text],
                             reason="tên chung giữ ở học phần chính", evidence=", ".join(o.upper() for o in owners))
        # A code-suffixed prefVi could still meet an alternative elsewhere: another pass settles it.


SYNONYM_SYSTEM = """Bạn kiểm tra nhãn thay thế (altLabel) cho bộ phân loại Lĩnh vực của một trường đại học. Một \
nhãn thay thế phải là TỪ ĐỒNG NGHĨA của khái niệm: gọi đúng toàn bộ lĩnh vực của khái niệm (cùng phạm vi), không \
phải một nhánh hẹp hơn, một môn học cụ thể, một ứng dụng hay một lĩnh vực liên quan. Ví dụ: "Máy học" là đồng \
nghĩa của "Trí tuệ nhân tạo & học máy" (khái niệm gồm học máy); "Luật hành chính" KHÔNG đồng nghĩa với "Pháp luật \
đại cương"; "Công nghệ không dây" KHÔNG đồng nghĩa với "Kỹ thuật y sinh". Trả JSON: \
{"labels":[{"id":<số>,"synonym":true|false,"reason":"<ngắn>"}]}"""

DDC_SYSTEM = """Bạn kiểm tra ánh xạ khái niệm của bộ phân loại Lĩnh vực sang lớp Dewey (DDC 23) theo kiểu \
closeMatch: giữ khi chủ đề của lớp DDC trùng phần lớn với khái niệm (sách xếp ở lớp đó thường thuộc khái niệm); \
loại khi lớp DDC là chủ đề khác (vd sách kỹ năng viết, kinh tế học cho một khái niệm kỹ thuật) dù số liệu giáo \
trình cho thấy trùng hợp. Trả JSON: {"mappings":[{"id":<số>,"keep":true|false,"ddc_caption":"<tên lớp DDC>",\
"reason":"<ngắn>"}]}"""


async def discipline_labels(build: Build, book: Guidebook, model: Model, client: httpx.AsyncClient) -> None:
    """Course names that name their concept's discipline become its altLabel: gated deterministically
    (no digits, ≤ 6 words, no course-title words, no clash), then the model confirms the name is a
    synonym of the concept as a whole. ``vi`` when the name has Vietnamese letters, else ``en``."""
    labels = build.scheme_labels("domain")
    rows = build.domain.fixture.rows
    candidates: list[tuple[str, str, str]] = []
    seen: set[tuple[str, str]] = set()
    for code, decision in sorted(build.decisions.items()):
        if not decision.discipline_name or not decision.concept:
            continue
        name = strip_course_name(book.courses[code].name)
        folded = fold_name(name)
        key = normalize_label(name)
        reason = ""
        if re.search(r"\d", name) or " - " in name or len(name.split()) > 6 or len(name.split()) < 2 and len(name) < 4:
            reason = "digits/length/bilingual"
        elif folded.startswith(TITLE_WORDS) or re.match(r"(?:tt|tn|da|bt|th)\b", folded):
            reason = "course-title words"
        elif labels.get(key):
            reason = f"already a label of {sorted(labels[key])}"
        elif (decision.concept, key) in seen:
            continue
        if reason:
            build.notes["alt-skipped"].append(f"'{name}' ({code}) → {decision.concept}: {reason}")
            continue
        seen.add((decision.concept, key))
        candidates.append((code, decision.concept, name))
    if not candidates or not model.available:
        if candidates:
            build.notes["alt-skipped"].append(f"{len(candidates)} candidates not verified: no model configured")
        return
    verdicts: dict[int, dict[str, Any]] = {}
    for start in range(0, len(candidates), 60):
        chunk = candidates[start : start + 60]
        lines = [json.dumps({"id": start + i, "label": name, "concept": rows[concept]["prefVi"],
                             "definition": rows[concept].get("definition", ""),
                             "existing_labels": [t for _l, t in labels_of(rows[concept])][:12]}, ensure_ascii=False)
                 for i, (_code, concept, name) in enumerate(chunk)]
        answer = await model.ask(client, SYNONYM_SYSTEM, "Nhãn đề xuất (JSON lines):\n" + "\n".join(lines))
        for entry in answer.get("labels") or []:
            if isinstance(entry, dict) and isinstance(entry.get("id"), int):
                verdicts[entry["id"]] = entry
    for number, (code, concept, name) in enumerate(candidates):
        verdict = verdicts.get(number, {})
        if not verdict.get("synonym"):
            build.notes["alt-skipped"].append(f"'{name}' ({code}) → {concept}: not a synonym "
                                              f"({verdict.get('reason', 'no verdict')})")
            continue
        key = normalize_label(name)
        if labels.get(key):
            continue
        column = "altVi" if VIETNAMESE.search(name) else "altEn"
        added = build.add_labels("domain", concept, column, [label_case(name)], reason="tên học phần là từ đồng "
                                 "nghĩa của lĩnh vực", evidence=f"{code} {book.courses[code].name}; model: "
                                 f"{verdict.get('reason', '')}")
        if added:
            labels[key].add(concept)
            build.alt_added.append((concept, f"{added[0]} ({column})", code))


async def ddc_mappings(build: Build, book: Guidebook, model: Model, client: httpx.AsyncClient) -> None:
    """``ddc:<class>:close`` per domain concept: the Dewey classes its courses' reading lists dominate
    (≥ 60 % share, ≥ 2 courses, weight ≥ 4; a class is listed unless its nearest dominated parent
    class goes to the same concept), confirmed by the model as a closeMatch."""
    domain = build.domain
    weight: dict[str, Counter[str]] = defaultdict(Counter)
    courses: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    titles: dict[tuple[str, str], list[str]] = defaultdict(list)
    for code, decision in build.decisions.items():
        if not decision.concept:
            continue
        for number, item_weight, title in book.courses[code].reading:
            for length in DDC_LEVELS:
                if klass := ddc_class(number, length):
                    weight[klass][decision.concept] += item_weight
                    courses[klass][decision.concept].add(code)
                    held = titles[(klass, decision.concept)]
                    if len(held) < 3 and title not in held:
                        held.append(title)
    owner: dict[str, tuple[str, float, int]] = {}
    for klass, counts in weight.items():
        total = sum(counts.values())
        concept, count = min(counts.items(), key=lambda kv: (-kv[1], kv[0]))
        if count / total >= DDC_SHARE and count >= DDC_MIN_WEIGHT and len(courses[klass][concept]) >= DDC_MIN_COURSES:
            owner[klass] = (concept, count / total, count)
    chosen: dict[str, list[tuple[str, float, int]]] = defaultdict(list)
    for klass, (concept, share, count) in owner.items():
        nearest = next((klass[:length].rstrip(".") for length in reversed(DDC_LEVELS) if length < len(klass)
                        and klass[:length].rstrip(".") in owner), None)
        if nearest is None or owner[nearest][0] != concept:
            chosen[concept].append((klass, share, count))
    candidates = [(notation, entry) for notation in sorted(chosen)
                  for entry in sorted(chosen[notation], key=lambda e: (-e[2], e[0]))[:DDC_PER_CONCEPT]]
    if model.available and candidates:
        lines = [json.dumps({"id": i, "concept": domain.path(notation),
                             "definition": domain.fixture.rows[notation].get("definition", ""), "ddc": klass,
                             "share": f"{share:.0%}", "textbooks": titles[(klass, notation)]}, ensure_ascii=False)
                 for i, (notation, (klass, share, _count)) in enumerate(candidates)]
        answer = await model.ask(client, DDC_SYSTEM, "Ánh xạ đề xuất (JSON lines):\n" + "\n".join(lines))
        verdicts = {e["id"]: e for e in answer.get("mappings") or []
                    if isinstance(e, dict) and isinstance(e.get("id"), int)}
        kept = []
        for number, (notation, entry) in enumerate(candidates):
            verdict = verdicts.get(number, {})
            if verdict.get("keep"):
                kept.append((notation, entry))
            else:
                build.notes["ddc-rejected"].append(
                    f"`{notation}` ddc {entry[0]} ({entry[1]:.0%}, w{entry[2]}): {verdict.get('ddc_caption', '')} — "
                    f"{verdict.get('reason', 'no verdict')}")
        candidates = kept
    picked: dict[str, list[tuple[str, float, int]]] = defaultdict(list)
    for notation, entry in candidates:
        picked[notation].append(entry)
    for notation, row in domain.fixture.rows.items():
        mine = picked.get(notation, [])
        kept_cells = [m for m in split(row.get("mappings", "")) if not m.startswith("ddc:")]
        new = join([*kept_cells, *(f"ddc:{klass}:close" for klass, _s, _c in sorted(mine))])
        build.set_cell("domain", notation, "mappings", new, reason="lớp DDC chiếm ưu thế trong giáo trình của các "
                       "học phần thuộc khái niệm", evidence="; ".join(f"{k} {s:.0%} w{c}" for k, s, c in mine))
        if mine:
            build.ddc_mappings[notation] = mine


# =========================================================================== validation


@dataclass
class Problems:
    violations: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def validate(build: Build) -> Problems:
    problems = Problems()
    rows_by_scheme = {scheme: fixture.rows for scheme, fixture in build.fixtures.items()}
    for scheme, rows in rows_by_scheme.items():
        holders: dict[str, set[str]] = defaultdict(set)
        for notation, row in rows.items():
            if not CODE.fullmatch(notation):
                problems.violations.append(f"{scheme}:{notation} notation is not ^[a-z][a-z0-9-]{{0,62}}$")
            if not row.get("definition") or not row.get("prefVi"):
                problems.violations.append(f"{scheme}:{notation} needs a definition and prefVi (I7)")
            seen: set[tuple[str, str]] = set()
            for language, text in labels_of(row):
                key = (language, normalize_label(text))
                if key in seen:
                    problems.violations.append(f"{scheme}:{notation} has '{text}' twice in {language} (I2)")
                seen.add(key)
                if len(text) > MAX_LABEL:
                    problems.violations.append(f"{scheme}:{notation} label longer than {MAX_LABEL}")
                holders[key[1]].add(notation)
            for cell in split(row.get("mappings", "")):
                system, _, rest = cell.partition(":")
                target, _, match = rest.rpartition(":")
                if not system or not target or match not in ("exact", "close", "broad", "narrow", "related"):
                    problems.violations.append(f"{scheme}:{notation} mapping '{cell}' is not system:code:match")
                elif system in rows_by_scheme and target not in rows_by_scheme[system]:
                    problems.violations.append(f"{scheme}:{notation} mapping '{cell}' names no {system} concept")
            for column, system in (("faculty", "org-unit"), ("domainMatch", "domain")):
                for target, _m in mappings_of({"mappings": row.get(column, "")}, system):
                    if target not in rows_by_scheme[system]:
                        problems.violations.append(f"{scheme}:{notation} {column} '{target}' names no {system} concept")
            for parent in split(row.get("broader", "")):
                if parent not in rows:
                    problems.violations.append(f"{scheme}:{notation} broader '{parent}' does not exist")
        shared = {label: owners for label, owners in holders.items() if len(owners) > 1}
        if shared:
            sample = "; ".join(f"'{label}': {', '.join(sorted(owners)[:4])}" for label, owners in sorted(shared.items())[:15])
            problems.warnings.append(f"W1 {scheme}: {len(shared)} labels shared by several concepts — {sample}")
    domain = build.domain
    domain.refresh()
    for notation in domain.fixture.rows:
        if notation in domain.ancestors(notation):
            problems.violations.append(f"domain:{notation} is on a broader cycle (I3)")
            continue
        if domain.depth(notation) > MAX_DEPTH:
            problems.violations.append(f"domain:{notation} is at level {domain.depth(notation)} > {MAX_DEPTH} (I6)")
    tops = len(domain.tops)
    if not TOPS[0] <= tops <= TOPS[1]:
        problems.warnings.append(f"W3 domain: {tops} top concepts ({TOPS[0]}–{TOPS[1]} recommended)")
    for scheme in ("org-unit", "program", "course"):
        if scheme == "course":
            deep = [n for n, row in build.fixtures[scheme].rows.items() if row.get("broader")]
            if deep:
                problems.violations.append(f"course: {len(deep)} concepts have a broader concept (the scheme is flat)")
    return problems


# =========================================================================== report


def write_report(build: Build, book: Guidebook, problems: Problems, model: Model, *, path: Path, apply: bool,
                 aao: int, before: Mapping[str, int]) -> None:
    rows = build.fixtures
    decided = {c: d for c, d in build.decisions.items() if d.concept}
    total = len(book.courses)
    methods = Counter(d.method.split(" (")[0] for d in decided.values())
    lines = [
        f"# Taxonomy build — {build.profile.name} ({datetime.now():%Y-%m-%d %H:%M})", "",
        (f"Mode: {'APPLIED to ' + str(build.fixture_dir) if apply else 'dry run (fixtures unchanged)'}. "
         f"Model: `{model.model or 'none'}` ({model.calls} calls, {model.cached} cached)."), "",
        "## Counts", "",
        "| scheme | before | after | added |", "|---|---|---|---|",
        *(f"| {s} | {before[s]} | {len(rows[s].rows)} | {len(rows[s].rows) - before[s]} |" for s in SCHEMES),
        "",
        "## Sources", "",
        (f"- guidebook: {len(book.faculties)} faculties, {len(book.programs)} programs, {total} courses with a code; "
         f"{len(book.skipped)} course records skipped (no code)"),
        f"- syllabus parse: {dict(book.syllabus)}",
        f"- aao course cards joined: {aao}",
        (f"- courses with reading-list DDC: {sum(1 for c in book.courses.values() if c.reading)}; "
         f"with English name: {sum(1 for c in book.courses.values() if c.name_en)}; "
         f"with description: {sum(1 for c in book.courses.values() if c.descriptions)}"),
        "",
        "## Coverage", "",
        f"- courses mapped to a domain concept: {len(decided)}/{total} ({len(decided) / max(total, 1):.1%})",
        f"- by method: {dict(methods)}",
        f"- unmapped: {len(build.unmapped)}",
        (f"- concepts used: {len({d.concept for d in decided.values()})}/{len(rows['domain'].rows)}; "
         f"by top: {dict(Counter(build.domain.top(d.concept) for d in decided.values()).most_common())}"),
        "",
        "## Validation", "",
        *(f"- ✗ {v}" for v in problems.violations), *(f"- ⚠ {w}" for w in problems.warnings),
        *(["- ✓ no violations"] if not problems.violations else []), "",
        "## Decisions needing a human", "", *(f"- {item}" for item in build.human), "",
        "## Org units (guidebook faculties)", "", *(f"- {note}" for note in build.notes["org-unit"]), "",
        "## Programs", "", *(f"- {note}" for note in build.notes["program"]), "",
        "### Program domain disagreements (not changed)", "", *(f"- {n}" for n in build.notes["program-domain"]), "",
        "## New domain concepts", "",
        *(f"- `{c['notation']}` **{c['prefVi']}** ({c.get('prefEn', '')}) under `{c['broader']}` — {c['definition']} "
          f"Scope: {c.get('scopeNote', '')} — {len(c['courses'])} courses ({', '.join(c['courses'][:12])}); {c['reason']}"
          for c in build.new_concepts),
        "", "### Rejected proposals", "", *(f"- {n}" for n in build.notes["rejected-concepts"]), "",
        "## Discipline alt labels added", "", *(f"- `{c}` + '{label}' (from {code})" for c, label, code in build.alt_added),
        "", "### Skipped", "", *(f"- {n}" for n in build.notes["alt-skipped"][:200]), "",
        "## DDC mappings (domain closeMatch)", "", "| concept | classes (share, weight) |", "|---|---|",
        *(f"| `{n}` | {', '.join(f'{k} ({s:.0%}, {c})' for k, s, c in picked)} |"
          for n, picked in sorted(build.ddc_mappings.items())),
        "", "### Rejected by the model", "", *(f"- {n}" for n in build.notes["ddc-rejected"]),
        "", "## Low-confidence model decisions (review)", "", "| code | name | concept | reason |", "|---|---|---|---|",
        *(f"| {code} | {book.courses[code].name} | `{d.concept}` | {d.reason} |"
          for code, d in sorted(build.decisions.items()) if d.method.startswith("model (low")),
        "", "## Unmapped courses", "", "| code | name | reason |", "|---|---|---|",
        *(f"| {code} | {name} | {reason} |" for code, name, reason in sorted(build.unmapped)),
        "", "## Skipped course records", "", *(f"- {rid}: {reason}" for rid, reason in book.skipped), "",
        "## Course decisions", "", "| code | name | concept | method | evidence | reason |", "|---|---|---|---|---|---|",
        *(f"| {code} | {book.courses[code].name} | `{d.concept}` | {d.method} | {d.evidence} | {d.reason} |"
          .replace("\n", " ") for code, d in sorted(build.decisions.items())),
        "",
    ]
    path.write_text("\n".join(lines), encoding="utf-8")


def write_changes(build: Build, path: Path) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(["target", "action", "value", "before", "reason", "evidence"])
        for change in build.changes:
            writer.writerow([change.target, change.action, change.value, change.before, change.reason, change.evidence])


# =========================================================================== command


def fixture_directory(profile: Profile) -> Path:
    from script.seed import FIXTURES, WORKSPACES

    workspace = next((ws for ws in WORKSPACES if ws.code == profile.workspace), None)
    if workspace is None or not workspace.fixtures:
        raise SystemExit(f"{profile.workspace}: no seed fixtures directory (script/seed.py WORKSPACES)")
    return FIXTURES / workspace.fixtures


async def build_taxonomy(profile: Profile, console: Console, llm: LlmProfile, *, apply: bool) -> int:
    root = profile.require_corpus()
    if not (root / "records" / "libopac.jsonl").exists():
        console.say(f"error: {root}/records/libopac.jsonl is missing — run `crawl --sources libopac` first")
        return 2
    build = Build(profile, fixture_directory(profile), console)
    before = {scheme: fixture.before for scheme, fixture in build.fixtures.items()}
    book = load_guidebook(root)
    aao = merge_aao(root, book)
    console.say(f"guidebook: {len(book.faculties)} faculties, {len(book.programs)} programs, {len(book.courses)} courses"
                f" ({aao} joined with aao)")
    model = Model(llm, root / "state" / "taxonomy-llm.jsonl")
    async with httpx.AsyncClient() as client:
        await reconcile_units(build, book, model, client)
        reconcile_programs(build, book)
        classifier = Classifier(build, book)
        await classifier.run(model, client)
        await classifier.consolidate(model, client)
        program_domains(build, book)
        build_courses(build, book)
        unique_course_labels(build, book)
        await discipline_labels(build, book, model, client)
        await ddc_mappings(build, book, model, client)
    problems = validate(build)
    stamp = f"{datetime.now():%Y%m%d-%H%M%S}"
    reports = profile.reports
    staged = reports / f"taxonomy-{stamp}"
    for scheme, fixture in build.fixtures.items():
        fixture.write(staged / f"{scheme}.csv")
    write_changes(build, staged / "taxonomy-build-report.csv")
    report = reports / f"taxonomy-{stamp}.md"
    applied = apply and not problems.violations
    write_report(build, book, problems, model, path=report, apply=applied, aao=aao, before=before)
    for line in table([(s, before[s], len(build.fixtures[s].rows)) for s in SCHEMES], ("scheme", "before", "after")):
        console.say("  " + line)
    mapped = sum(1 for d in build.decisions.values() if d.concept)
    console.say(f"courses → domain: {mapped}/{len(book.courses)}; unmapped {len(build.unmapped)}; "
                f"new concepts {len(build.new_concepts)}; violations {len(problems.violations)}; "
                f"warnings {len(problems.warnings)}")
    console.say(f"report: {report}\nstaged fixtures: {staged}")
    if apply and problems.violations:
        console.say("not applied: fix the violations listed in the report")
        return 1
    if applied:
        for scheme, fixture in build.fixtures.items():
            fixture.write(fixture.path)
        write_changes(build, build.fixture_dir / "taxonomy-build-report.csv")
        console.say(f"applied to {build.fixture_dir}; run `init` to publish the changed schemes")
    return 0


__all__ = ["build_taxonomy", "ddc_class", "first_sentence", "parse_json", "strip_course_name"]
