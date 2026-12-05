"""Row extractor for the catalogue workbooks of the old ASP.NET unit sites (sdh, stiao).

Those workbooks are print layouts, not tables: a letterhead, a caption ("DANH MỤC ĐỀ TÀI … NĂM 2026",
"NGÀNH: KỸ THUẬT ĐIỆN"), a header row (sometimes two: "Kinh phí" over "NSNN | Nguồn khác"), group rows
that name the faculty ("1. Khoa Công nghệ thông tin: 10 đề tài") or a section ("A. DANH MỤC …"),
data rows, subtotal and signature rows. Several sheets of one workbook are drafts of each other
("(2)", "ban in", "phe duyet").

:func:`read_rows` turns such a workbook into :class:`SheetRow` items: header cells mapped to canonical
field names, the faculty/section/major carried from the group/caption rows, letterhead, subtotal and
signature rows dropped. Personal data the lists carry (student / candidate ids, e-mail addresses,
phone numbers) is removed here, before anything reaches a record: id/e-mail/phone columns are
dropped, and ids/e-mails/phones written inside kept cells are cut out.
"""

from __future__ import annotations

import io
import re
import unicodedata
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

from script.ingestion_prod.crawl.text import slugify

# Canonical field per header label (slugified, ascii). First match wins; order matters.
FIELD_RULES: tuple[tuple[str, re.Pattern[str]], ...] = tuple((name, re.compile(pattern)) for name, pattern in (
    ("_drop", (r"e-?mail|(^|-)sdt($|-)|dien-thoai|^mssv|msncs|mshv|ma-so-(sinh-vien|hoc-vien|ncs)|tien-chu|"
               r"^check$|file-pp|nop-bctk|thanh-toan|chu-thich-mau|^mau$|^noi-dung$")),
    ("stt", r"^(s?tt|so-tt|stt-\w+)$"),
    ("contract", r"so-hop-dong"),
    ("code", r"^ma-?so|^maso|^ma-de-tai|^ma-dt|^ma-nhiem-vu"),
    ("title", r"^ten-(de-tai|dt|nhiem-vu|bai-bao|luan-an|luan-van|de-an|du-an|chuong-trinh|cong-trinh)|^ten-dt$|^ten$"),
    ("pi", r"chu-nhiem|^cndt|chu-tri"),
    ("members", r"thanh-vien"),
    ("name", r"^ho-.*ten|^ho-ten"),
    ("supervisor2", r"(nguoi|can-bo)-hd-phu|hd-phu|huong-dan-phu"),
    ("supervisor", r"gvhd|huong-dan|nguoi-hd|^gv-hd|^nhd$"),
    ("achieved", r"muc-tieu-dat-duoc"),
    ("objectives", r"muc-tieu"),
    ("outputs", r"du-kien-ket-qua|san-pham"),
    ("budget_year", r"kinh-phi-(thuc-hien-)?trong-nam"),
    ("budget_alloc", r"kinh-phi-phan-bo|phan-bo-kinh-phi|^phan-bo"),
    ("budget", r"kinh-phi"),
    ("period", r"thoi-gian"),
    ("extension", r"gia-han"),
    ("acceptance", r"nghiem-thu|^dot-nt$"),
    ("status", r"tinh-trang"),
    ("partner", r"^doi-tac"),
    ("faculty", r"^khoa$|^don-vi|^khoa-vien$"),
    ("grade", r"xep-loai"),
    ("score", r"^diem|^kq$|^ket-qua$"),
    ("round", r"^dot$|^dot-\d"),
    ("authors", r"tac-gia"),
    ("journal", r"tap-chi|ky-yeu|noi-dang|noi-cong-bo"),
    ("year", r"nam-xuat-ban|^nam$|^nam-cong-bo"),
    ("note", r"ghi-chu"),
))
# Fields that name people (ids / e-mails / phones are cut out of them).
PERSON_FIELDS = frozenset({"pi", "members", "name", "supervisor", "supervisor2", "authors"})
# Fields whose numbers are data, never personal ids.
NUMERIC_FIELDS = frozenset({"stt", "code", "contract", "budget", "budget_year", "budget_alloc", "year", "score"})

EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE = re.compile(r"(?<![\d.,])(?:\+?84|0)\d{2}[\s.]?\d{3}[\s.]?\d{3,4}(?![\d.,])")
PERSON_ID = re.compile(r"(?<![\d.,])\d{7,12}(?![\d.,])")
LEAD_ID = re.compile(r"\s*[-–,:(]?\s*(?:MSSV|MSHV|MSNCS)?\s*:?\s*\d{7,12}\s*\)?")
FOOTER = re.compile(r"(?i)^(tp\.?|thành phố)\s.*ngày|người lập bảng|^hiệu trưởng|^ký tên|^trưởng phòng|^kt\.?\s")
TOTAL = re.compile(r"(?i)^(tổng|tong)(\s+cộng|\s+cong)?\b")
GROUP_PREFIX = re.compile(r"^\s*(?:[A-Z]|[IVXLC]+|\d{1,2})\s*[.)/-]\s+")
GROUP_COUNT = re.compile(r"\s*[:\-–]?\s*\(?\s*\d+\s*(đề tài|de tai|nhiệm vụ|bài báo|đt)\s*\)?\s*$", re.IGNORECASE)
UNIT_WORDS = re.compile(r"(?i)^(khoa|viện|vien|trung tâm|trung tam|bộ môn|bo mon|phòng|phong|ban|trường|truong)\b")
# A project code written at the head of the title cell (ministry, NAFOSTED, university codes).
TITLE_CODE = re.compile(r"^((?:B|T|SV|CT)\s?\d{4}(?:[-.]\s?[A-Z]{2,4})?[-.]\s?\d+[A-ZĐ]*|\d{3}\.\d{2}-\d{4}\.\d{2,3})\s*[,:;–-]?\s+")
TITLE_CONTRACT = re.compile(r"^(\d+/\d{4}/?[-A-ZĐa-z/]+)\s*[,:;–-]\s+")
MAJOR = re.compile(r"(?i)NG[ÀA]NH\s*:\s*(.+)")
DRAFT_COPY = re.compile(r"\s*\(\d+\)\s*$")
SHEET_RANK = (("phe-duyet", 3), ("ban-in", 2))


@dataclass
class SheetRow:
    workbook: str
    sheet: str
    row: int                     # 1-based row number in the sheet
    fields: dict[str, str]       # canonical field → value (cleaned)
    raw: dict[str, str]          # header label → value as printed (personal data removed)
    caption: str = ""            # caption above the header ("DANH MỤC ĐỀ TÀI … NĂM 2026")
    major: str = ""              # "NGÀNH: …" from the caption, as printed
    faculty: str = ""            # last unit group row above this row
    section: str = ""            # last non-unit group row ("A. DANH MỤC …")
    extra: dict[str, str] = field(default_factory=dict)


def cell_text(value: object) -> str:
    """A cell as text: integral floats lose ``.0``, dates become ISO, whitespace collapses."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else repr(value)
    if isinstance(value, datetime):
        return value.date().isoformat() if not (value.hour or value.minute or value.second) else value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    text = unicodedata.normalize("NFC", str(value)).replace("\xa0", " ")
    return re.sub(r"[ \t\r\f\v]+", " ", re.sub(r"\s*\n\s*", "\n", text)).strip()


def _label_slug(label: str) -> str:
    return slugify(label.replace("&", " "), 200)


def field_of(label: str) -> str | None:
    """Canonical field of a header label; "Khóa" (cohort) and "Khoa" (faculty) differ only by accent."""
    flat = label.lower().strip().rstrip(":")
    if flat in ("khóa", "khoá", "khóa học", "khoá học"):
        return "cohort"
    slug = _label_slug(label)
    for name, pattern in FIELD_RULES:
        if pattern.search(slug):
            return name
    return None


def scrub(field_name: str | None, value: str) -> str:
    """Remove e-mails, phone numbers and (in person cells) student/candidate ids."""
    if not value or field_name in NUMERIC_FIELDS:
        return value
    value = EMAIL.sub("", value)
    value = PHONE.sub("", value)
    if field_name in PERSON_FIELDS or field_name in (None, "note", "cohort", "faculty"):
        # In person cells an id separates two names ("Lê A - 21125219 Trần B"): keep the break.
        value = LEAD_ID.sub("; ", value) if field_name in PERSON_FIELDS else PERSON_ID.sub("", value)
    value = re.sub(r"(\s*;\s*)+", "; ", value)
    return re.sub(r"[ \t]{2,}", " ", re.sub(r"\(\s*\)|\s+[-–,;]\s*(?=\n|$)", "", value)).strip(" ,;-–\n")


def choose_sheets(names: list[str]) -> list[str]:
    """Drop draft copies: per base name keep the approved ("phe duyet") or print ("ban in") version,
    else the plain one; "(2)" copies only when nothing else of that base exists."""
    groups: dict[str, list[tuple[float, str]]] = {}
    for name in names:
        rank = 1.0
        slug = slugify(DRAFT_COPY.sub("", name), 120)
        for word, value in SHEET_RANK:
            if word in slug:
                rank = value
                slug = slug.replace(word, "")
        if DRAFT_COPY.search(name):
            rank -= 0.5  # a copy loses against its original of the same kind
        base = re.sub(r"-+", "-", slug).strip("-")
        groups.setdefault(base, []).append((rank, name))
    chosen = {max(items)[1] for items in groups.values()}
    return [name for name in names if name in chosen]


Select = Callable[[list[str]], set[str]]


def _iter_xlsx(data: bytes, select: Select) -> Iterator[tuple[str, Iterator[list[object]]]]:
    import openpyxl

    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        keep = select(list(book.sheetnames))
        for sheet in book.worksheets:
            if sheet.title in keep:
                yield sheet.title, (list(row) for row in sheet.iter_rows(values_only=True))
    finally:
        book.close()


def _iter_xls(data: bytes, select: Select) -> Iterator[tuple[str, Iterator[list[object]]]]:
    import xlrd

    book = xlrd.open_workbook(file_contents=data, on_demand=True)
    try:
        keep = select(list(book.sheet_names()))
        for index, name in enumerate(book.sheet_names()):
            if name not in keep:
                continue
            sheet = book.sheet_by_index(index)

            def rows(sheet=sheet) -> Iterator[list[object]]:
                for r in range(sheet.nrows):
                    values: list[object] = []
                    for c in range(sheet.ncols):
                        cell = sheet.cell(r, c)
                        if cell.ctype == xlrd.XL_CELL_DATE:
                            try:
                                values.append(xlrd.xldate.xldate_as_datetime(cell.value, book.datemode))
                            except (ValueError, OverflowError):
                                values.append(cell.value)
                        else:
                            values.append(cell.value)
                    yield values

            yield name, rows()
            book.unload_sheet(index)
    finally:
        book.release_resources()


def iter_sheets(data: bytes, name: str, select: Select = set) -> Iterator[tuple[str, Iterator[list[object]]]]:
    """(sheet name, row iterator) for the sheets ``select(all names)`` keeps of an .xls / .xlsx workbook
    given as bytes. Consume each row iterator before advancing: the workbook closes at the end."""
    if data[:4] == b"PK\x03\x04":
        return _iter_xlsx(data, select)
    if data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        return _iter_xls(data, select)
    raise ValueError(f"{name}: not an Excel workbook")


def _is_header(cells: list[str]) -> bool:
    fields = [field_of(cell) for cell in cells if cell]
    return "title" in fields and bool({"stt", "code", "name", "pi", "authors", "supervisor"} & set(fields))


def _group_label(cells: list[str], columns: dict[str, list[int]]) -> str:
    """Text of a group row ("1. Khoa CNTT: 10 đề tài"), else ""."""
    filled = [cell for cell in cells if cell]
    if not filled or len(filled) > 4:
        return ""
    title = " ".join(cells[i] for i in columns.get("title", []) if i < len(cells) and cells[i])
    first = filled[0]
    if re.fullmatch(r"[\d.,\s]+", first):
        return ""
    if title and title != first:
        return ""
    others = filled[1:]
    if any(not re.fullmatch(r"[\d.,\s]+|[A-Za-zÀ-ỹ ]{1,12}", text) for text in others):
        return ""
    return first


def _clean_group(text: str) -> str:
    text = GROUP_COUNT.sub("", GROUP_PREFIX.sub("", text.replace("\n", " "))).strip(" :.-–")
    return re.sub(r"\s{2,}", " ", text)


def _join(values: list[str], field_name: str) -> str:
    values = [value for value in values if value]
    if not values:
        return ""
    if field_name in ("name",) and len(values) == 2:
        head, tail = values
        # "Họ & tên" split over two cells ("Lê Quốc | Cường"); some rows repeat the given name.
        return head if head.split()[-1:] == tail.split()[-1:] else f"{head} {tail}"
    if len(values) == 1:
        return values[0]
    return "; ".join(dict.fromkeys(values))


def _budget(values: list[tuple[str, str]]) -> str:
    """The total when the header splits the budget (NSNN | Nguồn khác | Tổng), else the first value."""
    for label, value in values:
        if value and "tong" in _label_slug(label):
            return value
    return next((value for _, value in values if value), "")


def read_rows(data: bytes, workbook: str, *, all_sheets: bool = False) -> Iterator[SheetRow]:
    """Data rows of every (non-draft) sheet that has a recognisable header."""
    select: Select = set if all_sheets else (lambda names: set(choose_sheets(names)))
    for sheet_name, rows in iter_sheets(data, workbook, select):
        yield from _read_sheet(workbook, sheet_name, rows)


def _read_sheet(workbook: str, sheet_name: str, rows: Iterator[list[object]]) -> Iterator[SheetRow]:
    captions: list[str] = []
    major = ""
    labels: list[str] = []
    columns: dict[str, list[int]] = {}
    pending_sub = False
    faculty = section = ""
    for index, values in enumerate(rows, start=1):
        cells = [cell_text(value) for value in values]
        while cells and not cells[-1]:
            cells.pop()
        if not cells:
            continue
        if not labels:
            if _is_header(cells):
                labels = list(cells)
                for i in range(1, len(labels)):  # merged header cells: empty label = left neighbour's
                    if not labels[i] and labels[i - 1] and field_of(labels[i - 1]) in ("name", "budget"):
                        labels[i] = labels[i - 1]
                columns = _columns(labels)
                pending_sub = True
                continue
            if index > 25:
                return  # no table in this sheet
            for cell in cells:
                if match := MAJOR.search(cell):
                    major = match.group(1).strip()
                if re.search(r"(?i)danh (mục|sách)|dữ liệu", cell):
                    captions.append(cell.replace("\n", " ").strip())
            continue
        if pending_sub:
            pending_sub = False
            if _is_subheader(cells, columns):
                for i, sub in enumerate(cells):
                    if sub and i < len(labels):
                        base = labels[i] or next((labels[j] for j in range(i - 1, -1, -1) if labels[j]), "")
                        labels[i] = f"{base} / {sub}" if base else sub
                    elif sub:
                        labels.append(sub)
                columns = _columns(labels)
                continue
        if any(FOOTER.search(cell) for cell in cells):
            continue
        group = _group_label(cells, columns)
        if group:
            if TOTAL.match(group):
                continue
            label = _clean_group(group)
            if UNIT_WORDS.match(label):
                faculty = label
            else:
                section, faculty = label, ""
            continue
        row = _row(workbook, sheet_name, index, cells, labels, columns)
        if row is None:
            continue
        row.caption = " ".join(captions)
        row.major, row.faculty, row.section = major, faculty, section
        yield row


def _columns(labels: list[str]) -> dict[str, list[int]]:
    columns: dict[str, list[int]] = {}
    for i, label in enumerate(labels):
        if not label:
            continue
        name = field_of(label.split(" / ")[0]) or field_of(label)
        if name == "budget" and " / " in label:
            # "Kinh phí / NSNN": still the budget; the split is resolved in _budget.
            name = "budget"
        if name:
            columns.setdefault(name, []).append(i)
    return columns


def _is_subheader(cells: list[str], columns: dict[str, list[int]]) -> bool:
    title = [cells[i] for i in columns.get("title", []) if i < len(cells) and cells[i]]
    stt = [cells[i] for i in columns.get("stt", []) if i < len(cells) and cells[i]]
    filled = [cell for cell in cells if cell]
    return not title and not stt and bool(filled) and all(not re.fullmatch(r"[\d.,\s]+", c) for c in filled)


def _row(workbook: str, sheet: str, index: int, cells: list[str], labels: list[str],
         columns: dict[str, list[int]]) -> SheetRow | None:
    fields: dict[str, str] = {}
    for name, idxs in columns.items():
        if name == "_drop":
            continue
        values = [scrub(name, cells[i]) if i < len(cells) else "" for i in idxs]
        if name == "budget":
            fields[name] = _budget([(labels[i], v) for i, v in zip(idxs, values, strict=True)])
            unit = " ".join(_label_slug(labels[i]) for i in idxs)
            fields["budget_unit"] = "million_vnd" if "trieu" in unit else "vnd" if re.search(r"vnd|dong", unit) else ""
        else:
            fields[name] = _join(values, name)
    title = fields.get("title", "")
    if len(re.sub(r"\W", "", title)) < 4:
        return None
    stt = fields.get("stt", "")
    if stt and not re.fullmatch(r"\d+[.,]?\d*", stt) and not fields.get("code"):
        return None  # a group/total row that happens to fill the title column
    if not fields.get("code") and (match := TITLE_CODE.match(title)):
        # "B2020-SPK-03, Nghiên cứu …" / "103.02-2017.43 Pin mặt trời …": the code is in the title cell.
        fields["code"], fields["title"] = match.group(1), title[match.end():].strip()
    elif not fields.get("contract") and (match := TITLE_CONTRACT.match(title)):
        fields["contract"], fields["title"] = match.group(1), title[match.end():].strip()
    dropped = set(columns.get("_drop", []))
    raw: dict[str, str] = {}
    for i, cell in enumerate(cells):
        if not cell or i in dropped:
            continue
        label = labels[i] if i < len(labels) and labels[i] else f"col{i + 1}"
        name = field_of(label.split(" / ")[0])
        value = scrub(name, cell)
        if value:
            raw[label] = value if label not in raw else f"{raw[label]} {value}"
    return SheetRow(workbook=workbook, sheet=sheet, row=index, fields=fields, raw=raw)


ACADEMIC_TITLES = re.compile(r"(?i)^(?:(?:p?gs|p?ts|tskh|th\.?s|ks|cn|ncs|gv|kts|bs|hvch)(?:\s*\.\s*|\s+|(?=[A-ZĐÀ-Ỹ]))\s*,?\s*)+")


def split_people(text: str) -> list[str]:
    """Names from a person cell: separated by newlines, ';', ',', '&', ' and ', '- ' bullets or "1." numbers;
    academic titles ("PGS. TS.", "ThS.", "NCS.") dropped — the raw cell keeps them."""
    if not text:
        return []
    text = re.sub(r"(?i)^\s*(nhd|gvhd)\s*:\s*", "", text)
    parts = re.split(r"\n|;|,(?!\s*(?:Jr|Sr)\b)|&|\s+and\s+|\s+và\s+|(?:^|\s)[-–•+]\s+|(?:^|\s)\d+[.)]\s+", text)
    names: list[str] = []
    for part in parts:
        name = re.sub(r"\s+", " ", part).strip(" .*-–:()")
        name = re.sub(r"\(\s*(NCS|HVCH|SV|GV)\s*\)$", "", name).strip()
        name = ACADEMIC_TITLES.sub("", name).strip(" .,")
        if len(re.sub(r"\W", "", name)) >= 2 and not re.fullmatch(r"[\d\s]+", name) and name.lower() != "không":
            names.append(name)
    return list(dict.fromkeys(names))


def workbook_name(path_or_url: str) -> str:
    return Path(path_or_url.split("?")[0]).name


__all__ = ["SheetRow", "cell_text", "choose_sheets", "field_of", "iter_sheets", "read_rows", "scrub",
           "split_people", "workbook_name"]
