"""URL normalisation and link extraction (from the website crawler; behaviour unchanged unless noted)."""

from __future__ import annotations

import html
import re
from urllib.parse import (
    parse_qsl,
    quote,
    unquote,
    urlencode,
    urljoin,
    urlsplit,
    urlunsplit,
)

UNIVERSITY_DOMAIN = "hcmute.edu.vn"
GUID = r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
OLD_CMS_PATH = re.compile(rf"(?i)^/(ArticleId|TopicId|CategoryId)/({GUID})(/.*)?$")
OLD_UNIT_FILE = re.compile(r"(?i)^/Resources/Docs/SubDomain/([a-z0-9-]+)/")
DROP_PARAMS = re.compile(r"(?i)^(utm_\w+|fbclid|gclid|zarsrc|_gl|ref|usp|sp)$")

ATTR_RE = re.compile(
    r"""(?:href|src|data-src|data-href|data-url|data-file|action)\s*=\s*["']([^"'<>]+)["']""",
    re.IGNORECASE,
)
ABS_RE = re.compile(r"""https?://[^\s"'<>\\)\]}|^`]+""", re.IGNORECASE)
QUOTED_PATH_RE = re.compile(r"""["'](/[A-Za-z0-9_%~][^"'<>\s\\]{0,300})["']""")
ANCHOR_RE = re.compile(
    r"<a\b[^>]*?href\s*=\s*[\"']([^\"']+)[\"'][^>]*>(.*?)</a>",
    re.IGNORECASE | re.DOTALL,
)
TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
TAG_RE = re.compile(r"<[^>]+>")
# <input type="hidden" value="…">: ASP.NET __VIEWSTATE / __EVENTVALIDATION blobs (wEPDw…) look like
# paths to the URL patterns below; reading them cost the first crawl ~13k requests that all 404ed.
HIDDEN_INPUT_RE = re.compile(
    r"<input\b[^>]*\btype\s*=\s*[\"']?hidden[\"']?[^>]*>", re.IGNORECASE
)


def is_university(host: str) -> bool:
    return host == UNIVERSITY_DOMAIN or host.endswith("." + UNIVERSITY_DOMAIN)


def unescape_payload(text: str) -> str:
    """Undo JSON/JS escaping so URLs inside RSC, Nuxt and inline scripts become plain."""
    for escaped, plain in (
        ("\\/", "/"),
        ("\\u002F", "/"),
        ("\\u002f", "/"),
        ("\\u0026", "&"),
        ("\\u003d", "="),
        ("\\u003D", "="),
        ("\\u0025", "%"),
    ):
        text = text.replace(escaped, plain)
    return html.unescape(text)


def extract_urls(text: str) -> set[str]:
    """Every URL-looking string of a page: attributes, absolute URLs, quoted paths in payloads.
    Hidden form fields are dropped first: their values are state blobs, never links."""
    plain = unescape_payload(HIDDEN_INPUT_RE.sub(" ", text))
    found = (
        set(ATTR_RE.findall(plain))
        | set(ABS_RE.findall(plain))
        | set(QUOTED_PATH_RE.findall(plain))
    )
    return {
        u.strip().rstrip(".,;:")
        for u in found
        if u and not u.startswith(("#", "mailto:", "tel:", "javascript:", "data:"))
    }


def anchor_texts(text: str, base: str) -> dict[str, str]:
    result: dict[str, str] = {}
    for href, inner in ANCHOR_RE.findall(text):
        label = re.sub(r"\s+", " ", html.unescape(TAG_RE.sub(" ", inner))).strip()
        if label:
            result.setdefault(urljoin(base, html.unescape(href.strip())), label[:300])
    return result


def page_title(text: str) -> str:
    match = TITLE_RE.search(text)
    return (
        re.sub(r"\s+", " ", html.unescape(match.group(1))).strip()[:300]
        if match
        else ""
    )


def unwrap_viewer(url: str) -> str:
    """Google/Office viewer links carry the real file in a query parameter."""
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query))
    if parts.hostname in ("docs.google.com", "drive.google.com") and parts.path.rstrip(
        "/"
    ).endswith(("/viewer", "/gview")):
        return query.get("url") or url
    if parts.hostname == "view.officeapps.live.com":
        return query.get("src") or url
    return url


def normalize(
    url: str, http_only: set[str] | frozenset[str] = frozenset()
) -> str | None:
    """Canonical form of ``url`` (None when it is not http(s)): one spelling per resource, so a
    URL is fetched once and matches the file index."""
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    host = parts.hostname.lower().rstrip(".")
    unit = OLD_UNIT_FILE.match(unquote(parts.path or ""))
    if unit and host in (UNIVERSITY_DOMAIN, "www." + UNIVERSITY_DOMAIN):
        # The main site moved to a new platform; old unit pages still link their files on it,
        # where they now 404. The unit's own host still serves them. (Fetching only: the unit a
        # file belongs to comes from the page that links it, see web.site_of.)
        host = f"{unit.group(1).lower()}.{UNIVERSITY_DOMAIN}"
    scheme = parts.scheme
    if is_university(host):
        scheme = "http" if host in http_only else "https"
    try:
        port = parts.port
    except ValueError:
        return None
    netloc = host if port in (None, 80, 443) else f"{host}:{port}"
    path = quote(unquote(parts.path or "/"), safe="/%:@!$&'()*+,;=-._~")
    query = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if not DROP_PARAMS.match(k)
    ]
    if is_university(host):
        if re.fullmatch(r"(?i)/default\.aspx", path):
            path = "/"
        old = OLD_CMS_PATH.match(path)
        if old:  # /ArticleId/<id>/<slug> and /?ArticleId=<id> are one article
            path, query = "/", [(old.group(1), old.group(2).lower()), *query]
    query = [(k, v.lower() if re.fullmatch(GUID, v) else v) for k, v in query]
    query.sort()
    return urlunsplit((scheme, netloc, path, urlencode(query, quote_via=quote), ""))


def host_of(url: str) -> str:
    try:
        return (urlsplit(url).hostname or "").lower()
    except ValueError:
        return ""


__all__ = [
    "GUID",
    "UNIVERSITY_DOMAIN",
    "anchor_texts",
    "extract_urls",
    "host_of",
    "is_university",
    "normalize",
    "page_title",
    "unescape_payload",
    "unwrap_viewer",
]
