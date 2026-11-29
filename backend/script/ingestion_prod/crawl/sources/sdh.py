"""sdh.hcmute.edu.vn — Viện Sau đại học (graduate school): dissertations, defenses, thesis catalogues.

Discovery is GET-only on the old ASP.NET CMS (see ``_oldcms``): each configured topic page, then the
"Các tin khác" chain of every article. Topics (``topics`` setting, TopicId GUIDs):

* Toàn văn Luận án Tiến sĩ, Bảo vệ LATS cấp Khoa/Viện, Bảo vệ LATS cấp Trường — one record per
  article. The body is a numbered block ("1/ Tên luận án: … 2/ Thuộc chuyên ngành: … – Mã ngành:
  9520201, Khóa: 2021 - 2024 3/ NCS thực hiện: … 4/ Thời gian tổ chức Phiên họp đánh giá LATS cấp
  Trường: … 5/ Địa điểm: …") parsed into title, major + MOET code, cohort, candidate, supervisors
  (when printed), defense level and date. Attachments are typed from their link text, the text
  before the link and the file name: full text, summary (vi/en), information page ("những đóng góp
  mới"), publication list. Files go through ``ctx.files`` (already crawled ones are reused by URL /
  SHA-256, never fetched twice).
* Danh mục LATS & LVTN thạc sĩ — the two Excel catalogues it links (PhD titles; master's titles
  1995–2018) become one metadata-only record per row. Candidate/student ids are dropped; names,
  titles, supervisors, major and cohort are kept. A PhD row's MOET code comes from the dissertation
  pages of the same major (never guessed).

Other topics (Thông báo, Tin tức, Thông tin tốt nghiệp, …) can be added to ``topics``; their
articles become generic article records (title, posting date, body, attachments).
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from script.ingestion_prod.crawl.base import Source, new_category, new_record
from script.ingestion_prod.crawl.sources import _oldcms as cms
from script.ingestion_prod.crawl.sources._sheets import (
    SheetRow,
    read_rows,
    split_people,
)
from script.ingestion_prod.crawl.text import classify_kind, normalize_date, slugify

BASE = "https://sdh.hcmute.edu.vn/"
TOPIC_FULLTEXT = "711102db-44ce-450d-94ed-c92f35f2f6dd"
TOPIC_DEFENSE_UNIT = "6fa0138f-dcc1-448a-92eb-ea6ffe1041b0"
TOPIC_DEFENSE_UNIVERSITY = "13cd6295-4746-43c4-af7e-7f6dcf568db2"
TOPIC_CATALOGUE = "9f0df9f9-1b9c-4a2b-a7b8-cc777ce6e7a4"
DEFAULT_TOPICS = (TOPIC_FULLTEXT, TOPIC_DEFENSE_UNIT, TOPIC_DEFENSE_UNIVERSITY, TOPIC_CATALOGUE)
THESIS_TOPICS = frozenset({TOPIC_FULLTEXT, TOPIC_DEFENSE_UNIT, TOPIC_DEFENSE_UNIVERSITY})
WORKBOOK_EXTS = (".xls", ".xlsx")

# Attachment type from (link text, text before the link, block lead, file name) — slugified.
ATTACHMENT_RULES: tuple[tuple[str, re.Pattern[str]], ...] = tuple((name, re.compile(pattern)) for name, pattern in (
    ("info", r"dong-gop|diem-moi|trang-thong-tin|thong-tin-(luan-an|la)(-|$)|new-contribution"),
    ("publications", r"cong-trinh|cong-bo|bai-bao"),
    ("summary", r"tom-tat|summary|abstract"),
    ("fulltext", r"noi-dung-luan-an|toan-van|luan-an|(^|-)lats(-|$)|(^|-)la(-|$)|dissertation|thesis"),
    ("catalogue", r"danh-sach|danh-muc|(^|-)ds(-|$)"),
))
ROLE = {"fulltext": "fulltext", "summary": "summary", "info": "abstract", "publications": "attachment",
        "catalogue": "catalogue"}
LANG_VI = re.compile(r"tieng-viet|(^|-)(vie|vn|viet|v)(-|$)|vietnamese")
LANG_EN = re.compile(r"tieng-anh|(^|-)(eng|en|english|e)(-|$)")
NUMBERED = re.compile(r"(?m)^\s*(\d{1,2})\s*(?:/|\.(?=\s))\s*")  # "1/ Tên luận án:" (older pages: "1. Tên …")
LABELS: tuple[tuple[str, re.Pattern[str]], ...] = tuple((name, re.compile(pattern, re.IGNORECASE)) for name, pattern in (
    ("title", r"^t[êe]n (?:đề tài )?lu[ậa]n [áa]n"),
    ("major", r"^thu[ộo]c (?:chuy[êe]n )?ng[àa]nh|^chuy[êe]n ng[àa]nh|^ng[àa]nh"),
    ("candidate", r"^(?:ncs|nghi[êe]n c[ứu]u sinh)"),
    ("supervisors", r"h[ưu][ớo]ng d[ẫa]n"),
    ("defense", r"^th[ờo]i gian|^ng[àa]y b[ảa]o v[ệe]"),
    ("venue", r"^[đd][ịi]a [đd]i[ểe]m"),
))
MOET = re.compile(r"M[ãa]\s*(?:s[ốo]\s*)?(?:chuy[êe]n\s*)?(?:ng[àa]nh)?\s*:?\s*(\d{7,8})\b", re.IGNORECASE)
COHORT = re.compile(r"Kh[óo]a(?:\s*học)?\s*:?\s*(\d{4}(?:\s*[-–]\s*\d{4})?)", re.IGNORECASE)
LEVEL = re.compile(r"c[ấa]p\s+(tr[ưu][ờo]ng|[đd][ơo]n v[ịi] chuy[êe]n m[ôo]n|c[ơo] s[ởo]|khoa(?:/vi[ệe]n)?|vi[ệe]n|b[ộo] m[ôo]n)",
                   re.IGNORECASE)
TITLE_CANDIDATE = re.compile(r"\(\s*NCS\.?\s*([^)]+?)\s*\)|(?:của|cho)\s+NCS\.?\s+([^,;.(]+?)(?=\s*[,;.(]|\s+ng[àa]nh|$)",
                             re.IGNORECASE)
TITLE_MAJOR = re.compile(r"ng[àa]nh\s*:?\s+([^.,;:(–-]+?)(?=\s*(?:[-–.,;:(]|Kh[óo]a|b[ảa]o v[ệe]|v[àa]o|M[ãa]|$))",
                         re.IGNORECASE)


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip(" .;,:-–\"“”'")


def cohort_of(text: str) -> str:
    """"2021 - 2024" → "2021-2024"; a single year stays as is."""
    match = COHORT.search(text or "")
    return re.sub(r"\s*[-–]\s*", "-", match.group(1)) if match else ""


def defense_level(text: str) -> tuple[str, str]:
    """(level as printed, "university" | "unit") from "… LATS cấp Trường" / "cấp Đơn vị chuyên môn"."""
    match = LEVEL.search(text or "")
    if not match:
        return "", ""
    printed = match.group(0)
    return printed, "university" if slugify(match.group(1)).startswith("truong") else "unit"


def parse_thesis(text: str, title: str) -> tuple[dict[str, str], dict[str, Any]]:
    """(raw "label: value" items as printed, normalised thesis fields) of a dissertation page."""
    parts = NUMBERED.split(text)
    items = [parts[i + 1] for i in range(1, len(parts) - 1, 2)] if len(parts) > 2 else text.split("\n")
    raw: dict[str, str] = {}
    found: dict[str, str] = {}
    for item in items:
        item = re.sub(r"\s*\n\s*", " ", item).strip()
        if ":" not in item:
            continue
        label, value = (part.strip() for part in item.split(":", 1))
        label = label.lstrip("-– ").strip()
        if not label or len(label) > 120:
            continue
        raw.setdefault(label, value)
        for name, pattern in LABELS:
            if name not in found and pattern.search(label):
                found[name] = value
                if name == "defense":
                    found["defense_label"] = label
                break
    out: dict[str, Any] = {}
    if found.get("title"):
        out["title"] = _clean(found["title"])
    major_text = found.get("major", "")
    if major_text:
        out["major"] = _clean(re.split(r"\s*[-–;,.]?\s*M[ãa]\s*(?:s[ốo]|ng[àa]nh|chuy[êe]n ng[àa]nh)|\s*[-–;,.]\s*Kh[óo]a|;",
                                       major_text, maxsplit=1, flags=re.IGNORECASE)[0])
    if match := MOET.search(major_text) or MOET.search(text) or MOET.search(title):
        out["moet_code"] = match.group(1)
    out["cohort"] = cohort_of(major_text) or cohort_of(text) or cohort_of(title)
    if found.get("candidate"):
        out["candidate"] = _clean(re.sub(r"(?i)^(ncs\.?|nghiên cứu sinh)\s*", "", found["candidate"]))
    if found.get("supervisors"):
        out["supervisors"] = split_people(found["supervisors"])
    if found.get("defense"):
        printed, level = defense_level(found.get("defense_label", ""))
        out.update(defense_time=_clean(found["defense"]), defense_level_printed=printed, defense_level=level,
                   defense_date=normalize_date(found["defense"]))
    if found.get("venue"):
        out["venue"] = _clean(found["venue"])
    # The article title repeats the essentials; use it only for what the block did not say.
    if not out.get("candidate") and (match := TITLE_CANDIDATE.search(title)):
        out["candidate"] = _clean(match.group(1) or match.group(2))
    if not out.get("major") and (match := TITLE_MAJOR.search(title)):
        out["major"] = _clean(match.group(1))
    if not out.get("defense_level"):
        printed, level = defense_level(title)
        if level:
            out.update(defense_level_printed=printed, defense_level=level)
    if not out.get("defense_date") and (match := re.search(r"ng[àa]y\s+(\d{1,2}/\d{1,2}/\d{4})", title, re.IGNORECASE)):
        out["defense_date"] = normalize_date(match.group(1))
    return raw, {key: value for key, value in out.items() if value}


def attachment_type(link: cms.Link) -> tuple[str, str]:
    """(type, language) of a document link: type ∈ info|publications|summary|fulltext|catalogue|other."""
    name = Path(unquote(urlsplit(link.url).path)).name
    texts = [slugify(t, 300) for t in (link.text, link.context, link.lead, Path(name).stem)]
    kind = "other"
    for text in texts:
        hit = next((rule for rule, pattern in ATTACHMENT_RULES if pattern.search(text)), None)
        if hit:
            kind = hit
            break
    lang = ""
    if kind in ("summary", "info"):
        for text in (texts[0], texts[1], texts[3]):
            if LANG_VI.search(text):
                lang = "vi"
                break
            if LANG_EN.search(text):
                lang = "en"
                break
    return kind, lang


def _key(*parts: str) -> str:
    return hashlib.sha1("|".join(slugify(p, 400) for p in parts).encode()).hexdigest()[:16]


def topic_kind(name: str) -> str:
    slug = slugify(name, 200)
    if re.search(r"ctdt|chuong-trinh-dao-tao", slug):
        return "program"
    if re.search(r"luan-an|luan-van|danh-muc|bao-ve|chuyen-de|tieu-luan|bieu-mau|quy-che|quy-dinh|thong-bao|"
                 r"huong-dan|lich|tkb|thoi-khoa-bieu|ke-hoach|tot-nghiep|quy-trinh|hoc-phi", slug):
        return "document_type"
    return "navigation"


class SdhSource(Source):
    name = "sdh"

    async def run(self) -> None:
        ctx = self.ctx
        settings = ctx.settings
        base = settings.get("base_url", BASE)
        topics = [t.lower() for t in settings.get("topics", DEFAULT_TOPICS)]
        self.moet: dict[str, str] = dict(ctx.checkpoint.meta_get("moet_codes", {}))
        self.theses: dict[str, list[str]] = dict(ctx.checkpoint.meta_get("thesis_index", {}))
        self.programs: dict[str, str] = {}
        self.topics = cms.TopicCategories(ctx, self.name, base, topic_kind)
        await self.topics.load_menu(topics)
        async for article in cms.walk_topics(ctx, base, topics):
            for position, link in enumerate(article.documents):
                if link.url.lower().endswith(WORKBOOK_EXTS):  # a workbook is a catalogue, never a dissertation
                    ctx.checkpoint.push(f"catalogue:{link.url}", link.url, "catalogue", article=article.url,
                                        article_title=article.title, posted=cms.posted_date(article.posted),
                                        position=position)
            await self._article(article)
            if ctx.limit_reached:
                return
        for position, url in enumerate(settings.get("catalogues", [])):
            ctx.checkpoint.push(f"catalogue:{url}", url, "catalogue", article="", article_title="", posted="",
                                position=position)
        await self._catalogues()

    # ------------------------------------------------------------------ categories
    def _program_category(self, level: str, name: str, code: str = "") -> str:
        """``program:<level>:<major slug>``; the MOET code (when a page printed it) rides along."""
        local = f"program:{level}:{slugify(name)}"
        if self.programs.get(local) is None or (code and not self.programs[local]):
            self.programs[local] = code
            label = {"doctoral": "Tiến sĩ", "master": "Thạc sĩ"}[level]
            extra = {"moet_code": code} if code else {}
            self.ctx.emit_category(new_category(self.name, local, name=name, kind="program", path=[label, name],
                                                **extra))
        return f"{self.name}:{local}"

    # ------------------------------------------------------------------ articles
    async def _article(self, article: cms.Article) -> None:
        ctx = self.ctx
        topic = article.found_in or article.topic_id
        thesis = topic in THESIS_TOPICS or article.topic_id in THESIS_TOPICS
        raw_fields, fields = parse_thesis(article.text, article.title) if thesis else ({}, {})
        files, attachments = [], []
        rel_dir = f"{self.name}/{slugify(article.topic_name or topic, 60)}/{article.article_id[:8]}"
        for link in article.documents:
            kind, lang = attachment_type(link)
            entry = {"url": link.url, "link_text": link.text, "context": _clean(f"{link.lead} {link.context}"),
                     "type": kind, "language": lang}
            attachments.append(entry)
            if link.url.lower().endswith(WORKBOOK_EXTS):
                entry["type"] = "catalogue"
                continue  # parsed row by row; the workbook itself is a catalogue, not a document
            try:
                ref = await ctx.files.download(link.url, rel_dir, role=ROLE.get(kind, "attachment"), referer=article.url)
            except Exception as error:  # noqa: BLE001 - recorded; the record keeps the other files
                # Keyed by the article: retry-failed re-reads it (and its attachments).
                ctx.fail(f"article:{article.article_id}", link.url, stage="download", error=str(error),
                         context={"article": article.url})
                article.failed = f"download: {error}"
                entry["error"] = str(error)[:200]
                continue
            entry["path"] = ref.get("path", "")
            files.append(ref)
        posted = cms.posted_date(article.posted)
        source_metadata: dict[str, Any] = {
            "article_id": article.article_id, "article_title": article.title, "posted": article.posted,
            "topic_id": article.topic_id, "topic_name": article.topic_name, "found_in_topic": article.found_in,
            "fields": raw_fields, "attachments": attachments,
        }
        categories = self.topics.of(article)
        normalized: dict[str, Any] = {"access": "public"}
        if thesis:
            major, code = fields.get("major", ""), fields.get("moet_code", "")
            if major and code and self.moet.get(slugify(major)) != code:
                self.moet[slugify(major)] = code
                ctx.checkpoint.meta_set("moet_codes", self.moet)
            normalized.update(
                title=fields.get("title") or article.title,
                authors=[fields["candidate"]] if fields.get("candidate") else [],
                supervisors=fields.get("supervisors", []),
                issued=fields.get("defense_date", ""),
                document_type="luan_an", degree_level="doctoral",
                identifiers={"moet_code": code},
                program={"name": major, "moet_code": code},
                cohort=fields.get("cohort", ""), defense_level=fields.get("defense_level", ""),
                defense_date=fields.get("defense_date", ""), posted=posted,
            )
            if major:
                categories.append(self._program_category("doctoral", major, code))
            if fields.get("candidate") and major:
                index = self.theses.setdefault(f"{slugify(major)}|{slugify(fields['candidate'])}", [])
                record_id = f"{self.name}:article/{article.article_id}"
                if record_id not in index:
                    index.append(record_id)
                    ctx.checkpoint.meta_set("thesis_index", self.theses)
        else:
            normalized.update(title=article.title, issued=posted, document_type=classify_kind(article.title))
        body = self._markdown(article, normalized, fields)
        record = new_record(
            self.name, f"article/{article.article_id}", kind="file" if files else "record", url=article.url,
            source_page=cms.topic_url(BASE, topic) if topic else "", files=files,
            source_metadata=source_metadata, normalized=normalized, categories=categories, body_markdown=body,
        )
        ctx.emit(record)

    def _markdown(self, article: cms.Article, normalized: dict[str, Any], fields: dict[str, Any]) -> str:
        lines = [f"# {normalized.get('title') or article.title}", ""]
        facts = [
            ("Chuyên mục", article.topic_name), ("Tin đăng", article.title if normalized.get("title") != article.title else ""),
            ("Ngày đăng", article.posted), ("Nghiên cứu sinh", fields.get("candidate", "")),
            ("Chuyên ngành", fields.get("major", "")), ("Mã ngành", fields.get("moet_code", "")),
            ("Khóa", fields.get("cohort", "")), ("Người hướng dẫn", "; ".join(fields.get("supervisors", []))),
            ("Đánh giá", " — ".join(x for x in (fields.get("defense_level_printed", ""), fields.get("defense_time", "")) if x)),
            ("Địa điểm", fields.get("venue", "")),
        ]
        lines += [f"- **{label}:** {value}" for label, value in facts if value]
        lines += ["", "## Nội dung", "", article.markdown or article.text, "", f"Nguồn: <{article.url}>"]
        return "\n".join(lines).strip() + "\n"

    # ------------------------------------------------------------------ catalogues
    async def _catalogues(self) -> None:
        """Every known catalogue, newest article first (a PhD row of a newer edition wins), whenever one
        is new or changed (or on --refresh): rows of one candidate merge across editions."""
        ctx = self.ctx
        keys = list(ctx.checkpoint.keys(prefix="catalogue:"))
        if not ctx.refresh and not ctx.checkpoint.pending(kind="catalogue"):
            return
        items = [item for key in keys if (item := ctx.checkpoint.get(key))]
        items.sort(key=lambda item: (item["data"].get("posted", ""), -int(item["data"].get("position", 0))), reverse=True)
        merged: dict[str, dict[str, Any]] = {}
        read: list[tuple[str, str, dict[str, Any]]] = []  # (key, url, data) to mark done once emitted
        for item in items:
            url, origin = item["url"], item["data"]
            try:
                ref = await ctx.files.download(url, f"{self.name}/catalogues", role="catalogue",
                                               referer=origin.get("article") or None)
                data = await self._bytes(url, ref)
                rows = list(read_rows(data, Path(unquote(urlsplit(url).path)).name))
            except Exception as error:  # noqa: BLE001 - one broken workbook must not stop the others
                ctx.fail(item["key"], url, stage="catalogue", error=str(error))
                ctx.checkpoint.failed(item["key"], str(error))
                continue
            captions = slugify(" ".join(dict.fromkeys(r.caption for r in rows[:5])) + " " + url, 600)
            level = "doctoral" if re.search(r"luan-an|tien-si", captions) else "master"
            ctx.event("catalogue", url=url, rows=len(rows), level=level)
            for row in rows:
                self._catalogue_row(merged, row, level, url, ref, origin)
            read.append((item["key"], url, {**origin, "rows": len(rows)}))
        # Rows of one candidate merge across catalogues: emit everything, then mark the catalogues, so a
        # kill in between leaves them pending and the next run rebuilds the records (idempotent upsert).
        for record in merged.values():
            ctx.emit(record)
        for key, url, data in read:
            ctx.checkpoint.mark(key, "done", url=url, kind="catalogue", **data)

    async def _bytes(self, url: str, ref: dict[str, Any]) -> bytes:
        path = self.ctx.root / ref["path"] if ref.get("path") else None
        if path is not None and path.is_file():
            return path.read_bytes()
        response = await self.ctx.http.get(url, max_bytes=50 << 20)  # dry-run: file not stored
        return response.content

    def _catalogue_row(self, merged: dict[str, dict[str, Any]], row: SheetRow, level: str, url: str,
                       ref: dict[str, Any], origin: dict[str, Any]) -> None:
        fields = row.fields
        name, title = fields.get("name", ""), fields.get("title", "")
        if not name or not title:
            return
        major_printed = row.major
        major = (major_printed[:1].upper() + major_printed[1:].lower()) if major_printed.isupper() else major_printed
        code = self.moet.get(slugify(major), "") if level == "doctoral" else ""
        cohort = fields.get("cohort", "")
        cohort = re.sub(r"\s*[-–]\s*", "-", cohort) if re.fullmatch(r"\d{4}(\s*[-–]\s*\d{4})?(\s*\w)?", cohort) else ""
        # A PhD candidate has one dissertation per major (titles get reworded between catalogue
        # editions); master's rows need the title too (same names recur).
        local = f"thesis/{level}/" + (_key(row.sheet, name) if level == "doctoral" else _key(row.sheet, cohort, name, title))
        record_id = f"{self.name}:{local}"
        catalogue = {"url": url, "path": ref.get("path", ""), "sha256": ref.get("sha256", ""),
                     "sheet": row.sheet, "row": row.row, "fields": row.raw, "major": major_printed,
                     "article": origin.get("article", ""), "article_title": origin.get("article_title", "")}
        if record_id in merged:  # listed again (older edition / second sheet): keep the first, note the source
            merged[record_id]["source_metadata"]["catalogues"].append(catalogue)
            return
        supervisors = split_people(fields.get("supervisor", "")) + split_people(fields.get("supervisor2", ""))
        normalized = {
            "title": title, "authors": [name], "supervisors": supervisors,
            "document_type": "luan_an" if level == "doctoral" else "luan_van", "degree_level": level,
            "access": "metadata_only", "program": {"name": major, "moet_code": code},
            "identifiers": {"moet_code": code}, "cohort": cohort,
        }
        categories = [self._program_category(level, major, code)] if major else []
        related = self.theses.get(f"{slugify(major)}|{slugify(name)}", []) if level == "doctoral" else []
        degree = "Luận án tiến sĩ" if level == "doctoral" else "Luận văn thạc sĩ"
        where = f"{Path(unquote(urlsplit(url).path)).name}, sheet {row.sheet}, dòng {row.row}"
        facts = [("Loại", degree), ("Tác giả", name), ("Ngành", major), ("Mã ngành", code), ("Khóa", cohort),
                 ("Người hướng dẫn", "; ".join(supervisors)), ("Nguồn", where)]
        body = "\n".join([f"# {title}", ""] + [f"- **{k}:** {v}" for k, v in facts if v]) + "\n"
        merged[record_id] = new_record(
            self.name, local, kind="record", url=url, source_page=origin.get("article", ""),
            source_metadata={"catalogues": [catalogue], "related_records": related},
            normalized=normalized, categories=categories, body_markdown=body,
        )


SOURCE = SdhSource

__all__ = ["SOURCE", "SdhSource", "attachment_type", "parse_thesis"]
