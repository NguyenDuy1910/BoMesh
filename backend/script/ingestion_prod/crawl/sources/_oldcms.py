"""The old HCMUTE ASP.NET unit CMS (sdh, stiao, aao, …): menu tree, topic listings, article pages.

Pages: ``/?TopicId=<guid>`` lists a topic (10 items, newest first, each ending with the posting date
"(17/09/2026)"); further pages are ASP.NET postbacks, which this module never sends. Instead every
article page shows "Các tin khác" — the next 10 older articles of the same topic — so walking that
chain from the topic page reaches the whole topic with plain GETs. ``/?ArticleId=<guid>`` holds the
topic heading (``.title_display a``), the title (``.articleTitle``) and the body (``.articleContent``);
the page itself does not print its posting date, so the date comes from the listing that linked it.

:func:`walk_topics` drives the walk on a source's checkpoint (resumable; ``--refresh`` re-reads done
articles) and yields parsed :class:`Article` objects.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator, Callable, Iterable
from dataclasses import dataclass, field
from urllib.parse import parse_qs, urljoin, urlsplit

from bs4 import BeautifulSoup, NavigableString, Tag

from script.ingestion_prod.crawl.base import new_category
from script.ingestion_prod.crawl.text import DOC_EXTS, normalize_date, slugify, url_ext
from script.ingestion_prod.crawl.urls import normalize

GUID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
POSTED = re.compile(r"\(\s*(\d{1,2}/\d{1,2}/\d{4})\s*\)\s*$")
BLOCK_TAGS = frozenset({"p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "table", "ul", "ol", "blockquote"})


@dataclass
class Listing:
    article_id: str
    url: str
    title: str
    posted: str          # as printed, "17/09/2026"


@dataclass
class Link:
    url: str
    text: str            # link text
    context: str         # text of the block before the link (since the previous link), for typing
    lead: str            # text of the block before its first link


@dataclass
class Article:
    article_id: str
    url: str
    topic_id: str
    topic_name: str
    title: str
    text: str                        # body text, one line per block
    markdown: str                    # body as Markdown (links kept)
    links: list[Link]
    others: list[Listing]            # "Các tin khác"
    posted: str = ""                 # from the listing that linked the article
    found_in: str = ""               # topic id the walk came from
    failed: str = ""                 # set by the adapter (e.g. an attachment failed): the article stays for retry

    @property
    def documents(self) -> list[Link]:
        return [link for link in self.links if is_document_url(link.url)]


@dataclass
class MenuNode:
    key: str             # "topic:<guid>" | "article:<guid>" | "page:<guid>" | "menu:<n>"
    name: str
    url: str
    parent: str | None
    path: list[str] = field(default_factory=list)


def guid_of(url: str, key: str) -> str:
    query = parse_qs(urlsplit(url).query)
    for name, values in query.items():
        if name.lower() == key.lower() and values and GUID.fullmatch(values[0]):
            return values[0].lower()
    match = re.search(rf"(?i)/{key}/({GUID.pattern})", url)
    return match.group(1).lower() if match else ""


def article_url(base: str, article_id: str) -> str:
    return urljoin(base, f"/?ArticleId={article_id}")


def topic_url(base: str, topic_id: str) -> str:
    return urljoin(base, f"/?TopicId={topic_id}")


def is_document_url(url: str) -> bool:
    return url_ext(url) in DOC_EXTS or "/resources/docs/" in url.lower()


def _listing(anchor: Tag, base: str) -> Listing | None:
    href = anchor.get("href") or ""
    article_id = guid_of(href, "ArticleId")
    if not article_id:
        return None
    text = anchor.get_text(" ", strip=True)
    posted = ""
    if match := POSTED.search(text):
        posted, text = match.group(1), text[: match.start()].strip()
    return Listing(article_id, article_url(base, article_id), re.sub(r"\s+", " ", text), posted)


def parse_topic(page: str, base: str) -> tuple[str, list[Listing]]:
    """(topic name, items of the first listing page)."""
    soup = BeautifulSoup(page, "html.parser")
    heading = soup.select_one(".title_topic a")
    items = [item for anchor in soup.select("a.title_topicdisplay") if (item := _listing(anchor, base))]
    return (heading.get_text(" ", strip=True) if heading else ""), items


def _block_lines(node: Tag) -> list[tuple[str, list[tuple[str, str]]]]:
    """Blocks of ``node`` as (text, [(link url, link text)]) in reading order; <br> ends a line."""
    lines: list[tuple[list[str], list[tuple[str, str, int]]]] = [([], [])]

    def newline() -> None:
        if lines[-1][0] or lines[-1][1]:
            lines.append(([], []))

    def walk(element: Tag) -> None:
        for child in element.children:
            if isinstance(child, NavigableString):
                if child.__class__.__name__ in ("Comment", "Doctype", "Declaration"):
                    continue
                lines[-1][0].append(str(child))
            elif isinstance(child, Tag):
                if child.name in ("script", "style"):
                    continue
                if child.name == "br":
                    newline()
                elif child.name == "a" and child.get("href"):
                    label = child.get_text(" ", strip=True)
                    offset = len("".join(lines[-1][0]))
                    lines[-1][1].append((child["href"].strip(), label, offset))
                    lines[-1][0].append(child.get_text(" "))
                elif child.name in BLOCK_TAGS:
                    newline()
                    walk(child)
                    newline()
                else:
                    walk(child)

    walk(node)
    result = []
    for parts, anchors in lines:
        text = "".join(parts)
        if text.strip() or anchors:
            result.append((text, [(href, label, offset) for href, label, offset in anchors]))
    return result


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\xa0", " ")).strip()


def parse_article(page: str, url: str) -> Article:
    soup = BeautifulSoup(page, "html.parser")
    article_id = guid_of(url, "ArticleId")
    heading = soup.select_one(".title_display a")
    topic_id = guid_of(heading.get("href", ""), "TopicId") if heading else ""
    title_node = soup.select_one(".articleTitle")
    body = soup.select_one(".articleContent")
    lines: list[str] = []
    markdown: list[str] = []
    links: list[Link] = []
    if body is not None:
        for raw, anchors in _block_lines(body):
            text = _clean(raw)
            if not text and not anchors:
                continue
            lines.append(text)
            md = raw
            for href, label, _ in reversed(anchors):
                absolute = urljoin(url, href)
                absolute = normalize(absolute) or absolute
                if label:
                    md = md.replace(label, f"[{label}](<{absolute}>)", 1) if label in md else f"{md} [{label}](<{absolute}>)"
            markdown.append(_clean(md))
            previous = 0
            lead = _clean(raw[: anchors[0][2]]) if anchors else ""
            for href, label, offset in anchors:
                if href.startswith(("#", "mailto:", "javascript:", "tel:")):
                    continue
                absolute = urljoin(url, href)
                links.append(Link(normalize(absolute) or absolute, _clean(label), _clean(raw[previous:offset]), lead))
                previous = offset + len(label)
    others = [item for anchor in soup.select("li.tinkhac_display a") if (item := _listing(anchor, url))]
    return Article(
        article_id=article_id,
        url=article_url(url, article_id) if article_id else url,
        topic_id=topic_id,
        topic_name=heading.get_text(" ", strip=True) if heading else "",
        title=_clean(title_node.get_text(" ")) if title_node else "",
        text="\n".join(line for line in lines if line),
        markdown="\n\n".join(line for line in markdown if line),
        links=links,
        others=others,
    )


def parse_menu(page: str, base: str) -> list[MenuNode]:
    """The site's RadMenu as a tree (topics, articles, pages); wrappers without a target are kept as
    ``menu:<n>`` nodes so the path of every topic is what the site shows."""
    soup = BeautifulSoup(page, "html.parser")
    root = soup.select_one(".RadMenu ul.rmRootGroup") or soup.select_one("ul.rmRootGroup")
    nodes: list[MenuNode] = []
    if root is None:
        return nodes
    counter = 0

    def walk(ul: Tag, parent: MenuNode | None) -> None:
        nonlocal counter
        for li in ul.find_all("li", recursive=False):
            anchor = li.find("a", class_="rmLink")
            if anchor is None:
                continue
            name = anchor.get_text(" ", strip=True)
            href = anchor.get("href") or ""
            absolute = urljoin(base, href) if href and not href.endswith("#") else ""
            for kind in ("TopicId", "ArticleId", "PageId"):
                if guid := guid_of(href, kind):
                    key = f"{kind[:-2].lower()}:{guid}"
                    break
            else:  # a wrapper without its own page: keyed by its menu path (stable across runs)
                key = "menu:" + slugify("-".join((parent.path if parent else []) + [name]), 160)
            if any(node.key == key for node in nodes):
                key = f"{key}#{counter}"  # the same topic listed twice (e.g. a year and its parent)
                counter += 1
            node = MenuNode(key, name, absolute, parent.key if parent else None,
                            (parent.path if parent else []) + [name])
            nodes.append(node)
            child = li.find("ul")
            if child is not None:
                walk(child, node)

    walk(root, None)
    return nodes


def posted_date(listing_date: str) -> str:
    return normalize_date(listing_date)


class TopicCategories:
    """Source categories for a site's topics: the menu path of every crawled topic (and its menu
    ancestors), parents recorded as the menu shows them; topics reached outside the menu get a
    one-level category from their page heading. ``kind_of(name)`` decides the category kind."""

    def __init__(self, ctx, source: str, base: str, kind_of: Callable[[str], str]) -> None:
        self.ctx, self.source, self.base, self.kind_of = ctx, source, base, kind_of
        self.names: dict[str, str] = {}

    async def load_menu(self, topics: Iterable[str]) -> None:
        try:
            nodes = parse_menu(await self.ctx.http.get_text(self.base), self.base)
        except Exception as error:  # noqa: BLE001 - categories then come from the topic headings
            self.ctx.fail("menu", self.base, stage="menu", error=str(error))
            return
        self.ctx.resolve("menu")
        by_key = {node.key: node for node in nodes}
        topic_keys = {f"topic:{topic.lower()}" for topic in topics}
        wanted: set[str] = set()
        for node in nodes:
            if node.key.split("#")[0] in topic_keys:
                current: MenuNode | None = node
                while current is not None:
                    wanted.add(current.key)
                    current = by_key.get(current.parent) if current.parent else None
        for node in nodes:
            key = node.key.split("#")[0]
            if node.key not in wanted or (key.startswith("topic:") and key[6:] in self.names):
                continue  # a topic listed twice (a year item repeating its parent) keeps its first place
            if key.startswith("topic:"):
                self.names[key[6:]] = node.name
            parent = node.parent.split("#")[0] if node.parent else None
            self.ctx.emit_category(new_category(self.source, key, name=node.name, kind=self.kind_of(node.name),
                                                path=node.path, parent_local_id=parent, url=node.url))

    def of(self, article: Article) -> list[str]:
        """Category ids of the topic(s) an article was found in / belongs to."""
        ids = []
        for topic in dict.fromkeys(t for t in (article.found_in, article.topic_id) if t):
            if topic not in self.names:
                if topic != article.topic_id or not article.topic_name:
                    continue
                self.names[topic] = article.topic_name
                self.ctx.emit_category(new_category(
                    self.source, f"topic:{topic}", name=article.topic_name, kind=self.kind_of(article.topic_name),
                    path=[article.topic_name], url=topic_url(self.base, topic)))
            ids.append(f"{self.source}:topic:{topic}")
        return ids



async def walk_topics(ctx, base: str, topics: Iterable[str], *, follow: bool = True) -> AsyncIterator[Article]:
    """Every article of ``topics`` (topic page + "Các tin khác" chain), each fetched once per crawl.

    Frontier items: key ``article:<guid>``, kind ``article``, data ``{topic, posted, title}``.
    Articles that resolve to a topic outside ``topics`` are yielded but their chain is not followed."""
    wanted = {topic.lower() for topic in topics}
    checkpoint = ctx.checkpoint
    if ctx.refresh:
        checkpoint.reopen(kinds=("article",), statuses=("done",))
    for topic in wanted:
        url = topic_url(base, topic)
        try:
            name, items = parse_topic(await ctx.http.get_text(url), base)
        except Exception as error:  # noqa: BLE001 - recorded, the walk goes on with other topics
            ctx.fail(f"topic:{topic}", url, stage="topic", error=str(error))
            continue
        ctx.resolve(f"topic:{topic}")
        ctx.event("topic", topic=topic, name=name, items=len(items))
        for item in items:
            _push(checkpoint, item, topic)
    concurrency = max(1, ctx.http.policy.concurrency)
    while True:
        batch = checkpoint.pending(kind="article", limit=concurrency * 4)
        if not batch:
            break
        queue = list(batch)
        results: list[tuple[dict, Article | None]] = []
        for start in range(0, len(queue), concurrency):
            results.extend(await asyncio.gather(*(_fetch(ctx, item) for item in queue[start:start + concurrency])))
        for item, article in results:
            if article is None:
                continue
            data = item["data"]
            article.posted = data.get("posted", "")
            article.found_in = data.get("topic", "")
            if not article.article_id:
                article.article_id = item["key"].split(":", 1)[1]
            if follow and (article.topic_id or article.found_in) in wanted:
                for other in article.others:
                    _push(checkpoint, other, article.topic_id or article.found_in)
            yield article
            if article.failed:
                checkpoint.failed(item["key"], article.failed)
            else:
                checkpoint.done(item["key"])


async def _fetch(ctx, item: dict) -> tuple[dict, Article | None]:
    try:
        page = await ctx.http.get_text(item["url"])
        return item, parse_article(page, item["url"])
    except Exception as error:  # noqa: BLE001 - one bad article must not stop the walk
        ctx.fail(item["key"], item["url"], stage="article", error=str(error))
        ctx.checkpoint.failed(item["key"], str(error))
        return item, None


def _push(checkpoint, item: Listing, topic: str) -> None:
    key = f"article:{item.article_id}"
    if not checkpoint.push(key, item.url, "article", topic=topic, posted=item.posted, title=item.title):
        existing = checkpoint.get(key)
        if existing and not existing["data"].get("posted") and item.posted:
            # Learnt the posting date later (from a "Các tin khác" box): keep it.
            checkpoint.mark(key, existing["status"], url=item.url, kind="article",
                            **{**existing["data"], "posted": item.posted})


__all__ = ["Article", "Link", "Listing", "MenuNode", "TopicCategories", "article_url", "guid_of", "is_document_url",
           "parse_article", "parse_menu", "parse_topic", "posted_date", "topic_url", "walk_topics"]
