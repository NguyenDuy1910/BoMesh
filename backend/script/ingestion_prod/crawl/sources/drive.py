"""``drive``: Google Drive / Docs files and folders that university pages link.

The ``web`` source finds the links and queues them here (``state/crawl-drive.sqlite``) with the page
that linked them; this source fetches them after ``web`` (``depends_on``). Docs, Sheets and Slides
are exported as DOCX / XLSX / PPTX; folders are listed through drive.google.com/embeddedfolderview
and their files queued with the folder path. Files are stored where the old crawler put them:
``web/<linking host>/_drive/<folder path>/<file>``. A file linked from a page is fetched like a
reader clicking the link (as before: the download host's robots.txt is not consulted for it).
"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import parse_qsl, urlsplit

from script.ingestion_prod.crawl.base import (
    FetchError,
    InvalidFile,
    LimitReached,
    RobotsDisallowed,
    Source,
)
from script.ingestion_prod.crawl.checkpoint import Checkpoint
from script.ingestion_prod.crawl.sources._hcmute import emit_file_record
from script.ingestion_prod.crawl.text import safe_segment
from script.ingestion_prod.crawl.urls import anchor_texts, page_title

GOOGLE_HOSTS = frozenset(
    {"drive.google.com", "docs.google.com", "drive.usercontent.google.com"}
)
_DOC = re.compile(r"/(document|spreadsheets|presentation)/d/([\w-]{10,})")
_FOLDER = re.compile(r"/folders/([\w-]{10,})")
_FILE = re.compile(r"/file/d/([\w-]{10,})")
_EXPORTS = {
    "document": ("https://docs.google.com/document/d/{id}/export?format=docx", ".docx"),
    "spreadsheets": (
        "https://docs.google.com/spreadsheets/d/{id}/export?format=xlsx",
        ".xlsx",
    ),
    "presentation": (
        "https://docs.google.com/presentation/d/{id}/export/pptx",
        ".pptx",
    ),
}


def is_skip(error: BaseException) -> bool:
    """A known, final reason (not a document, robots, gone/forbidden): skipped, not failed."""
    return isinstance(error, (InvalidFile, RobotsDisallowed)) or (
        isinstance(error, FetchError) and error.status in (401, 403, 404, 410)
    )


@dataclass(frozen=True, slots=True)
class GoogleTarget:
    kind: str  # file | doc | folder
    id: str
    key: str  # checkpoint key: gfile:<id> | gdoc:<id> | gfolder:<id>
    download_url: (
        str  # export / download / folder-listing URL (the old crawler's stored form)
    )
    ext: str = ""


def google_target(url: str) -> GoogleTarget | None:
    """What a Google Drive / Docs link points at, or None."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    host, path = (parts.hostname or "").lower(), parts.path
    if host not in GOOGLE_HOSTS:
        return None
    doc = _DOC.match(path)
    if host == "docs.google.com" and doc:
        kind, doc_id = doc.groups()
        template, ext = _EXPORTS[kind]
        return GoogleTarget(
            "doc", doc_id, f"gdoc:{doc_id}", template.format(id=doc_id), ext
        )
    folder = _FOLDER.search(path)
    if folder:
        folder_id = folder.group(1)
        return GoogleTarget(
            "folder",
            folder_id,
            f"gfolder:{folder_id}",
            f"https://drive.google.com/embeddedfolderview?id={folder_id}",
        )
    match = _FILE.search(path)
    file_id = match.group(1) if match else dict(parse_qsl(parts.query)).get("id")
    if file_id and re.fullmatch(r"[\w-]{10,}", file_id):
        return GoogleTarget(
            "file",
            file_id,
            f"gfile:{file_id}",
            f"https://drive.usercontent.google.com/download?id={file_id}&export=download&confirm=t",
        )
    return None


def queue_google(
    checkpoint: Checkpoint,
    url: str,
    *,
    ref: str,
    label: str,
    page_title_: str,
    ref_host: str,
    subdir: str = "",
) -> bool:
    """Queue a Drive link for the ``drive`` source (``checkpoint`` = its state); True when new."""
    target = google_target(url)
    if target is None:
        return False
    data: dict[str, Any] = {
        "ref": ref,
        "label": label,
        "page_title": page_title_,
        "drive": True,
        "ref_host": ref_host,
        "subdir": subdir,
    }
    if target.kind == "folder":
        return checkpoint.push(target.key, target.download_url, "drive_folder", **data)
    if target.ext:
        data["ext"] = target.ext
    return checkpoint.push(target.key, target.download_url, "file", **data)


class DriveSource(Source):
    name = "drive"
    depends_on = ("web",)

    async def run(self) -> None:
        ctx = self.ctx
        if ctx.refresh:
            reopened = ctx.checkpoint.reopen(kinds=("drive_folder",))
            ctx.event("refresh", reopened=reopened)
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        queued: set[str] = set()
        for item in ctx.checkpoint.pending():
            queued.add(item["key"])
            queue.put_nowait(item)
        if queue.empty():
            ctx.event(
                "idle", reason="no pending Drive links (the web source queues them)"
            )
            return
        stop: list[BaseException] = []

        async def worker() -> None:
            while True:
                item = await queue.get()
                try:
                    if not stop:
                        await self.handle(item, queue, queued)
                except LimitReached as reached:
                    stop.append(reached)
                except asyncio.CancelledError:
                    raise
                except Exception as error:  # noqa: BLE001  one bad link never stops the crawl
                    status = "skipped" if is_skip(error) else "failed"
                    if status == "failed":
                        ctx.checkpoint.failed(
                            item["key"], f"{type(error).__name__}: {error}"
                        )
                        ctx.fail(
                            item["key"],
                            item["url"],
                            stage=item["kind"],
                            error=error,
                            context=item["data"],
                        )
                    else:
                        ctx.checkpoint.done(item["key"], "skipped", str(error)[:300])
                finally:
                    queue.task_done()

        workers = [
            asyncio.create_task(worker())
            for _ in range(max(1, self.ctx.http.policy.concurrency))
        ]
        try:
            await queue.join()
        finally:
            for task in workers:
                task.cancel()
            await asyncio.gather(*workers, return_exceptions=True)
        if stop:
            raise stop[0]

    async def handle(
        self, item: dict[str, Any], queue: asyncio.Queue, queued: set[str]
    ) -> None:
        ctx = self.ctx
        data = item["data"]
        if item["kind"] == "drive_folder":
            fetched = await ctx.http.get(item["url"], robots=False)
            folder = (
                safe_segment(page_title(fetched.text)) or item["key"].split(":", 1)[1]
            )
            subdir = "/".join(s for s in (data.get("subdir", ""), folder) if s)
            for href, label in anchor_texts(fetched.text, item["url"]).items():
                if "drive.google.com" not in href and "docs.google.com" not in href:
                    continue
                if queue_google(
                    ctx.checkpoint,
                    href,
                    ref=data.get("ref", ""),
                    label=label,
                    page_title_=data.get("page_title", ""),
                    ref_host=data.get("ref_host", "google"),
                    subdir=subdir,
                ):
                    target = google_target(href)
                    if target and target.key not in queued:
                        queued.add(target.key)
                        child = ctx.checkpoint.get(target.key)
                        if child:
                            queue.put_nowait(child)
            ctx.checkpoint.done(item["key"])
            ctx.stats["drive_folders"] += 1
            return
        rel_dir = "/".join(
            [
                "web",
                safe_segment(data.get("ref_host", "google")),
                "_drive",
                *[safe_segment(p) for p in str(data.get("subdir", "")).split("/") if p],
            ]
        )
        ref = await ctx.files.download(
            item["url"],
            rel_dir,
            referer=data.get("ref") or None,
            robots=False,
            title_hint=data.get("label") or data.get("page_title") or "",
            ext_hint=data.get("ext", ""),
            name_suffix_query=False,
        )
        context = {
            "page": data.get("ref", ""),
            "page_title": data.get("page_title", ""),
            "label": data.get("label", ""),
            "article": data.get("article") or {},
            "attachment": data.get("attachment") or {},
            "drive": {"key": item["key"], "folder_path": data.get("subdir", "")},
        }
        emit_file_record(ctx, ref, {k: v for k, v in context.items() if v})
        ctx.checkpoint.done(item["key"])


SOURCE = DriveSource

__all__ = [
    "GOOGLE_HOSTS",
    "SOURCE",
    "DriveSource",
    "GoogleTarget",
    "google_target",
    "is_skip",
    "queue_google",
]
