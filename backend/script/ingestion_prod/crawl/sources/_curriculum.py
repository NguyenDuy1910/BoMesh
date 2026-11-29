"""Parse HCM-UTE curriculum PDFs (Chương trình đào tạo) published by aao.hcmute.edu.vn.

Works on the PDF text layer through PDFium: table rows are rebuilt from the ruling lines drawn around
cells (horizontal rules split rows, the vertical rules crossing a row split its cells), so wrapped
course names and numbers that end a name ("Mạch điện tử 1" | 3) never run together. Text outside
the tables ("Học kỳ 3:", "Phụ lục I", the program header) is read line by line in the same order.

Output is plain dicts of strings exactly as printed plus a few derived numbers; nothing is guessed.
Scanned PDFs (no text layer) come back with status "no_text_layer".
"""

from __future__ import annotations

import ctypes
import difflib
import re
import unicodedata
from dataclasses import dataclass, field
from itertools import pairwise
from pathlib import Path
from typing import Any

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

COURSE_CODE = re.compile(r"\b([A-Z]{4}\d{6})\b")
COURSE_CODE_CELL = re.compile(r"^\s*([A-Z]{4}\d{6})\b")
MIN_TEXT_CHARS_PER_PAGE = 40
#: Bump when the output changes; cached parse results of older versions are recomputed.
PARSER_VERSION = 4
APPENDIX_MARKER = re.compile(r"Phân bố thời gian(?:\s+học\s+(?:tập|phần))?", re.IGNORECASE)

# Program header fields: label regex -> key. Values run to the end of the line.
HEADER_FIELDS: list[tuple[str, re.Pattern[str]]] = [
    ("name_vi", re.compile(r"Tên chương trình đào tạo\s*(?:\(CTĐT\))?\s*Tiếng Việt\s*:?\s*(.+)", re.IGNORECASE)),
    ("name_en", re.compile(r"Tên chương trình đào tạo\s*(?:\(CTĐT\))?\s*Tiếng Anh\s*:?\s*(.+)", re.IGNORECASE)),
    ("name_vi", re.compile(r"^Tên chương trình\s*:\s*(.+)", re.IGNORECASE | re.MULTILINE)),
    ("name_en", re.compile(r"^Tên tiếng Anh\s*:\s*(.+)", re.IGNORECASE | re.MULTILINE)),
    ("major_vi", re.compile(r"Tên ngành đào tạo\s*Tiếng Việt\s*:?\s*(.+)", re.IGNORECASE)),
    ("major_en", re.compile(r"Tên ngành đào tạo\s*Tiếng Anh\s*:?\s*(.+)", re.IGNORECASE)),
    ("major_vi", re.compile(r"^Ngành đào tạo\s*:\s*(.+)", re.IGNORECASE | re.MULTILINE)),
    ("moet_code", re.compile(r"Mã (?:ngành|số)\s*(?:đào tạo)?\s*:?\s*(\d{7,8})\b", re.IGNORECASE)),
    ("level", re.compile(r"Trình độ đào tạo\s*:?\s*(.+)", re.IGNORECASE)),
    ("mode", re.compile(r"Hình thức đào tạo\s*:?\s*(.+)", re.IGNORECASE)),
    ("language", re.compile(r"Ngôn ngữ đào tạo\s*:?\s*(.+)", re.IGNORECASE)),
    ("diploma", re.compile(r"(?:Văn bằng tốt nghiệp|Tên gọi văn bằng)\s*:?\s*(.+)", re.IGNORECASE)),
    ("managing_unit", re.compile(r"Đơn vị quản lý\s*:?\s*(.+)", re.IGNORECASE)),
    ("duration", re.compile(r"Thời gian đào tạo(?: tiêu chuẩn)?\s*:?\s*([\d.,]+\s*năm)", re.IGNORECASE)),
    ("total_credits", re.compile(r"Khối lượng (?:học tập|kiến thức toàn kho[áa])\s*:?\s*(\d+)\s*tín chỉ", re.IGNORECASE)),
    ("total_credits", re.compile(r"Tổng khối lượng học tập\s*:?\s*(\d+)\s*(?:tín chỉ|TC)\b", re.IGNORECASE)),
    ("total_credits", re.compile(r"Khối lượng (?:học tập|kiến thức)[^\n\d]{0,40}(\d{2,3})\s*(?:tín chỉ|TC)\b", re.IGNORECASE)),
    ("version", re.compile(r"Phiên bản cập nhật năm\s*(\d{4})", re.IGNORECASE)),
    ("cohort", re.compile(r"áp dụng (?:từ|cho) khóa(?: tuyển sinh)?\s*(\d{4})", re.IGNORECASE)),
    ("cohort", re.compile(r"áp dụng (?:từ|cho) khoá(?: tuyển sinh)?\s*(\d{4})", re.IGNORECASE)),
    ("place_year", re.compile(r"^Tp\.?\s*Hồ Chí Minh,\s*(\d{4})\s*$", re.IGNORECASE | re.MULTILINE)),
]
LEVELS = (("tiến sĩ", "doctoral"), ("thạc sĩ", "master"), ("đại học", "bachelor"))


@dataclass
class Item:
    y: float
    kind: str  # "line" | "row"
    text: str = ""
    cells: list[str] = field(default_factory=list)


def _cluster(values: list[float], tol: float) -> list[float]:
    groups: list[list[float]] = []
    for value in sorted(values):
        if groups and value - groups[-1][-1] <= tol:
            groups[-1].append(value)
        else:
            groups.append([value])
    return [sum(group) / len(group) for group in groups]


def _squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def page_items(page: pdfium.PdfPage) -> list[Item]:
    """Table rows (from ruling lines) and the text lines outside them, top to bottom."""
    horizontal: list[float] = []
    vertical: list[tuple[float, float, float]] = []
    for obj in page.get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_PATH], max_depth=8):
        left, bottom, right, top = obj.get_bounds()
        width, height = right - left, top - bottom
        if height < 3 and width > 4:
            horizontal.append((bottom + top) / 2)
        elif width < 3 and height > 4:
            vertical.append(((left + right) / 2, bottom, top))
    bands: list[tuple[float, float, list[float]]] = []
    rules = sorted(_cluster(horizontal, 1.5), reverse=True)
    for top, bottom in pairwise(rules):
        if top - bottom < 4:
            continue
        middle = (top + bottom) / 2
        xs = _cluster([x for x, low, high in vertical if low - 1 <= middle <= high + 1], 2.0)
        if len(xs) >= 3:
            bands.append((top, bottom, xs))

    textpage = page.get_textpage()
    raw = textpage.raw
    left, right, bottom, top = (ctypes.c_double() for _ in range(4))
    cells: dict[tuple[int, int], list[str]] = {}
    lines: list[Item] = []
    line_chars: list[str] = []
    line_y: list[float] = []
    last_cell: tuple[int, int] | None = None

    def flush_line() -> None:
        text = _squash("".join(line_chars))
        if text:
            lines.append(Item(y=max(line_y) if line_y else 0.0, kind="line", text=text))
        line_chars.clear()
        line_y.clear()

    for index in range(textpage.count_chars()):
        char = chr(pdfium_c.FPDFText_GetUnicode(raw, index))
        if char in "\r\n":
            if last_cell is not None:
                cells[last_cell].append(" ")
            flush_line()
            continue
        if char.isspace() or char in "\x00\ufffe\ufeff":
            if last_cell is not None:
                cells[last_cell].append(" ")
            elif line_chars:
                line_chars.append(" ")
            continue
        pdfium_c.FPDFText_GetCharBox(raw, index, ctypes.byref(left), ctypes.byref(right),
                                     ctypes.byref(bottom), ctypes.byref(top))
        cx, cy = (left.value + right.value) / 2, (bottom.value + top.value) / 2
        key = None
        for band_index, (band_top, band_bottom, xs) in enumerate(bands):
            if band_bottom <= cy <= band_top:
                for cell_index, (x0, x1) in enumerate(pairwise(xs)):
                    if x0 <= cx <= x1:
                        key = (band_index, cell_index)
                        break
                break
        if key is None:
            last_cell = None
            line_chars.append(char)
            line_y.append(cy)
            continue
        if line_chars:
            flush_line()
        bucket = cells.setdefault(key, [])
        if key != last_cell and bucket and bucket[-1] != " ":
            bucket.append(" ")
        bucket.append(char)
        last_cell = key
    flush_line()

    items = list(lines)
    for band_index, (band_top, _band_bottom, xs) in enumerate(bands):
        row = [_squash("".join(cells.get((band_index, i), []))) for i in range(len(xs) - 1)]
        if any(row):
            items.append(Item(y=band_top, kind="row", cells=row))
    items.sort(key=lambda item: -item.y)
    return items


def name_key(text: str) -> str:
    """Comparable form of a course name: NFC, case-folded, no punctuation or spaces."""
    text = unicodedata.normalize("NFC", text).casefold()
    text = re.sub(r"\(.*?\)", " ", text) if len(re.sub(r"\(.*?\)", "", text).strip()) > 3 else text
    return re.sub(r"[\W_]+", "", text)


def parse_credits(raw: str) -> int | None:
    """"3", "3(2+1)", "4 (3/1)" -> leading number; "(1)", "0(1)", "0 (3)" -> the bracketed credits, which the
    curricula print for courses that do not count toward the cumulative total (physical education, ...)."""
    match = re.match(r"^\s*(\d{1,2})?\s*(?:\((\d{1,2})\)|\(.*\))?\s*$", raw or "")
    if not match or not (match.group(1) or match.group(2)):
        return None
    if match.group(2) and (match.group(1) in (None, "0")):
        return int(match.group(2))
    return int(match.group(1))


def _header_roles(cells: list[str]) -> dict[str, int] | None:
    lowered = [cell.casefold() for cell in cells]
    if not any("mã" in cell for cell in lowered):
        return None
    if not any(word in cell for cell in lowered for word in ("tên", "môn", "học ph")):
        return None
    roles: dict[str, int] = {}
    for index, cell in enumerate(lowered):
        if not cell:
            continue
        if "trước" in cell or "tiên quyết" in cell or "điều kiện" in cell:
            roles.setdefault("prereq", index)
        elif cell.startswith("mã"):
            roles.setdefault("code", index)
        elif cell.startswith("tên") or cell in ("môn", "môn học", "tên mh", "tên hp"):
            roles.setdefault("name", index)
        elif "đợt" in cell:
            roles.setdefault("phase", index)
        elif cell.startswith("lt"):
            roles.setdefault("lt", index)
        elif cell.startswith(("tn", "th")):
            roles.setdefault("practice", index)
        elif "tổng" in cell or cell.startswith(("số", "tín", "chỉ")) or cell in ("tc", "số tc"):
            roles.setdefault("credits", index)
        elif cell in ("tt", "stt"):
            roles.setdefault("tt", index)
    return roles


BLOCK_TT = re.compile(r"^(?:[IVX]+(?:\.\d+)*\.?|[A-Z]\.|Nhóm\s*\d+\s*:?.*)$")


def _block_level(tt: str) -> int:
    if tt.startswith("Nhóm"):
        return 9
    if re.match(r"^[A-Z]\.$", tt) and tt not in ("I.", "V.", "X."):
        return 2
    return tt.rstrip(".").count(".") + 1


@dataclass
class Occurrence:
    code: str
    name: str
    credits_raw: str
    section: str
    semester: int | None = None
    phase: str = ""
    prerequisites_raw: str = ""
    prerequisites: list[str] = field(default_factory=list)
    lt: str = ""
    practice: str = ""
    block: list[str] = field(default_factory=list)
    tt: str = ""
    code_cell: str = ""
    track: str = ""

    def as_dict(self) -> dict[str, Any]:
        data = {key: value for key, value in self.__dict__.items() if value not in ("", None, [])}
        credits = parse_credits(self.credits_raw)
        if credits is not None:
            data["credits"] = credits
        return data


SKIP_TABLE_WORDS = ("plo", "cđr", "chuẩn đầu ra", "mooc", "tương đương", "cdio", "pi1")
SPACED_CODE = re.compile(r"^([A-Z]{4})\s+(\d{6})\b")
END_OF_PLAN = re.compile(r"^\d{1,2}\.\s*(?:Phương pháp|Hướng dẫn thực hiện|Đánh giá|Điều kiện thực hiện|Kế hoạch đo"
                         r"|Đội ngũ|Cơ sở vật chất|Thời gian ban hành|Các phụ lục|Mô tả vắn tắt)", re.IGNORECASE)


def _course_rows(items: list[Item]) -> tuple[list[Occurrence], list[dict[str, Any]], list[list[str]]]:
    """Walk rows in reading order; returns course occurrences, plan slots without a code, block table."""
    section = ""
    semester: int | None = None
    roles: dict[str, int] | None = None
    roles_width = 0
    skip_table = False
    after_plan = False  # once the appendices start, "Học kỳ" headings belong to matrices
    block_stack: list[tuple[int, str]] = []
    occurrences: list[Occurrence] = []
    slots: list[dict[str, Any]] = []
    block_table: list[list[str]] = []
    in_block_table = False
    previous_row: list[str] | None = None
    annex = ""  # "PHỤ LỤC …" seen; the next line says whether it opens descriptions, matrices or a track
    track = ""
    for item in items:
        if item.kind == "line":
            text = item.text
            semester_match = re.match(r"^Học kỳ\s*(\d{1,2})\b", text, re.IGNORECASE)
            if annex:
                if re.match(r"^CHƯƠNG TRÌNH ĐÀO TẠO", text, re.IGNORECASE):  # one PDF carrying several tracks
                    section, semester, after_plan, block_stack = "", None, False, []
                    track = f"{annex}: {text}"
                elif not re.match(r"^(?:MÔ TẢ VẮN TẮT|MA TRẬN)", text, re.IGNORECASE):
                    section, after_plan = ("appendix" if re.match(r"PHỤ LỤC\s+I$", annex) else "matrix"), True
                annex = ""
            if re.match(r"^PHỤ LỤC\s+[IVX\d]+\s*$", text, re.IGNORECASE):
                annex = text
            elif re.match(r"^MÔ TẢ VẮN TẮT", text, re.IGNORECASE) or re.match(
                    r"^\d+(?:\.\d+)?\.?\s*Mô tả vắn tắt nội dung", text, re.IGNORECASE):
                section, after_plan = "appendix", True
            elif re.match(r"^MA TRẬN", text, re.IGNORECASE):
                section, after_plan = "matrix", True
            elif after_plan:
                pass
            elif semester_match:
                section, semester = "semester", int(semester_match.group(1))
            elif section in ("semester", "unscheduled") and END_OF_PLAN.match(text):
                section, semester = "", None
            elif re.search(r"Kế hoạch giảng dạy|không (?:ghép|xếp) vào kế hoạch", text, re.IGNORECASE):
                section, semester = "unscheduled", None
            elif re.search(r"Chương trình đào tạo chi tiết|Nội dung chương trình|Khung chương trình", text, re.IGNORECASE):
                section, semester, block_stack = "catalogue", None, []
            elif re.search(r"Danh mục (?:các )?học phần tự chọn", text, re.IGNORECASE):
                section, semester = "electives", None
            previous_row = None
            continue
        cells = [SPACED_CODE.sub(r"\1\2", cell) for cell in item.cells]
        if after_plan or section in ("appendix", "matrix"):
            continue
        has_code = any(COURSE_CODE.search(cell) for cell in cells)
        # A header split over two ruled rows ("Số tín" / "chỉ") is read as one.
        merged = [f"{a} {b}".strip() for a, b in zip(previous_row, cells)] if (
            previous_row is not None and len(previous_row) == len(cells) and not has_code
            and not any(COURSE_CODE.search(cell) for cell in previous_row)) else None
        header = None if has_code else _header_roles(cells)
        merged_header = _header_roles(merged) if merged else None
        if merged_header and (header is None or len(merged_header) > len(header)):
            header = merged_header
        else:
            merged = None
        previous_row = cells
        if header is not None:
            roles, roles_width = header, len(cells)
            lowered_header = " ".join(merged or cells).casefold()
            skip_table = any(word in lowered_header for word in SKIP_TABLE_WORDS)
            in_block_table = False
            continue
        if skip_table:
            continue
        lowered = " ".join(cells).casefold()
        if not occurrences and ("khối kiến thức" in lowered or "danh mục" in lowered) and (
                "số" in lowered or "tổng" in lowered):
            block_table.append(cells)  # header row, kept so the columns stay interpretable
            in_block_table = True
            continue
        use_roles = roles if roles and roles_width == len(cells) else None
        # The course's own code: never a code standing in the prerequisite column of a row whose code cell is empty.
        prereq_column = use_roles.get("prereq") if use_roles else None
        code_index = next((i for i, cell in enumerate(cells)
                           if i != prereq_column and COURSE_CODE_CELL.match(cell)), None)
        if in_block_table and code_index is None:
            if any(cells):
                block_table.append(cells)
            continue
        in_block_table = False
        if not section:
            continue
        if code_index is None:
            first = next((cell for cell in cells if cell), "")
            tt = cells[0] if cells else ""
            prereq_index = use_roles.get("prereq") if use_roles else None
            if occurrences and prereq_index is not None and first and all(
                    not cell for i, cell in enumerate(cells) if i != prereq_index):
                last = occurrences[-1]  # prerequisite codes continuing on the next ruled row
                last.prerequisites_raw = f"{last.prerequisites_raw} {cells[prereq_index]}".strip()
                last.prerequisites = [c for c in dict.fromkeys(COURSE_CODE.findall(last.prerequisites_raw)) if c != last.code]
                continue
            if section in ("catalogue", "electives") and first and BLOCK_TT.match(
                    first.split(" ")[0] if first.startswith("Nhóm") else first):
                level = _block_level(first)
                label = first if first.startswith("Nhóm") else next((c for c in cells[1:] if c), "")
                block_stack = [entry for entry in block_stack if entry[0] < level] + [(level, label)]
                continue
            if section == "semester" and use_roles and re.match(r"^\d+\.?$", tt):
                name_index = use_roles.get("name", 2)
                name = cells[name_index] if name_index < len(cells) else ""
                if name:
                    slots.append({"semester": semester, "tt": tt, "name": name, "track": track,
                                  "credits_raw": cells[use_roles["credits"]] if "credits" in use_roles else "",
                                  "phase": cells[use_roles["phase"]] if "phase" in use_roles else ""})
            continue
        code_cell = cells[code_index]
        code = COURSE_CODE_CELL.match(code_cell).group(1)
        name_index = use_roles["name"] if use_roles and "name" in use_roles else code_index + 1
        name = cells[name_index] if name_index < len(cells) else ""
        if not name and code_cell.strip() != code:
            name = code_cell[len(code):].strip()
        credits_index = use_roles["credits"] if use_roles and "credits" in use_roles else name_index + 1
        occurrence = Occurrence(
            code=code, name=name, credits_raw=cells[credits_index] if credits_index < len(cells) else "",
            section=section, semester=semester if section == "semester" else None,
            tt=cells[code_index - 1] if code_index > 0 else "",
            block=[label for _level, label in block_stack if label] if section in ("catalogue", "electives") else [],
            code_cell=code_cell if code_cell.strip() != code else "", track=track,
        )
        if use_roles:
            for role in ("phase", "lt", "practice"):
                if role in use_roles and use_roles[role] < len(cells):
                    setattr(occurrence, role, cells[use_roles[role]])
            if "prereq" in use_roles and use_roles["prereq"] < len(cells):
                occurrence.prerequisites_raw = cells[use_roles["prereq"]]
        else:
            tail = cells[credits_index + 1:]
            occurrence.prerequisites_raw = " ".join(cell for cell in tail if COURSE_CODE.search(cell))
        occurrence.prerequisites = [c for c in dict.fromkeys(COURSE_CODE.findall(occurrence.prerequisites_raw)) if c != code]
        occurrences.append(occurrence)
    return occurrences, slots, block_table


INDEX_ONLY = re.compile(r"^\s*\d+(?:\.\d+)*\.?\s*(?:\d{1,2})?\s*$")
INDEX_TEXT = re.compile(r"^\s*\d+(?:\.\d+)*\.\s*(\D.*)$")


CODED_ENTRY = re.compile(r"^[ \t]*(?:\d+(?:\.\d+)*\.?[ \t]+)?(.+)\n[ \t]*Mã (?:môn học|học phần|HP)[ \t]*:[ \t]*([A-Z]{4}\d{6})",
                         re.MULTILINE)
CODED_FIELDS = (
    ("time_split", re.compile(r"(?:Cấu trúc học phần|Phân bố thời gian[^:\n]*)\s*:[ \t]*(.*)", re.IGNORECASE)),
    ("credits", re.compile(r"Số tín chỉ\s*:[ \t]*(.*)", re.IGNORECASE)),
    ("prior", re.compile(r"(?:Điều kiện )?môn học trước\s*:?[ \t]*(.*)", re.IGNORECASE)),
    ("prerequisite", re.compile(r"(?:Điều kiện |Môn học )tiên quyết\s*:?[ \t]*(.*)", re.IGNORECASE)),
)


def _coded_entries(text: str) -> list[dict[str, str]]:
    """Appendix I written as "1. <name> / Mã môn học: <code> / Số tín chỉ / Cấu trúc học phần / Mô tả học phần"."""
    start = re.search(r"^\s*(?:PHỤ LỤC\s+I|MÔ TẢ VẮN TẮT)\b", text, re.MULTILINE)
    if not start:
        return []
    end = re.search(r"\n\s*PHỤ LỤC\s+II\b", text[start.end():])
    body = text[start.end(): start.end() + end.start()] if end else text[start.end():]
    matches = list(CODED_ENTRY.finditer(body))
    entries = []
    for index, match in enumerate(matches):
        chunk = body[match.end(): matches[index + 1].start() if index + 1 < len(matches) else len(body)]
        entry = {"name": _squash(match.group(1)), "code": match.group(2)}
        description = re.search(r"(?:Mô tả học phần|Tóm tắt nội dung(?: học phần)?)\s*:?", chunk, re.IGNORECASE)
        head = chunk[: description.start()] if description else chunk
        for key, pattern in CODED_FIELDS:
            if found := pattern.search(head):
                entry[key] = found.group(1).strip()
        if description:
            lines = [line for line in chunk[description.end():].split("\n") if line.strip() and not INDEX_ONLY.match(line)]
            entry["summary"] = _squash(" ".join(lines))
        entries.append(entry)
    return entries


def _appendix_entries(text: str) -> list[dict[str, str]]:
    """Course descriptions: name lines before each 'Phân bố thời gian học tập', fields after it (or the
    "Mã môn học:" layout, see :func:`_coded_entries`)."""
    coded = _coded_entries(text)
    if len(coded) >= 5:
        return coded
    first = APPENDIX_MARKER.search(text)
    if not first:
        return []
    start = first.start()
    end_match = re.search(r"\n\s*PHỤ LỤC\s+II\b|\n\s*Phụ lục\s+II\b", text[start:])
    body = text[: start + end_match.start()] if end_match else text
    parts = APPENDIX_MARKER.split(body)
    tails: list[tuple[str, int]] = []  # (name, chars of the part it occupies at the end)
    for part in parts[:-1]:
        lines = part.rstrip().split("\n")
        name_lines: list[str] = []
        used = 0
        for line in reversed(lines):
            stripped = line.strip()
            used += len(line) + 1
            if not stripped:
                if name_lines:
                    break
                continue
            if stripped in ("-", "–", "•", "+", "*"):
                continue  # bullet in front of "Phân bố thời gian học tập"
            if INDEX_ONLY.match(stripped) and not name_lines and re.fullmatch(r"\d{1,3}", stripped):
                continue  # page number or the credits column of the previous row
            if INDEX_ONLY.match(stripped):
                break
            index_text = INDEX_TEXT.match(stripped)
            if index_text:
                name_lines.insert(0, index_text.group(1).strip())
                break
            if ":" in stripped or len(name_lines) >= 2 or len(stripped) > 110:
                used -= len(line) + 1
                break
            name_lines.insert(0, stripped)
        name = _squash(" ".join(name_lines))
        name = re.sub(r"\s*[-–(]?\s*Số (?:TC|tín chỉ)\s*:?\s*\d+.*$", "", name, flags=re.IGNORECASE).strip(" -–:;,")
        name = re.sub(r"\s*<\s*[\d+()/,. ]+\s*>\s*tín chỉ.*$", "", name, flags=re.IGNORECASE)  # "<Hóa vô cơ> <3> tín chỉ"
        name = re.sub(r"\s+\d{1,2}(?:\s*\([^)]*\))?\s*tín chỉ\.?$", "", name, flags=re.IGNORECASE)  # "Máy điện" / "3 tín chỉ"
        name = name.strip(" <>-–:;,")
        tails.append((name, used))
    entries = []
    for number, part in enumerate(parts[1:], start=1):
        name = tails[number - 1][0]
        cut = tails[number][1] if number < len(tails) else 0
        chunk = part[: len(part.rstrip()) - cut] if cut else part
        chunk = chunk.lstrip(" :\t")
        first_line, _, rest = chunk.partition("\n")
        entry = {"name": name, "time_split": first_line.strip(" :")}
        summary_match = re.search(r"Tóm tắt nội dung(?: học phần)?\s*:?", rest, re.IGNORECASE)
        head = rest[: summary_match.start()] if summary_match else rest
        summary = rest[summary_match.end():] if summary_match else ""
        prior = re.search(r"(?:Điều kiện )?môn học trước\s*:?[ \t]*(.*)", head, re.IGNORECASE)
        prereq = re.search(r"(?:Điều kiện |Môn học )tiên quyết\s*:?[ \t]*(.*)", head, re.IGNORECASE)
        if prior:
            entry["prior"] = prior.group(1).strip()
        if prereq:
            entry["prerequisite"] = prereq.group(1).strip()
        summary_lines = [line for line in summary.split("\n") if line.strip() and not INDEX_ONLY.match(line)]
        entry["summary"] = _squash(" ".join(summary_lines))
        entries.append(entry)
    return entries


def _header_fields(text: str) -> dict[str, str]:
    found: dict[str, str] = {}
    for key, pattern in HEADER_FIELDS:
        if key in found:
            continue
        match = pattern.search(text)
        if match:
            value = _squash(match.group(1)).strip(" .;:")
            if value:
                found[key] = value
    return found


def _objective(text: str) -> str:
    match = re.search(r"\n\s*\d+\.\d+\.?\s*Mục tiêu chung\s*\n(.+?)\n\s*\d+\.\d+\.?\s*Mục tiêu cụ thể", text, re.DOTALL)
    if not match:
        match = re.search(r"\nMục đích \(Goals\)\s*\n(.+?)\nMục tiêu đào tạo", text, re.DOTALL)
    return _squash(match.group(1)) if match else ""


def degree_level(level: str) -> str:
    lowered = level.casefold()
    return next((value for word, value in LEVELS if word in lowered), "")


def parse_curriculum(path: Path) -> dict[str, Any]:
    """Program metadata, course occurrences and Appendix I descriptions of one curriculum PDF."""
    document = pdfium.PdfDocument(str(path))
    try:
        pages = len(document)
        texts: list[str] = []
        items: list[Item] = []
        for index in range(pages):
            page = document[index]
            textpage = page.get_textpage()
            texts.append(textpage.get_text_range())
            page_text = texts[-1]
            if COURSE_CODE.search(page_text) or "Học kỳ" in page_text or "khối" in page_text.casefold():
                items.extend(page_items(page))
            else:  # no course table here, but its headings still move the section cursor
                items.extend(Item(y=0.0, kind="line", text=_squash(line)) for line in page_text.splitlines() if line.strip())
            page.close()
    finally:
        document.close()
    text = "\n".join(texts).replace("\r\n", "\n").replace("\r", "\n").replace("\ufffe", "-")
    if len(text.strip()) < MIN_TEXT_CHARS_PER_PAGE * max(pages, 1) / 4:
        return {"status": "no_text_layer", "pages": pages}
    header = _header_fields(text[:20000])
    occurrences, slots, block_table = _course_rows(items)
    appendix = _appendix_entries(text)
    by_name: dict[str, list[Occurrence]] = {}
    for occurrence in occurrences:
        by_name.setdefault(name_key(occurrence.name), []).append(occurrence)
    descriptions: dict[str, dict[str, str]] = {}
    unmatched: list[str] = []
    codes = {o.code for o in occurrences}
    for entry in appendix:
        code_in_name = COURSE_CODE.search(entry.get("code") or entry["name"])
        if code_in_name and code_in_name.group(1) in codes:
            entry["matched_by"] = "code"
            descriptions.setdefault(code_in_name.group(1), entry)
            continue
        matched_by = "name"
        candidates = {o.code: o for o in by_name.get(name_key(entry["name"]), [])}
        trimmed = re.sub(r"\s+\d{1,2}(?:\s*\([\d+/,\s]+\))?$", "", entry["name"])
        if not candidates and trimmed != entry["name"]:  # "9.9. Hóa học cho Kỹ thuật 3": credits on the name line
            candidates = {o.code: o for o in by_name.get(name_key(trimmed), [])}
            if candidates:
                entry["name"] = trimmed
        if not candidates and len(name_key(entry["name"])) >= 8:
            # Spelling slips between the tables and Appendix I ("Xác xuất" / "Xác suất"): one close name only.
            close = difflib.get_close_matches(name_key(entry["name"]), list(by_name), n=2, cutoff=0.9)
            if len(close) == 1:
                candidates = {o.code: o for o in by_name[close[0]]}
                matched_by = "similar_name"
        if len(candidates) > 1:
            split_credits = parse_credits(re.split(r"[(\s]", entry.get("time_split", "") + " ")[0])
            narrowed = {c: o for c, o in candidates.items() if parse_credits(o.credits_raw) == split_credits}
            candidates = narrowed or candidates
            candidates = {c: o for c, o in candidates.items() if c not in descriptions} or candidates
        if not candidates:
            unmatched.append(entry["name"])
            continue
        entry["matched_by"] = matched_by
        descriptions.setdefault(next(iter(candidates)), entry)
    return {
        "status": "parsed" if occurrences else "no_course_table",
        "pages": pages,
        "header": header,
        "objective": _objective(text),
        "block_table": block_table,
        "occurrences": [o.as_dict() for o in occurrences],
        "plan_slots": slots,
        "descriptions": descriptions,
        "appendix_entries": len(appendix),
        "appendix_unmatched": unmatched,
    }


__all__ = ["PARSER_VERSION", "degree_level", "name_key", "page_items", "parse_credits", "parse_curriculum"]
