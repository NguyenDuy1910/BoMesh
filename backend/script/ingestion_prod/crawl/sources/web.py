"""``web``: every *.hcmute.edu.vn website, crawled concurrently (the former ``script/ute_crawler``).

Hosts are discovered from links (the homepage and /gioi-thieu/so-do-to-chuc link every faculty,
office and centre), so new units are picked up automatically. Per host it also reads robots.txt
sitemaps, the usual sitemap paths and, on WordPress sites, the public media listing
(/wp-json/wp/v2/media). Documents are found in links and inside page payloads.

* New Next.js platform (hcmute.edu.vn, fit, fe, fas, fae, fpi, sao …): the post object in the RSC
  payload gives the article title, ``publishedAt``, authors, categories and its attachments
  (``data-type="file-attachment"`` blocks, ``extendedAttributes.fileUrl`` / ``attachments``); the
  category pages give the whole category tree (``initialCategories`` with ``parentId``). Files live
  under www.hcmute.edu.vn/hcmute-website-bucket/uploads/<unit>/. Its sitemap names a wrong host
  (dev.hcmutertic.com); paths are rewritten onto the sitemap's host.
* Old ASP.NET portals (aao, sdh, fme, feee, fce, fcft, feet …): the article page gives the topic
  (``div.title_display`` → TopicId) and the article title; listings and "Các tin khác" give the
  posting date ``(dd/mm/yyyy)``; the RadMenu gives the menu tree (categories). Files live under
  /Resources/Docs/SubDomain/<unit>/; articles are linked twice (/?ArticleId=<id> and
  /ArticleId/<id>/<slug>), one page here. Hidden form fields (__VIEWSTATE …) are never read as links.

Each stored file is one record (``web:<sha256[:24]>``) with the context it was found in; the unit is
taken from the linking page (see ``_hcmute.site_of``). Google Drive / Docs links are queued for the
``drive`` source. robots.txt is honoured for pages, sitemaps and listings; a file linked from a page
is fetched like a reader clicking it.
"""

from __future__ import annotations

import asyncio
import html
import json
import re
from collections import Counter
from typing import Any
from urllib.parse import parse_qsl, unquote, urljoin, urlsplit, urlunsplit

from script.ingestion_prod.crawl.base import (
    FetchError,
    LimitReached,
    Source,
    new_category,
)
from script.ingestion_prod.crawl.checkpoint import Checkpoint
from script.ingestion_prod.crawl.http import Fetched, InvalidFile, RobotsDisallowed
from script.ingestion_prod.crawl.sources._hcmute import category_kind, emit_file_record
from script.ingestion_prod.crawl.sources.drive import (
    GOOGLE_HOSTS,
    google_target,
    is_skip,
    queue_google,
)
from script.ingestion_prod.crawl.text import (
    DOC_EXTS,
    DOC_MIMES,
    clean_text,
    filename_from_disposition,
    safe_segment,
    short_hash,
    url_ext,
)
from script.ingestion_prod.crawl.urls import (
    GUID,
    anchor_texts,
    extract_urls,
    host_of,
    is_university,
    normalize,
    page_title,
    unwrap_viewer,
)

SEED_URLS = ("https://hcmute.edu.vn/", "https://hcmute.edu.vn/gioi-thieu/so-do-to-chuc")
#: Hosts other sources own, or that must not be crawled (thuvienso: robots.txt disallows everyone).
DEFAULT_SKIP_HOSTS = (
    "thuvienso.hcmute.edu.vn",
    "library.hcmute.edu.vn",
    "libopac.hcmute.edu.vn",
    "odilo.hcmute.edu.vn",
    "utexlms.hcmute.edu.vn",
    "utex.hcmute.edu.vn",
    "fhqx.hcmute.edu.vn",
    "fgtfd.hcmute.edu.vn",
)
SKIP_EXTS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".gif",
    ".webp",
    ".svg",
    ".ico",
    ".bmp",
    ".tif",
    ".tiff",
    ".avif",
    ".css",
    ".js",
    ".mjs",
    ".map",
    ".json",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
    ".eot",
    ".mp4",
    ".mp3",
    ".webm",
    ".avi",
    ".mov",
    ".wmv",
    ".flv",
    ".m4a",
    ".wav",
    ".ogg",
    ".swf",
    ".exe",
    ".msi",
    ".dmg",
    ".apk",
    ".iso",
    ".bin",
    ".txt",
    ".xml",
    ".rss",
    ".atom",
}
SKIP_PATH = re.compile(
    r"(?i)(^|/)(_next|wp-admin|wp-login\.php|wp-includes|admin|manage|login|logout|dang-nhap|dang-xuat|"
    r"signin|signout|auth|portal|cgi-bin|feed|xmlrpc\.php|print|share|api)(/|$)"
)
SKIP_QUERY = re.compile(
    r"(?i)(^|&)(replytocom|share|print|format|action|returnurl|redirect_to|lang)="
)
RECRAWLED = ("host", "page", "sitemap", "wp_media")
PAGE_LIMIT = 25 << 20

# New platform (RSC payload)
RSC_CHUNK = re.compile(r'self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)')
ATTACHMENT_DIV = re.compile(
    r'<div\b[^>]*data-type=\\?"file-attachment\\?"[^>]*>', re.IGNORECASE
)
DATA_ATTR = re.compile(
    r'data-(src|filename|title|filesize|filetype)=\\?"([^"\\]*)\\?"', re.IGNORECASE
)
# Old portal
_HREF = r"""href\s*=\s*["']?[^"'\s>]*"""  # the old portals also write unquoted href=/?TopicId=…
OLD_TOPIC = re.compile(
    rf'<div class="title_display">\s*<a\b[^>]*{_HREF}TopicId[=/]({GUID})[^>]*>(.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)
OLD_TITLE = re.compile(
    rf'<div class="articleTitle">\s*<a\b[^>]*{_HREF}ArticleId[=/]({GUID})[^>]*>(.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)
OLD_LINK = re.compile(
    rf"<a\b[^>]*{_HREF}ArticleId[=/]({GUID})[^>]*>(.*?)</a>", re.IGNORECASE | re.DOTALL
)
OLD_DATE = re.compile(r"\((\d{1,2}/\d{1,2}/\d{4})\)\s*$")
OLD_CONTENT_START = re.compile(r'<div class="articleContent"[^>]*>', re.IGNORECASE)
OLD_CONTENT_END = re.compile(
    r'Các tin khác|class="tinkhac_display"|id="[^"]*pnCactinkhac', re.IGNORECASE
)


class Skip(Exception):
    """The job ends without a result for a known reason (robots, 404, not a document …)."""


def looks_like_document(headers: Any, url: str) -> bool:
    mime = headers.get("content-type", "").split(";")[0].strip().lower()
    if mime in DOC_MIMES or mime.startswith(
        ("application/vnd.openxmlformats", "application/vnd.ms-")
    ):
        return True
    disposition = filename_from_disposition(headers.get("content-disposition"))
    if disposition and ("." + disposition.rsplit(".", 1)[-1].lower()) in DOC_EXTS:
        return True
    return (
        mime in ("application/octet-stream", "binary/octet-stream")
        and url_ext(url) in DOC_EXTS
    )


def rsc_payload(text: str) -> str:
    parts = []
    for chunk in RSC_CHUNK.findall(text):
        try:
            parts.append(json.loads(f'"{chunk}"'))
        except ValueError:
            continue
    return "".join(parts)


def json_after(payload: str, key: str) -> Any:
    """The JSON value that follows ``key`` (e.g. ``"post":``) in the payload, or None."""
    index = payload.find(key)
    if index < 0:
        return None
    try:
        value, _ = json.JSONDecoder().raw_decode(payload, index + len(key))
    except ValueError:
        return None
    return value


def file_folder(url: str) -> str:
    """``web/<host>/<url path folders>``: where the old crawler stored a file of ``url``."""
    parts = urlsplit(url)
    segments = [s for s in unquote(parts.path).split("/") if s]
    if segments and url_ext("/" + segments[-1]) in DOC_EXTS:
        segments = segments[:-1]
    return "/".join(
        [
            "web",
            safe_segment(parts.hostname or "unknown"),
            *[safe_segment(s, 80) for s in segments[:10]],
        ]
    )


class WebSource(Source):
    name = "web"

    def __init__(self, ctx: Any) -> None:
        super().__init__(ctx)
        settings = ctx.settings
        self.only_hosts = {str(h).lower() for h in settings.get("hosts") or ()}
        self.seeds = tuple(settings.get("seeds") or SEED_URLS)
        self.skip_hosts = {
            str(h).lower() for h in settings.get("skip_hosts", DEFAULT_SKIP_HOSTS)
        }
        self.max_pages_per_host = int(settings.get("max_pages_per_host", 30000))
        self.max_depth = int(settings.get("max_depth", 0))
        self.external_files = bool(settings.get("external_files", False))
        self.queue_drive = bool(settings.get("queue_drive", True))
        self.http_only = ctx.http.client.http_only
        self.queues: dict[str, asyncio.PriorityQueue] = {}
        self.sequence = 0
        self.tasks: list[asyncio.Task] = []
        self.known_hosts: set[str] = set()
        self.wp_hosts: set[str] = set()
        self.host_pages: Counter[str] = Counter()
        self.trees_done: set[str] = set()
        self.outstanding = 0
        self.done = asyncio.Event()
        self.stop: list[BaseException] = []
        self.drive: Checkpoint | None = None

    # ------------------------------------------------------------------ queue
    def submit(
        self,
        kind: str,
        url: str,
        key: str,
        data: dict[str, Any],
        *,
        persist: bool = True,
    ) -> None:
        if self.stop or (
            persist and not self.ctx.checkpoint.push(key, url, kind, **data)
        ):
            return
        host = host_of(url)
        queue = self.queues.get(host)
        if queue is None:
            queue = self.queues[host] = asyncio.PriorityQueue()
            workers = self.ctx.http.client.host(
                host, self.ctx.http.policy
            ).policy.concurrency
            self.tasks.extend(
                asyncio.create_task(self.worker(queue)) for _ in range(max(1, workers))
            )
        self.outstanding += 1
        self.done.clear()
        # Files first (a record per download, short queues), then listings, then pages; FIFO within.
        self.sequence += 1
        priority = {"file": 0, "host": 1, "sitemap": 1, "wp_media": 1}.get(kind, 2)
        queue.put_nowait(
            (
                priority,
                self.sequence,
                {"kind": kind, "url": url, "key": key, "data": data},
            )
        )

    async def worker(self, queue: asyncio.PriorityQueue) -> None:
        ctx = self.ctx
        while True:
            _, _, job = await queue.get()
            try:
                if not self.stop:
                    await self.handle(job)
                    ctx.checkpoint.done(job["key"])
            except LimitReached as reached:
                self.stop.append(reached)
                self.done.set()
            except Skip as reason:
                ctx.stats["skipped"] += 1
                ctx.checkpoint.done(job["key"], "skipped", str(reason)[:300])
            except asyncio.CancelledError:
                raise
            except Exception as error:  # noqa: BLE001  one bad job never stops the crawl
                if is_skip(error):
                    ctx.stats["skipped"] += 1
                    reason = (
                        "robots.txt"
                        if isinstance(error, RobotsDisallowed)
                        else str(error)
                    )
                    ctx.checkpoint.done(job["key"], "skipped", reason[:300])
                else:
                    ctx.checkpoint.failed(
                        job["key"], f"{type(error).__name__}: {error}"
                    )
                    ctx.fail(
                        job["key"],
                        job["url"],
                        stage=job["kind"],
                        error=error,
                        context=job["data"],
                    )
            finally:
                self.outstanding -= 1
                if self.outstanding == 0:
                    self.done.set()

    async def handle(self, job: dict[str, Any]) -> None:
        handler = {
            "host": self.handle_host,
            "page": self.handle_page,
            "sitemap": self.handle_sitemap,
            "wp_media": self.handle_wp_media,
            "file": self.handle_file,
        }[job["kind"]]
        await handler(job)

    # -------------------------------------------------------------- discovery
    def add_host(self, host: str) -> None:
        if host in self.known_hosts or host in self.skip_hosts:
            return
        self.known_hosts.add(host)
        if self.only_hosts and host not in self.only_hosts:
            return
        scheme = "http" if host in self.http_only else "https"
        self.submit(
            "host", f"{scheme}://{host}/robots.txt", f"host:{host}", {"host": host}
        )

    def submit_page(self, url: str, depth: int, referrer: str) -> None:
        host = host_of(url)
        if host in self.skip_hosts:
            return
        self.add_host(host)
        if self.only_hosts and host not in self.only_hosts:
            return
        if self.max_depth and depth > self.max_depth:
            return
        self.submit("page", url, url, {"depth": depth, "ref": referrer})

    def submit_file(
        self,
        url: str,
        referrer: str,
        label: str,
        title: str,
        extra: dict[str, Any] | None,
    ) -> None:
        data = {"ref": referrer, "label": label, "page_title": title, **(extra or {})}
        status = self.ctx.checkpoint.status(url)
        if status is None:
            self.submit("file", url, url, data)
            return
        if status == "done" and (extra or self.ctx.refresh):
            # Already stored: no download, but the page context (article, topic, date) enriches its record.
            ref = self.ctx.files.lookup_url(url)
            if ref:
                self.emit(ref, data)

    def submit_google(
        self,
        url: str,
        referrer: str,
        label: str,
        title: str,
        extra: dict[str, Any] | None,
    ) -> None:
        if not self.queue_drive:
            return
        if self.drive is None:
            self.drive = Checkpoint(
                self.ctx.root / "state" / "crawl-drive.sqlite", dry_run=self.ctx.dry_run
            )
        if queue_google(
            self.drive,
            url,
            ref=referrer,
            label=label,
            page_title_=title,
            ref_host=host_of(referrer) or "google",
        ):
            self.ctx.stats["drive_links_queued"] += 1
            target = google_target(url)
            item = self.drive.get(target.key) if target and extra else None
            if (
                item is not None
            ):  # the article this link sits in (categories stay web's own)
                context = {
                    k: v
                    for k, v in (extra or {}).items()
                    if k in ("article", "attachment")
                }
                self.drive.mark(target.key, "pending", **{**item["data"], **context})

    def route(
        self,
        raw: str,
        base: str,
        depth: int,
        labels: dict[str, str],
        title: str,
        attached: dict[str, dict[str, Any]],
    ) -> None:
        url = unwrap_viewer(urljoin(base, raw))
        url = normalize(url, self.http_only) if url else None
        if not url:
            return
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        label = labels.get(raw) or labels.get(urljoin(base, raw), "")
        extra = attached.get(url)
        if host in GOOGLE_HOSTS:
            self.submit_google(url, base, label, title, extra)
            return
        if host in self.skip_hosts:
            return
        ext = url_ext(url)
        if ext in DOC_EXTS:
            if is_university(host) or self.external_files:
                self.submit_file(url, base, label, title, extra)
            return
        if not is_university(host):
            return
        if (
            ext in SKIP_EXTS
            or SKIP_PATH.search(parts.path)
            or SKIP_QUERY.search(parts.query)
        ):
            return
        if len(parts.query) > 200 or parts.path.count("/") > 12:
            return  # calendars and filter combinations: crawler traps
        self.submit_page(url, depth + 1, base)

    def discover(self, base: str, text: str, depth: int) -> None:
        title = page_title(text)
        labels = anchor_texts(text, base)
        host = host_of(base)
        attached: dict[str, dict[str, Any]] = {}
        if "self.__next_f.push" in text:
            attached = self.new_platform(base, host, text)
        elif "__VIEWSTATE" in text:
            attached = self.old_portal(base, host, text)
        for raw in extract_urls(text):
            self.route(raw, base, depth, labels, title, attached)
        if (
            ("wp-content" in text or "wp-json" in text)
            and host not in self.wp_hosts
            and is_university(host)
        ):
            self.wp_hosts.add(host)
            self.submit(
                "wp_media", self.wp_media_url(base, 1), f"wp:{host}:1", {"page": 1}
            )

    @staticmethod
    def wp_media_url(base: str, page: int) -> str:
        parts = urlsplit(base)
        return (
            f"{parts.scheme}://{parts.netloc}/wp-json/wp/v2/media?per_page=100&page={page}"
            "&_fields=source_url,title,mime_type,link"
        )

    # ------------------------------------------------------- new Next.js platform
    def new_platform(
        self, base: str, host: str, text: str
    ) -> dict[str, dict[str, Any]]:
        payload = rsc_payload(text)
        if not payload:
            return {}
        tree = json_after(payload, '"initialCategories":')
        if isinstance(tree, list):
            self.emit_category_tree(base, host, tree)
        post = json_after(payload, '"post":')
        if not isinstance(post, dict) or not post.get("title"):
            return {}
        content = str(post.get("content") or "")
        extended = post.get("extendedAttributes") or {}
        attachments: dict[str, dict[str, Any]] = {}

        def add(url: str, **info: Any) -> None:
            normalized = normalize(
                unwrap_viewer(urljoin(base, html.unescape(url or ""))), self.http_only
            )
            if normalized:
                entry = attachments.setdefault(normalized, {})
                entry.update(
                    {k: str(v) for k, v in info.items() if v not in (None, "")}
                )

        for div in ATTACHMENT_DIV.findall(content):
            attrs = {
                name.lower(): html.unescape(value)
                for name, value in DATA_ATTR.findall(div)
            }
            if attrs.get("src"):
                add(
                    attrs["src"],
                    file_name=attrs.get("filename"),
                    title=attrs.get("title"),
                    size=attrs.get("filesize"),
                )
        if isinstance(extended, dict):
            if extended.get("fileUrl"):
                add(
                    extended["fileUrl"],
                    file_name=extended.get("fileName"),
                    size=extended.get("fileSize"),
                )
            listed = extended.get("attachments")
            if isinstance(listed, str):
                try:
                    listed = json.loads(listed)
                except ValueError:
                    listed = []
            for item in listed if isinstance(listed, list) else []:
                if isinstance(item, dict) and item.get("publicUrl"):
                    add(
                        item["publicUrl"],
                        file_name=item.get("fileName"),
                        size=item.get("fileSize"),
                        folder=item.get("folder"),
                    )
        content_labels = anchor_texts(content, base)
        for raw in extract_urls(content):
            absolute = urljoin(base, raw)
            if url_ext(absolute) in DOC_EXTS or host_of(absolute) in GOOGLE_HOSTS:
                add(absolute, title=content_labels.get(absolute, ""))
        categories = [
            c
            for c in post.get("categories") or []
            if isinstance(c, dict) and c.get("id")
        ]
        for category in categories:
            local_id = f"{host}:{category['id']}"
            if f"web:{local_id}" not in self.ctx.categories:
                self.ctx.emit_category(
                    new_category(
                        "web",
                        local_id,
                        name=str(category.get("name") or ""),
                        kind=category_kind(str(category.get("name") or "")),
                        url=self.category_url(base, category.get("slug")),
                        host=host,
                    )
                )
        article = {
            "platform": "nextjs",
            "id": post.get("id"),
            "title": str(post["title"]).strip(),
            "slug": post.get("slug"),
            "url": base,
            "published_at": post.get("publishedAt"),
            "modified": post.get("modifiedDate"),
            "authors": [
                a.get("fullName")
                for a in post.get("authors") or []
                if isinstance(a, dict) and a.get("fullName")
            ],
            "categories": [
                {
                    "id": c["id"],
                    "name": c.get("name"),
                    "slug": c.get("slug"),
                    "path": (
                        self.ctx.categories.get(f"web:{host}:{c['id']}") or {}
                    ).get("path"),
                }
                for c in categories
            ],
            "code": extended.get("code") if isinstance(extended, dict) else None,
            "attachments": len(attachments),
        }
        article = {k: v for k, v in article.items() if v not in (None, "", [])}
        self.ctx.stats["articles_new_platform"] += 1
        cat_ids = [f"{host}:{c['id']}" for c in categories]
        return {
            url: {"article": article, "attachment": info, "categories": cat_ids}
            for url, info in attachments.items()
        }

    @staticmethod
    def category_url(base: str, slug: Any) -> str:
        if not slug:
            return ""
        parts = urlsplit(base)
        return urlunsplit(
            (parts.scheme, parts.netloc, f"/bai-viet/danh-muc/{slug}", "", "")
        )

    def emit_category_tree(self, base: str, host: str, tree: list[Any]) -> None:
        """Category nodes of one page's ``initialCategories``. A page may list a node without its
        parent; the node's ``parent`` object and categories known from other pages fill the path."""
        nodes = {str(n["id"]): n for n in tree if isinstance(n, dict) and n.get("id")}
        for node in list(nodes.values()):
            parent = node.get("parent")
            if (
                isinstance(parent, dict)
                and parent.get("id")
                and str(parent["id"]) not in nodes
            ):
                known = self.ctx.categories.get(f"web:{host}:{parent['id']}") or {}
                nodes[str(parent["id"])] = {
                    "id": parent["id"],
                    "name": parent.get("name"),
                    "slug": parent.get("slug"),
                    "parentId": (known.get("source_category") or {}).get("parentId"),
                }
        for node_id, node in nodes.items():
            path, parent, seen = (
                [str(node.get("name") or "")],
                node.get("parentId"),
                {node_id},
            )
            while parent and str(parent) not in seen and len(path) < 12:
                seen.add(str(parent))
                if str(parent) not in nodes:
                    known = self.ctx.categories.get(f"web:{host}:{parent}")
                    if known:
                        path = [*known.get("path", []), *path]
                    break
                path.insert(0, str(nodes[str(parent)].get("name") or ""))
                parent = nodes[str(parent)].get("parentId")
            known_self = self.ctx.categories.get(f"web:{host}:{node_id}") or {}
            if len(known_self.get("path") or ()) > len(
                path
            ):  # a partial tree never shortens a known path
                path = list(known_self["path"])
            marker = f"{host}:{node_id}:{'/'.join(path)}"
            if marker in self.trees_done:
                continue
            self.trees_done.add(marker)
            parent_id = node.get("parentId")
            self.ctx.emit_category(
                new_category(
                    "web",
                    f"{host}:{node_id}",
                    name=path[-1],
                    kind=category_kind(path[-1]),
                    path=path,
                    parent_local_id=f"{host}:{parent_id}" if parent_id else None,
                    url=self.category_url(base, node.get("slug")),
                    host=host,
                    source_category={
                        "id": node_id,
                        "slug": node.get("slug"),
                        "parentId": parent_id,
                    },
                )
            )

    # ------------------------------------------------------------ old ASP.NET portal
    def old_portal(self, base: str, host: str, text: str) -> dict[str, dict[str, Any]]:
        ctx = self.ctx
        if "rmRootGroup" in text:
            self.emit_menu(base, host, text)
        for guid, inner in OLD_LINK.findall(text):
            date = OLD_DATE.search(clean_text(inner))
            if date:
                self.learn_date(guid.lower(), date.group(1))
        title_match = OLD_TITLE.search(text)
        if not title_match:
            return {}
        guid = title_match.group(1).lower()
        article_title = clean_text(title_match.group(2))
        topic_match = OLD_TOPIC.search(text)
        start = OLD_CONTENT_START.search(text, title_match.end())
        if not start:
            return {}
        end = OLD_CONTENT_END.search(text, start.end())
        content = text[start.end() : end.start() if end else len(text)]
        article: dict[str, Any] = {
            "platform": "aspnet",
            "id": guid,
            "title": article_title,
            "url": base,
        }
        categories = []
        if topic_match:
            topic_id, topic_name = (
                topic_match.group(1).lower(),
                clean_text(topic_match.group(2)),
            )
            article["topic"] = {"id": topic_id, "name": topic_name}
            local = f"{host}:topic:{topic_id}"
            categories.append(local)
            if f"web:{local}" not in ctx.categories:
                ctx.emit_category(
                    new_category(
                        "web",
                        local,
                        name=topic_name,
                        kind=category_kind(topic_name),
                        url=f"{urlsplit(base).scheme}://{host}/?TopicId={topic_id}",
                        host=host,
                    )
                )
        if f"web:{host}:article:{guid}" in ctx.categories:
            categories.append(f"{host}:article:{guid}")
        date = ctx.checkpoint.meta_get(f"adate:{guid}")
        if date:
            article["date"] = date
        labels = anchor_texts(content, base)
        attachments: dict[str, dict[str, Any]] = {}
        for raw in extract_urls(content):
            absolute = urljoin(base, raw)
            normalized = normalize(unwrap_viewer(absolute), self.http_only)
            if normalized and (
                url_ext(normalized) in DOC_EXTS or host_of(normalized) in GOOGLE_HOSTS
            ):
                attachments[normalized] = (
                    {"title": labels.get(absolute, "")} if labels.get(absolute) else {}
                )
        article["attachments"] = len(attachments)
        ctx.stats["articles_old_portal"] += 1
        return {
            url: {"article": article, "attachment": info, "categories": categories}
            for url, info in attachments.items()
        }

    def learn_date(self, guid: str, date: str) -> None:
        """Date the records of article ``guid`` emitted before its date was known. ``adate:`` is
        written only after the re-emit loop (an idempotent upsert), so a kill mid-loop leaves it unset
        and the next listing of the article runs the loop again."""
        checkpoint = self.ctx.checkpoint
        if checkpoint.meta_get(f"adate:{guid}"):
            return
        for record_id in checkpoint.meta_get(f"arec:{guid}", []) or []:
            record = self.ctx.records.get(record_id)
            if not record:
                continue
            context = (record.get("source_metadata") or {}).get("context") or {}
            article = context.get("article") or {}
            if article.get("id") == guid and not article.get("date"):
                article["date"] = date
                ref = (record.get("files") or [{}])[0]
                emit_file_record(
                    self.ctx,
                    ref,
                    {**context, "article": article},
                    categories=record.get("categories"),
                )
        checkpoint.meta_set(f"arec:{guid}", [])
        checkpoint.meta_set(f"adate:{guid}", date)

    def emit_menu(self, base: str, host: str, text: str) -> None:
        page_id = dict(parse_qsl(urlsplit(base).query)).get("PageId", "").lower()
        marker = f"{host}:{page_id}"
        if marker in self.trees_done:
            return
        self.trees_done.add(marker)
        from bs4 import BeautifulSoup

        soup = BeautifulSoup(text, "html.parser")
        root = soup.select_one("ul.rmRootGroup")
        if root is None:
            return
        scheme = urlsplit(base).scheme
        prefix: list[str] = []
        parent_root = None
        if page_id:
            portal = self.ctx.categories.get(f"web:{host}:page:{page_id}")
            if portal:
                prefix, parent_root = (
                    list(portal.get("path") or []),
                    f"{host}:page:{page_id}",
                )

        def walk(ul: Any, path: list[str], parent: str | None) -> None:
            for li in ul.find_all("li", class_="rmItem", recursive=False):
                link = li.find("a", class_="rmLink", recursive=False)
                if link is None:
                    continue
                name = re.sub(r"\s+", " ", link.get_text(" ", strip=True)).strip()
                href = html.unescape(link.get("href") or "")
                if not name or name.lower() in ("home", "trang chủ"):
                    continue
                node_path = [*path, name]
                match = re.search(rf"(?i)(TopicId|ArticleId|PageId)[=/]({GUID})", href)
                if match:
                    kind = {
                        "topicid": "topic",
                        "articleid": "article",
                        "pageid": "page",
                    }[match.group(1).lower()]
                    local = f"{host}:{kind}:{match.group(2).lower()}"
                    url = (
                        normalize(urljoin(f"{scheme}://{host}/", href), self.http_only)
                        or ""
                    )
                else:
                    local, url = f"{host}:menu:{short_hash('/'.join(node_path))}", ""
                self.ctx.emit_category(
                    new_category(
                        "web",
                        local,
                        name=name,
                        kind=category_kind(name),
                        path=node_path,
                        parent_local_id=parent,
                        url=url,
                        host=host,
                    )
                )
                for child in li.select("div.rmSlide > ul.rmGroup"):
                    walk(child, node_path, local)

        walk(root, prefix, parent_root)
        self.ctx.stats["menus_read"] += 1

    # ------------------------------------------------------------ records
    def emit(self, ref: dict[str, Any], data: dict[str, Any]) -> None:
        article = dict(data.get("article") or {})
        if article.get("platform") == "aspnet" and not article.get("date"):
            date = self.ctx.checkpoint.meta_get(f"adate:{article.get('id')}")
            if date:
                article["date"] = date
        context = {
            "page": data.get("ref", ""),
            "page_title": data.get("page_title", ""),
            "label": data.get("label", ""),
            "article": article,
            "attachment": data.get("attachment") or {},
        }
        context = {k: v for k, v in context.items() if v}
        record = emit_file_record(
            self.ctx, ref, context, categories=list(data.get("categories") or ())
        )
        if (
            record
            and article.get("platform") == "aspnet"
            and not article.get("date")
            and ref.get("sha256")
        ):
            key = f"arec:{article.get('id')}"
            pending = self.ctx.checkpoint.meta_get(key, []) or []
            if record["id"] not in pending:
                self.ctx.checkpoint.meta_set(key, [*pending, record["id"]])

    # -------------------------------------------------------------- handlers
    async def handle_host(self, job: dict[str, Any]) -> None:
        host = job["data"]["host"]
        scheme = "http" if host in self.http_only else "https"
        root = f"{scheme}://{host}/"
        self.submit_page(root, 0, root)
        parser = await self.ctx.http.client.robots_for(host)
        sitemaps = [
            *(parser.site_maps() or []),
            f"{root}sitemap.xml",
            f"{root}sitemap_index.xml",
            f"{root}wp-sitemap.xml",
        ]
        for sitemap in sitemaps:
            normalized = normalize(sitemap, self.http_only)
            if not normalized:
                continue
            if not is_university(
                host_of(normalized)
            ):  # misconfigured: same path on this host
                parts = urlsplit(normalized)
                normalized = urlunsplit((scheme, host, parts.path, parts.query, ""))
            self.submit("sitemap", normalized, f"sitemap:{normalized}", {"host": host})

    async def read_page(self, url: str) -> tuple[str, str] | None:
        """``(final url, text)`` of an HTML page, or None when the URL answered with a document
        (stored and recorded on the way)."""
        async with self.ctx.http.stream(url, robots=False) as response:
            final = str(response.url)
            if looks_like_document(response.headers, final):
                ref = await self.ctx.files.store_response(
                    response, url, file_folder(url)
                )
                self.emit(ref, {"ref": url, "page_title": ""})
                return None
            mime = (
                response.headers.get("content-type", "").split(";")[0].strip().lower()
            )
            if mime and "html" not in mime and "xml" not in mime and "json" not in mime:
                raise Skip(f"not a page: {mime}")
            body = await self.ctx.http.client.read(response, PAGE_LIMIT)
            return final, Fetched(
                final,
                response.status_code,
                response.headers,
                body,
                response.charset_encoding,
            ).text

    async def handle_page(self, job: dict[str, Any]) -> None:
        url = job["url"]
        host = host_of(url)
        if not await self.ctx.http.allowed(url):
            raise Skip("robots.txt")
        if self.max_pages_per_host and self.host_pages[host] >= self.max_pages_per_host:
            raise Skip("page limit for host")
        self.host_pages[host] += 1
        page = await self.read_page(url)
        if page is None:
            return
        final, text = page
        if not is_university(host_of(final)):
            raise Skip(f"redirected off the university: {host_of(final)}")
        self.ctx.stats["pages"] += 1
        if "self.__next_f.push" in text:
            await self.ensure_categories(final, host_of(final), text)
        self.discover(final, text, int(job["data"].get("depth", 0)))

    async def ensure_categories(self, base: str, host: str, text: str) -> None:
        """Read the category page of each category a post names whose tree is not known yet, so the
        post's records carry the full category path (``Đề thi - Đáp án › NĂM HỌC 2023 - 2024``)."""
        post = json_after(rsc_payload(text), '"post":')
        if not isinstance(post, dict):
            return
        for category in post.get("categories") or []:
            if (
                not isinstance(category, dict)
                or not category.get("slug")
                or not category.get("id")
            ):
                continue
            marker = f"catpage:{host}:{category['id']}"
            known = self.ctx.categories.get(f"web:{host}:{category['id']}") or {}
            if marker in self.trees_done or known.get("source_category"):
                continue
            self.trees_done.add(marker)
            url = self.category_url(base, category["slug"])
            try:
                page = await self.ctx.http.get(url)
            except FetchError as error:
                self.ctx.event("category_page_failed", url=url, error=str(error)[:200])
                continue
            payload = rsc_payload(page.text)
            tree = json_after(payload, '"initialCategories":')
            own = json_after(payload, '"initialCategory":')
            nodes = [
                *(tree if isinstance(tree, list) else []),
                *([own] if isinstance(own, dict) else []),
            ]
            if nodes:
                self.emit_category_tree(base, host, nodes)

    async def handle_sitemap(self, job: dict[str, Any]) -> None:
        if not await self.ctx.http.allowed(job["url"]):
            raise Skip("robots.txt")
        host = job["data"]["host"]
        text = (await self.ctx.http.get(job["url"], robots=False)).text
        if "<urlset" not in text and "<sitemapindex" not in text:
            raise Skip("not a sitemap")
        scheme = urlsplit(job["url"]).scheme
        locs = [
            html.unescape(loc.strip())
            for loc in re.findall(r"<loc>\s*(.*?)\s*</loc>", text, re.DOTALL)
        ]
        index = "<sitemapindex" in text
        for loc in locs:
            parts = urlsplit(loc)
            if not is_university(
                parts.hostname or ""
            ):  # e.g. dev.hcmutertic.com in the new platform's sitemap
                loc = urlunsplit((scheme, host, parts.path or "/", parts.query, ""))
            if index:
                normalized = normalize(loc, self.http_only)
                if normalized:
                    self.submit(
                        "sitemap", normalized, f"sitemap:{normalized}", {"host": host}
                    )
            else:
                self.route(loc, job["url"], 0, {}, "", {})
        self.ctx.stats["sitemaps"] += 1

    async def handle_wp_media(self, job: dict[str, Any]) -> None:
        if not await self.ctx.http.allowed(job["url"]):
            raise Skip("robots.txt")
        fetched = await self.ctx.http.get(job["url"], robots=False)
        if "json" not in fetched.mime:
            raise Skip("no WordPress media listing")
        items = fetched.json()
        total_pages = int(fetched.headers.get("x-wp-totalpages", "0") or 0)
        page = int(job["data"]["page"])
        host = host_of(job["url"])
        for item in items if isinstance(items, list) else []:
            mime = str(item.get("mime_type") or "")
            source = item.get("source_url")
            if not source or mime.startswith(("image/", "video/", "audio/")):
                continue
            title = html.unescape(str((item.get("title") or {}).get("rendered") or ""))
            normalized = normalize(urljoin(job["url"], source), self.http_only)
            if normalized:
                self.submit_file(
                    normalized, str(item.get("link") or job["url"]), title, "", None
                )
        if (
            isinstance(items, list)
            and len(items) == 100
            and (not total_pages or page < total_pages)
        ):
            self.submit(
                "wp_media",
                self.wp_media_url(job["url"], page + 1),
                f"wp:{host}:{page + 1}",
                {"page": page + 1},
            )

    async def handle_file(self, job: dict[str, Any]) -> None:
        data = job["data"]
        try:
            ref = await self.ctx.files.download(
                job["url"],
                file_folder(job["url"]),
                referer=data.get("ref") or None,
                robots=False,
                title_hint=data.get("label") or data.get("page_title") or "",
            )
        except InvalidFile as error:
            raise Skip(error.reason) from None
        except FetchError as error:
            if error.status is not None and error.status < 500:
                raise Skip(f"HTTP {error.status}") from None
            raise
        if self.ctx.dry_run and not ref.get("sha256") and not self.ctx.quiet:
            print(f"  > {job['url']}  ({data.get('label') or ''})"[:200])
        self.emit(ref, data)

    # ------------------------------------------------------------------ run
    async def run(self) -> None:
        ctx = self.ctx
        if ctx.refresh:
            ctx.event("refresh", reopened=ctx.checkpoint.reopen(kinds=RECRAWLED))
        for key in ctx.checkpoint.keys(prefix="host:"):
            self.known_hosts.add(key[5:])
        for key in ctx.checkpoint.keys(prefix="wp:"):
            self.wp_hosts.add(key.split(":")[1])
        resumed = ctx.checkpoint.pending()
        for job in resumed:
            self.submit(job["kind"], job["url"], job["key"], job["data"], persist=False)
        if resumed:
            ctx.event("resume", jobs=len(resumed))
        for seed in self.seeds:
            normalized = normalize(seed, self.http_only)
            if normalized:
                self.submit_page(normalized, 0, normalized)
        for host in self.only_hosts:
            self.add_host(host)
        try:
            if self.outstanding:
                await self.done.wait()
        finally:
            for task in self.tasks:
                task.cancel()
            await asyncio.gather(*self.tasks, return_exceptions=True)
            if self.drive is not None:
                self.drive.close()
        if self.stop:
            raise self.stop[0]


SOURCE = WebSource

__all__ = ["SOURCE", "WebSource", "file_folder", "rsc_payload"]
