"""What the ``web`` and ``drive`` sources share: the unit a file belongs to, category kinds, and the
one-record-per-content file record (built from the page context the crawler saw)."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any
from urllib.parse import unquote, urlsplit

from script.ingestion_prod.crawl.base import CrawlContext, new_record
from script.ingestion_prod.crawl.privacy import personal_data_reason
from script.ingestion_prod.crawl.text import (
    classify_kind,
    file_stem_title,
    meaningful_label,
    normalize_date,
    short_hash,
    slugify,
)
from script.ingestion_prod.crawl.urls import UNIVERSITY_DOMAIN, host_of, is_university

MAIN_HOSTS = frozenset({UNIVERSITY_DOMAIN, "www." + UNIVERSITY_DOMAIN})
BUCKET_UNIT = re.compile(r"(?i)^/hcmute-website-bucket/uploads/([a-z0-9-]+)/")
#: New-platform bucket folders that are another name of a unit site.
UNIT_ALIASES = {"fit1": "fit", "main": "www"}
MAX_FOUND_ON = 20


def unit_of_host(host: str) -> str:
    """``fit`` for fit.hcmute.edu.vn / en.fit.hcmute.edu.vn; ``www`` for the school site."""
    if host in MAIN_HOSTS or not is_university(host):
        return "www"
    return host[: -len("." + UNIVERSITY_DOMAIN)].rsplit(".", 1)[-1]


def site_of(file_url: str, page_url: str) -> str:
    """The unit a file belongs to: the unit site whose page links it; on the school site, the new
    platform's bucket folder (uploads/<unit>/); never the old portal's SubDomain/<x>/ storage path
    (feet still stores under SubDomain/fae/, while fae.hcmute.edu.vn is another faculty)."""
    page_host = host_of(page_url)
    if is_university(page_host) and page_host not in MAIN_HOSTS:
        return unit_of_host(page_host)
    bucket = BUCKET_UNIT.match(unquote(urlsplit(file_url).path or ""))
    if bucket:
        unit = bucket.group(1).lower()
        return UNIT_ALIASES.get(unit, unit)
    if is_university(page_host):
        return "www"
    file_host = host_of(file_url)
    return unit_of_host(file_host) if is_university(file_host) else "www"


# --------------------------------------------------------------------------- categories
_COURSE = re.compile(r"\b[A-Z]{3,5}\d{6}[A-Z]?\b")
_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "organization",
        re.compile(
            r"^(?:bo-mon|khoa|phong|trung-tam|vien|ban|phong-thi-nghiem|nhom-nghien-cuu|"
            r"to-|cong-doan|doan-thanh-nien|hoi-sinh-vien|lab|department|faculty)(?:-|$)"
        ),
    ),
    (
        "program",
        re.compile(
            r"(?:^|-)(?:nganh|chuong-trinh-dao-tao|ctdt|chuyen-nganh|dai-hoc-chinh-quy|"
            r"thac-si|tien-si|sau-dai-hoc|chat-luong-cao|vua-lam-vua-hoc|dao-tao-tu-xa|"
            r"dao-tao-dai-hoc|he-dai-tra|program|master|phd|bachelor)(?:-|$)"
        ),
    ),
    (
        "document_type",
        re.compile(
            r"(?:^|-)(?:thong-bao|bieu-mau|quyet-dinh|cong-van|quy-che|quy-dinh|huong-dan|"
            r"ke-hoach|bao-cao|van-ban|de-thi|dap-an|de-cuong|chuan-dau-ra|giao-trinh|"
            r"bai-giang|luan-van|luan-an|khoa-luan|do-an|bai-bao|tai-lieu|hoc-lieu|"
            r"quy-trinh|mau|forms?|regulations?)(?:-|$)"
        ),
    ),
)


def category_kind(name: str) -> str:
    """Explicit rules on the category label: Mã HP → course; bộ môn/khoa/phòng… → organization;
    ngành/CTĐT/ThS/TS → program; Thông báo/Biểu mẫu/Quy chế… → document_type; everything else
    (Trang chủ, Tin tức, Bài viết, Năm học …) → navigation."""
    if _COURSE.search(name or ""):
        return "course"
    slug = slugify(name, 200)
    for kind, pattern in _RULES:
        if pattern.search(slug):
            return kind
    return "navigation"


# --------------------------------------------------------------------------- file records


def title_for(context: Mapping[str, Any], file_name: str) -> str:
    """The best title the source gives — never a URL: the article title for its only attachment;
    else a link text / attachment title that says more than the file name; else the file name,
    prefixed with the article title when the file sits in one."""
    article = context.get("article") or {}
    attachment = context.get("attachment") or {}
    article_title = str(article.get("title") or "")
    if article_title and int(article.get("attachments") or 0) == 1:
        return article_title
    stem = file_stem_title(attachment.get("file_name") or file_name)
    for candidate in (attachment.get("title"), context.get("label")):
        label = meaningful_label(str(candidate or ""))
        if label and slugify(file_stem_title(label)) not in (
            slugify(stem),
            slugify(file_stem_title(file_name)),
        ):
            return label
    if article_title and stem:
        return f"{article_title} – {stem}"
    return stem or article_title


def kind_for(context: Mapping[str, Any], file_name: str, url: str) -> str:
    article = context.get("article") or {}
    attachment = context.get("attachment") or {}
    topic = (article.get("topic") or {}).get("name", "")
    categories = [
        name
        for c in article.get("categories") or ()
        for name in (c.get("name", ""), *reversed(c.get("path") or ()))
    ]
    return classify_kind(
        file_name,
        attachment.get("title", ""),
        attachment.get("file_name", ""),
        context.get("label", ""),
        url,
        context=(
            article.get("title", ""),
            topic,
            *categories,
            context.get("page_title", ""),
        ),
    )


def _found(context: Mapping[str, Any]) -> dict[str, Any]:
    article = context.get("article") or {}
    return {
        key: value
        for key, value in {
            "page": context.get("page", ""),
            "page_title": context.get("page_title", ""),
            "link_text": context.get("label", ""),
            "article_title": article.get("title", ""),
        }.items()
        if value
    }


def emit_file_record(
    ctx: CrawlContext,
    ref: Mapping[str, Any],
    context: Mapping[str, Any],
    *,
    categories: list[str] | None = None,
) -> dict[str, Any] | None:
    """Upsert the record of the stored file ``ref`` seen with ``context`` (page, page_title, label,
    article, attachment, drive …). One record per content (sha256): another page linking the same
    file adds itself to ``also_found_on``; structured article context wins over a bare link."""
    sha = ref.get("sha256") or ""
    file_name = (ref.get("path") or ref.get("url") or "").rsplit("/", 1)[-1]
    page = context.get("page", "")
    if sha:
        local_id = sha[:24]
    else:  # dry run of an unknown file: nothing is written, the id only keeps --limit honest
        local_id = "u" + short_hash(ref.get("url", ""))
    record_id = f"{ctx.source}:{local_id}"
    existing = ctx.records.get(record_id) if sha else None
    primary = dict(context)
    urls = [ref.get("url", "")]
    also: list[dict[str, Any]] = []
    cats = list(categories or [])
    if existing is not None:
        meta = existing.get("source_metadata") or {}
        old_context = meta.get("context") or {}
        urls = list(dict.fromkeys([*meta.get("urls", []), *urls]))
        also = list(meta.get("also_found_on") or [])
        cats = list(
            dict.fromkeys(
                [
                    *existing.get("categories", []),
                    *[
                        c if c.startswith(f"{ctx.source}:") else f"{ctx.source}:{c}"
                        for c in cats
                    ],
                ]
            )
        )
        if old_context.get("page") and old_context.get("page") != page:
            # Keep the first context unless the new one is a structured article and the old is not.
            if context.get("article") and not old_context.get("article"):
                also.insert(0, _found(old_context))
            else:
                primary = old_context
                if not any(entry.get("page") == page for entry in also):
                    also.append(_found(context))
        elif old_context.get("article") and not context.get("article"):
            primary = old_context
        also = [entry for entry in also if entry.get("page") != primary.get("page")][
            :MAX_FOUND_ON
        ]
    article = primary.get("article") or {}
    files = [
        {
            key: ref[key]
            for key in ("path", "url", "sha256", "bytes", "mime")
            if key in ref
        }
    ]
    files[0]["role"] = "fulltext"
    if existing is not None:
        files[0] = {
            **(existing.get("files") or [{}])[0],
            **{k: v for k, v in files[0].items() if v},
        }
    kind = kind_for(primary, file_name, ref.get("url", ""))
    title = title_for(primary, file_name)
    issued = normalize_date(
        str(article.get("published_at") or article.get("date") or "")
    )
    source_metadata: dict[str, Any] = {
        "urls": [u for u in urls if u],
        "host": host_of(ref.get("url", "")),
        "site": site_of(ref.get("url", ""), primary.get("page", "")),
        "context": primary,
        "crawler_kind": kind,
    }
    if also:
        source_metadata["also_found_on"] = also
    record = new_record(
        ctx.source,
        local_id,
        kind="file",
        url=ref.get("url", ""),
        source_page=primary.get("page", ""),
        files=files,
        source_metadata=source_metadata,
        normalized={
            "title": title,
            "issued": issued,
            "document_type": kind,
            "authors": list(article.get("authors") or []),
        },
        categories=cats,
    )
    reason = None
    if sha:
        cached = ctx.checkpoint.meta_get(f"pd:{sha}")
        if cached is None:
            path = ctx.root / ref["path"] if ref.get("path") else None
            reason = personal_data_reason(
                path, file_name, title, str(context.get("label") or "")
            )
            ctx.checkpoint.meta_set(f"pd:{sha}", reason or "")
        else:
            reason = cached or None
    if reason:
        ctx.excluded(record, reason)
    else:
        ctx.emit(record)
    return record


__all__ = [
    "category_kind",
    "emit_file_record",
    "kind_for",
    "site_of",
    "title_for",
    "unit_of_host",
]
