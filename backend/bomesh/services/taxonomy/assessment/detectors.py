"""Deterministic value-assessment detectors (no model): personal data, junk, test content.

Every detector reads the Document's text as CLASSIFYING's chunks carry it: a
table body row is one line ``Row name: Column = value; Column = value``
(``connector.processing.table_text``); other formats (pipe, tab or CSV rows)
are read as delimited rows under a header line. Matching folds Vietnamese
(no diacritics, ``đ`` → ``d``, lower case), so ``Họ và tên`` and ``Ho va ten``
agree.

Personal data (``personal_data``) is a *list of people*, never a single
contact line: a notice that prints an office phone and e-mail is not flagged.
It is raised by

- a table whose header pairs a person-name column (or rows named by a person)
  with an identifier, contact or birth-date column, with at least
  :attr:`Thresholds.min_table_rows` such rows (grade lists, attendance, class
  lists, contact lists);
- a Google Form response sheet (a ``Dấu thời gian``/``Timestamp`` column with
  an e-mail or name column) with at least that many responses;
- at least :attr:`Thresholds.min_identifiers` distinct personal identifiers
  stated with their context: CCCD (12 digits, leading 0), CMND (9 digits),
  student IDs, birth dates, bank accounts, home addresses;
- at least :attr:`Thresholds.min_contacts` distinct phone numbers and e-mail
  addresses.

Junk is too little meaningful text (placeholders and template prompts such as
"Click to add title" removed), or one boilerplate line repeated; a blank form
(``biểu mẫu``, ``đơn``, ``phiếu``, fill-in lines) is never junk for being
blank. ``unreadable`` is mojibake or OCR noise; ``test_content`` is lorem
ipsum, ``zztest`` and other test markers, or a test-named file with almost no
text.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field

PERSONAL_DATA = "personal_data"
JUNK = "junk"
LOW_VALUE = "low_value"
DUPLICATE = "duplicate"
TEST_CONTENT = "test_content"
UNREADABLE = "unreadable"


@dataclass(frozen=True, slots=True)
class Thresholds:
    """Detector thresholds (all counts are distinct values or rows)."""

    #: Person rows of a table (or form responses) that make it a personal-data list.
    min_table_rows: int = 3
    #: Distinct identifiers (CCCD, CMND, student ID, birth date, bank account, address).
    min_identifiers: int = 3
    #: Distinct phone numbers and e-mail addresses (a contact list).
    min_contacts: int = 5
    #: Letters below which a Document (not a form) says too little.
    min_letters: int = 40
    #: Words a garbled share is judged on, and the share of bad words that is unreadable.
    min_garbled_words: int = 15
    garbled_share: float = 0.35
    #: Lines, and the share of distinct lines below which the text is one repeated line.
    min_repeated_lines: int = 8
    distinct_line_share: float = 0.25
    #: A test-named file with fewer letters than this is test content.
    test_title_letters: int = 300


DEFAULT_THRESHOLDS = Thresholds()


@dataclass(frozen=True, slots=True)
class DetectorReport:
    """What the detectors found in one Document."""

    flags: frozenset[str] = frozenset()
    #: Detector → count (distinct values, rows, letters…); nonzero only.
    evidence: dict[str, int] = field(default_factory=dict)
    #: Short Vietnamese reasons, one per raised flag cause.
    reasons: tuple[str, ...] = ()


# --------------------------------------------------------------------------- folding


def fold(text: str) -> str:
    """Lower case without diacritics (``Đ``/``đ`` → ``d``): what context patterns match."""

    text = text.replace("đ", "d").replace("Đ", "D")
    decomposed = unicodedata.normalize("NFD", text)
    return "".join(c for c in decomposed if not unicodedata.combining(c)).lower()


def _words(pattern: str) -> re.Pattern[str]:
    return re.compile(rf"(?<![a-z0-9])(?:{pattern})(?![a-z0-9])")


# Contexts, matched on folded text.
_CCCD = _words(r"cccd|can cuoc(?: cong dan)?|so dinh danh(?: ca nhan)?|citizen id")
_CMND = _words(r"cmnd|cmtnd|chung minh(?: nhan dan| thu)?")
_STUDENT = _words(
    r"mssv|ma so sinh vien|ma sinh vien|ma so sv|ma sv|ma hoc vien|ma so hoc vien|mshv"
    r"|ma hoc sinh|ma so hoc sinh|mshs|student id|student number"
)
_DOB = _words(r"ngay sinh|ngay thang nam sinh|nam sinh|sinh ngay|dob|date of birth|birthday")
_BANK = _words(r"so tai khoan|stk|so tk|tai khoan ngan hang|account number|bank account")
_ADDRESS = _words(
    r"dia chi thuong tru|thuong tru|ho khau(?: thuong tru)?|que quan|noi o hien (?:nay|tai)"
    r"|cho o hien (?:nay|tai)|dia chi nha|dia chi tam tru|tam tru|dia chi lien he|home address"
)
_PHONE_HEADER = _words(r"so dien thoai|dien thoai|sdt|so dt|dtdd|di dong|phone|mobile|tel")
_EMAIL_HEADER = _words(r"e-?mail|dia chi e-?mail|thu dien tu|gmail")
_NAME_HEADER = _words(
    r"ho va ten|ho ten|ho dem|ho va ten dem|ten sinh vien|ten hoc sinh|ten hoc vien|ten sv"
    r"|ten nhan vien|ten can bo|ten giang vien|full name|name|nguoi dang ky|ten nguoi"
)
_FORM_TIME = _words(r"dau thoi gian|timestamp")
_IDENTITY_HEADERS = (_CCCD, _CMND, _STUDENT, _DOB, _BANK, _ADDRESS, _PHONE_HEADER, _EMAIL_HEADER)

# Values, matched on the original line.
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_PHONE = re.compile(r"(?<![\w.])(?:\+?84|0)[\s.-]?\d(?:[\s.-]?\d){7,9}(?![\w])")
_DIGITS = re.compile(r"(?<![\d])\d[\d\s.]{7,16}\d(?![\d])")
_STUDENT_ID = re.compile(r"(?<![\w])[A-Za-z]{0,4}\d{6,12}(?![\w])")
_DATE = re.compile(
    r"(?<!\d)(?:\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})(?!\d)"
)

# Table rows.
_STATEMENT = re.compile(r"(?:^|;\s*|:\s+)([^=;:\n]{1,60}?)\s=\s")
_STATEMENT_VALUE = re.compile(r"(?:^|;\s*|:\s+)([^=;:\n]{1,60}?)\s=\s([^;\n]*)")
_DELIMITERS = ("|", "\t", ";", ",")

# Junk and noise.
_PLACEHOLDER = re.compile(r"[.…_·\-–—=*]{3,}|\{\{[^}]*\}\}|\[[^\]]{0,40}\]|<[^>]{0,40}>|\bx{3,}\b")
_TEMPLATE_PROMPTS = _words(
    r"click to add (?:title|text|subtitle|notes)|click to edit master \w+ style"
    r"|nhap de them (?:tieu de|van ban|tieu de phu|ghi chu)|bam de them (?:tieu de|van ban)"
    r"|your text here|your title here|title|subtitle|tieu de|noi dung"
)
_FORM = _words(
    r"bieu mau|mau so|mau don|don xin|don de nghi|don dang ky|phieu|to khai|giay de nghi"
    r"|giay xac nhan|giay cam ket|ban cam ket|form|bm ?-?\d+"
)
_FILL_IN = re.compile(r"[:：]\s*(?:[.…_]{3,}|\s*$)")
_MOJIBAKE = re.compile(r"Ã.|Ä.|Æ.|á[º»]|Â[\u0080-\u00bf]|\ufffd")
_VOWELS = re.compile(r"[aeiouy]")
_LOREM = _words(r"lorem ipsum|dolor sit amet|zztest\w*|asdf\w*|qwerty\w*")
_TEST_TITLE = re.compile(
    r"^(?:test|testing|tests?file|zztest|thu|thu nghiem|demo|sample|untitled|untitled document"
    r"|new document|new microsoft \w+ document|tai lieu khong co tieu de|khong co tieu de)"
    r"[\s_\-\d().]*$"
)
_TEST_WORDS = frozenset({"test", "testing", "tests", "abc", "xyz", "asdf", "123", "thu", "demo"})
_EXTENSION = re.compile(r"\.[a-z0-9]{1,5}$")


# --------------------------------------------------------------------------- personal data


def _digit_runs(text: str) -> list[str]:
    """Digit runs of ``text``, spaces and dots inside a run removed (``079 202 000 123``)."""

    return [re.sub(r"\D", "", match.group(0)) for match in _DIGITS.finditer(text)]


def _phone(raw: str) -> str | None:
    digits = re.sub(r"\D", "", raw)
    if digits.startswith("84"):
        digits = "0" + digits[2:]
    if re.fullmatch(r"0[35789]\d{8}", digits) or re.fullmatch(r"02\d{9}", digits):
        return digits
    return None


def _headers(line: str) -> list[str] | None:
    """The cells of a delimited header line (≥ 3 cells), folded; ``None`` otherwise."""

    for delimiter in _DELIMITERS:
        cells = [cell.strip() for cell in line.strip().strip("|").split(delimiter)]
        cells = [cell for cell in cells if cell]
        if len(cells) >= 3 and all(len(cell) <= 60 for cell in cells):
            return [fold(cell) for cell in cells]
    return None


def _identity_header(names: Iterable[str]) -> bool:
    return any(pattern.search(name) for name in names for pattern in _IDENTITY_HEADERS)


def _person_name(text: str) -> bool:
    """``Nguyễn Văn An``: 2–5 capitalized words, letters only."""

    words = text.strip().split()
    return 2 <= len(words) <= 5 and all(
        word[0].isupper() and word.isalpha() and (len(word) == 1 or word[1:].islower())
        for word in words
    )


@dataclass(slots=True)
class _Personal:
    cccd: set[str] = field(default_factory=set)
    cmnd: set[str] = field(default_factory=set)
    student_ids: set[str] = field(default_factory=set)
    birth_dates: set[str] = field(default_factory=set)
    bank_accounts: set[str] = field(default_factory=set)
    addresses: set[str] = field(default_factory=set)
    phones: set[str] = field(default_factory=set)
    emails: set[str] = field(default_factory=set)
    table_rows: int = 0
    form_responses: int = 0

    def identifiers(self) -> int:
        return sum(
            len(values)
            for values in (
                self.cccd,
                self.cmnd,
                self.student_ids,
                self.birth_dates,
                self.bank_accounts,
                self.addresses,
            )
        )


def _context_values(line: str, folded: str, context: re.Pattern[str]) -> list[str]:
    """The text ``context`` labels on ``line``: the values of its ``Column = value``
    statements whose column matches, else what follows each match (≤ 40 characters)."""

    statements = _STATEMENT_VALUE.findall(line)
    if statements:
        return [value for name, value in statements if context.search(fold(name))]
    return [line[match.end() : match.end() + 40] for match in context.finditer(folded)]


def _scan_line(line: str, folded: str, found: _Personal) -> None:
    for match in _EMAIL.finditer(line):
        found.emails.add(match.group(0).lower())
    for match in _PHONE.finditer(line):
        phone = _phone(match.group(0))
        if phone is not None:
            found.phones.add(phone)
    for value in _context_values(line, folded, _CCCD):
        found.cccd.update(
            digits for digits in _digit_runs(value) if re.fullmatch(r"0\d{11}", digits)
        )
    for value in _context_values(line, folded, _CMND):
        found.cmnd.update(
            digits for digits in _digit_runs(value) if re.fullmatch(r"\d{9}|\d{12}", digits)
        )
    for value in _context_values(line, folded, _STUDENT):
        match = _STUDENT_ID.search(value)
        if match is not None and _phone(match.group(0)) is None:
            found.student_ids.add(match.group(0).upper())
    for value in _context_values(line, folded, _DOB):
        match = _DATE.search(value)
        if match is not None:
            found.birth_dates.add(match.group(0))
    for value in _context_values(line, folded, _BANK):
        found.bank_accounts.update(
            digits
            for digits in _digit_runs(value)
            if 8 <= len(digits) <= 16 and _phone(digits) is None
        )
    for value in _context_values(line, folded, _ADDRESS):
        text = " ".join(_PLACEHOLDER.sub(" ", value).strip(" :=-\t").split())
        if sum(c.isalpha() for c in text) >= 6:
            found.addresses.add(fold(text))


def _personal(lines: list[str], folded_lines: list[str]) -> _Personal:
    found = _Personal()
    header: list[str] | None = None
    header_cells = 0
    for line, folded in zip(lines, folded_lines, strict=True):
        _scan_line(line, folded, found)
        # Row lines of the chunker: every value named by its column.
        names = [fold(name) for name in _STATEMENT.findall(line)]
        if names and _identity_header(names):
            label = line.split(":", 1)[0] if ":" in line.split("=", 1)[0] else ""
            if any(_NAME_HEADER.search(name) for name in names) or _person_name(label):
                found.table_rows += 1
            if any(_FORM_TIME.search(name) for name in names):
                found.form_responses += 1
            continue
        # Delimited rows under a header line.
        cells = _headers(line)
        if cells is not None and _identity_header(cells) and (
            any(_NAME_HEADER.search(cell) for cell in cells)
            or any(_FORM_TIME.search(cell) for cell in cells)
        ):
            header, header_cells = cells, len(cells)
            continue
        if header is not None:
            if cells is not None and len(cells) >= max(2, header_cells - 2):
                if any(_FORM_TIME.search(cell) for cell in header):
                    found.form_responses += 1
                else:
                    found.table_rows += 1
            elif line.strip():
                header = None
    return found


# --------------------------------------------------------------------------- junk


def _bad_word(word: str) -> bool:
    if _MOJIBAKE.search(word):
        return True
    if len(word) < 3:
        return False
    alnum = sum(c.isalnum() for c in word)
    if alnum < len(word) / 2:
        return True
    letters = "".join(c for c in fold(word) if c.isalpha())
    # Vietnamese and English words carry a vowel; acronyms (CNTT, PGS) are upper case.
    return len(letters) >= 3 and letters == fold(word) and not word.isupper() and not _VOWELS.search(letters)


def _is_form(title: str, folded: str, lines: list[str]) -> bool:
    if _FORM.search(fold(title)) or _FORM.search(folded[:2000]):
        return True
    return sum(1 for line in lines if _FILL_IN.search(line)) >= 3


def _title_key(title: str) -> str:
    return " ".join(_EXTENSION.sub("", fold(title.strip())).replace("_", " ").split())


# --------------------------------------------------------------------------- detect


def detect(title: str, text: str, *, thresholds: Thresholds = DEFAULT_THRESHOLDS) -> DetectorReport:
    """Run every detector over one Document's title and text."""

    # NFC: a folded line keeps its original's offsets (one character per character).
    text = unicodedata.normalize("NFC", text)
    lines = [line for line in text.splitlines() if line.strip()]
    folded_lines = [fold(line) for line in lines]
    folded = "\n".join(folded_lines)
    flags: set[str] = set()
    reasons: list[str] = []
    evidence: dict[str, int] = {"characters": len(text)}

    personal = _personal(lines, folded_lines)
    evidence.update(
        cccd=len(personal.cccd),
        cmnd=len(personal.cmnd),
        student_id=len(personal.student_ids),
        birth_date=len(personal.birth_dates),
        bank_account=len(personal.bank_accounts),
        address=len(personal.addresses),
        phone=len(personal.phones),
        email=len(personal.emails),
        table_rows=personal.table_rows,
        form_responses=personal.form_responses,
    )
    contacts = len(personal.phones) + len(personal.emails)
    if personal.form_responses >= thresholds.min_table_rows:
        flags.add(PERSONAL_DATA)
        reasons.append(f"Bảng trả lời biểu mẫu trực tuyến ({personal.form_responses} người)")
    if personal.table_rows >= thresholds.min_table_rows:
        flags.add(PERSONAL_DATA)
        reasons.append(f"Danh sách cá nhân kèm mã số/liên hệ ({personal.table_rows} dòng)")
    if personal.identifiers() >= thresholds.min_identifiers:
        flags.add(PERSONAL_DATA)
        reasons.append(f"Chứa {personal.identifiers()} thông tin định danh cá nhân")
    if contacts >= thresholds.min_contacts:
        flags.add(PERSONAL_DATA)
        reasons.append(f"Chứa {contacts} số điện thoại/e-mail cá nhân")

    words = text.split()
    bad = sum(1 for word in words if _bad_word(word))
    if words:
        evidence["garbled_percent"] = round(100 * bad / len(words))
    if len(words) >= thresholds.min_garbled_words and bad >= thresholds.garbled_share * len(words):
        flags.add(UNREADABLE)
        reasons.append("Văn bản lỗi mã hoá hoặc nhiễu nhận dạng (OCR)")

    form = _is_form(title, folded, lines)
    stripped = _TEMPLATE_PROMPTS.sub(" ", _PLACEHOLDER.sub(" ", folded))
    letters = sum(c.isalpha() for c in stripped)
    evidence["letters"] = letters
    if UNREADABLE not in flags and not form and letters < thresholds.min_letters:
        flags.add(JUNK)
        templated = sum(c.isalpha() for c in _PLACEHOLDER.sub(" ", folded)) > letters
        reasons.append(
            "Mẫu trống, không có nội dung hướng dẫn" if templated else "Quá ít nội dung có nghĩa"
        )
    if len(lines) >= thresholds.min_repeated_lines:
        distinct = len({" ".join(line.split()) for line in folded_lines})
        evidence["distinct_line_percent"] = round(100 * distinct / len(lines))
        if distinct <= thresholds.distinct_line_share * len(lines):
            flags.add(JUNK)
            reasons.append("Chỉ lặp lại một nội dung mẫu")

    test_words = [word for word in re.findall(r"\w+", folded)]
    markers = len(_LOREM.findall(folded))
    title_test = bool(_TEST_TITLE.fullmatch(_title_key(title))) and letters < thresholds.test_title_letters
    mostly_test = bool(test_words) and sum(w in _TEST_WORDS for w in test_words) * 2 >= len(test_words)
    if markers:
        evidence["test_markers"] = markers
    if markers or title_test or mostly_test:
        flags.add(TEST_CONTENT)
        reasons.append("Nội dung thử nghiệm (test, lorem ipsum)")

    return DetectorReport(
        flags=frozenset(flags),
        evidence={name: count for name, count in evidence.items() if count},
        reasons=tuple(reasons),
    )


__all__ = [
    "DEFAULT_THRESHOLDS",
    "DUPLICATE",
    "JUNK",
    "LOW_VALUE",
    "PERSONAL_DATA",
    "TEST_CONTENT",
    "UNREADABLE",
    "DetectorReport",
    "Thresholds",
    "detect",
    "fold",
]
