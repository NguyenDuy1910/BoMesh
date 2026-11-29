"""stiao.hcmute.edu.vn — Phòng Khoa học Công nghệ (science & technology office): research projects
and lecturers' publications.

Discovery is GET-only on the old ASP.NET CMS (``_oldcms``). Topics (``topics`` setting): Đề tài NCKH
(cấp Trường; one article per year linking the year's Excel lists), Đề tài NCKH cấp Bộ and its yearly
subtopics (one article per ministry project, code as title), Công trình khoa học (yearly Excel lists
of lecturers' papers), Đề tài Sinh viên (student project lists, Excel or PDF).

Records:

* ``stiao:project/<code>`` — one per research project, merged from every place that names it: the
  ministry project's own article ("Tên đề tài / Mã số / Chủ nhiệm / Kinh phí / Thời gian thực hiện /
  Tình trạng", results-summary PDF attached) and every row of the Excel / text-PDF lists (registration,
  approval and acceptance lists repeat a project). The raw article fields and every source row are kept
  in ``source_metadata``; normalised fields take the first value found (article first, then lists in
  discovery order — newest articles first). Projects without a code are keyed by title + PI.
* ``stiao:publication/<hash of title + year>`` — one per paper of the "Danh sách bài báo khoa học giảng
  viên" lists (title, authors, journal/proceedings, year, indexing class from "Ghi chú").
* ``stiao:article/<guid>`` — every other article of the topics (the yearly list announcements, student
  competition news …) with its attachments.

Lists go through ``_sheets`` (Excel) and ``_pdftable`` (text PDFs; scanned decisions stay documents).
Student ids, e-mails and phone numbers in the lists are dropped there. Merged rows live in the
checkpoint (``project:<code>`` / ``pub:<hash>`` items) so a resumed or incremental run keeps every
source row; changed items are re-emitted at the end of the run.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from script.ingestion_prod.crawl.base import Source, new_category, new_record
from script.ingestion_prod.crawl.sources import _oldcms as cms
from script.ingestion_prod.crawl.sources import _pdftable
from script.ingestion_prod.crawl.sources._sheets import (
    SheetRow,
    read_rows,
    split_people,
)
from script.ingestion_prod.crawl.text import classify_kind, slugify

BASE = "https://stiao.hcmute.edu.vn/"
TOPIC_PROJECTS = "1ad71244-6351-46ba-9b57-cd58e7cb62ed"
MINISTRY_TOPICS = (
    "ee071324-1eed-42a9-ae02-d4c472796729",  # Đề tài NCKH cấp Bộ (= its 2019 item)
    "f939bbe3-bdb5-48ef-83a4-6cb51d7ba7a0",  # 2020
    "a39cf2ce-a7e2-4f54-aa57-17e5ff822b17",  # 2021
    "1b79be8d-a88d-4cf0-aa0a-7a85273d7c7a",  # 2022
    "4d8dd410-1823-4ab9-aa90-b9623d0f9274",  # 2023
    "7f4a1865-80a8-49b1-982c-745f83f7b100",  # 2024
)
TOPIC_PUBLICATIONS = "04d2c5c0-3fd6-476a-b851-6871705dc8ab"
TOPIC_STUDENT_PROJECTS = "73b6d7b0-b345-4022-a64d-5773520b1a16"
DEFAULT_TOPICS = (TOPIC_PROJECTS, *MINISTRY_TOPICS, TOPIC_PUBLICATIONS, TOPIC_STUDENT_PROJECTS)
LIST_EXTS = (".xls", ".xlsx")
PDF_TABLE_MAX = 30 << 20  # bigger PDFs are scans

PROJECT_LABELS: tuple[tuple[str, re.Pattern[str]], ...] = tuple((name, re.compile(pattern, re.IGNORECASE)) for name, pattern in (
    ("title", r"^t[êe]n (đề tài|nhiệm vụ|dự án)"),
    ("code", r"^m[ãa] s[ốo]"),
    ("pi", r"^ch[ủu] nhi[ệe]m|^ch[ủu] tr[ìi]"),
    ("members", r"^th[àa]nh vi[êe]n"),
    ("budget", r"^kinh ph[íi]"),
    ("period", r"^th[ờo]i gian"),
    ("status", r"^t[ìi]nh tr[ạa]ng"),
    ("documents", r"t[àa]i li[ệe]u"),
))
# (key, name, matcher on code, matcher on the list's texts) — first match wins.
LEVELS: tuple[tuple[str, str, str, str], ...] = (
    ("bo", "Đề tài cấp Bộ", r"^B\d{4}", ""),
    ("chuong_trinh_bo", "Chương trình cấp Bộ", r"^CT\d{4}", ""),
    ("nafosted", "Đề tài Quỹ NAFOSTED (cấp Nhà nước)", r"^\d{3}-\d{2}-\d{4}", ""),
    ("sinh_vien", "Đề tài sinh viên", r"^SV\d{4}", ""),
    ("htqt", "Đề tài hợp tác quốc tế", "", r"htqt|hop-tac-quoc-te"),
    ("tinh", "Đề tài cấp tỉnh/thành phố", "", r"cap-tinh|cap-so|so-khcn"),
    ("nafosted", "Đề tài Quỹ NAFOSTED (cấp Nhà nước)", "", r"nafosted|nafoste|cap-nha-nuoc"),
    ("bo", "Đề tài cấp Bộ", "", r"cap-bo"),
    ("truong", "Đề tài cấp Trường", r"^T\d{4}", r"cap-truong|trong-diem|giang-vien-tre|gv-tre|pbl|ncs|hvch"),
    ("sinh_vien", "Đề tài sinh viên", "", r"sinh-vien|(^|-)sv(-|$)"),
)
T_SUFFIX = re.compile(r"^T\d{4}-+\d+([A-ZĐ]+)$")  # T2021-01TĐ → TĐ (trọng điểm), GVT, NCS, NTĐ, PBL …
CODE_YEAR = re.compile(r"^(?:B|T|SV|CT)(\d{4})")
UNIT_PREFIX = re.compile(r"(?i)^(khoa|viện|trung tâm|bộ môn|phòng)\b")


def code_key(code: str) -> str:
    """"B2019.SPK.06" → "B2019-SPK-06", "T2021-01TĐ" → "T2021-01TD", "T2017--01GVT" → "T2017-01GVT"."""
    key = re.sub(r"[^A-Z0-9]+", "-", slugify(code, 80).upper()).strip("-")
    return re.sub(r"^(B|T|SV|CT)-(\d{4})", r"\1\2", key)


def _hash(*parts: str) -> str:
    return hashlib.sha1("|".join(slugify(p, 400) for p in parts).encode()).hexdigest()[:16]


def level_of(code: str, texts: str) -> tuple[str, str]:
    key = code_key(code) if code else ""
    slug = slugify(texts, 600)
    for level, name, by_code, by_text in LEVELS:
        if (by_code and key and re.search(by_code, key)) or (by_text and re.search(by_text, slug)):
            return level, name
    return "", ""


def budget_vnd(value: str, unit: str) -> int | None:
    """Budget in VND when the unit is printed (or the number is written in full đồng), else None."""
    text = (value or "").strip().split("\n")[0].strip()
    if re.fullmatch(r"\d{1,3}(?:[.,\s]\d{3})+", text):  # 450.000.000 / 2,000,000
        number: float = int(re.sub(r"\D", "", text))
    elif re.fullmatch(r"\d+", text):
        number = int(text)
    elif re.fullmatch(r"\d+[.,]\d+", text):
        number = float(text.replace(",", "."))
    else:
        return None
    if unit == "million_vnd":
        return round(number * 1_000_000)
    if unit == "vnd" or number >= 1_000_000:
        return int(number)
    return None


def parse_project_article(text: str) -> dict[str, str]:
    """"Label: value" lines of a ministry project page, raw labels kept."""
    raw: dict[str, str] = {}
    for line in text.split("\n"):
        if ":" not in line:
            continue
        label, value = (part.strip() for part in line.split(":", 1))
        if label and len(label) <= 60:
            raw.setdefault(label.lstrip("-–• "), value)
    return raw


def topic_kind(name: str) -> str:
    slug = slugify(name, 200)
    if re.search(r"de-tai|cong-trinh|bai-bao|ly-lich|van-ban|bieu-mau|quy-trinh|iso|tai-lieu|huong-dan|"
                 r"thong-bao|muc-tieu-chat-luong|faq", slug):
        return "document_type"
    return "navigation"


class StiaoSource(Source):
    name = "stiao"

    async def run(self) -> None:
        ctx = self.ctx
        base = ctx.settings.get("base_url", BASE)
        topics = [t.lower() for t in ctx.settings.get("topics", DEFAULT_TOPICS)]
        ministry = {t.lower() for t in ctx.settings.get("ministry_topics", MINISTRY_TOPICS)}
        self.topics = cms.TopicCategories(ctx, self.name, base, topic_kind)
        self.emitted_categories: set[str] = set()
        await self.topics.load_menu(topics)
        async for article in cms.walk_topics(ctx, base, topics):
            topic = article.found_in or article.topic_id
            fields = parse_project_article(article.text)
            if (topic in ministry or article.topic_id in ministry) and self._labelled(fields, "code"):
                await self._project_article(article, fields)
            else:
                await self._article(article)
            if ctx.limit_reached:
                return
        for url in ctx.settings.get("lists", []):
            ctx.checkpoint.push(f"list:{url}", url, "list", rel_dir=f"{self.name}/lists", article_url="",
                                article_title="", topics=[])
        if ctx.refresh:
            ctx.checkpoint.reopen(kinds=("list",), statuses=("done", "skipped"))
        for item in ctx.checkpoint.pending(kind="list"):
            await self._list(item)
        for prefix in ("project:", "pub:"):
            for key in list(ctx.checkpoint.keys(status="dirty", prefix=prefix)):
                item = ctx.checkpoint.get(key)
                record = self._project_record(key, item["data"]) if prefix == "project:" else self._publication_record(key, item["data"])
                if record is not None:
                    ctx.emit(record)
                ctx.checkpoint.mark(key, "done", kind=item["kind"], **item["data"])

    # ------------------------------------------------------------------ helpers
    @staticmethod
    def _labelled(fields: dict[str, str], name: str) -> str:
        pattern = dict(PROJECT_LABELS)[name]
        return next((value for label, value in fields.items() if pattern.search(label) and value), "")

    def _category(self, local: str, name: str, kind: str, path: list[str]) -> str:
        if local not in self.emitted_categories:
            self.emitted_categories.add(local)
            self.ctx.emit_category(new_category(self.name, local, name=name, kind=kind, path=path))
        return f"{self.name}:{local}"

    def _merge(self, key: str, kind: str, part: str, value: dict[str, Any]) -> None:
        """Add one source (``article`` or a row under ``rows``) to a checkpoint item; dirty when it changed."""
        item = self.ctx.checkpoint.get(key)
        data = item["data"] if item else {"article": None, "rows": {}}
        if part == "article":
            changed = data.get("article") != value
            data["article"] = value
        else:
            row_key = f"{value['url']}|{value['sheet']}|{value['row']}"
            changed = data["rows"].get(row_key) != value
            data["rows"][row_key] = value
        if changed or item is None or self.ctx.refresh:
            self.ctx.checkpoint.mark(key, "dirty", kind=kind, **data)

    def _rel_dir(self, article: cms.Article) -> str:
        return f"{self.name}/{slugify(article.topic_name or article.found_in, 60)}/{article.article_id[:8]}"

    async def _download(self, url: str, rel_dir: str, role: str, referer: str = "",
                        article: cms.Article | None = None) -> dict[str, Any] | None:
        """The file ref, or None after recording the failure — under the article's key when there is one,
        so retry-failed re-reads the article and its attachments."""
        try:
            return await self.ctx.files.download(url, rel_dir, role=role, referer=referer or None)
        except Exception as error:  # noqa: BLE001 - recorded; the record keeps its other parts
            key = f"article:{article.article_id}" if article else f"file:{url}"
            self.ctx.fail(key, url, stage="download", error=str(error), context={"article": referer})
            if article:
                article.failed = f"download: {error}"
            return None

    async def _bytes(self, url: str, ref: dict[str, Any], limit: int) -> bytes | None:
        path = self.ctx.root / ref["path"] if ref.get("path") else None
        if path is not None and path.is_file():
            return path.read_bytes() if path.stat().st_size <= limit else None
        if not self.ctx.dry_run:
            return None
        response = await self.ctx.http.get(url, max_bytes=limit)  # dry-run: nothing was stored
        return response.content

    # ------------------------------------------------------------------ articles
    async def _project_article(self, article: cms.Article, raw: dict[str, str]) -> None:
        files, attachments = [], []
        for link in article.documents:
            slug = slugify(f"{link.text} {link.context} {Path(unquote(urlsplit(link.url).path)).stem}", 300)
            role = "summary" if re.search(r"ket-qua-nghien-cuu|thong-tin-ket-qua|tom-tat", slug) else "attachment"
            ref = await self._download(link.url, self._rel_dir(article), role, article.url, article)
            attachments.append({"url": link.url, "link_text": link.text, "role": role, "path": (ref or {}).get("path", "")})
            if ref:
                files.append(ref)
        code = self._labelled(raw, "code") or article.title
        self._merge(f"project:{code_key(code)}", "project", "article", {
            "article_id": article.article_id, "url": article.url, "title": article.title, "posted": article.posted,
            "topic_id": article.topic_id, "topic_name": article.topic_name, "found_in": article.found_in,
            "fields": raw, "attachments": attachments, "files": files, "categories": self.topics.of(article),
        })

    async def _article(self, article: cms.Article) -> None:
        """A generic article record; its lists (Excel always, PDFs for table reading) are queued as
        ``list:<url>`` checkpoint items, read after the walk (and again on --refresh)."""
        files, attachments = [], []
        topics = self.topics.of(article)
        for link in article.documents:
            is_sheet = link.url.lower().endswith(LIST_EXTS)
            ref = await self._download(link.url, self._rel_dir(article), "catalogue" if is_sheet else "attachment",
                                       article.url, article)
            attachments.append({"url": link.url, "link_text": link.text, "path": (ref or {}).get("path", ""),
                                "role": "catalogue" if is_sheet else "attachment"})
            if ref:
                files.append(ref)
            if ref and (is_sheet or link.url.lower().endswith(".pdf")):
                self.ctx.checkpoint.push(f"list:{link.url}", link.url, "list", rel_dir=self._rel_dir(article),
                                         article_url=article.url, article_title=article.title, topics=topics)
        posted = cms.posted_date(article.posted)
        normalized = {"title": article.title, "issued": posted, "document_type": classify_kind(article.title),
                      "access": "public"}
        body = "\n".join([f"# {article.title}", "", f"- **Chuyên mục:** {article.topic_name}",
                          f"- **Ngày đăng:** {article.posted}" if article.posted else "", "",
                          article.markdown or article.text, "", f"Nguồn: <{article.url}>"]).strip() + "\n"
        kind = "file" if any(ref.get("role") != "catalogue" for ref in files) else "record"
        self.ctx.emit(new_record(
            self.name, f"article/{article.article_id}", kind=kind, url=article.url,
            source_page=cms.topic_url(BASE, article.found_in) if article.found_in else "", files=files,
            source_metadata={"article_id": article.article_id, "article_title": article.title, "posted": article.posted,
                             "topic_id": article.topic_id, "topic_name": article.topic_name,
                             "found_in_topic": article.found_in, "attachments": attachments},
            normalized=normalized, categories=topics, body_markdown=body,
        ))

    # ------------------------------------------------------------------ lists
    async def _list(self, item: dict[str, Any]) -> None:
        ctx = self.ctx
        key, url, origin = item["key"], item["url"], item["data"]
        name = Path(unquote(urlsplit(url).path)).name
        is_sheet = url.lower().endswith(LIST_EXTS)
        ref = await self._download(url, origin.get("rel_dir") or f"{self.name}/lists",
                                   "catalogue" if is_sheet else "attachment", origin.get("article_url", ""))
        if ref is None:
            ctx.checkpoint.failed(key, "download failed")
            return
        try:
            data = await self._bytes(url, ref, 60 << 20 if is_sheet else PDF_TABLE_MAX)
            if data is None:
                ctx.checkpoint.mark(key, "skipped", url=url, kind="list", **{**origin, "reason": "not local or too large"})
                return
            rows = list(read_rows(data, name) if is_sheet else _pdftable.read_rows(data, name))
        except Exception as error:  # noqa: BLE001 - one broken list must not stop the others
            ctx.fail(key, url, stage="list", error=str(error))
            ctx.checkpoint.failed(key, str(error))
            return
        topics = origin.get("topics", [])
        projects = publications = 0
        for row in rows:
            source = {
                "workbook": name, "url": url, "path": ref.get("path", ""), "sha256": ref.get("sha256", ""),
                "sheet": row.sheet, "row": row.row, "fields": row.raw, "values": row.fields,
                "faculty": row.faculty, "section": row.section, "caption": row.caption,
                "extraction": row.extra.get("extraction", "excel"), "article_url": origin.get("article_url", ""),
                "article_title": origin.get("article_title", ""), "topics": topics,
            }
            if self._is_publication(row):
                year = row.fields.get("year", "")
                self._merge(f"pub:{_hash(row.fields['title'], year)}", "publication", "rows", source)
                publications += 1
            else:
                code = row.fields.get("code", "")
                key_part = code_key(code) if code and re.search(r"\d", code) else f"x-{_hash(row.fields['title'], row.fields.get('pi', ''))}"
                self._merge(f"project:{key_part}", "project", "rows", source)
                projects += 1
        ctx.checkpoint.mark(key, "done", url=url, kind="list", **{**origin, "rows": len(rows)})
        ctx.event("list", url=url, rows=len(rows), projects=projects, publications=publications)

    @staticmethod
    def _is_publication(row: SheetRow) -> bool:
        return bool(row.fields.get("authors") or row.fields.get("journal")) and not row.fields.get("pi")

    # ------------------------------------------------------------------ records
    def _project_record(self, key: str, data: dict[str, Any]) -> dict[str, Any] | None:
        article = data.get("article") or None
        rows = list(data.get("rows", {}).values())
        if not article and not rows:
            return None
        values: list[dict[str, str]] = [row["values"] for row in rows]

        def first(name: str) -> str:
            return next((v[name] for v in values if v.get(name)), "")

        afields = article["fields"] if article else {}
        code = self._labelled(afields, "code") or first("code")
        title = self._labelled(afields, "title") or first("title")
        pi_text = self._labelled(afields, "pi") or first("pi")
        texts = " ".join([article["topic_name"] if article else ""] +
                         [f"{r['workbook']} {r['sheet']} {r['caption']} {r['section']}" for r in rows[:3]])
        level, level_name = level_of(code, texts)
        faculty = next((r["faculty"] for r in rows if r.get("faculty")), "") or first("faculty")
        supervisors = [p for p in split_people(first("supervisor")) if not re.match(r"(?i)^(khoa|viện|trung tâm)\b", p)]
        budget_text = self._labelled(afields, "budget") or first("budget")
        budget_unit = "vnd" if afields and re.search(r"(?i)đồng|vnđ", budget_text) else first("budget_unit")
        budget_number = re.sub(r"(?i)\s*(đồng|vnđ|vnd)\s*$", "", budget_text)
        score, grade = first("score"), first("grade")
        if "\n" in score and not grade:
            score, grade = (part.strip() for part in score.split("\n", 1))
        status = self._labelled(afields, "status") or first("status")
        if not status and any(re.search(r"(?i)\bh[ủu]y\b", v.get("note", "")) for v in values):
            status = "Hủy"
        year = (CODE_YEAR.match(code_key(code)) or [None, ""])[1] if code else ""
        t_suffix = T_SUFFIX.match(re.sub(r"\s+", "", code.upper())) if code else None
        files = list(article.get("files", [])) if article else []
        normalized = {
            "title": title, "authors": split_people(pi_text), "supervisors": supervisors,
            "abstract": first("objectives"), "document_type": "nghien_cuu",
            "access": "public" if files else "metadata_only", "faculty": faculty,
            "identifiers": {"document_number": code}, "project_code": code,
            "funding_level": level, "funding_level_name": level_name,
            "project_type": t_suffix.group(1) if t_suffix else "",
            "members": split_people(self._labelled(afields, "members") or first("members")),
            "budget_vnd": budget_vnd(budget_number, budget_unit), "period": self._labelled(afields, "period") or first("period"),
            "status": status, "score": score, "grade": grade, "year": year, "partner": first("partner"),
            "contract_number": first("contract"),
        }
        categories = list(article.get("categories", [])) if article else []
        for row in rows:
            categories.extend(row.get("topics", []))
        if level:
            categories.append(self._category(f"level:{level}", level_name, "document_type", ["Đề tài", level_name]))
        if faculty:
            categories.append(self._category(f"unit:{slugify(faculty)}", faculty, "organization", [faculty]))
        facts = [("Mã số", code), ("Cấp", level_name), ("Chủ nhiệm", pi_text.replace("\n", "; ")),
                 ("Thành viên", "; ".join(normalized["members"])), ("Người hướng dẫn", "; ".join(supervisors)),
                 ("Đơn vị", faculty), ("Kinh phí", budget_text), ("Thời gian thực hiện", normalized["period"]),
                 ("Tình trạng", status), ("Điểm", score), ("Xếp loại", grade), ("Đối tác", normalized["partner"])]
        body = [f"# {title}", ""] + [f"- **{k}:** {v}" for k, v in facts if v]
        for label, text in (("Mục tiêu và nội dung", first("objectives")), ("Kết quả dự kiến / sản phẩm", first("outputs")),
                            ("Kết quả đạt được", first("achieved"))):
            if text:
                body += ["", f"## {label}", "", text]
        body += ["", "## Nguồn", ""]
        if article:
            body.append(f"- Trang đề tài: <{article['url']}>")
        body += [f"- {r['workbook']} — {r['sheet']}, dòng {r['row']}" + (f" (tin: {r['article_title']})" if r.get("article_title") else "")
                 for r in rows]
        source_metadata = {"article": article and {k: v for k, v in article.items() if k not in ("files", "categories")},
                           "rows": rows}
        url = article["url"] if article else rows[0]["url"]
        source_page = (article or {}).get("url", "") or rows[0].get("article_url", "")
        return new_record(self.name, f"project/{key.split(':', 1)[1]}", kind="file" if files else "record", url=url,
                          source_page=source_page, files=files, source_metadata=source_metadata,
                          normalized=normalized, categories=categories, body_markdown="\n".join(body).strip() + "\n")

    def _publication_record(self, key: str, data: dict[str, Any]) -> dict[str, Any] | None:
        rows = list(data.get("rows", {}).values())
        if not rows:
            return None
        values = [row["values"] for row in rows]

        def first(name: str) -> str:
            return next((v[name] for v in values if v.get(name)), "")

        title, year = first("title"), first("year")
        scope = ""
        for row in rows:
            slug = slugify(f"{row['sheet']} {row['caption']}", 300)
            if "quoc-te" in slug:
                scope = "international"
            elif "trong-nuoc" in slug:
                scope = scope or "domestic"
        scope_name = {"international": "Bài báo quốc tế", "domestic": "Bài báo trong nước"}.get(scope, "")
        # "Ghi chú 1" holds the indexing class ("SCIE (Q1)", "danh mục HĐGSNN"); "Ghi chú 2" a month.
        notes = [n for n in dict.fromkeys(
            next((v for k, v in row["fields"].items() if slugify(k) == "ghi-chu-1"), "") or row["values"].get("note", "")
            for row in rows) if n]
        normalized = {
            "title": title, "authors": split_people(first("authors").replace("*", "")),
            "issued": year if re.fullmatch(r"(19|20)\d{2}", year or "") else "",
            "document_type": "nghien_cuu", "access": "metadata_only", "venue": first("journal"),
            "indexing": notes[0] if notes else "", "publication_scope": scope,
        }
        categories = []
        for row in rows:
            categories.extend(row.get("topics", []))
        if scope:
            categories.append(self._category(f"publications:{scope}", scope_name, "document_type", ["Bài báo khoa học", scope_name]))
        facts = [("Tác giả", first("authors")), ("Tạp chí / kỷ yếu", first("journal")), ("Năm", year),
                 ("Phân loại", "; ".join(notes)), ("Phạm vi", scope_name)]
        body = [f"# {title}", ""] + [f"- **{k}:** {v}" for k, v in facts if v] + ["", "## Nguồn", ""]
        body += [f"- {r['workbook']} — {r['sheet']}, dòng {r['row']}" for r in rows]
        return new_record(self.name, f"publication/{key.split(':', 1)[1]}", kind="record", url=rows[0]["url"],
                          source_page=rows[0].get("article_url", ""), source_metadata={"rows": rows},
                          normalized=normalized, categories=categories, body_markdown="\n".join(body).strip() + "\n")


SOURCE = StiaoSource

__all__ = ["SOURCE", "StiaoSource", "budget_vnd", "code_key", "level_of"]
