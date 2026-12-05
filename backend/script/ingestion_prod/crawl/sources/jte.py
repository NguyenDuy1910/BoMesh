"""jte.edu.vn — Tạp chí Khoa học Giáo dục Kỹ thuật / Journal of Technical Education Science (OJS 3.3).

Metadata comes from OAI-PMH (``<base>/oai``, ``oai_dc``): one ``ListRecords`` walk over the whole
repository (~15 pages of 100), front matter sets (``jte:TOC``, ``jte:Sub-cover``, ``jte:front-p``)
skipped; later runs ask only for records changed since the last complete harvest (``from=``), and an
interrupted harvest resumes from its saved resumption token. Each article's landing page
(``/article/view/<id>``) adds what OAI lacks: DOI, author affiliations, keywords, the issue and the
journal's subject categories, galley links and the licence. robots.txt (``Disallow: /cache/``) is
honoured by the shared client; ``/api/v1`` needs a token and is never used.

Full text: the PDF galleys (``/article/view/<id>/<galley>`` is the pdf.js viewer; the file is
``/article/download/<id>/<galley>``) are downloaded only when the article states a Creative Commons
licence (CC BY-NC / BY-NC-ND on this journal) — otherwise the record is metadata-only. The licence URL
is kept on the record (``normalized.license``).

Categories: OAI sets = journal sections (``jte:section:<spec>``, document_type), issues
(``jte:issue:<id>``, navigation), OJS categories (``jte:category:<path>``, subject, with the parent
category the journal shows).
"""

from __future__ import annotations

import asyncio
import re
import xml.etree.ElementTree as ET
from collections.abc import Mapping, Sequence
from typing import Any
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup

from script.ingestion_prod.crawl.base import Source, new_category, new_record
from script.ingestion_prod.crawl.text import clean_text, normalize_date, slugify

BASE = "https://jte.edu.vn/index.php/jte"
SKIP_SETS = ("jte:TOC", "jte:Sub-cover", "jte:front-p")
NS = {"oai": "http://www.openarchives.org/OAI/2.0/", "dc": "http://purl.org/dc/elements/1.1/",
      "oai_dc": "http://www.openarchives.org/OAI/2.0/oai_dc/"}
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"
LANGUAGE = {"vie": "vi", "vi": "vi", "eng": "en", "en": "en"}
CC_LICENCE = re.compile(r"creativecommons\.org/licenses/[a-z-]+/\d", re.IGNORECASE)
SOURCE_PARTS = re.compile(r"Vol\.?\s*(?P<volume>[^\s;]+)\s*No\.?\s*(?P<issue>[^;(]+?)\s*(?:\((?P<year>\d{4})\))?\s*;\s*(?P<pages>[\d\s\-–]+)?")
ARTICLE_ID = re.compile(r"article/(\d+)")
ONLINE_FIRST = re.compile(r"\s*:\s*Online First\s*:?\s*[\d/.\-]*\s*$", re.IGNORECASE)


def _fix(url: str) -> str:
    """OJS theme links come out as ``…/jte/%20issue/view/111``; drop the stray space."""
    return re.sub(r"/(?:%20|\s)+", "/", url)


def parse_oai_page(xml: bytes) -> tuple[list[dict[str, Any]], str, str, str]:
    """(records, resumption token, response date, error code) of one ListRecords answer."""
    root = ET.fromstring(xml)
    error = root.find("oai:error", NS)
    response_date = (root.findtext("oai:responseDate", "", NS) or "").strip()
    if error is not None:
        return [], "", response_date, error.get("code", "error")
    records = []
    for record in [*root.iterfind("oai:ListRecords/oai:record", NS), *root.iterfind("oai:GetRecord/oai:record", NS)]:
        header = record.find("oai:header", NS)
        item: dict[str, Any] = {
            "identifier": header.findtext("oai:identifier", "", NS).strip(),
            "datestamp": header.findtext("oai:datestamp", "", NS).strip(),
            "sets": [s.text.strip() for s in header.iterfind("oai:setSpec", NS) if s.text],
            "deleted": header.get("status") == "deleted",
            "dc": {},
        }
        dc = record.find("oai:metadata/oai_dc:dc", NS)
        if dc is not None:
            for element in dc:
                name = element.tag.rsplit("}", 1)[-1]
                text = (element.text or "").strip()
                if text:
                    item["dc"].setdefault(name, []).append({"value": text, "lang": element.get(XML_LANG, "")})
        records.append(item)
    token = root.find("oai:ListRecords/oai:resumptionToken", NS)
    return records, (token.text or "").strip() if token is not None else "", response_date, ""


def _text(node: Any) -> str:
    return node.get_text(" ", strip=True) if node is not None else ""


def parse_landing(page: str, url: str) -> dict[str, Any]:
    """citation_* / DC.* meta, issue, categories, galleys and licence of an article page."""
    soup = BeautifulSoup(page, "html.parser")
    meta: dict[str, list[str]] = {}
    for tag in soup.find_all("meta"):
        name = tag.get("name") or ""
        if name.startswith(("citation_", "DC.")) and tag.get("content"):
            meta.setdefault(name, []).append(tag["content"].strip())
    details = soup.select_one("article.obj_article_details") or soup
    issue = next(((a.get_text(" ", strip=True), _fix(urljoin(url, a["href"])))
                  for a in details.select("a[href*='issue/view/']") if a.get("href") and a.get_text(strip=True)), ("", ""))
    sub_items = {_text(item.select_one(".label")): item.select_one(".value") for item in details.select(".item.issue .sub_item")}
    section = sub_items.get("Section") or sub_items.get("Chuyên mục")
    categories = list(dict.fromkeys(
        (a.get_text(" ", strip=True), _fix(urljoin(url, a["href"])))
        for a in details.select("a[href*='catalog/category/']") if a.get("href")))
    galleys = []
    for a in details.select("a.obj_galley_link"):
        href = _fix(urljoin(url, a.get("href", "")))
        label = a.get_text(" ", strip=True)
        if "/article/view/" in href:
            galleys.append({"label": label, "view": href, "download": href.replace("/article/view/", "/article/download/"),
                            "pdf": "pdf" in (a.get("class") or []) or "pdf" in label.lower()})
    licence = next((a["href"] for a in details.select(".item.copyright a[href]") if CC_LICENCE.search(a["href"])), "")
    copyright_text = (details.select_one(".item.copyright") or soup.new_tag("i")).get_text(" ", strip=True)
    return {"meta": meta, "issue": issue, "categories": categories, "galleys": galleys, "licence": licence,
            "copyright": copyright_text, "section": _text(section)}


def _values(dc: dict[str, list[dict[str, str]]], name: str) -> list[dict[str, str]]:
    return dc.get(name, [])


def _pick(entries: list[dict[str, str]], lang: str) -> str:
    """The entry in the article's language (``en`` / ``vi``), else the first."""
    for entry in entries:
        if entry["lang"][:2] == lang:
            return entry["value"]
    return entries[0]["value"] if entries else ""


def topic_path(url: str) -> str:
    return urlsplit(url).path.rstrip("/").split("/catalog/category/", 1)[-1].split("/")[0]


class JteSource(Source):
    name = "jte"

    async def run(self) -> None:
        await self._setup()
        await self._harvest()

    async def _setup(self) -> None:
        ctx = self.ctx
        self.base = ctx.settings.get("base_url", BASE).rstrip("/")
        self.skip_sets = set(ctx.settings.get("skip_sets", SKIP_SETS))
        self.download = bool(ctx.settings.get("download_pdf", True))
        self.landing = bool(ctx.settings.get("landing_pages", True))
        self.categories_emitted: set[str] = set()
        self.set_names = await self._sets()
        self.category_tree: dict[str, str] = {}
        if self.landing:
            await self._categories()

    # ------------------------------------------------------------------ categories
    def _category(self, local: str, **fields: Any) -> str:
        if local not in self.categories_emitted:
            self.categories_emitted.add(local)
            self.ctx.emit_category(new_category(self.name, local, **fields))
        return f"{self.name}:{local}"

    async def _sets(self) -> dict[str, str]:
        try:
            xml = (await self.ctx.http.get(f"{self.base}/oai", params={"verb": "ListSets"})).content
        except Exception as error:  # noqa: BLE001 - section names then fall back to the set spec
            self.ctx.fail("oai:ListSets", f"{self.base}/oai", stage="oai", error=str(error))
            return {}
        root = ET.fromstring(xml)
        return {s.findtext("oai:setSpec", "", NS): s.findtext("oai:setName", "", NS)
                for s in root.iterfind("oai:ListSets/oai:set", NS)}

    async def _categories(self) -> None:
        """The journal's subject categories: top level from the home page, children from each top page."""
        ctx = self.ctx
        try:
            home = BeautifulSoup(await ctx.http.get_text(f"{self.base}/index"), "html.parser")
        except Exception as error:  # noqa: BLE001 - landing pages still name an article's categories
            ctx.fail("categories", f"{self.base}/index", stage="categories", error=str(error))
            return
        tops = list(dict.fromkeys((a.get_text(" ", strip=True), _fix(urljoin(self.base + "/", a["href"])))
                                  for a in home.select("a[href*='catalog/category/']")))
        for name, url in tops:
            path = topic_path(url)
            self.category_tree[path] = ""
            self._category(f"category:{path}", name=name, kind="subject", path=[name], url=url)
            try:
                page = BeautifulSoup(await ctx.http.get_text(url), "html.parser")
            except Exception as error:  # noqa: BLE001
                ctx.fail(f"category:{path}", url, stage="categories", error=str(error))
                continue
            for a in page.select(".subcategories a[href*='catalog/category/'], ul.subcategories a"):
                child_url = _fix(urljoin(url, a["href"]))
                child = topic_path(child_url)
                if child == path or child in self.category_tree:
                    continue
                self.category_tree[child] = path
                child_name = a.get_text(" ", strip=True)
                self._category(f"category:{child}", name=child_name, kind="subject", path=[name, child_name],
                               parent_local_id=f"category:{path}", url=child_url)

    # ------------------------------------------------------------------ harvest
    async def _harvest(self) -> None:
        ctx = self.ctx
        checkpoint = ctx.checkpoint
        token = "" if ctx.refresh else checkpoint.meta_get("oai_token", "")
        since = "" if ctx.refresh else checkpoint.meta_get("oai_from", "")
        started = ""
        while True:
            params = {"verb": "ListRecords", "resumptionToken": token} if token else \
                {"verb": "ListRecords", "metadataPrefix": "oai_dc", **({"from": since} if since else {})}
            url = f"{self.base}/oai"
            try:
                response = await ctx.http.get(url, params=params)
                records, token, response_date, error = parse_oai_page(response.content)
            except Exception as error:  # noqa: BLE001 - the saved token lets the next run continue here
                ctx.fail(f"oai:{token or since or 'start'}", url, stage="oai", error=str(error), context=params)
                return
            started = started or response_date
            if error and error != "noRecordsMatch":
                if error == "badResumptionToken" and params.get("resumptionToken"):
                    checkpoint.meta_set("oai_token", "")  # expired: start the listing again
                    token = ""
                    continue
                ctx.fail("oai:error", url, stage="oai", error=f"OAI error {error}", context=params)
                return
            ctx.event("oai_page", records=len(records), token=bool(token))
            await self._records(records)
            if ctx.limit_reached:
                return
            checkpoint.meta_set("oai_token", token)
            if not token:
                break
        if started:
            checkpoint.meta_set("oai_from", started[:10])

    async def _records(self, records: list[dict[str, Any]]) -> None:
        ctx = self.ctx
        todo = []
        for item in records:
            match = ARTICLE_ID.search(item["identifier"])
            if not match:
                continue
            key = f"article:{match.group(1)}"
            if item["sets"] and set(item["sets"]) <= self.skip_sets:
                continue
            known = ctx.checkpoint.get(key)
            if known and known["status"] == "done" and known["data"].get("datestamp") == item["datestamp"] \
                    and not ctx.refresh:
                continue
            todo.append((key, match.group(1), item))
        width = max(1, ctx.http.policy.concurrency)
        for start in range(0, len(todo), width):
            await asyncio.gather(*(self._article(*entry) for entry in todo[start:start + width]))
            if ctx.limit_reached:
                return

    async def _article(self, key: str, article_id: str, item: dict[str, Any]) -> None:
        ctx = self.ctx
        landing_url = f"{self.base}/article/view/{article_id}"
        if item["deleted"]:
            known = ctx.records.get(f"{self.name}:article/{article_id}")
            if known is not None:
                ctx.excluded(dict(known), "deleted at source (OAI-PMH)")
            ctx.checkpoint.mark(key, "done", url=landing_url, kind="article", datestamp=item["datestamp"], deleted=True)
            return
        if ctx.limit_reached:  # --limit: stop before work whose record could not be emitted
            return
        landing: dict[str, Any] = {}
        complete = True
        if self.landing:
            try:
                landing = parse_landing(await ctx.http.get_text(landing_url), landing_url)
            except Exception as error:  # noqa: BLE001 - OAI metadata alone still makes a record
                ctx.fail(key, landing_url, stage="landing", error=str(error))
                complete = False
        try:
            record = await self._record(article_id, item, landing, landing_url)
        except Exception as error:  # noqa: BLE001
            ctx.fail(key, landing_url, stage="record", error=str(error))
            ctx.checkpoint.mark(key, "failed", url=landing_url, kind="article", identifier=item["identifier"],
                                datestamp=item["datestamp"])
            return
        ctx.emit(record)
        if record["source_metadata"]["failed_files"]:
            complete = False
        # "failed" keeps the article for retry-failed (an incremental harvest would not list it again).
        ctx.checkpoint.mark(key, "done" if complete else "failed", url=landing_url, kind="article",
                            identifier=item["identifier"], datestamp=item["datestamp"])

    async def retry(self, failures: Sequence[Mapping[str, Any]]) -> None:
        """Re-read the failed articles one by one (OAI GetRecord), then harvest what changed since."""
        ctx = self.ctx
        ids: dict[str, None] = {}
        for failure in failures:
            key = str(failure.get("key") or failure.get("id") or "")
            if key.startswith("article:"):
                ids[key.split(":", 1)[1]] = None
            elif match := ARTICLE_ID.search(str((failure.get("context") or {}).get("article", ""))):
                ids[match.group(1)] = None
        await self._setup()
        for article_id in ids:
            known = ctx.checkpoint.get(f"article:{article_id}")
            identifier = (known or {}).get("data", {}).get("identifier") or f"oai:ojs.jte.hcmute.edu.vn:article/{article_id}"
            try:
                response = await ctx.http.get(f"{self.base}/oai", params={
                    "verb": "GetRecord", "metadataPrefix": "oai_dc", "identifier": identifier})
                records, _, _, error = parse_oai_page(response.content)
            except Exception as error:  # noqa: BLE001
                ctx.fail(f"article:{article_id}", f"{self.base}/oai", stage="oai", error=str(error))
                continue
            if error or not records:
                ctx.fail(f"article:{article_id}", f"{self.base}/oai", stage="oai", error=f"OAI error {error or 'empty'}")
                continue
            await self._article(f"article:{article_id}", article_id, records[0])
        for failure in failures:  # failures of the OAI listing itself: the next harvest covers them
            key = str(failure.get("key") or failure.get("id") or "")
            if key.startswith("oai:"):
                ctx.resolve(key)
        await self._harvest()

    async def _record(self, article_id: str, item: dict[str, Any], landing: dict[str, Any], url: str) -> dict[str, Any]:
        ctx = self.ctx
        dc = item["dc"]
        meta: dict[str, list[str]] = landing.get("meta", {})
        lang = LANGUAGE.get(_pick(_values(dc, "language"), ""), "") or LANGUAGE.get((meta.get("citation_language") or [""])[0], "")
        title = _pick(_values(dc, "title"), lang) or (meta.get("DC.Title") or [""])[0]
        title = ONLINE_FIRST.sub("", title).strip()  # Early View titles carry ": Online First: 24/08/2026"
        abstract = clean_text(_pick(_values(dc, "description"), lang))
        keywords: list[str] = []
        for value in [e["value"] for e in _values(dc, "subject")] + meta.get("citation_keywords", []):
            for keyword in re.split(r"\s*[;,]\s*", value):
                keyword = keyword.strip(" .")
                if keyword and keyword.lower() not in {k.lower() for k in keywords}:
                    keywords.append(keyword)
        identifiers = [e["value"] for e in _values(dc, "identifier")]
        doi = next((re.sub(r"^https?://(dx\.)?doi\.org/", "", i) for i in identifiers if re.match(r"(https?://(dx\.)?doi\.org/)?10\.", i)),
                   (meta.get("citation_doi") or meta.get("DC.Identifier.DOI") or [""])[0])
        rights = [e["value"] for e in _values(dc, "rights")]
        licence = landing.get("licence") or next((r for r in rights if CC_LICENCE.search(r)), "")
        source_text = next((e["value"] for e in _values(dc, "source") if e["lang"].startswith("en")), "") or \
            next((e["value"] for e in _values(dc, "source")), "")
        parts = SOURCE_PARTS.search(source_text)
        journal = {
            "name": source_text.split(";")[0].strip() or (meta.get("citation_journal_title") or [""])[0],
            "issn": (meta.get("citation_issn") or [""])[0] or next((e["value"] for e in _values(dc, "source")
                                                                     if re.fullmatch(r"\d{4}-\d{3}[\dX]", e["value"])), ""),
            "volume": (meta.get("citation_volume") or [parts.group("volume") if parts else ""])[0],
            "issue": (meta.get("citation_issue") or [parts.group("issue").strip() if parts else ""])[0],
            "pages": re.sub(r"\s+", "", parts.group("pages") or "") if parts else "",
            "section": landing.get("section") or self.set_names.get(next(iter(item["sets"]), ""), ""),
        }
        categories = [self._category(f"section:{spec.split(':', 1)[-1]}", name=self.set_names.get(spec, spec), kind="document_type",
                                     path=["Chuyên mục", self.set_names.get(spec, spec)]) for spec in item["sets"]]
        issue_name, issue_url = landing.get("issue", ("", ""))
        issue_id = (re.search(r"issue/view/([^/?#]+)", issue_url) or [None, ""])[1] if issue_url else ""
        if issue_id:
            categories.append(self._category(f"issue:{issue_id}", name=issue_name, kind="navigation",
                                             path=["Số tạp chí", issue_name], url=issue_url))
        for name, cat_url in landing.get("categories", []):
            path = topic_path(cat_url)
            parent = self.category_tree.get(path)
            categories.append(self._category(f"category:{path}", name=name, kind="subject", path=[name], url=cat_url,
                                             parent_local_id=f"category:{parent}" if parent else None))
        files = []
        failed_files = []
        if self.download and licence:
            galleys = [g for g in landing.get("galleys", []) if g["pdf"]]
            if not galleys and not landing:
                galleys = [{"download": r["value"].replace("/article/view/", "/article/download/"), "label": "PDF"}
                           for r in _values(dc, "relation") if "/article/view/" in r["value"]]
            rel_dir = f"{self.name}/{slugify(issue_name or 'chua-xep-so', 80)}"
            for galley in galleys:
                try:
                    files.append(await ctx.files.download(galley["download"], rel_dir, role="fulltext", referer=url,
                                                          title_hint=f"JTE-{article_id}", accept={".pdf", "application/pdf"}))
                except Exception as error:  # noqa: BLE001 - the record stays, metadata-only for that galley
                    ctx.fail(f"file:{galley['download']}", galley["download"], stage="download", error=str(error),
                             context={"article": url})
                    failed_files.append(galley["download"])
        # The landing page writes names in display order ("Thanh Khoa Nguyen"); OAI sometimes "Nguyen, Thanh Khoa".
        authors = [re.sub(r"\s+", " ", a) for a in meta.get("citation_author", [])] or [e["value"] for e in _values(dc, "creator")]
        affiliations = meta.get("citation_author_institution", [])
        source_metadata = {
            "oai": {"identifier": item["identifier"], "datestamp": item["datestamp"], "sets": item["sets"], "dc": dc},
            "landing": {k: v for k, v in meta.items() if k != "citation_reference"},
            "authors_affiliations": [{"name": a, "affiliation": b} for a, b in
                                     zip(meta.get("citation_author", []), affiliations, strict=False)],
            "references": meta.get("citation_reference", []),
            "galleys": landing.get("galleys", []), "copyright": landing.get("copyright", ""),
            "issue": {"id": issue_id, "name": issue_name, "url": issue_url},
            "categories": [{"name": n, "url": u} for n, u in landing.get("categories", [])],
            "failed_files": failed_files,
        }
        normalized = {
            "title": title, "abstract": abstract, "authors": authors,
            "issued": normalize_date(_pick(_values(dc, "date"), "")) or normalize_date((meta.get("citation_date") or [""])[0]),
            "document_type": "nghien_cuu", "language": lang, "keywords": keywords,
            "identifiers": {"doi": doi}, "access": "public" if files else "metadata_only", "license": licence,
            "journal": journal,
        }
        facts = [("Tác giả", "; ".join(authors)), ("Tạp chí", source_text), ("DOI", doi), ("Từ khóa", "; ".join(keywords)),
                 ("Giấy phép", licence)]
        body = [f"# {title}", ""] + [f"- **{k}:** {v}" for k, v in facts if v]
        if abstract:
            body += ["", "## Tóm tắt", "", abstract]
        other_titles = [e["value"] for e in _values(dc, "title") if e["value"] != title]
        if other_titles:
            body += ["", "## Tên khác", ""] + [f"- {t}" for t in other_titles]
        body += ["", f"Nguồn: <{url}>"]
        return new_record(self.name, f"article/{article_id}", kind="file" if files else "record", url=url,
                          source_page=issue_url or f"{self.base}/oai", files=files, source_metadata=source_metadata,
                          normalized=normalized, categories=categories, body_markdown="\n".join(body).strip() + "\n")


SOURCE = JteSource

__all__ = ["SOURCE", "JteSource", "parse_landing", "parse_oai_page"]
