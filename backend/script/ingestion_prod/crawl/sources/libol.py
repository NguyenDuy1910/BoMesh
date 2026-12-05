"""Libol 5.0 OPAC (library.hcmute.edu.vn/Libol50) → metadata-only catalogue records.

The OPAC has no OAI/SRU/Z39.50 endpoint, so the adapter walks `detail.asp?ID=<n>&style=marc` by ID (one request per
ID, ≤1 req/s via the host rate limit) and parses the MARC tag table. Records whose material type (tag 927) is selected
(`types`, default LA = theses + SH = books/textbooks) become `kind: record` items with a generated bibliographic card;
for `holdings_types` (default LA) and for records carrying a thesis statement (`thesis_holdings`) the ISBD view is
fetched too, for the holdings barcodes (the `SKL…`/`SKC…` digital-repository barcode joins with thuvienso) and the OPAC
access-point ids. The first run reads one page of the new-records feed (`find.asp?CataFrom=<d/m/Y>&NewQuery=1`) for
the highest catalogued ID; later runs read the whole feed since the previous run to re-fetch recently catalogued IDs,
then continue the walk past the last known ID until `max_consecutive_empty` IDs in a row are empty.

Checkpoint: `id:<n>` → status record|excluded|empty|skipped (with the 927 type), meta `next_id` (walk cursor),
`max_id` (high-water mark), `feed_since` (date of the last completed run), `types` (selection used last; widening it
revisits skipped IDs). Nothing is inferred: fields the record lacks stay empty. Cataloguer names (911/912) are
dropped (`drop_tags`); cataloguers' "ZZTEST" records are emitted as excluded.
"""

from __future__ import annotations

import datetime as dt
import html
import re
import time
import unicodedata
from collections.abc import Mapping, Sequence
from typing import Any

from script.ingestion_prod.crawl.base import (
    FetchError,
    Source,
    new_category,
    new_record,
)

# Plain http: the https certificate chain is incomplete (no intermediate) and fails verification with certifi.
DEFAULT_BASE = "http://library.hcmute.edu.vn/Libol50/search/"
DEFAULT_TYPES = ("LA", "SH")
DEFAULT_HOLDINGS_TYPES = ("LA",)
DEFAULT_DROP_TAGS = ("911", "912")
PROGRESS_EVERY = 500
CARD_HOLDINGS = 20
FEED_PAGE = 20  # results per showresults.asp page
_PROGRESS_STATS = ("records_type_", "ids_empty", "skipped_type_", "failed_")

ROOT_DDC = "DDC"
ROOT_SH = "Tiêu đề đề mục"
ROOT_PROGRAM = "Ngành đào tạo"
ROOT_TYPE = "Loại tài liệu"

_ROW_RX = re.compile(
    r'<TR><TD VALIGN="TOP">(.*?)</TD><TD VALIGN="TOP">(.*?)</TD><TD VALIGN="TOP">(.*?)</TD></TR>',
    re.DOTALL | re.IGNORECASE,
)
_TAG_RX = re.compile(r"^(?:Leader|\d{3})$")
_SUBFIELD_RX = re.compile(r"\$([a-z0-9])")
_TAGS_RX = re.compile(r"<[^>]+>")
_COMMENT_RX = re.compile(r"<!--.*?-->", re.DOTALL)
_HOLDING_RX = re.compile(r"<B>([^<>\s]+)</B>\s*<FONT SIZE=2>\(([^)]*)\)</FONT>", re.IGNORECASE)
_ACCESS_ITEM_RX = re.compile(r"<LI>([^:<]+):(.*?)(?=<LI>|</UL>)", re.DOTALL | re.IGNORECASE)
_ACCESS_LINK_RX = re.compile(r"Submit(\w+)\((\d+)\);?\"?>(.*?)</A>", re.DOTALL | re.IGNORECASE)
_FEED_ID_RX = re.compile(r"pageid\[\d+\]\s*=\s*(\d+)")
_FEED_TOTAL_RX = re.compile(r"Tìm thấy:\s*([\d.,]+)")
_YEAR_RX = re.compile(r"\b(1[5-9]\d\d|20\d\d)\b")
_DDC_RX = re.compile(r"\d{3}(?:\.\d+)?")
_ISBN_RX = re.compile(r"\b(?:97[89][\d-]{10,14}|[\d-]{9,12}[\dXx])\b")
_MOET_RX = re.compile(r"^\d{7}$")
_TRAIL_RX = re.compile(r"[\s/:;,=]+$")
_LEAD_RX = re.compile(r"^[\s/:;,=]+")
_SUPERVISOR_RX = re.compile(r"hướng\s*dẫn|gvhd|supervisor|advisor", re.IGNORECASE)
_PAREN_RX = re.compile(r"\([^)]*\)")
_DIGITAL_BARCODE_RX = re.compile(r"^SK[LC]\d+$", re.IGNORECASE)  # digital-repository (BEEHIVE) thesis barcodes
_TEST_TITLE_RX = re.compile(r"^\s*zz\s*test", re.IGNORECASE)  # cataloguers' test records ("ZZTEST TITLE / 10")

LANGUAGES = {
    "vie": "vi", "eng": "en", "fre": "fr", "fra": "fr", "rus": "ru", "chi": "zh", "zho": "zh", "jpn": "ja",
    "ger": "de", "deu": "de", "kor": "ko",
}

# Degree statements in 245$b / 502 ("Đồ án tốt nghiệp ngành …", "Đề án thạc sĩ ngành …", "Graduation project in …").
# Only thesis nouns count, so book subtitles ("Ôn thi tốt nghiệp THPT", "Mastering …") are not read as theses.
# Order matters: doctoral before master before bachelor ("Luận văn thạc sĩ" must not read as a graduation thesis).
_DEGREES = (
    ("doctoral", "luan_an", re.compile(
        r"luận\s*án|(?:doctoral|ph\.?\s?d\.?)\s+(?:thesis|dissertation)", re.IGNORECASE)),
    ("master", "luan_van", re.compile(
        r"(?:luận\s*văn|đề\s*án|kh[oó][aá]\s*luận)\s+(?:thạc\s*sĩ|cao\s*học)|master'?s?\s+(?:thesis|project|dissertation)",
        re.IGNORECASE)),
    ("bachelor", "khoa_luan_do_an", re.compile(
        r"đồ\s*án\s+\S+\s+nghiệp|kh[oó][aá]\s*luận|(?:luận\s*văn|báo\s*cáo)\s+tốt\s*nghiệp|graduation\s+(?:project|thesis)"
        r"|(?:bachelor'?s?|undergraduate)\s+thesis|capstone\s+project", re.IGNORECASE)),
)
_RESEARCH_RX = re.compile(
    r"báo\s*cáo\s+(?:tổng\s*kết\s+)?đề\s*tài|đề\s*tài\s+nghiên\s*cứu\s+khoa\s*học|research\s+report", re.IGNORECASE)
# Book titles only say "giáo trình / bài giảng" reliably; the URL-oriented crawl.text rules misread book titles
# ("màu" → biểu mẫu, "lịch sử" → thông báo, "luật" → văn bản), so they are not applied to catalogue titles.
_TEXTBOOK_RX = re.compile(r"giáo\s*trình|bài\s*giảng|textbook|lecture\s+notes", re.IGNORECASE)
_MAJOR_RX = re.compile(r"(?:chuyên\s+ngành|ngành)\s*[:\-]?\s*(.+)$", re.IGNORECASE)
_MAJOR_EN_RX = re.compile(r"\b(?:major(?:ing)?\s+in|in)\s+(.+)$", re.IGNORECASE)


# ── parsing (pure) ──────────────────────────────────────────────────────────────────────────────────────────────────


def _cell(raw: str) -> str:
    """Cell text: tags stripped, entities decoded, NFC (Libol stores many values decomposed/NFD)."""
    return unicodedata.normalize("NFC", html.unescape(_TAGS_RX.sub("", raw))).replace("\xa0", " ").strip()


def parse_marc(page: str) -> list[dict[str, str]]:
    """Rows of the MARC view as `{tag, ind, value}` exactly as displayed (entities decoded); [] for an empty ID."""
    fields = []
    for tag, ind, value in _ROW_RX.findall(page):
        tag = _cell(tag)
        if _TAG_RX.match(tag):
            fields.append({"tag": tag, "ind": _cell(ind), "value": _cell(value)})
    return fields


def subfields(value: str) -> list[tuple[str, str]]:
    """`$aX $bY` → [("a","X"), ("b","Y")]; a value without subfield codes → [("", value)]."""
    parts = _SUBFIELD_RX.split(value)
    out = [("", parts[0].strip())] if parts[0].strip() else []
    out += [(parts[i], parts[i + 1].strip()) for i in range(1, len(parts) - 1, 2)]
    return out


def _clean(text: str) -> str:
    return _LEAD_RX.sub("", _TRAIL_RX.sub("", re.sub(r"\s+", " ", text or ""))).strip()


def _clean_name(text: str) -> str:
    """Strip ISBD punctuation after a name but keep the period of a trailing initial ("Kernighan, Brian W.")."""
    name = re.sub(r"\.{2,}$", ".", _clean(text).rstrip(",").strip())
    return name if re.search(r"(?:^|[\s,.])\w\.$", name) else name.rstrip(".").strip()


def parse_holdings(page: str) -> list[dict[str, str]]:
    """Holdings rows of the ISBD view: barcode + location (circulation status is volatile and left out)."""
    page = unicodedata.normalize("NFC", page)
    start = page.find("Dữ liệu xếp giá")
    if start < 0:
        return []
    end = page.find("Các mục từ truy cập", start)
    block = _COMMENT_RX.sub("", page[start : end if end > 0 else len(page)])
    return [
        {"barcode": barcode, "location": " -- ".join(p.strip() for p in html.unescape(loc).split("--") if p.strip())}
        for barcode, loc in _HOLDING_RX.findall(block)
    ]


def parse_access_points(page: str) -> dict[str, list[dict[str, Any]]]:
    """OPAC access points ("Tác giả", "DDC", "Tiêu đề đề mục", …) with their Libol ids — raw category ids."""
    page = unicodedata.normalize("NFC", page)
    start = page.find("Các mục từ truy cập")
    if start < 0:
        return {}
    out: dict[str, list[dict[str, Any]]] = {}
    for label, body in _ACCESS_ITEM_RX.findall(page[start:]):
        items = [
            {"id": int(ident), "label": _cell(text)} for _, ident, text in _ACCESS_LINK_RX.findall(body) if _cell(text)
        ]
        if items:
            out[_cell(label)] = items
    return out


def parse_feed(page: str) -> tuple[list[int], int | None]:
    """IDs on one new-records result page and the total hit count printed on it."""
    total = _FEED_TOTAL_RX.search(page)
    count = int(re.sub(r"\D", "", total.group(1))) if total else None
    return [int(i) for i in _FEED_ID_RX.findall(page)], count


# ── normalisation (pure) ────────────────────────────────────────────────────────────────────────────────────────────


def category_key(label: str) -> str:
    """Stable id segment from a label: NFC, casefolded, non-word runs → '-' (Vietnamese diacritics kept)."""
    text = unicodedata.normalize("NFC", label).casefold()
    return re.sub(r"[\W_]+", "-", text).strip("-")


def _upper_first(text: str) -> str:
    return text[:1].upper() + text[1:] if text else text


def ddc_chain(number: str) -> list[str]:
    """DDC notation hierarchy by number prefix: 621.314 → 600, 620, 621, 621.3, 621.31, 621.314."""
    base, _, frac = number.partition(".")
    chain = [f"{base[0]}00", f"{base[:2]}0", base] + [f"{base}.{frac[: k + 1]}" for k in range(len(frac))]
    out: list[str] = []
    for node in chain:
        if node not in out:
            out.append(node)
    return out


def degree_statement(statement: str) -> dict[str, str]:
    """Degree level, crawler kind and major named in a thesis statement; {} when it is not one."""
    text = _clean(statement)
    if not text:
        return {}
    out: dict[str, str] = {}
    for level, kind, rx in _DEGREES:
        if rx.search(text):
            out = {"degree_level": level, "document_type": kind}
            break
    if not out and _RESEARCH_RX.search(text):
        out = {"document_type": "nghien_cuu"}
    if not out:
        return {}
    major = _MAJOR_RX.search(text) or _MAJOR_EN_RX.search(text)
    if major:
        name = _clean(_PAREN_RX.sub("", major.group(1))).rstrip(".")
        if name:
            out["major"] = _upper_first(name)
    out["statement"] = text
    return out


def thesis_degree(fields: list[dict[str, str]]) -> dict[str, str]:
    """The thesis statement of a record (502 note first, else 245$b) parsed by :func:`degree_statement`."""
    note = " ".join(_clean(v) for f in fields if f["tag"] == "502" for c, v in subfields(f["value"])
                    if c in ("", "a", "b", "g") and _clean(v))
    rest = next((_clean(v) for f in fields if f["tag"] == "245" for c, v in subfields(f["value"])
                 if c == "b" and _clean(v)), "")
    return degree_statement(note) or degree_statement(rest)


def normalize(
    libol_id: int,
    fields: list[dict[str, str]],
    holdings: list[dict[str, str]] | None,
    type_labels: dict[str, str],
) -> tuple[dict[str, Any], dict[str, Any]]:
    """MARC fields → (normalized, derived) where derived carries category inputs and card-only values."""
    by_tag: dict[str, list[list[tuple[str, str]]]] = {}
    raw: dict[str, list[str]] = {}
    for f in fields:
        by_tag.setdefault(f["tag"], []).append(subfields(f["value"]))
        raw.setdefault(f["tag"], []).append(f["value"])

    def first(tag: str, code: str) -> str:
        for subs in by_tag.get(tag, []):
            for c, v in subs:
                if c == code and _clean(v):
                    return _clean(v)
        return ""

    def all_of(tag: str, code: str) -> list[str]:
        return [_clean(v) for subs in by_tag.get(tag, []) for c, v in subs if c == code and _clean(v)]

    def plain(tag: str) -> str:
        return _clean(raw.get(tag, [""])[0])

    material = plain("927").upper()
    title_main = " ".join(filter(None, [first("245", "a"), *all_of("245", "n"), *all_of("245", "p")]))
    title_rest = first("245", "b")
    responsibility = first("245", "c")

    note_502 = by_tag.get("502", [])
    degree = thesis_degree(fields)
    title = title_main
    if title_rest and not degree_statement(title_rest):  # a thesis statement in 245$b is not part of the title
        title = f"{title_main} : {title_rest}" if title_main else title_rest

    # People: 100/110 main entry + 700 added entries; supervisors are the 700s whose relator ($e) says so.
    authors: list[str] = []
    supervisors: list[str] = []
    for tag in ("100", "110"):
        name = _clean_name(first(tag, "a"))
        if name and name not in authors:
            authors.append(name)
    for subs in by_tag.get("700", []):
        name = _clean_name(next((v for c, v in subs if c == "a"), ""))
        role = " ".join(v for c, v in subs if c == "e")
        if not name:
            continue
        target = supervisors if _SUPERVISOR_RX.search(role) else authors
        if name not in target:
            target.append(name)
    if not supervisors and responsibility:
        for part in responsibility.split(";"):
            if _SUPERVISOR_RX.search(part):
                names = _PAREN_RX.sub("", part)
                names = re.sub(r"(?i)(giảng viên|gv)?\s*hướng\s*dẫn\s*:?", "", names)
                supervisors += [n for n in (_clean_name(x) for x in names.split(",")) if n and n not in supervisors]

    imprint = "260" if "260" in by_tag else "264"
    years = sorted(set(_YEAR_RX.findall(" ".join(all_of(imprint, "c")))))
    issued = years[0] if len(years) == 1 else ""
    if not issued and note_502:
        years = sorted(set(_YEAR_RX.findall(" ".join(v for subs in note_502 for c, v in subs if c == "d"))))
        issued = years[0] if len(years) == 1 else ""

    lang_code = first("041", "a").lower()[:3]
    ddc_match = _DDC_RX.search(first("082", "a").replace(" ", ""))
    ddc = ddc_match.group(0) if ddc_match else ""
    isbn = ""
    for value in all_of("020", "a"):
        match = _ISBN_RX.search(value)
        if match:
            isbn = match.group(0).replace("-", "")
            break
    call_number = " ".join(filter(None, [first("090", "a"), first("090", "b")]))
    local_class = first("084", "a")

    headings: list[list[str]] = []
    for subs in by_tag.get("650", []):
        parts = [_clean(v).rstrip(".") for c, v in subs if c in ("a", "x", "y", "z", "v") and _clean(v)]
        if parts and parts not in headings:
            headings.append(parts)
    uncontrolled = [v.rstrip(".") for v in all_of("653", "a") if not v.isdigit()]
    keywords: list[str] = []
    for kw in [" -- ".join(h) for h in headings] + uncontrolled:
        if kw and kw not in keywords:
            keywords.append(kw)

    # Digital-repository barcode thuvienso shares: SKL… (graduation theses) / SKC… (master's theses).
    skl = next((h["barcode"] for h in holdings or [] if _DIGITAL_BARCODE_RX.match(h["barcode"])), "")
    if degree.get("document_type"):
        document_type = degree["document_type"]
    elif _TEXTBOOK_RX.search(f"{title_main} {title_rest}"):
        document_type = "giao_trinh_bai_giang"
    else:
        document_type = "khac"
    moet = local_class if _MOET_RX.match(local_class) else ""

    normalized: dict[str, Any] = {
        "title": title,
        "authors": authors,
        "supervisors": supervisors,
        "issued": issued,
        "document_type": document_type,
        "language": LANGUAGES.get(lang_code, ""),
        "keywords": keywords,
        "identifiers": {
            "isbn": isbn,
            "skl": skl,
            "marc_id": plain("001"),
            "libol_id": str(libol_id),
            "call_number": call_number,
            "ddc": ddc,
            "local_class": local_class,
            "moet_code": moet,
        },
        "access": "metadata_only",
        "degree_level": degree.get("degree_level", ""),
        "program": {"name": degree.get("major", ""), "moet_code": moet} if degree.get("major") or moet else {},
        "publisher": first(imprint, "b"),
        "place": first(imprint, "a"),
        "extent": " ".join(_clean(v) for subs in by_tag.get("300", []) for _, v in subs if _clean(v)),
        "edition": first("250", "a"),
        "material_type": material,
    }
    derived = {
        "material": material,
        "material_label": type_labels.get(material, material),
        "ddc": ddc,
        "headings": headings,
        "uncontrolled": uncontrolled,
        "major": degree.get("major", ""),
        "statement": degree.get("statement", ""),
        "responsibility": responsibility,
        "imprint": ", ".join(filter(None, [first(imprint, "a"), first(imprint, "b"), first(imprint, "c")])),
        "lang_raw": first("041", "a"),
    }
    return normalized, derived


def build_categories(derived: dict[str, Any]) -> list[dict[str, Any]]:
    """Category rows (local ids; new_category adds the prefix) for one record; leaf ids are tagged `leaf`.

    Parents are the source's own structure: DDC notation prefixes, the main heading of a subdivided heading."""
    rows: list[dict[str, Any]] = []

    def add(local_id: str, name: str, kind: str, path: list[str], parent: str | None, leaf: bool, **extra: Any) -> None:
        rows.append({"local_id": local_id, "name": name, "kind": kind, "path": path, "parent": parent, "leaf": leaf,
                     "extra": extra})

    if derived["material"]:
        label = derived["material_label"]
        add(f"type/{derived['material']}", label, "document_type", [ROOT_TYPE, label], None, True,
            code=derived["material"])
    if derived["ddc"]:
        chain = ddc_chain(derived["ddc"])
        for i, node in enumerate(chain):
            add(f"ddc/{node}", node, "subject", [ROOT_DDC, *chain[: i + 1]], f"ddc/{chain[i - 1]}" if i else None,
                i == len(chain) - 1, scheme="DDC", notation=node)
    for heading in derived["headings"]:
        for i in range(len(heading)):
            label = " -- ".join(heading[: i + 1])
            parent = "sh/" + category_key(" -- ".join(heading[:i])) if i else None
            add("sh/" + category_key(label), label, "subject", [ROOT_SH, *heading[: i + 1]], parent,
                i == len(heading) - 1)
    if derived["major"]:
        add("program/" + category_key(derived["major"]), derived["major"], "program",
            [ROOT_PROGRAM, derived["major"]], None, True)
    return rows


def body_markdown(
    url: str, libol_id: int, normalized: dict[str, Any], derived: dict[str, Any],
    fields: list[dict[str, str]], holdings: list[dict[str, str]] | None,
) -> str:
    """Bibliographic card (Vietnamese labels, source values only) + the MARC table it was built from."""
    ident = normalized["identifiers"]
    lines = [f"# {normalized['title'] or 'Biểu ghi Libol ' + str(libol_id)}", ""]

    def row(label: str, value: Any) -> None:
        if isinstance(value, list):
            value = "; ".join(value)
        if value:
            lines.append(f"- **{label}:** {value}")

    row("Tác giả", normalized["authors"])
    row("Giảng viên hướng dẫn", normalized["supervisors"])
    row("Thông tin trách nhiệm", derived["responsibility"])
    row("Loại tài liệu", f"{derived['material_label']} ({derived['material']})" if derived["material"] else "")
    row("Thông tin luận văn/đồ án", derived["statement"])
    row("Ngành", derived["major"])
    row("Xuất bản", derived["imprint"])
    row("Lần xuất bản", normalized["edition"])
    row("Mô tả vật lý", normalized["extent"])
    row("Ngôn ngữ", derived["lang_raw"])
    row("ISBN", ident["isbn"])
    row("Phân loại DDC", ident["ddc"])
    row("Ký hiệu phân loại cục bộ (084)", ident["local_class"])
    row("Ký hiệu xếp giá", ident["call_number"])
    row("Tiêu đề đề mục", [" -- ".join(h) for h in derived["headings"]])
    row("Từ khóa", derived["uncontrolled"])
    if holdings:  # textbooks can hold hundreds of copies; the full list stays in source_metadata.holdings
        shown = [f"{h['barcode']} ({h['location']})" if h["location"] else h["barcode"]
                 for h in holdings[:CARD_HOLDINGS]]
        if len(holdings) > CARD_HOLDINGS:
            shown.append(f"… (+{len(holdings) - CARD_HOLDINGS} bản)")
        row("Đăng ký cá biệt", shown)
    row("Truy cập", "Chỉ có biểu ghi thư mục (không có toàn văn trên OPAC)")
    marc_id = f", 001 {ident['marc_id']}" if ident["marc_id"] else ""
    lines.append(f"- **Nguồn:** Libol OPAC — {url} (ID {libol_id}{marc_id})")
    lines += ["", "## Biểu ghi MARC", "", "```"]
    lines += [f"{f['tag']:<6} {f['ind'] or '  ':<2} {f['value']}".rstrip() for f in fields]
    lines += ["```", ""]
    return "\n".join(lines)


# ── adapter ─────────────────────────────────────────────────────────────────────────────────────────────────────────


class LibolSource(Source):
    name = "libol"

    def _setup(self) -> None:
        s = self.ctx.settings
        self.base = str(s.get("base_url", DEFAULT_BASE)).rstrip("/") + "/"
        types = [str(t).upper() for t in s.get("types", DEFAULT_TYPES)]
        self.all_types = "*" in types
        self.types = set(types)
        self.holdings_types = {str(t).upper() for t in s.get("holdings_types", DEFAULT_HOLDINGS_TYPES)}
        self.drop_tags = {str(t) for t in s.get("drop_tags", DEFAULT_DROP_TAGS)}
        self.type_labels = {str(k).upper(): str(v) for k, v in dict(s.get("type_labels", {})).items()}
        self.start_id = int(s.get("start_id", 1))
        self.end_id = int(s.get("end_id", 0))
        self.max_empty = int(s.get("max_consecutive_empty", 300))
        self.overlap_days = int(s.get("feed_overlap_days", 14))
        self.hint_days = int(s.get("feed_hint_days", 365))
        self.thesis_holdings = bool(s.get("thesis_holdings", True))
        self.emitted_categories: set[str] = set()

    def _selected(self, material: str) -> bool:
        return self.all_types or material in self.types

    def marc_url(self, libol_id: int) -> str:
        return f"{self.base}detail.asp?ID={libol_id}&style=marc"

    def card_url(self, libol_id: int) -> str:
        return f"{self.base}detail.asp?ID={libol_id}"

    async def run(self) -> None:
        self._setup()
        ctx = self.ctx
        today = dt.date.today()
        await self._revisit_skipped()
        hint, feed_ids = await self._read_feed(today)
        hint = max(hint, int(ctx.checkpoint.meta_get("max_id") or 0))
        cursor = self.start_id if ctx.refresh else int(ctx.checkpoint.meta_get("next_id") or self.start_id)
        # Every ID catalogued since the last run is re-fetched, including IDs the walk probed empty at the tail before.
        for libol_id in sorted(feed_ids):
            if ctx.limit_reached:
                return
            await self.process(libol_id, force=True)
        await self._walk(cursor, hint)
        if not ctx.limit_reached:
            ctx.checkpoint.meta_set("feed_since", today.isoformat())

    async def retry(self, failures: Sequence[Mapping[str, Any]]) -> None:
        """Re-fetch the failed IDs only (the walk cursor is already past them); a failed feed is re-read by run()."""
        self._setup()
        for failure in failures:
            key = str(failure.get("key") or failure.get("id"))
            if key.startswith("id:"):
                if self.ctx.limit_reached:
                    return
                await self.process(int(key.split(":", 1)[1]), force=True)

    def _types_key(self) -> str:
        return ",".join(sorted(self.types))

    async def _revisit_skipped(self) -> None:
        """When the type selection changed since the last run, process the IDs skipped for a now-selected type."""
        ctx = self.ctx
        stored = ctx.checkpoint.meta_get("types")
        if stored == self._types_key():
            return
        for key in list(ctx.checkpoint.keys(status="skipped", prefix="id:")) if stored is not None else []:
            if ctx.limit_reached:
                return
            entry = ctx.checkpoint.get(key) or {}
            if self._selected(str(entry.get("data", {}).get("type", ""))):
                await self.process(int(key.split(":", 1)[1]), force=True)
        ctx.checkpoint.meta_set("types", self._types_key())

    async def _read_feed(self, today: dt.date) -> tuple[int, set[int]]:
        """(highest ID in the new-records feed, IDs catalogued since the last run).

        The feed lists newest IDs first, 20 per page. First run: page 1 of the last `hint_days` days only — it just
        gives the walk its high-water mark (the ID range has gaps of deleted records far longer than
        `max_consecutive_empty`). Later runs: every page since the previous run minus `feed_overlap_days`.
        """
        ctx = self.ctx
        since_raw = ctx.checkpoint.meta_get("feed_since")
        since = dt.date.fromisoformat(since_raw) if since_raw else None
        start = since - dt.timedelta(days=self.overlap_days) if since else today - dt.timedelta(days=self.hint_days)
        url = f"{self.base}find.asp"
        params = {"CataFrom": f"{start.day}/{start.month}/{start.year}", "NewQuery": "1"}
        ids: set[int] = set()
        try:
            found, total = parse_feed(await ctx.http.get_text(url, params=params))  # 302 → showresults.asp page 1
            ids.update(found)
            pages = -(-total // FEED_PAGE) if total and since else 1
            for number in range(2, pages + 1):
                found, _ = parse_feed(await ctx.http.get_text(
                    f"{self.base}showresults.asp",
                    params={"Start": str(number), "magaSo": "", "magaDateFrom": "", "magaDateTo": "", "magaTap": ""},
                ))
                ids.update(found)
        except FetchError as exc:
            ctx.fail("feed", url, stage="feed", error=exc, context={"params": params})
            return 0, set()
        ctx.resolve("feed")
        hint = max(ids, default=0)
        if hint > int(ctx.checkpoint.meta_get("max_id") or 0):
            ctx.checkpoint.meta_set("max_id", hint)
        ctx.event("feed", since=params["CataFrom"], total=total, ids=len(ids), max_id=hint)
        return hint, (ids if since else set())

    async def _walk(self, cursor: int, hint: int) -> None:
        """IDs from `cursor` up; past the high-water mark `hint`, stop after `max_consecutive_empty` empty IDs."""
        ctx = self.ctx
        empties = 0
        last_found = cursor - 1
        libol_id = cursor
        while not (self.end_id and libol_id > self.end_id) and not ctx.limit_reached:
            if libol_id % PROGRESS_EVERY == 0:
                ctx.event("walk", id=libol_id, max_id=hint, elapsed_s=round(time.monotonic() - ctx.started),
                          **{k: v for k, v in ctx.stats.items() if k.startswith(_PROGRESS_STATS)})
            # Past the high-water mark an ID probed empty before may hold a new record now: fetch it again.
            status = await self.process(libol_id, force=ctx.refresh, recheck_empty=libol_id > hint)
            ctx.checkpoint.meta_set("next_id", libol_id + 1)
            if status == "empty":
                empties += 1
                if libol_id > hint and empties >= self.max_empty:
                    break
            elif status != "failed":
                empties = 0
                last_found = libol_id
            libol_id += 1
        if ctx.limit_reached:
            return  # resume exactly here; IDs already handled are skipped from the checkpoint
        # Walk finished: the next run re-probes the tail after the last real record.
        ctx.checkpoint.meta_set("next_id", max(last_found + 1, self.start_id))
        if last_found > int(ctx.checkpoint.meta_get("max_id") or 0):
            ctx.checkpoint.meta_set("max_id", last_found)
        ctx.event("walk_stopped", id=libol_id, last_found=last_found, max_id=hint)

    async def process(self, libol_id: int, *, force: bool = False, recheck_empty: bool = False) -> str:
        """Fetch, parse and emit one ID. Returns record|excluded|empty|skipped|failed (the stored status when seen)."""
        ctx = self.ctx
        key = f"id:{libol_id}"
        if not force:
            status = ctx.checkpoint.status(key)
            if status not in (None, "pending") and not (recheck_empty and status == "empty"):
                return status
        url = self.marc_url(libol_id)
        try:
            fields = parse_marc(await ctx.http.get_text(url))
        except FetchError as exc:
            ctx.fail(key, url, stage="fetch", error=exc)
            return "failed"
        if not fields:
            ctx.checkpoint.mark(key, "empty", url=url, kind="id")
            ctx.resolve(key)
            ctx.stats["ids_empty"] += 1
            return "empty"
        material = next((f["value"].strip().upper() for f in fields if f["tag"] == "927"), "")
        if not self._selected(material):
            ctx.checkpoint.mark(key, "skipped", url=url, kind="id", type=material)
            ctx.resolve(key)
            ctx.stats[f"skipped_type_{material or 'none'}"] += 1
            return "skipped"
        holdings = access = None
        # Theses are sometimes catalogued as SH: their thesis statement also asks for the holdings (SKL barcode).
        if material in self.holdings_types or (self.thesis_holdings and thesis_degree(fields).get("degree_level")):
            card = self.card_url(libol_id)
            try:
                page = await ctx.http.get_text(card)
            except FetchError as exc:
                ctx.fail(key, card, stage="holdings", error=exc)
                return "failed"
            holdings, access = parse_holdings(page), parse_access_points(page)
        try:
            record, categories = self.build(libol_id, fields, holdings, access)
        except Exception as exc:  # noqa: BLE001 — one malformed record must not stop a 76k-ID walk
            ctx.fail(key, url, stage="parse", error=exc)
            return "failed"
        if _TEST_TITLE_RX.match(record["normalized"].get("title", "")):
            ctx.excluded(record, "catalogue test record")
            ctx.checkpoint.mark(key, "excluded", url=url, kind="id", type=material)
            ctx.resolve(key)
            return "excluded"
        for category in categories:
            if category["id"] not in self.emitted_categories:
                self.emitted_categories.add(category["id"])
                ctx.emit_category(category)
        ctx.emit(record)  # raises LimitReached before writing when --limit is used up: the ID stays unmarked
        ctx.checkpoint.mark(key, "record", url=url, kind="id", type=material)
        ctx.resolve(key)
        ctx.stats[f"records_type_{material or 'none'}"] += 1
        return "record"

    def build(
        self, libol_id: int, fields: list[dict[str, str]], holdings: list[dict[str, str]] | None,
        access: dict[str, list[dict[str, Any]]] | None,
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        kept = [f for f in fields if f["tag"] not in self.drop_tags]
        normalized, derived = normalize(libol_id, kept, holdings, self.type_labels)
        rows = build_categories(derived)
        categories = [
            new_category(self.name, r["local_id"], name=r["name"], kind=r["kind"], path=r["path"],
                         parent_local_id=r["parent"], **r["extra"])
            for r in rows
        ]
        url = self.card_url(libol_id)
        source_metadata: dict[str, Any] = {
            "libol_id": libol_id,
            "marc": [{"tag": f["tag"], "ind": f["ind"], "value": f["value"]} for f in kept],
        }
        if holdings is not None:
            source_metadata["holdings"] = holdings
        if access:
            source_metadata["access_points"] = access
        record = new_record(
            self.name, str(libol_id), kind="record", url=url, source_page=self.marc_url(libol_id),
            source_metadata=source_metadata, normalized=normalized,
            categories=[f"{self.name}:{r['local_id']}" for r in rows if r["leaf"]],
            body_markdown=body_markdown(url, libol_id, normalized, derived, kept, holdings),
        )
        return record, categories


SOURCE = LibolSource
