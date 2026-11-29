"""aao.hcmute.edu.vn — Phòng Đào tạo (academic affairs): curricula and regulation tables.

Curricula. The site menu "Chương trình đào tạo" lists faculty → program pages (``?ArticleId=``); each
program page links one curriculum file per cohort ("Chương trình đào tạo khóa 2026 ngành <link>"),
and the cohort index pages ("… khóa 2026", "… khóa 2023") list every program with its managing
faculty and file. Files are Google Drive or ``/Resources/Docs`` links; the ones the old crawler
already stored under ``web/`` are reused through the shared file index (never fetched again), the
rest are downloaded to ``<root>/aao/curricula``. Every curriculum PDF with a text layer is parsed
(``_curriculum``): program header (MOET code, names, level, duration, credits, managing unit,
version), credit blocks, the course catalogue, the semester plan and Appendix I course descriptions
(joined to the tables by course name). Scanned PDFs (the 2023 ``K23_*`` files) are kept as files
with their page metadata; OCR happens at import.

Records: one ``curriculum/<file>`` record per curriculum file (kind file: program × cohort) and one
``course/<code>`` record per course code over all curricula (kind record, course card Markdown).
Categories: faculty (organization) → program (program; MOET code as ``notation``) → course (course;
a course in several programs has no single parent, its programs are listed in ``related``).

Regulations. The "Danh mục quy định - quy chế" pages (``regulation_pages``) are tables
"Tên văn bản | Ngày ký | Người ký | Ngày hiệu lực" with the document links; each row becomes a
``regulation/<file>`` record (first link = full text, further links = attached forms) with the row
as raw metadata, signing date as ``issued`` and the decision number when the name carries one. Rows
under a "Hết hiệu lực" heading keep that status.

Settings (``[crawl.sources.aao]``): ``base``, ``regulation_pages`` (ArticleId GUIDs),
``regulations`` (bool), ``skip_menu`` (menu entries under "Chương trình đào tạo" not crawled,
default the program-opening proposals), ``only_programs`` (program names / MOET codes; empty = all).
"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from pypdfium2 import PdfiumError

from script.ingestion_prod.crawl.base import (
    FetchError,
    Source,
    new_category,
    new_record,
)
from script.ingestion_prod.crawl.sources import _oldcms as cms
from script.ingestion_prod.crawl.sources._curriculum import (
    PARSER_VERSION,
    degree_level,
    parse_credits,
    parse_curriculum,
)
from script.ingestion_prod.crawl.sources.drive import google_target, is_skip
from script.ingestion_prod.crawl.text import (
    classify_kind,
    normalize_date,
    short_hash,
    slugify,
)

BASE = "https://aao.hcmute.edu.vn/"
CURRICULA_MENU = "Chương trình đào tạo"
ROOT_CATEGORY = "curricula"
DEFAULT_SKIP_MENU = ("Đề án mở ngành",)
DEFAULT_REGULATION_PAGES = (
    "fb49599f-d6e6-402e-806f-94cbc153e9e1",  # Danh mục quy định - quy chế (sinh viên)
    "877e543f-2ed2-4beb-8e9e-c79fe7993944",  # Danh mục quy định - quy chế giảng viên
)
COHORT = re.compile(r"kh[óo]a\s*(?:tuyển sinh\s*)?(\d{4})", re.IGNORECASE)
QUALIFIER = re.compile(r"\(([^)]*)\)\s*$")
DECISION_FULL = re.compile(r"\b(\d{2,5}[a-z]?/QĐ-[\wĐđ]+)")
DECISION_SHORT = re.compile(r"\bQĐ\s*(?:số\s*)?(\d{2,5}[a-z]?)\b")


@dataclass
class FileContext:
    """One place that links a curriculum file."""

    page: str  # URL of the linking page
    via: str  # "program_page" | "index"
    cohort: str
    label: str  # link text
    program: str  # program name as that page shows it
    faculty: str
    group: str = ""  # index group heading ("CTĐT kỹ sư tài năng")
    page_key: str = ""  # "article:<guid>" of the program page

    def as_dict(self) -> dict[str, str]:
        return {key: value for key, value in self.__dict__.items() if value}


@dataclass
class LinkedFile:
    key: str  # gfile:<id> | url:<hash>
    local_id: str  # record id part
    url: str  # link as published
    download_url: str
    google: bool
    contexts: list[FileContext] = field(default_factory=list)

    @property
    def primary(self) -> FileContext:
        """The most specific context: an index row names the exact variant ("… (hệ Việt - Nhật)")."""
        return next((c for c in self.contexts if c.via == "index"), self.contexts[0])

    @property
    def cohort(self) -> str:
        return next((c.cohort for c in self.contexts if c.cohort), "")

    @property
    def page_key(self) -> str:
        return next((c.page_key for c in self.contexts if c.page_key), "")


def linked_file(url: str) -> LinkedFile | None:
    target = google_target(url)
    if target is not None:
        if target.kind == "folder":
            return None
        return LinkedFile(target.key, target.id, url, target.download_url, True)
    if not cms.is_document_url(url):
        return None
    return LinkedFile(f"url:{short_hash(url)}", f"u{short_hash(url)}", url, url, False)


def qualifier_of(name: str, group: str) -> str:
    """What makes a program a variant of its major: "(hệ Việt - Nhật)" in its name, or an index group
    other than the regular Vietnamese-taught programs ("CTĐT kỹ sư tài năng")."""
    parts = []
    if match := QUALIFIER.search(name):
        parts.append(match.group(1).strip())
    if group and "tieng-viet" not in slugify(group):
        parts.append(re.sub(r"(?i)^CTĐT\s+", "", group).strip())
    return " ".join(parts)


def base_name(name: str) -> str:
    return QUALIFIER.sub("", name).strip()


def _int(value: str) -> int | None:
    return int(value) if value and value.isdigit() else None


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip()


# ------------------------------------------------------------------------------- index tables
def parse_index(html: str, url: str, cohort: str) -> list[tuple[str, FileContext]]:
    """(file link, context) for every row of a cohort index table (TT | program | managing faculty)."""
    soup = BeautifulSoup(html, "html.parser")
    body = soup.select_one(".articleContent")
    if body is None:
        return []
    found: list[tuple[str, FileContext]] = []
    name_col, faculty_col, group = 1, None, ""
    for row in body.select("tr"):
        cells = [_clean(cell.get_text(" ")) for cell in row.find_all(["td", "th"], recursive=False)]
        links = [urljoin(url, a["href"]) for a in row.select("a[href]")]
        lowered = [cell.casefold() for cell in cells]
        if not links and any("tên" in cell or "ngành" in cell for cell in lowered) and any(
                cell in ("tt", "stt") for cell in lowered):
            name_col = next(i for i, cell in enumerate(lowered) if "tên" in cell or "ngành" in cell)
            faculty_col = next((i for i, cell in enumerate(lowered) if "khoa" in cell), None)
            continue
        if not links:
            if cells and re.fullmatch(r"[A-Z]", cells[0]) and len(cells) > 1:
                group = cells[1]
            continue
        program = cells[name_col] if name_col < len(cells) else ""
        faculty = cells[faculty_col] if faculty_col is not None and faculty_col < len(cells) else ""
        label = _clean(row.select_one("a[href]").get_text(" "))
        for link in dict.fromkeys(links):
            found.append((link, FileContext(url, "index", cohort, label or program, program or label, faculty,
                                            group=group)))
    return found


def parse_regulations(html: str, url: str) -> tuple[str, list[dict[str, Any]]]:
    """(page title, rows) of a "Tên văn bản | Ngày ký | Người ký | Ngày hiệu lực" table."""
    soup = BeautifulSoup(html, "html.parser")
    title_node = soup.select_one(".articleTitle")
    title = _clean(title_node.get_text(" ")) if title_node else ""
    body = soup.select_one(".articleContent")
    rows: list[dict[str, Any]] = []
    if body is None:
        return title, rows
    header: list[str] = []
    status = ""
    for row in body.select("tr"):
        cells = [_clean(cell.get_text(" ")) for cell in row.find_all(["td", "th"], recursive=False)]
        if not any(cells):
            continue
        if not header and any("tên văn bản" in cell.casefold() for cell in cells):
            header = cells
            continue
        links = list(dict.fromkeys(urljoin(url, a["href"]) for a in row.select("a[href]")
                                   if not a["href"].startswith(("#", "mailto:", "javascript:"))))
        if not links:
            if sum(1 for cell in cells if cell) == 1:  # a section heading row ("Hết hiệu lực")
                status = next(cell for cell in cells if cell)
            continue
        raw = {header[i] if i < len(header) and header[i] else f"col{i + 1}": cell for i, cell in enumerate(cells)}
        rows.append({"cells": cells, "raw": raw, "links": links, "section": status})
    return title, rows


def decision_number(title: str) -> str:
    if match := DECISION_FULL.search(title):
        return match.group(1)
    match = DECISION_SHORT.search(title)
    return match.group(1) if match else ""


# ------------------------------------------------------------------------------- course cards
def course_card(code: str, name: str, credits_raw: str, description: dict[str, str],
                occurrences: list[dict[str, Any]]) -> str:
    lines = [f"# {name} ({code})", "", f"- Mã học phần: {code}"]
    if credits_raw:
        lines.append(f"- Số tín chỉ: {credits_raw}")
    if description.get("time_split"):
        lines.append(f"- Phân bố thời gian học tập: {description['time_split']}")
    if description.get("prior"):
        lines.append(f"- Môn học trước: {description['prior']}")
    if description.get("prerequisite"):
        lines.append(f"- Môn học tiên quyết: {description['prerequisite']}")
    if description.get("summary"):
        lines += ["", "## Tóm tắt nội dung học phần", "", description["summary"]]
    lines += ["", "## Thuộc chương trình đào tạo", "",
              "| Chương trình | Mã ngành | Khóa | Học kỳ | Đợt | Khối kiến thức | HP trước / tiên quyết |",
              "|---|---|---|---|---|---|---|"]
    for item in occurrences:
        cells = [item.get("program_name", ""), item.get("moet_code", ""), item.get("cohort", ""),
                 ", ".join(str(s) for s in item.get("semesters", [])), item.get("phase", ""),
                 " › ".join(item.get("block", [])), ", ".join(item.get("prerequisites", []))]
        lines.append("| " + " | ".join(cell.replace("|", "/") for cell in cells) + " |")
    sources = list(dict.fromkeys(item["file_url"] for item in occurrences if item.get("file_url")))
    lines += ["", "Nguồn: " + ", ".join(sources)]
    return "\n".join(lines)


# ------------------------------------------------------------------------------- the source
class AaoSource(Source):
    name = "aao"

    async def run(self) -> None:
        ctx = self.ctx
        settings = ctx.settings
        self.base = str(settings.get("base") or BASE)
        files = await self.discover()
        if only := [slugify(str(value)) for value in settings.get("only_programs") or []]:
            files = [f for f in files if any(o in slugify(c.program) or o in slugify(c.label)
                                             for c in f.contexts for o in only)]
        parsed: dict[str, dict[str, Any]] = {}
        refs: dict[str, dict[str, Any]] = {}
        for item in files:
            ref = await self.fetch(item, "aao/curricula", item.primary.page, item.primary.label)
            if ref is None:
                continue
            refs[item.key] = ref
            result = await self.parse(ref)
            if result is not None:
                parsed[item.key] = result
        self.emit_curricula([f for f in files if f.key in refs], refs, parsed)
        if settings.get("regulations", True):
            for guid in settings.get("regulation_pages") or DEFAULT_REGULATION_PAGES:
                await self.regulations(str(guid))

    # ------------------------------------------------------------------------- discovery
    async def page(self, url: str, key: str) -> str | None:
        ctx = self.ctx
        try:
            fetched = await ctx.http.get(url)
        except FetchError as error:
            ctx.fail(key, url, stage="page", error=error)
            return None
        ctx.checkpoint.mark(key, url=url, kind="page")
        ctx.stats["pages"] += 1
        return fetched.text

    async def discover(self) -> list[LinkedFile]:
        ctx = self.ctx
        home = await self.page(self.base, "page:home")
        if home is None:
            return []
        nodes = cms.parse_menu(home, self.base)
        root = next((n for n in nodes if n.name.casefold() == CURRICULA_MENU.casefold()), None)
        if root is None:
            ctx.fail("page:home", self.base, stage="parse", error=f"menu {CURRICULA_MENU!r} not found")
            return []
        skip = {slugify(s) for s in ctx.settings.get("skip_menu") or DEFAULT_SKIP_MENU}
        children = {n.key: [c for c in nodes if c.parent == n.key] for n in nodes}
        host = urlsplit(self.base).hostname
        program_pages: list[tuple[cms.MenuNode, str]] = []
        index_pages: list[tuple[cms.MenuNode, str]] = []
        for node in children[root.key]:
            if slugify(node.name) in skip or (node.url and urlsplit(node.url).hostname != host):
                continue
            if children[node.key]:
                program_pages += [(page, node.name) for page in children[node.key]
                                  if page.key.startswith("article:")]
            elif node.key.startswith("article:") and (match := COHORT.search(node.name)):
                index_pages.append((node, match.group(1)))
        ctx.event("discovered", program_pages=len(program_pages), index_pages=len(index_pages))
        found: dict[str, LinkedFile] = {}

        def add(url: str, context: FileContext) -> None:
            item = linked_file(url)
            if item is None:
                return
            known = found.setdefault(item.key, item)
            if context not in known.contexts:
                known.contexts.append(context)

        for node, faculty in program_pages:
            html = await self.page(node.url, f"page:{node.key}")
            if html is None:
                continue
            article = cms.parse_article(html, node.url)
            for link in article.links:
                if not link.text:
                    continue  # empty anchors left over from editing point at stale files
                cohort = COHORT.search(link.context) or COHORT.search(link.lead)
                add(link.url, FileContext(article.url, "program_page", cohort.group(1) if cohort else "", link.text,
                                          node.name, faculty, page_key=node.key))
        for node, cohort in index_pages:
            html = await self.page(node.url, f"page:{node.key}")
            if html is None:
                continue
            for url, context in parse_index(html, cms.article_url(node.url, node.key.split(":", 1)[1]), cohort):
                add(url, context)
        ctx.stats["curriculum_files_linked"] = len(found)
        return sorted(found.values(), key=lambda f: (f.cohort, f.key), reverse=True)

    # ------------------------------------------------------------------------- files
    async def fetch(self, item: LinkedFile, rel_dir: str, referer: str, title: str) -> dict[str, Any] | None:
        """FileRef of a linked file: the old crawl's copy when the index has it, else a download."""
        ctx = self.ctx
        key = f"file:{item.key}"
        state = ctx.checkpoint.get(key)
        if state and not ctx.refresh:
            if state["status"] == "done" and state["data"].get("ref"):
                return state["data"]["ref"]
            if state["status"] == "skipped":
                return None
        ref = ctx.files.lookup_url(item.download_url)
        if ref is None:
            try:
                # Files linked from a page are fetched like a reader clicking the link (the drive rule).
                ref = await ctx.files.download(item.download_url, rel_dir, referer=referer, robots=not item.google,
                                               title_hint=title)
            except FetchError as error:
                if is_skip(error):
                    ctx.checkpoint.mark(key, "skipped", url=item.download_url, kind="file", error=str(error)[:300])
                    ctx.stats["files_skipped"] += 1
                    return None
                ctx.fail(key, item.url, stage="download", error=error, context={"page": referer})
                return None
        if ref.get("path"):
            ctx.checkpoint.mark(key, url=item.download_url, kind="file", ref=ref)
        return ref

    async def parse(self, ref: dict[str, Any]) -> dict[str, Any] | None:
        ctx = self.ctx
        if not ref.get("path") or not ref["path"].lower().endswith(".pdf"):
            return None
        key = f"parse:{ref['sha256']}"
        cached = ctx.checkpoint.get(key)
        if cached and cached["data"].get("version") == PARSER_VERSION and not ctx.refresh:
            return cached["data"]["result"]
        try:
            result = await asyncio.to_thread(parse_curriculum, ctx.root / ref["path"])
        except (PdfiumError, OSError, ValueError) as error:
            ctx.fail(key, ref.get("url", ""), stage="parse", error=error, context={"path": ref["path"]})
            return None
        ctx.checkpoint.mark(key, kind="parse", version=PARSER_VERSION, result=result)
        ctx.stats[f"parsed_{result['status']}"] += 1
        return result

    # ------------------------------------------------------------------------- curricula
    def program_keys(self, files: list[LinkedFile], parsed: dict[str, dict[str, Any]]) -> dict[str, tuple[str, str]]:
        """file key → (program category key, MOET code) — see the module doc."""

        def moet(item: LinkedFile) -> str:
            return ((parsed.get(item.key) or {}).get("header") or {}).get("moet_code", "")

        newest_first = sorted(files, key=lambda f: _int(f.cohort) or 0, reverse=True)
        page_moet: dict[str, str] = {}
        name_moet: dict[str, str] = {}
        for item in newest_first:
            primary = item.primary
            if qualifier_of(primary.program, primary.group) or not moet(item):
                continue
            name_moet.setdefault(slugify(base_name(primary.program)), moet(item))
            for context in item.contexts:
                if context.page_key:
                    page_moet.setdefault(context.page_key, moet(item))
        keys: dict[str, tuple[str, str]] = {}
        for item in files:
            primary = item.primary
            qualifier = qualifier_of(primary.program, primary.group)
            page = page_moet.get(item.page_key, "") or (
                name_moet.get(slugify(base_name(next((c.program for c in item.contexts if c.page_key), ""))), "")
                if item.page_key else "")
            if qualifier:
                code = moet(item) or page
            elif item.page_key:
                code = page or moet(item) or name_moet.get(slugify(base_name(primary.program)), "")
            else:
                code = moet(item) or name_moet.get(slugify(base_name(primary.program)), "")
            key = code or slugify(base_name(primary.program))
            if qualifier:
                key = f"{key}-{slugify(qualifier)}"
            keys[item.key] = (key, code)
        return keys

    def emit_curricula(self, files: list[LinkedFile], refs: dict[str, dict[str, Any]],
                       parsed: dict[str, dict[str, Any]]) -> None:
        ctx = self.ctx
        keys = self.program_keys(files, parsed)
        newest_first = sorted(files, key=lambda f: (_int(f.cohort) or 0, f.key in parsed), reverse=True)
        ctx.emit_category(new_category(self.name, ROOT_CATEGORY, name=CURRICULA_MENU, kind="navigation",
                                       path=[CURRICULA_MENU], url=self.base))
        programs: dict[str, dict[str, Any]] = {}
        self.program_paths: dict[str, list[str]] = {}
        for item in newest_first:
            program_key, code = keys[item.key]
            page_context = next((c for c in item.contexts if c.via == "program_page"), None)
            faculty = (page_context or item.primary).faculty or next((c.faculty for c in item.contexts if c.faculty), "")
            info = programs.setdefault(program_key, {"name": item.primary.program, "moet": code, "faculty": faculty,
                                                     "url": (page_context or item.primary).page, "files": []})
            info["files"].append(item)
            if not info["faculty"] and faculty:
                info["faculty"] = faculty
        for program_key, info in programs.items():
            faculty_id = None
            path = [CURRICULA_MENU]
            if info["faculty"]:
                faculty_id = f"faculty/{slugify(info['faculty'])}"
                ctx.emit_category(new_category(self.name, faculty_id, name=info["faculty"], kind="organization",
                                               path=[CURRICULA_MENU, info["faculty"]], parent_local_id=ROOT_CATEGORY))
                path.append(info["faculty"])
            info["category"] = f"{self.name}:program/{program_key}"
            info["path"] = [*path, info["name"]]
            ctx.emit_category(new_category(
                self.name, f"program/{program_key}", name=info["name"], kind="program", path=info["path"],
                parent_local_id=faculty_id or ROOT_CATEGORY, url=info["url"], notation=info["moet"]))
            info["faculty_category"] = f"{self.name}:{faculty_id}" if faculty_id else None
            self.program_paths[info["category"]] = info["path"]

        courses: dict[str, dict[str, Any]] = {}
        for item in newest_first:
            program_key, code = keys[item.key]
            info = programs[program_key]
            record = self.curriculum_record(item, refs[item.key], parsed.get(item.key), info, code)
            ctx.emit(record)
            result = parsed.get(item.key)
            if result:
                self.collect_courses(courses, item, result, info, record)
        for course_code in sorted(courses):
            entry = courses[course_code]
            ctx.emit_category(self.course_category(course_code, entry))
            ctx.emit(self.course_record(course_code, entry))

    def curriculum_record(self, item: LinkedFile, ref: dict[str, Any], result: dict[str, Any] | None,
                          info: dict[str, Any], program_moet: str) -> dict[str, Any]:
        header = (result or {}).get("header") or {}
        cohort = item.cohort or header.get("cohort", "")
        name = info["name"]
        title = f"Chương trình đào tạo {name}" + (f" – khóa {cohort}" if cohort else "")
        occurrences = (result or {}).get("occurrences") or []
        plan: dict[str, list[dict[str, Any]]] = {}
        for occurrence in occurrences:
            if occurrence["section"] == "semester":
                plan.setdefault(str(occurrence.get("semester")), []).append(
                    {k: occurrence[k] for k in ("code", "name", "credits_raw", "phase", "prerequisites_raw", "track")
                     if occurrence.get(k)})
        blocks = []
        for row in (result or {}).get("block_table", [])[1:]:
            label_at = next((i for i, cell in enumerate(row) if cell and not re.fullmatch(r"[\dIVX.()%]+", cell)), None)
            if label_at is None:
                continue
            numbers = [cell for cell in row[label_at + 1:] if re.fullmatch(r"\(?\d{1,3}\)?", cell)]
            if numbers:  # columns as printed: total, then required / elective (or share) when the table has them
                blocks.append({"tt": row[0] if label_at else "", "name": row[label_at],
                               "credits": parse_credits(numbers[0]), "credits_raw": numbers[0], "values": numbers})
        normalized = {
            "title": title,
            "abstract": (result or {}).get("objective", ""),
            "issued": header.get("version") or header.get("place_year", ""),
            "document_type": "chuong_trinh_dao_tao",
            "language": "vi",
            "identifiers": {"moet_code": header.get("moet_code") or program_moet},
            "access": "public",
            "faculty": header.get("managing_unit") or info["faculty"],
            "program": {"name": name, "moet_code": header.get("moet_code") or program_moet},
            "degree_level": degree_level(header.get("level", "")),
            "cohort": cohort,
            "program_name_en": header.get("name_en", ""),
            "major": header.get("major_vi", ""),
            "duration": header.get("duration", ""),
            "total_credits": _int(header.get("total_credits", "")),
            "diploma": header.get("diploma", ""),
            "training_mode": header.get("mode", ""),
            "instruction_language": header.get("language", ""),
            "credit_blocks": blocks,
            "courses_count": len({o["code"] for o in occurrences}),
            "semesters_count": len(plan),
        }
        source_metadata = {
            "linked_from": [c.as_dict() for c in item.contexts],
            "link": item.url,
            # The MOET code printed in this PDF, or (scans, PDFs without it) the code of the program it is linked as.
            "moet_code_from": "pdf" if header.get("moet_code") else ("program" if program_moet else ""),
            "pdf_header": header,
            "credit_block_table": (result or {}).get("block_table", []),
            "semester_plan": plan,
            "plan_slots": (result or {}).get("plan_slots", []),
            "parse": {
                "status": result["status"], "pages": result["pages"], "parser": PARSER_VERSION,
                "appendix_entries": result.get("appendix_entries", 0),
                "appendix_matched": len(result.get("descriptions") or {}),
                "appendix_unmatched": result.get("appendix_unmatched", []),
            } if result else {"status": "not_parsed"},
        }
        categories = [c for c in (info.get("faculty_category"), info["category"]) if c]
        return new_record(self.name, f"curriculum/{item.local_id}", kind="file", url=item.url,
                          source_page=item.primary.page, files=[{**ref, "role": "fulltext"}],
                          source_metadata=source_metadata, normalized=normalized, categories=categories)

    @staticmethod
    def collect_courses(courses: dict[str, dict[str, Any]], item: LinkedFile, result: dict[str, Any],
                        info: dict[str, Any], record: dict[str, Any]) -> None:
        header = result.get("header") or {}
        per_code: dict[str, dict[str, Any]] = {}
        for occurrence in result.get("occurrences", []):
            code = occurrence["code"]
            entry = per_code.setdefault(code, {
                "curriculum": record["id"], "program": info["category"], "program_name": info["name"],
                "moet_code": record["normalized"].get("identifiers", {}).get("moet_code", ""),
                "cohort": record["normalized"].get("cohort", ""), "file_url": item.url,
                "source_page": item.primary.page,
                "degree_level": degree_level(header.get("level", "")), "names": [], "sections": [],
                "semesters": [], "prerequisites": [], "prerequisites_raw": [],
            })
            if occurrence.get("name") and occurrence["name"] not in entry["names"]:
                entry["names"].append(occurrence["name"])
            entry["sections"].append(occurrence["section"])
            if occurrence.get("semester") is not None and occurrence["semester"] not in entry["semesters"]:
                entry["semesters"].append(occurrence["semester"])
            for key in ("phase", "lt", "practice", "track"):
                if occurrence.get(key) and not entry.get(key):
                    entry[key] = occurrence[key]
            if occurrence.get("block") and not entry.get("block"):
                entry["block"] = occurrence["block"]
            if occurrence.get("credits_raw") and (not entry.get("credits_raw") or occurrence["section"] == "catalogue"):
                entry["credits_raw"] = occurrence["credits_raw"]
            if occurrence.get("prerequisites_raw") and occurrence["prerequisites_raw"] not in entry["prerequisites_raw"]:
                entry["prerequisites_raw"].append(occurrence["prerequisites_raw"])
            for code_ in occurrence.get("prerequisites", []):
                if code_ not in entry["prerequisites"]:
                    entry["prerequisites"].append(code_)
        for code, entry in per_code.items():
            if description := (result.get("descriptions") or {}).get(code):
                entry["description"] = description
            courses.setdefault(code, {"occurrences": []})["occurrences"].append(
                {key: value for key, value in entry.items() if value not in ("", None, [])})

    def course_category(self, code: str, entry: dict[str, Any]) -> dict[str, Any]:
        occurrences = entry["occurrences"]
        name = occurrences[0]["names"][0] if occurrences[0].get("names") else code
        programs = list(dict.fromkeys(o["program"] for o in occurrences))
        if len(programs) == 1:
            parent = programs[0]
            path = [*self.program_path(occurrences[0]), name]
            return new_category(self.name, f"course/{code}", name=name, kind="course", path=path,
                                parent_local_id=parent, notation=code)
        return new_category(self.name, f"course/{code}", name=name, kind="course", path=[CURRICULA_MENU, name],
                            notation=code, related=programs)

    def program_path(self, occurrence: dict[str, Any]) -> list[str]:
        return list(self.program_paths.get(occurrence["program"]) or [CURRICULA_MENU, occurrence.get("program_name", "")])

    def course_record(self, code: str, entry: dict[str, Any]) -> dict[str, Any]:
        occurrences = entry["occurrences"]  # newest cohort first
        newest = occurrences[0]
        name = newest["names"][0] if newest.get("names") else code
        credits_raw = next((o["credits_raw"] for o in occurrences if o.get("credits_raw")), "")
        description = next((o["description"] for o in occurrences if o.get("description")), {})
        programs = list(dict.fromkeys(o["program"] for o in occurrences))
        levels = {o.get("degree_level", "") for o in occurrences}
        single = len(programs) == 1
        semesters = {s for o in occurrences for s in o.get("semesters", [])}
        prerequisites = next((o["prerequisites"] for o in occurrences if o.get("prerequisites")), [])
        normalized = {
            "title": f"{name} ({code})",
            "abstract": description.get("summary", ""),
            "document_type": "chuong_trinh_dao_tao",
            "language": "vi",
            "identifiers": {"course_code": code},
            "access": "public",
            "course": {"code": code, "name": name, "credits": parse_credits(credits_raw)},
            "degree_level": levels.pop() if len(levels) == 1 else "",
            "program": {"name": newest.get("program_name", ""), "moet_code": newest.get("moet_code", "")}
            if single else {},
            "semester": str(semesters.pop()) if single and len(semesters) == 1 else "",
            "programs": [{"name": o.get("program_name", ""), "moet_code": o.get("moet_code", ""),
                          "cohort": o.get("cohort", ""), "semesters": o.get("semesters", []), "phase": o.get("phase", "")}
                         for o in occurrences],
            "prerequisites": prerequisites,
            "credits_raw": credits_raw,
            "time_split": description.get("time_split", ""),
            "prior_courses": description.get("prior", ""),
            "prerequisite_courses": description.get("prerequisite", ""),
        }
        return new_record(
            self.name, f"course/{code}", kind="record", url=newest.get("file_url", ""),
            source_page=newest.get("source_page", ""),
            source_metadata={"occurrences": occurrences},
            normalized=normalized,
            categories=[*programs, f"{self.name}:course/{code}"],
            body_markdown=course_card(code, name, credits_raw, description, occurrences),
        )

    # ------------------------------------------------------------------------- regulations
    async def regulations(self, guid: str) -> None:
        ctx = self.ctx
        url = cms.article_url(self.base, guid)
        html = await self.page(url, f"page:article:{guid}")
        if html is None:
            return
        title, rows = parse_regulations(html, url)
        category = f"regulations/{guid}"
        ctx.emit_category(new_category(self.name, category, name=title or "Quy định - quy chế", kind="document_type",
                                       path=[title or "Quy định - quy chế"], url=url))
        for row in rows:
            items = [item for link in row["links"] if (item := linked_file(link)) is not None]
            if not items:
                continue
            name = row["cells"][0]
            files = []
            for position, item in enumerate(items):
                ref = await self.fetch(item, "aao/regulations", url, name)
                if ref is not None:
                    files.append({**ref, "role": "fulltext" if position == 0 else "attachment"})
            signed = row["cells"][1] if len(row["cells"]) > 1 else ""
            signer = row["cells"][2] if len(row["cells"]) > 2 else ""
            effective = row["cells"][3] if len(row["cells"]) > 3 else ""
            normalized = {
                "title": name,
                "issued": normalize_date(signed),
                "document_type": classify_kind(name, context=(title,)),
                "language": "vi",
                "identifiers": {"document_number": decision_number(name)},
                "access": "public" if files else "metadata_only",
                "signer": signer,
                "effective_date": normalize_date(effective),
                "effective": effective,
                "status": "expired" if slugify(row["section"]) == "het-hieu-luc" else "",
            }
            record = new_record(
                self.name, f"regulation/{items[0].local_id}", kind="file" if files else "record",
                url=items[0].url, source_page=url, files=files,
                source_metadata={"page_title": title, "row": row["raw"], "section": row["section"],
                                 "links": row["links"]},
                normalized=normalized, categories=[category],
            )
            ctx.emit(record)


SOURCE = AaoSource

__all__ = ["SOURCE", "AaoSource", "course_card", "decision_number", "parse_index", "parse_regulations"]
