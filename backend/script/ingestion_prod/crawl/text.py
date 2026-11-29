"""Text helpers every source shares: slugs, file names, document kinds, dates, HTML text."""

from __future__ import annotations

import hashlib
import html
import re
import unicodedata
from datetime import date
from pathlib import Path
from urllib.parse import unquote, urlsplit

DOC_MIMES: dict[str, str] = {
    "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "application/vnd.oasis.opendocument.text": ".odt",
    "application/vnd.oasis.opendocument.spreadsheet": ".ods",
    "application/vnd.oasis.opendocument.presentation": ".odp",
    "application/rtf": ".rtf",
    "application/zip": ".zip",
    "application/x-zip-compressed": ".zip",
    "application/x-rar-compressed": ".rar",
    "application/vnd.rar": ".rar",
    "application/x-7z-compressed": ".7z",
    "application/epub+zip": ".epub",
}
DOC_EXTS = frozenset(
    {
        ".pdf",
        ".doc",
        ".docx",
        ".docm",
        ".dot",
        ".dotx",
        ".xls",
        ".xlsx",
        ".xlsm",
        ".ppt",
        ".pptx",
        ".pps",
        ".ppsx",
        ".odt",
        ".ods",
        ".odp",
        ".rtf",
        ".zip",
        ".rar",
        ".7z",
        ".epub",
    }
)

# What a document is, from its file name, link text, article title, topic and URL (slugified).
# First matching rule wins inside one text; texts are tried in the order the caller gives. Forms
# come first: "BM5_Nhiệm vụ đồ án", "Đơn xin gia hạn luận văn" are forms, not theses.
KIND_RULES: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (kind, re.compile(rf"(?:^|-)(?:{words})(?:-|$)"))
    for kind, words in (
        (
            "bieu_mau",
            r"bieu-mau|mau-don|don-xin|don-de-nghi|giay-de-nghi|mau-so|mau|bm\d*|phieu|to-khai|ban-cam-ket|forms?",
        ),
        ("luan_an", r"luan-an|tien-si|dissertation"),
        ("luan_van", r"luan-van|thac-si"),
        (
            "de_cuong",
            r"de-cuong-chi-tiet|de-cuong-hoc-phan|de-cuong-mon-hoc|de-cuong|dcct|dchp|syllabus|syllabi",
        ),
        ("de_thi", r"de-thi|dethi|dap-an|dapan|ngan-hang-cau-hoi|de-kiem-tra|exam"),
        (
            "khoa_luan_do_an",
            r"khoa-luan|do-an-tot-nghiep|datn|kltn|do-an|tieu-luan|bao-cao-tot-nghiep|thesis",
        ),
        (
            "quy_che_van_ban",
            r"quy-che|quy-dinh|quyet-dinh|qd|thong-tu|nghi-dinh|cong-van|huong-dan|chinh-sach|luat",
        ),
        (
            "chuong_trinh_dao_tao",
            r"chuong-trinh-dao-tao|ctdt|chuan-dau-ra|khung-chuong-trinh|ban-mo-ta|curriculum|program-specification",
        ),
        (
            "giao_trinh_bai_giang",
            r"giao-trinh|bai-giang|slide|hoc-lieu|tai-lieu-hoc-tap|sach-giao-trinh|sach-tham-khao|tai-lieu-tham-khao",
        ),
        (
            "nghien_cuu",
            r"nghien-cuu|nckh|bai-bao|tap-chi|ky-yeu|hoi-thao|de-tai|journal",
        ),
        ("ke_hoach_thong_bao", r"ke-hoach|thong-bao|tb|lich|danh-sach|ket-qua"),
    )
)
KINDS = tuple(kind for kind, _ in KIND_RULES) + ("khac",)
#: Kinds an article title or topic imposes on every file attached to it
#: ("ĐỀ CƯƠNG CHI TIẾT CÁC MÔN HỌC …" → each attached .doc is a syllabus, whatever its name).
CONTEXT_KINDS = frozenset({"de_cuong", "de_thi"})
COURSE_CODE = re.compile(r"\b[A-Z]{3,5}\d{6}[A-Z]?\b")
UPLOAD_PREFIX = re.compile(r"^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}_")
#: Link texts that say nothing about the file.
EMPTY_LABEL = re.compile(
    r"(?i)^(?:t[aạ]i\s*đ[aâ]y|xem\s*(?:t[aạ]i\s*đ[aâ]y|chi\s*ti[eế]t|th[eê]m)?|download|t[aả]i\s*v[eề]|"
    r"click|here|link|pdf|docx?|xlsx?|pptx?|word|excel|powerpoint|(?:b[aả]n|file|t[eệ]p)\s*\w*|"
    r"đ[ií]nh\s*k[eè]m|\W*)$"
)


def slugify(text: str, limit: int = 90) -> str:
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = text.replace("đ", "d").replace("Đ", "D")
    text = re.sub(r"[^A-Za-z0-9]+", "-", text).strip("-").lower()
    return text[:limit].rstrip("-") or "document"


def kind_of(text: str) -> str | None:
    slug = slugify(unquote(text or ""), 400)
    for kind, pattern in KIND_RULES:
        if pattern.search(slug):
            return kind
    return None


def classify_kind(*texts: str, context: tuple[str, ...] = ()) -> str:
    """The crawler kind: ``context`` (article title, topic) first for the kinds it imposes on
    every attachment, then the first of ``texts`` (most specific first: file name, link text,
    article title, topic, URL) that says something; ``khac`` when none does."""
    for text in context:
        kind = kind_of(text)
        if kind in CONTEXT_KINDS:
            return kind
        if kind is not None:
            break
    for text in (*texts, *context):
        kind = kind_of(text)
        if kind is not None:
            return kind
    return "khac"


def safe_segment(text: str, limit: int = 120) -> str:
    text = unicodedata.normalize("NFC", unquote(text or "")).strip()
    text = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", text).strip(" .")
    if len(text) > limit:
        stem, dot, ext = text.rpartition(".")
        text = (
            (stem[: limit - len(ext) - 1] + "." + ext)
            if dot and len(ext) <= 6
            else text[:limit]
        )
    return text or "_"


def url_ext(url: str) -> str:
    return Path(unquote(urlsplit(url).path)).suffix.lower()


def short_hash(text: str) -> str:
    return hashlib.sha1(text.encode()).hexdigest()[:8]


def human_size(size: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024 or unit == "GB":
            return f"{size:.0f} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024
    return f"{size:.1f} TB"


def filename_from_disposition(value: str | None) -> str | None:
    if not value:
        return None
    match = re.search(r"filename\*\s*=\s*[^']*'[^']*'([^;]+)", value, re.IGNORECASE)
    if match:
        return unquote(match.group(1).strip().strip('"'))
    match = re.search(r'filename\s*=\s*"?([^";]+)"?', value, re.IGNORECASE)
    if match:
        name = match.group(1).strip()
        try:  # servers often send UTF-8 bytes as latin-1
            name = name.encode("latin-1").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
        return name
    return None


def clean_text(value: str) -> str:
    """Plain text of an HTML fragment (tags dropped, entities decoded, whitespace collapsed)."""
    text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", value or "")
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def meaningful_label(label: str) -> str:
    """``label`` when it names something (not "TẠI ĐÂY", a URL or a bare file type), else ""."""
    label = re.sub(r"\s+", " ", label or "").strip()
    if len(label) < 4 or EMPTY_LABEL.match(label) or re.match(r"(?i)^https?://", label):
        return ""
    return label


def file_stem_title(name: str) -> str:
    """A title from a file name: upload uuid prefix and extension dropped."""
    stem = Path(unquote(name or "")).stem
    return re.sub(r"\s+", " ", UPLOAD_PREFIX.sub("", stem).replace("_", " ")).strip()


_DMY = re.compile(r"(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)")
_ISO = re.compile(
    r"(?<!\d)(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?(?!\d)"
)
_MY = re.compile(r"^\s*(\d{1,2})[/.-](\d{4})\s*$")
_YM = re.compile(r"^\s*(\d{4})-(\d{2})\s*$")
_Y = re.compile(r"^\s*(\d{4})\s*$")


def normalize_date(text: str) -> str:
    """``YYYY-MM-DD`` / ``YYYY-MM`` / ``YYYY`` when ``text`` holds one unambiguous date, else "".

    Vietnamese sites write day first (dd/mm/yyyy); ISO timestamps keep their calendar date."""
    text = (text or "").strip()
    if not text:
        return ""
    for pattern, order in ((_ISO, "ymd"), (_DMY, "dmy")):
        found = pattern.findall(text)
        if len(found) == 1:
            parts = dict(zip(order, found[0], strict=True))
            try:
                return date(
                    int(parts["y"]), int(parts["m"]), int(parts["d"])
                ).isoformat()
            except ValueError:
                return ""
        if len(found) > 1:
            return ""
    if match := _YM.match(text) or _MY.match(text):
        year, month = (
            (match.group(1), match.group(2))
            if len(match.group(1)) == 4
            else (match.group(2), match.group(1))
        )
        return f"{int(year):04d}-{int(month):02d}" if 1 <= int(month) <= 12 else ""
    if match := _Y.match(text):
        return match.group(1) if 1900 <= int(match.group(1)) <= 2100 else ""
    return ""


__all__ = [
    "CONTEXT_KINDS",
    "COURSE_CODE",
    "DOC_EXTS",
    "DOC_MIMES",
    "KINDS",
    "classify_kind",
    "clean_text",
    "file_stem_title",
    "filename_from_disposition",
    "human_size",
    "kind_of",
    "meaningful_label",
    "normalize_date",
    "safe_segment",
    "short_hash",
    "slugify",
    "url_ext",
]
