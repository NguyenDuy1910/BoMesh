"""Value assessment: detectors, simhash, verdict and the model answer (no database, no model)."""

from __future__ import annotations

import json

import pytest

from bomesh.db.models import DocumentProfile
from bomesh.document_index import ClassificationRequest
from bomesh.document_index.semantic_contextualizer import classification_prompt
from bomesh.services.taxonomy.assessment import (
    JUNK,
    PERSONAL_DATA,
    TEST_CONTENT,
    UNREADABLE,
    Thresholds,
    assessment_allows_indexing,
    contribution_flags,
    detect,
    distance,
    needs_acknowledgement,
    simhash,
    verdict,
)

GRADE_LIST = "\n".join(
    ["BẢNG ĐIỂM HỌC PHẦN CƠ SỞ DỮ LIỆU - LỚP 20110CL1 - HỌC KỲ 1 NĂM HỌC 2024-2025"]
    + [
        f"STT = {i}; MSSV = 2011{i:04d}; Họ đệm = Nguyễn Văn; Tên = {name}; "
        f"Ngày sinh = {i:02d}/03/2002; Số CCCD = 0792020{i:05d}; Điện thoại = 09{i:08d}; "
        "Điểm quá trình = 8.5; Điểm thi = 7.0"
        for i, name in enumerate(["An", "Bình", "Cường", "Dũng", "Hà", "Lan"], start=1)
    ]
)
NOTICE = """TRƯỜNG ĐẠI HỌC SƯ PHẠM KỸ THUẬT TP. HỒ CHÍ MINH
PHÒNG ĐÀO TẠO
Số: 125/TB-ĐHSPKT-ĐT
THÔNG BÁO
Về việc đăng ký học phần học kỳ 1 năm học 2025-2026
Căn cứ kế hoạch đào tạo năm học 2025-2026, Phòng Đào tạo thông báo đến sinh viên các khóa về việc đăng ký học phần như sau:
1. Thời gian đăng ký: từ ngày 05/08/2025 đến ngày 15/08/2025 trên hệ thống đăng ký trực tuyến.
2. Sinh viên kiểm tra kế hoạch học tập, điều kiện tiên quyết và số tín chỉ tối thiểu trước khi đăng ký.
3. Sinh viên không đăng ký đúng hạn sẽ không được xếp lớp và phải chịu trách nhiệm theo quy chế đào tạo.
Mọi thắc mắc xin liên hệ Phòng Đào tạo, điện thoại: 028 3896 8641, email: pdt@hcmute.edu.vn.
Nơi nhận: Các khoa; Lưu: VT, ĐT."""
BLANK_FORM = """CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
Độc lập - Tự do - Hạnh phúc
ĐƠN XIN NGHỈ HỌC TẠM THỜI
Kính gửi: Phòng Đào tạo
Họ và tên: ..................................
MSSV: ...................... Lớp: ................
Số CCCD: ..........................
Ngày sinh: ......./......./...........
Điện thoại: ........................
Lý do: ..................................
Người làm đơn (ký và ghi rõ họ tên)"""
GARBLED_OCR = (
    "TrÆ°á»ng Äáº¡i há»c SÆ° pháº¡m Ká»¹ thuáº­t TP. Há» ChÃ­ Minh thÃ´ng bÃ¡o vá» viá»‡c "
    "Ä‘Äƒng kÃ½ há»c pháº§n há»c ká»³ 1 nÄƒm há»c 2025 ~~|l1| ;;,, @@# sinh viÃªn cÃ¡c khÃ³a "
    "kiá»ƒm tra káº¿ hoáº¡ch há»c táº­p vÃ  Ä‘iá»u kiá»‡n tiÃªn quyáº¿t trÆ°á»›c khi Ä‘Äƒng kÃ½"
)
REGULATION = " ".join(
    f"Điều {n}. Sinh viên đăng ký tối thiểu {12 + n} tín chỉ trong học kỳ chính, "
    f"trừ học kỳ cuối khóa; phòng đào tạo xét duyệt đơn xin điều chỉnh số tín chỉ lần {n}."
    for n in range(1, 30)
)


# --------------------------------------------------------------------------- personal data


def test_grade_list_with_student_ids_and_cccd_is_personal_data() -> None:
    report = detect("bang_diem_CSDL_20110CL1.xlsx", GRADE_LIST)

    assert PERSONAL_DATA in report.flags
    assert report.evidence["table_rows"] == 6
    assert report.evidence["student_id"] == 6
    assert report.evidence["cccd"] == 6
    assert report.evidence["phone"] == 6
    assert report.reasons


def test_delimited_class_list_with_emails_is_personal_data() -> None:
    text = "STT,Họ và tên,MSSV,Email\n" + "\n".join(
        f"{i},{name},2011000{i},{name.split()[-1].lower()}{i}@gmail.com"
        for i, name in enumerate(["Nguyễn Văn An", "Trần Thị Bình", "Lê Văn Cường"], start=1)
    )

    assert PERSONAL_DATA in detect("danh_sach_lop.csv", text).flags


def test_google_form_responses_are_personal_data() -> None:
    text = "Dấu thời gian | Địa chỉ email | Họ và tên | Lớp\n" + "\n".join(
        f"2024/09/01 10:0{i} | sv{i}@gmail.com | Sinh Viên {i} | 20110CL1" for i in range(1, 5)
    )

    report = detect("Câu trả lời biểu mẫu 1", text)

    assert PERSONAL_DATA in report.flags
    assert report.evidence["form_responses"] == 4


def test_filled_personal_record_is_personal_data() -> None:
    text = (
        "SƠ YẾU LÝ LỊCH\nHọ và tên: Nguyễn Văn A\nNgày sinh: 12/03/2001\n"
        "Số CCCD: 079201001234\nĐịa chỉ thường trú: 12 Lê Lợi, Phường Bến Nghé, Quận 1"
    )

    assert PERSONAL_DATA in detect("so_yeu_ly_lich.pdf", text).flags


def test_notice_with_one_office_phone_and_email_is_not_personal_data() -> None:
    report = detect("TB 125 dang ky hoc phan.pdf", NOTICE)

    assert report.flags == frozenset()


def test_contact_threshold_is_configurable() -> None:
    assert PERSONAL_DATA in detect("TB.pdf", NOTICE, thresholds=Thresholds(min_contacts=1)).flags


# --------------------------------------------------------------------------- junk


def test_blank_bieu_mau_is_neither_junk_nor_personal_data() -> None:
    assert detect("BM05_Don_xin_nghi_hoc.docx", BLANK_FORM).flags == frozenset()


def test_garbled_ocr_is_unreadable() -> None:
    report = detect("scan_0001.pdf", GARBLED_OCR)

    assert UNREADABLE in report.flags
    assert report.evidence["garbled_percent"] >= 35


def test_empty_slide_template_is_junk() -> None:
    assert detect("Presentation1.pptx", "Click to add title\nClick to add text").flags == {JUNK}


def test_one_repeated_boilerplate_line_is_junk() -> None:
    text = "\n".join(["Trường Đại học Sư phạm Kỹ thuật TP. Hồ Chí Minh - Lưu hành nội bộ"] * 12)

    assert JUNK in detect("footer.pdf", text).flags


def test_test_markers_are_test_content() -> None:
    assert TEST_CONTENT in detect("tai_lieu.docx", "Lorem ipsum dolor sit amet").flags
    assert TEST_CONTENT in detect("test (1).docx", "test test 123").flags
    assert TEST_CONTENT not in detect("Kiểm thử phần mềm.pdf", REGULATION).flags


def test_substantial_regulation_raises_nothing() -> None:
    assert detect("Quy chế đào tạo.pdf", REGULATION).flags == frozenset()


# --------------------------------------------------------------------------- simhash


def test_simhash_finds_near_duplicates_only() -> None:
    original = simhash(REGULATION)
    edited = simhash(REGULATION.replace("lần 7.", "lần thứ 7."))
    other = simhash(NOTICE * 2)

    assert original is not None and edited is not None and other is not None
    assert distance(original, edited) <= 3
    assert distance(original, other) > 3
    assert -(2**63) <= original < 2**63
    assert simhash("quá ngắn") is None


# --------------------------------------------------------------------------- verdict


@pytest.mark.parametrize(
    ("flags", "value", "expected"),
    [
        ((), "high", "ok"),
        ((), "medium", "ok"),
        ((), None, "ok"),
        ((), "low", "review"),
        ((), "none", "review"),
        (("personal_data",), "high", "review"),
        (("duplicate",), None, "review"),
        (("junk",), "low", "review"),
        (("junk",), "none", "reject"),
        (("unreadable",), "none", "reject"),
        (("unreadable",), None, "review"),
        (("test_content",), "high", "reject"),
        (("test_content",), None, "reject"),
    ],
)
def test_verdict_table(flags: tuple[str, ...], value: str | None, expected: str) -> None:
    assert verdict(flags, value) == expected


def _profile(**values: object) -> DocumentProfile:
    return DocumentProfile(**values)


def test_acknowledgement_is_per_revision() -> None:
    flagged = _profile(assessment_verdict="review", assessment_revision=2, assessment_flags=["junk"])
    acknowledged = _profile(
        assessment_verdict="review", assessment_revision=2, assessment_acknowledged_revision=2
    )
    stale = _profile(
        assessment_verdict="reject", assessment_revision=3, assessment_acknowledged_revision=2
    )
    ok = _profile(assessment_verdict="ok", assessment_revision=2)

    assert needs_acknowledgement(flagged, 2)
    assert not assessment_allows_indexing(flagged, 2)
    assert not needs_acknowledgement(acknowledged, 2)
    assert needs_acknowledgement(stale, 3)
    assert not needs_acknowledgement(ok, 2)
    # Not assessed for this revision (or at all): nothing to acknowledge yet.
    assert not needs_acknowledgement(flagged, 3)
    assert assessment_allows_indexing(None, 1)


def test_contribution_flags_follow_the_assessment() -> None:
    from uuid import uuid4

    other = uuid4()
    entries = contribution_flags(["personal_data", "duplicate", "test_content"], "low", [other])

    assert [(entry["flag"], entry["related_item_id"]) for entry in entries] == [
        ("personal_data", None),
        ("duplicate", str(other)),
        ("junk", None),
        ("low_value", None),
    ]
    assert all(entry["source"] == "assessment" for entry in entries)


# --------------------------------------------------------------------------- model answer


def test_classification_answer_carries_the_value_assessment() -> None:
    request = ClassificationRequest(schemes=())
    prompt = classification_prompt(request)
    answer = {
        "summary": "Bảng điểm học phần.",
        "value": "LOW",
        "flags": ["personal_data", "duplicate", "unknown", "personal_data"],
        "reasons": ["Danh sách điểm kèm MSSV", "", "Không phải tri thức", "a", "b"],
    }

    read = prompt.read(request, json.dumps(answer, ensure_ascii=False))

    assert read.value == "low"
    assert read.flags == ("personal_data",)
    assert read.reasons == ("Danh sách điểm kèm MSSV", "Không phải tri thức", "a")


def test_classification_answer_without_assessment_stays_readable() -> None:
    request = ClassificationRequest(schemes=())

    read = classification_prompt(request).read(request, '{"summary": "x", "value": "great"}')

    assert (read.value, read.flags, read.reasons) == (None, (), ())


def test_prompt_prefix_asks_for_the_assessment() -> None:
    prefix = classification_prompt(ClassificationRequest(schemes=())).prefix

    assert "<assessment_rules>" in prefix
    assert '"value"' in prefix and '"flags"' in prefix and '"reasons"' in prefix
