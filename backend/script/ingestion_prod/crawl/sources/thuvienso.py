"""``thuvienso``: thuvienso.hcmute.edu.vn, the digital library (dlib.vn, Nuxt SSR) — CONSENT ONLY.

Its robots.txt serves ``Disallow: /`` to every crawler, so this source refuses to run unless the
command carries ``--i-have-consent`` (the library's written permission to bulk download). Disabled in
the profile; metadata for the same items comes from Libol (``libol`` source) anyway.

Category menu → ``?page=N`` listings → ``/tai-lieu/<slug>-<id>.html`` → public cdn.dlib.vn file. Only
documents the library marks ``resource_allowdownload == 1`` are taken (``force = true`` in the profile
also takes read-only ones — only with the library's permission). A detail page embeds ~10 related
documents, so the document is matched on the id in its URL.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit

from script.ingestion_prod.crawl.base import (
    FetchError,
    InvalidFile,
    Source,
    new_category,
    new_record,
)
from script.ingestion_prod.crawl.sources._hcmute import category_kind
from script.ingestion_prod.crawl.text import classify_kind, slugify, url_ext
from script.ingestion_prod.profile import ProfileError

LIBRARY_URL = "https://thuvienso.hcmute.edu.vn"
NUXT_RE = re.compile(r'<script[^>]*id="__NUXT_DATA__"[^>]*>(.*?)</script>', re.DOTALL)
NEGATIVE = {
    -1: None,
    -2: None,
    -3: float("nan"),
    -4: float("inf"),
    -5: float("-inf"),
    -6: -0.0,
}


def decode_nuxt(page: str) -> Any:
    """Decode the devalue-encoded ``__NUXT_DATA__`` array into plain Python."""
    match = NUXT_RE.search(page)
    if not match:
        return None
    arr = json.loads(match.group(1))
    memo: dict[int, Any] = {}

    def deref(ref: Any) -> Any:
        if isinstance(ref, bool) or not isinstance(ref, int):
            return ref
        if ref < 0:
            return NEGATIVE.get(ref)
        if ref >= len(arr):
            return None
        if ref in memo:
            return memo[ref]
        raw = arr[ref]
        memo[ref] = None  # cycle guard
        if isinstance(raw, dict):
            value: Any = {key: deref(target) for key, target in raw.items()}
        elif isinstance(raw, list):
            value = [deref(item) for item in raw]
        else:
            value = raw
        memo[ref] = value
        return value

    return deref(1)


def find_all(node: Any, key: str) -> Iterator[dict[str, Any]]:
    stack: list[Any] = [node]
    while stack:
        current = stack.pop()
        if isinstance(current, dict):
            if key in current:
                yield current
            stack.extend(current.values())
        elif isinstance(current, list):
            stack.extend(current)


def library_doc_id(link: str) -> str:
    stem = Path(urlsplit(link).path).stem
    return stem.rsplit("-", 1)[-1] if "-" in stem else stem


def page_url(path: str, page: int) -> str:
    base = LIBRARY_URL + path
    return base if page <= 1 else f"{base}{'&' if '?' in base else '?'}page={page}"


class ThuviensoSource(Source):
    name = "thuvienso"

    async def run(self) -> None:
        ctx = self.ctx
        if not ctx.settings.get("consent"):
            raise ProfileError(
                "thuvienso.hcmute.edu.vn's robots.txt disallows every crawler; run it only with the library's "
                "written consent: crawl --sources thuvienso --i-have-consent"
            )
        wanted = [
            str(t).strip("/").lower() for t in ctx.settings.get("categories") or ()
        ]
        max_pages = int(ctx.settings.get("max_pages", 0))
        force = bool(ctx.settings.get("force", False))
        home = await ctx.http.get_text(LIBRARY_URL + "/", robots=False)
        categories: list[dict[str, Any]] = []
        seen: set[str] = set()
        for node in find_all(decode_nuxt(home), "link"):
            link, name = node.get("link"), node.get("name")
            if (
                not isinstance(link, str)
                or not link.startswith("/")
                or link.startswith(("/tin-tuc", "/tai-lieu"))
            ):
                continue
            if "count" not in node or node.get("children") or link in seen:
                continue  # parents only aggregate their children
            seen.add(link)
            categories.append({"name": str(name or link), "path": link})
        for category in categories:
            path = category["path"].strip("/")
            if wanted and not any(
                path == t or path.endswith("/" + t) or category["name"].lower() == t
                for t in wanted
            ):
                continue
            local = slugify(path, 120)
            ctx.emit_category(
                new_category(
                    "thuvienso",
                    local,
                    name=category["name"],
                    kind=category_kind(category["name"]),
                    url=LIBRARY_URL + category["path"],
                )
            )
            page = int(ctx.checkpoint.meta_get(f"page:{path}", 1))
            while True:
                text = await ctx.http.get_text(
                    page_url(category["path"], page), robots=False
                )
                payload = decode_nuxt(text)
                meta = (
                    next(find_all(payload, "next_page_url"), None)
                    if payload is not None
                    else None
                )
                items = (meta or {}).get("resources")
                documents = (
                    [i for i in items if isinstance(i, dict) and i.get("link")]
                    if isinstance(items, list)
                    else []
                )
                if not documents:
                    documents = [
                        {"link": link}
                        for link in dict.fromkeys(
                            re.findall(r'href="(/tai-lieu/[^"]+\.html)"', text)
                        )
                    ]
                for document in documents:
                    await self.detail(document, category, local, force)
                ctx.checkpoint.meta_set(f"page:{path}", page + 1)
                if not (meta and meta.get("next_page_url")) or (
                    max_pages and page >= max_pages
                ):
                    break
                page += 1

    async def detail(
        self,
        document: dict[str, Any],
        category: dict[str, Any],
        local: str,
        force: bool,
    ) -> None:
        ctx = self.ctx
        link = document["link"]
        doc_id = str(document.get("resource_id") or "") or library_doc_id(link)
        key = f"tv:doc:{doc_id}"
        if ctx.checkpoint.status(key) in ("done", "skipped"):
            return
        url = urljoin(LIBRARY_URL, link)
        try:
            payload = decode_nuxt(await ctx.http.get_text(url, robots=False))
            candidates = (
                list(find_all(payload, "pdf_file_path")) if payload is not None else []
            )
            detail = next(
                (c for c in candidates if str(c.get("resource_id") or "") == doc_id),
                None,
            ) or next(
                (
                    c
                    for c in candidates
                    if str(c.get("link") or "").rstrip("/") == link.rstrip("/")
                ),
                None,
            )
            if detail is None:
                raise FetchError(url, "no metadata for this document")
            file_url = str(detail.get("pdf_file_path") or "").strip()
            if not file_url or (
                not force and detail.get("resource_allowdownload") != 1
            ):
                ctx.checkpoint.mark(
                    key,
                    "skipped",
                    url=url,
                    reason="no file" if not file_url else "read-only",
                )
                return
            title = str(detail.get("resource_title") or "document").strip()
            ext = url_ext(file_url)
            if not ext or len(ext) > 6:
                fmt = str(detail.get("resource_format") or "").strip().lower()
                ext = f".{fmt}" if fmt.isalnum() else ".pdf"
            ref = await ctx.files.download(
                file_url,
                f"thuvienso/{slugify(category['path'], 60)}",
                name=f"{slugify(title)}-{doc_id}{ext}",
                referer=url,
                robots=False,
            )
        except (FetchError, InvalidFile) as error:
            ctx.checkpoint.mark(key, "failed", url=url)
            ctx.fail(
                key,
                url,
                stage="detail",
                error=error,
                context={"category": category["path"]},
            )
            return
        raw = {
            k: v
            for k, v in detail.items()
            if isinstance(v, (str, int, float)) and v not in ("", None)
        }
        ctx.emit(
            new_record(
                "thuvienso",
                doc_id,
                kind="file",
                url=url,
                source_page=LIBRARY_URL + category["path"],
                files=[ref],
                source_metadata=raw,
                normalized={
                    "title": title,
                    "document_type": classify_kind(
                        title, category["name"], category["path"]
                    ),
                },
                categories=[local],
            )
        )
        ctx.checkpoint.mark(key, "done", url=url)


SOURCE = ThuviensoSource

__all__ = ["SOURCE", "ThuviensoSource", "decode_nuxt"]
