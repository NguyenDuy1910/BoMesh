"""libopac.hcmute.edu.vn/guidebook — the library's "Tra cứu tài liệu theo đề cương môn học".

A small PHP application (no robots.txt; reading is public, Google sign-in is only for librarians).
Only these read endpoints are requested (everything else — ``controller=Mon`` listings,
``GiaoTrinh&action=add|save_*|update_*|delete``, ``listSubjectsDetail`` with its Google Forms links,
``sodo`` — is a librarian page, a write, or a form submission and is never requested):

* ``index.php?controller=ChuongTrinhDaoTao`` — the course tree, embedded as ``var data = [...]``:
  faculty ``khoa_N`` → program ``ctdt_N`` → course ``mon_N`` (13 / 54 / ~2,100 courses).
* ``index.php?controller=ChuongTrinhDaoTao&action=danhsach`` — programs with their MOET code
  ("Ký hiệu") and start year.
* ``index.php?controller=GiaoTrinh&action=load_mon&idmon=N`` — the course (``KyHieu`` = course code,
  ``TenMon`` = name), JSON after a few BOMs.
* ``index.php?controller=GiaoTrinh&action=load&idmon=N`` — its reading list: textbooks
  (``ID_LoaiGT`` 1) and references (2) with publisher, year, copies held, DDC / call number and the
  Libol OPAC record id (``Link``). ``Link_TVS`` / ``Link_Dspace`` point at campus-only addresses and
  stay raw.
* ``assets/files/<KyHieu>.pdf`` — the syllabus (đề cương chi tiết), when the library has it (404
  otherwise; that is not a failure). Its text layer gives the English name, credits (with the
  theory/practice/self-study split), prerequisite and prior courses and the course description
  (``parse_syllabus``; fields the PDF does not print stay empty — nothing is guessed).

Records: ``course/<code>`` (kind record: course card with the reading list and the syllabus facts —
``abstract`` = description, ``course.name_en`` / ``course.credits``, ``prerequisite_courses``,
``prior_courses``; the Libol records it cites are listed as ``libol:<id>``) and ``syllabus/<code>``
(kind file, role syllabus) per course with a syllabus PDF. Categories: faculty (organization) → program
(program, MOET code as ``notation``, ``start_year``) →
course (course; courses taught in several programs list them in ``related``). Polite by default:
one request at a time, ≤ 1 request/s (``[crawl.sources.libopac]``); ``only_programs`` (program names
or guidebook ids) restricts a run to the courses of those programs.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

import pypdfium2 as pdfium
from bs4 import BeautifulSoup

from script.ingestion_prod.crawl.base import (
    FetchError,
    Source,
    new_category,
    new_record,
)
from script.ingestion_prod.crawl.sources.drive import is_skip
from script.ingestion_prod.crawl.text import normalize_date, slugify

BASE = "https://libopac.hcmute.edu.vn/guidebook/"
TREE = "index.php?controller=ChuongTrinhDaoTao"
PROGRAMS = "index.php?controller=ChuongTrinhDaoTao&action=danhsach"
COURSE = "index.php?controller=GiaoTrinh&action=load_mon&idmon={id}"
READING_LIST = "index.php?controller=GiaoTrinh&action=load&idmon={id}"
SYLLABUS = "assets/files/{code}.pdf"
LIBOL_RECORD = "https://library.hcmute.edu.vn/Libol50/search/detail.asp?ID={id}"
ROOT_NAME = "Tra cứu tài liệu theo đề cương môn học"
ROOT_CATEGORY = "guidebook"
COURSE_CODE = re.compile(r"^[A-Z]{2,6}\d{4,8}[A-Z]?$")
MATERIAL_TYPES = {"1": "textbook", "2": "reference"}
MATERIAL_LABELS = {"textbook": "Giáo trình", "reference": "Tài liệu tham khảo"}
#: First digit of a MOET programme code is its level (Thông tư 09/2022/TT-BGDĐT): 7 đại học, 8 thạc sĩ, 9 tiến sĩ.
MOET_LEVEL = {"7": "bachelor", "8": "master", "9": "doctoral"}
#: Pages of a syllabus read for its header fields (they sit on page 1–2; descriptions can spill over).
SYLLABUS_PAGES = 3
_SYL_NAME_EN = re.compile(r"Tên\s+(?:tiếng|Tiếng|TIẾNG)\s+(?:Anh|ANH)\s*(?:\([^)\n]*\))?\s*:\s*(.+)")
#: English syllabi (code ``…E``): "1. Course title: Mechanical Vibrations Course code: MEVI220820E".
_SYL_TITLE_EN = re.compile(r"Course\s+title\s*:\s*(.+?)(?:\s+Course\s+code\b.*)?$", re.IGNORECASE | re.MULTILINE)
_SYL_CODE = re.compile(r"(?:Mã\s+(?:học\s+phần|môn\s+học)|Course\s+code)\s*:?\s*([A-Z]{2,6})\s?(\d{4,8}[A-Z]?)",
                       re.IGNORECASE)
_SYL_CREDITS = re.compile(r"(?:Số\s+tín\s+chỉ|Credits)\s*(?:\([^)\n]*\))?\s*:?\s*(\d{1,2})(?:\s*tín\s*chỉ)?\s*"
                          r"(\(\s*\d+\s*/\s*\d+\s*/\s*\d+\s*\))?", re.IGNORECASE)
_SYL_PREREQUISITE = re.compile(r"(?:(?:Môn\s+học|Học\s+phần)\s+tiên\s+quyết|Prerequisites?(?:\s+courses?)?)[ \t]*:?[ \t]*(.*)",
                               re.IGNORECASE)
_SYL_PRIOR = re.compile(r"(?:(?:Môn\s+học|Học\s+phần)\s+(?:học\s+)?trước|(?:Previous|Prior)\s+courses?)[ \t]*:?[ \t]*(.*)",
                        re.IGNORECASE)
_SYL_DESCRIPTION = re.compile(
    r"^[ \t]*\d{1,2}\s*\.\s*(?:Mô\s*tả\s*(?:tóm\s*tắt\s*)?(?:nội\s*dung\s*)?(?:học\s*phần|môn\s*học)|Course\s+description)"
    r"\b[^\n]*\n",
    re.IGNORECASE | re.MULTILINE)
_SYL_HEADING = re.compile(r"^[ \t]*\d{1,2}\s*\.\s*[A-ZÀ-Ỹ]", re.MULTILINE)
_NONE = re.compile(r"^(?:không(?:\s+có)?|none|n/?a|-+)\.?$", re.IGNORECASE)


def parse_tree(html: str) -> list[dict[str, Any]]:
    """The ``var data = [...]`` course tree of the guidebook page."""
    start = html.find("var data =")
    if start < 0:
        return []
    start = html.index("[", start)
    data, _ = json.JSONDecoder().raw_decode(html[start:])
    return data if isinstance(data, list) else []


def parse_programs(html: str) -> dict[str, dict[str, str]]:
    """Program id → raw row of the ``danhsach`` table (ID | name | Ký hiệu | Năm bắt đầu học)."""
    soup = BeautifulSoup(html, "html.parser")
    header: list[str] = []
    programs: dict[str, dict[str, str]] = {}
    for row in soup.select("tr"):
        cells = [re.sub(r"\s+", " ", cell.get_text(" ")).strip() for cell in row.find_all(["td", "th"])]
        if not header:
            if cells and cells[0].casefold() == "id":
                header = cells
            continue
        if cells and cells[0].isdigit():
            programs[cells[0]] = {header[i]: cells[i] for i in range(min(len(header), len(cells))) if header[i]}
    return programs


def course_code(course: dict[str, Any]) -> str:
    """``KyHieu`` as a code: spaces, dots and soft hyphens the librarians typed removed
    ("MATH 133101" → ``MATH133101``)."""
    return re.sub(r"[\s.\u00ad]", "", str(course.get("KyHieu") or "")).upper()


def info_fields(info: str) -> dict[str, str]:
    """DDC, call number and physical description out of "Dewey Class no. :… -----Call no. :… ----- Mô tả: …"."""
    parts = [part.strip(" ;") for part in re.split(r"-{3,}", info or "") if part.strip(" ;")]
    found: dict[str, str] = {}
    for part in parts:
        label, _, value = part.partition(":")
        label, value = label.strip().casefold(), value.strip(" ;")
        if not value:
            continue
        if label.startswith("dewey"):
            found["ddc"] = value
        elif label.startswith("call no"):
            found["call_number"] = value
        elif label.startswith("mô tả"):
            found["description"] = value
    return found

def syllabus_text(path: Path, pages: int = SYLLABUS_PAGES) -> str:
    """The text layer of the first ``pages`` pages of a syllabus PDF ("" for a scan)."""
    document = pdfium.PdfDocument(str(path))
    try:
        parts = []
        for number in range(min(pages, len(document))):
            page = document[number]
            text_page = page.get_textpage()
            parts.append(text_page.get_text_range())
            text_page.close()
            page.close()
        return "\n".join(parts).replace("\r", "")
    finally:
        document.close()


def _line(value: str) -> str:
    value = re.sub(r"\s+", " ", value).strip(" .;:")
    return "" if _NONE.fullmatch(value) else value


def _first(pattern: re.Pattern[str], text: str) -> str:
    """The first non-empty value ``pattern`` captures (a bare heading line captures nothing)."""
    for match in pattern.finditer(text):
        if value := _line(match.group(1)):
            return value
    return ""


def parse_syllabus(text: str) -> dict[str, Any]:
    """Header facts of a syllabus (đề cương chi tiết) as printed: ``code``, ``name_en``, ``credits``
    (int), ``credits_raw`` ("3 (2/1/8)"), ``prerequisite_courses``, ``prior_courses`` and
    ``description`` (section "Mô tả học phần/môn học", lines joined). Missing fields are absent."""
    found: dict[str, Any] = {}
    if match := _SYL_CODE.search(text):
        found["code"] = (match.group(1) + match.group(2)).upper()
    if (match := _SYL_NAME_EN.search(text) or _SYL_TITLE_EN.search(text)) and (value := _line(match.group(1))):
        found["name_en"] = value
    if match := _SYL_CREDITS.search(text):
        found["credits"] = int(match.group(1))
        found["credits_raw"] = match.group(1) + (f" {re.sub(r'\s+', '', match.group(2))}" if match.group(2) else "")
    if value := _first(_SYL_PREREQUISITE, text):
        found["prerequisite_courses"] = value
    if value := _first(_SYL_PRIOR, text):
        found["prior_courses"] = value
    if match := _SYL_DESCRIPTION.search(text):
        rest = text[match.end():]
        end = _SYL_HEADING.search(rest)
        body = rest[: end.start()] if end else rest[:3000]
        lines = [line.strip() for line in body.splitlines() if line.strip() and not line.strip().isdigit()]
        if description := re.sub(r"\s+", " ", re.sub(r"[\uf000-\uf8ff]", " ", " ".join(lines))).strip():
            found["description"] = description
    return found



def reading_item(raw: dict[str, Any]) -> dict[str, Any]:
    kind = MATERIAL_TYPES.get(str(raw.get("ID_LoaiGT") or ""), "")
    year = str(raw.get("NamXB") or "").strip()
    copies = str(raw.get("SoLuong") or "").strip()
    libol = str(raw.get("Link") or "").strip()
    return {
        "title": str(raw.get("Ten_GT") or "").strip(),
        "type": kind,
        "publisher": str(raw.get("NXB") or "").strip(),
        "year": normalize_date(year) if re.fullmatch(r"\d{4}", year) else "",
        "copies": int(copies) if copies.isdigit() else None,
        "libol_id": libol if libol.isdigit() else "",
        **info_fields(str(raw.get("Info") or "")),
    }


def reading_list_markdown(items: list[dict[str, Any]]) -> list[str]:
    if not items:
        return []
    lines = ["", "## Giáo trình và tài liệu tham khảo", "",
             "| # | Tài liệu | Loại | Nhà xuất bản | Năm | Số bản | DDC | Libol |", "|---|---|---|---|---|---|---|---|"]
    for number, item in enumerate(items, start=1):
        libol = f"[{item['libol_id']}]({LIBOL_RECORD.format(id=item['libol_id'])})" if item.get("libol_id") else ""
        cells = [str(number), item.get("title", ""), MATERIAL_LABELS.get(item.get("type", ""), ""),
                 item.get("publisher", ""), item.get("year", ""),
                 "" if item.get("copies") is None else str(item["copies"]), item.get("ddc", ""), libol]
        lines.append("| " + " | ".join(cell.replace("|", "/") for cell in cells) + " |")
    return lines


class LibopacSource(Source):
    name = "libopac"

    async def run(self) -> None:
        ctx = self.ctx
        self.base = str(ctx.settings.get("base") or BASE)
        try:
            tree_html = (await ctx.http.get(urljoin(self.base, TREE))).text
            programs_html = (await ctx.http.get(urljoin(self.base, PROGRAMS))).text
        except FetchError as error:
            ctx.fail("tree", urljoin(self.base, TREE), stage="page", error=error)
            return
        tree = parse_tree(tree_html)
        if not tree:
            ctx.fail("tree", urljoin(self.base, TREE), stage="parse", error="course tree (var data) not found")
            return
        ctx.checkpoint.mark("tree", url=urljoin(self.base, TREE), kind="page")
        program_rows = parse_programs(programs_html)
        courses = self.categories(tree, program_rows)
        if only := [slugify(str(value)) for value in ctx.settings.get("only_programs") or []]:
            courses = {mon: rows for mon, rows in courses.items()
                       if any(o == m["program_id"] or o in slugify(m["program"]) for m in rows for o in only)}
        ctx.stats["courses_listed"] = len(courses)
        for mon_id, memberships in courses.items():
            if ctx.limit_reached:
                break
            await self.course(mon_id, memberships)

    # ------------------------------------------------------------------------- categories
    def categories(self, tree: list[dict[str, Any]], program_rows: dict[str, dict[str, str]]
                   ) -> dict[str, list[dict[str, str]]]:
        """Emit faculty / program categories; course id → the programs listing it."""
        ctx = self.ctx
        ctx.emit_category(new_category(self.name, ROOT_CATEGORY, name=ROOT_NAME, kind="navigation", path=[ROOT_NAME],
                                       url=urljoin(self.base, TREE)))
        courses: dict[str, list[dict[str, str]]] = {}
        for faculty in tree:
            faculty_id = str(faculty.get("id", "")).removeprefix("khoa_")
            faculty_name = str(faculty.get("name", "")).strip()
            ctx.emit_category(new_category(self.name, f"faculty/{faculty_id}", name=faculty_name, kind="organization",
                                           path=[ROOT_NAME, faculty_name], parent_local_id=ROOT_CATEGORY))
            for program in faculty.get("children") or []:
                program_id = str(program.get("id", "")).removeprefix("ctdt_")
                program_name = str(program.get("name", "")).strip()
                row = program_rows.get(program_id, {})
                moet = next((value for key, value in row.items() if key.casefold().startswith("ký hiệu")), "")
                start_year = next((value for key, value in row.items() if "năm" in key.casefold()), "")
                ctx.emit_category(new_category(
                    self.name, f"program/{program_id}", name=program_name, kind="program",
                    path=[ROOT_NAME, faculty_name, program_name], parent_local_id=f"faculty/{faculty_id}",
                    url=urljoin(self.base, f"index.php?controller=ChuongTrinhDaoTao&action=thongke&id_ctdt={program_id}"),
                    notation=moet, start_year=start_year))
                for course in program.get("children") or []:
                    mon_id = str(course.get("id", "")).removeprefix("mon_")
                    if mon_id.isdigit():
                        courses.setdefault(mon_id, []).append({
                            "faculty_id": faculty_id, "faculty": faculty_name, "program_id": program_id,
                            "program": program_name, "moet_code": moet, "start_year": start_year,
                            "tree_name": str(course.get("name", "")).strip(),
                        })
        return courses

    # ------------------------------------------------------------------------- one course
    async def course(self, mon_id: str, memberships: list[dict[str, str]]) -> None:
        ctx = self.ctx
        key = f"mon:{mon_id}"
        state = ctx.checkpoint.get(key)
        if state and state["status"] == "done" and not ctx.refresh and "course" in state["data"]:
            cached = state["data"]
            raw = str(cached["course"].get("KyHieu") or "").strip()
            # Saved before printed codes were cleaned ("MATH 133101"): its syllabus was never looked up.
            stale = "code" not in cached and raw != course_code(cached["course"]) and \
                COURSE_CODE.fullmatch(course_code(cached["course"]))
            if not stale:
                self.emit_course(mon_id, memberships, cached)
                return
        course_url = urljoin(self.base, COURSE.format(id=mon_id))
        try:
            course = await ctx.http.get_json(course_url)
            reading = await ctx.http.get_json(urljoin(self.base, READING_LIST.format(id=mon_id)))
        except (FetchError, ValueError) as error:
            ctx.fail(key, course_url, stage="fetch", error=error)
            return
        if not isinstance(course, dict):
            ctx.fail(key, course_url, stage="parse", error=f"course JSON is {type(course).__name__}")
            return
        code = course_code(course)
        syllabus = await self.syllabus(code, mon_id) if COURSE_CODE.fullmatch(code) else None
        data = {"course": course, "reading": reading if isinstance(reading, list) else [], "syllabus": syllabus,
                "code": code}
        self.emit_course(mon_id, memberships, data)  # records first, then the key is done
        ctx.checkpoint.mark(key, url=course_url, kind="course", **data)

    async def syllabus(self, code: str, mon_id: str) -> dict[str, Any] | None:
        """FileRef of ``assets/files/<code>.pdf``; None when the library has none (404)."""
        ctx = self.ctx
        url = urljoin(self.base, SYLLABUS.format(code=code))
        try:
            return await ctx.files.download(url, "libopac/syllabi", name=f"{code}.pdf", role="syllabus",
                                            referer=urljoin(self.base, TREE), accept={".pdf", "application/pdf"})
        except FetchError as error:
            if is_skip(error):
                ctx.stats["syllabus_absent"] += 1
                return None
            ctx.fail(f"syllabus:{code}", url, stage="download", error=error, context={"mon": mon_id})
            return None

    def syllabus_facts(self, syllabus: dict[str, Any], code: str) -> dict[str, Any]:
        """``parse_syllabus`` of the stored PDF plus ``parse``: parsed | no_text_layer | unreadable
        (``code_mismatch`` when the PDF prints another course code)."""
        ctx = self.ctx
        try:
            text = syllabus_text(ctx.root / syllabus["path"])
        except (OSError, pdfium.PdfiumError) as error:
            ctx.stats["syllabus_unreadable"] += 1
            return {"parse": "unreadable", "error": str(error)[:200]}
        if not text.strip():
            ctx.stats["syllabus_no_text_layer"] += 1
            return {"parse": "no_text_layer"}
        facts = parse_syllabus(text)
        facts["parse"] = "parsed"
        if facts.get("code") and facts["code"] not in (code, f"{code}E"):  # …E: the English version
            facts["parse"] = "code_mismatch"
            ctx.stats["syllabus_code_mismatch"] += 1
        ctx.stats["syllabus_parsed"] += 1
        return facts

    def emit_course(self, mon_id: str, memberships: list[dict[str, str]], data: dict[str, Any]) -> None:
        ctx = self.ctx
        course = data["course"]
        code = course_code(course)
        name = str(course.get("TenMon") or "").strip() or memberships[0]["tree_name"]
        local = code if COURSE_CODE.fullmatch(code) else f"mon-{mon_id}"
        if local != f"mon-{mon_id}":  # stored under mon-<id> while its printed code was not cleaned
            ctx.records.delete(f"{self.name}:course/mon-{mon_id}")
            ctx.categories.delete(f"{self.name}:course/mon-{mon_id}")
        owner = ctx.checkpoint.get(f"code:{local}")
        if owner is None:
            ctx.checkpoint.mark(f"code:{local}", kind="code", mon=mon_id)
        elif owner["data"].get("mon") != mon_id:  # two guidebook ids carry the same course code
            local = f"{local}-mon{mon_id}"
        program_ids = list(dict.fromkeys(f"program/{m['program_id']}" for m in memberships))
        faculties = list(dict.fromkeys(m["faculty"] for m in memberships))
        if len(program_ids) == 1:
            membership = memberships[0]
            category = new_category(self.name, f"course/{local}", name=name, kind="course",
                                    path=[ROOT_NAME, membership["faculty"], membership["program"], name],
                                    parent_local_id=program_ids[0], notation=code)
        else:
            category = new_category(self.name, f"course/{local}", name=name, kind="course", path=[ROOT_NAME, name],
                                    notation=code, related=[f"{self.name}:{p}" for p in program_ids])
        ctx.emit_category(category)
        reading_raw = data.get("reading") or []
        reading = [reading_item(item) for item in reading_raw if isinstance(item, dict)]
        levels = {MOET_LEVEL.get(m["moet_code"][:1], "") for m in memberships if m.get("moet_code")}
        single = len(program_ids) == 1
        syllabus = data.get("syllabus")
        if syllabus and not syllabus.get("path"):  # dry run: not downloaded, existence unknown
            syllabus = None
        facts = self.syllabus_facts(syllabus, code) if syllabus else {}
        normalized = {
            "title": f"{name} ({code})" if code else name,
            "abstract": facts.get("description", ""),
            "document_type": "giao_trinh_bai_giang",
            "language": "vi",
            "identifiers": {"course_code": code},
            "access": "public",
            "course": {"code": code, "name": name, "name_en": facts.get("name_en", ""),
                       "credits": facts.get("credits")},
            "credits_raw": facts.get("credits_raw", ""),
            "prerequisite_courses": facts.get("prerequisite_courses", ""),
            "prior_courses": facts.get("prior_courses", ""),
            "syllabus_parse": facts.get("parse", ""),
            "faculty": faculties[0] if len(faculties) == 1 else "",
            "program": {"name": memberships[0]["program"], "moet_code": memberships[0]["moet_code"],
                        "start_year": memberships[0]["start_year"]} if single else {},
            "degree_level": levels.pop() if len(levels) == 1 else "",
            "programs": [{"name": m["program"], "moet_code": m["moet_code"], "faculty": m["faculty"],
                          "start_year": m["start_year"]} for m in memberships],
            "reading_list": reading,
            "related_records": [f"libol:{item['libol_id']}" for item in reading if item.get("libol_id")],
        }
        categories = [*program_ids, f"course/{local}"]
        source_page = urljoin(self.base, TREE)
        source_metadata = {"mon_id": mon_id, "course": course, "reading_list": reading_raw, "tree": memberships}
        body = [f"# {name} ({code})" if code else f"# {name}", "", f"- Mã học phần: {code}" if code else None,
                f"- Tên tiếng Anh: {facts['name_en']}" if facts.get("name_en") else None,
                f"- Số tín chỉ: {facts['credits_raw']}" if facts.get("credits_raw") else None,
                f"- Môn học tiên quyết: {facts['prerequisite_courses']}" if facts.get("prerequisite_courses") else None,
                f"- Môn học trước: {facts['prior_courses']}" if facts.get("prior_courses") else None,
                "- Thuộc chương trình đào tạo: " + "; ".join(
                    f"{m['program']}" + (f" ({m['moet_code']})" if m.get("moet_code") else "") for m in memberships)]
        if syllabus and syllabus.get("url"):
            body.append(f"- Đề cương chi tiết: {syllabus['url']}")
        if facts.get("description"):
            body += ["", "## Mô tả học phần", "", facts["description"]]
        body += reading_list_markdown(reading)
        ctx.emit(new_record(
            self.name, f"course/{local}", kind="record", url=urljoin(self.base, COURSE.format(id=mon_id)),
            source_page=source_page, source_metadata=source_metadata, normalized=normalized, categories=categories,
            body_markdown="\n".join(line for line in body if line is not None),
        ))
        if syllabus:
            ctx.emit(new_record(
                self.name, f"syllabus/{local}", kind="file", url=syllabus.get("url", ""), source_page=source_page,
                files=[{**syllabus, "role": "syllabus"}],
                source_metadata={"mon_id": mon_id, "course": course, "tree": memberships},
                normalized={**{k: v for k, v in normalized.items() if k not in ("reading_list", "related_records")},
                            "title": f"Đề cương học phần {name}" + (f" ({code})" if code else ""),
                            "document_type": "de_cuong"},
                categories=categories,
            ))


SOURCE = LibopacSource

__all__ = ["SOURCE", "LibopacSource", "info_fields", "parse_programs", "parse_syllabus", "parse_tree",
           "reading_item", "syllabus_text"]
