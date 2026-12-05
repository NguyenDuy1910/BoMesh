"""Vietnamese typed in TCVN3/VNI fonts is read back as Unicode; nothing else is touched."""

from __future__ import annotations

import json
from io import BytesIO
from pathlib import Path

import pytest
from docling_core.types.doc import DocItemLabel, DoclingDocument
from openpyxl import Workbook

from bomesh.connector.processing import DoclingProcessor
from bomesh.connector.processing.legacy_encoding import transcode_legacy_vietnamese

SAMPLES = json.loads((Path(__file__).parent / "fixtures" / "legacy_vietnamese.json").read_text())


def _document(*lines: str) -> DoclingDocument:
    document = DoclingDocument(name="sample")
    for line in lines:
        document.add_text(label=DocItemLabel.TEXT, text=line)
    return document


@pytest.mark.parametrize("source", ["tcvn3_pdf", "vni_pdf", "vni_xls"])
def test_legacy_encoded_corpus_text_reads_as_unicode(source: str) -> None:
    lines, expected = zip(*SAMPLES[source], strict=True)
    document = _document(*lines)

    changed = transcode_legacy_vietnamese(document)

    assert [item.text for item in document.texts] == list(expected)
    assert changed == sum(line != unicode for line, unicode in SAMPLES[source])
    # What was extracted stays on record.
    assert [item.orig for item in document.texts] == list(lines)


def test_a_tcvn3_u_horn_lost_by_the_pdf_renderer_is_restored_only_where_it_must_be() -> None:
    # LibreOffice does not draw U+00AD (the TCVN3 "ư"): "Ch¬ng" is "Chương",
    # "®îc" is "được"; a bare "S" ("Sư") cannot be told apart and stays.
    document = _document(
        "Ch¬ng tr×nh ®µo t¹o", "Ph¬ng thøc ®îc giao", "S ph¹m Kü thuËt", "häc vÞ cña ®¬n vÞ"
    )

    transcode_legacy_vietnamese(document)

    assert [item.text for item in document.texts] == [
        "Chương trình đào tạo",
        "Phương thức được giao",
        "S phạm Kỹ thuật",
        "học vị của đơn vị",
    ]


@pytest.mark.parametrize(
    "lines",
    [
        SAMPLES["unicode_pdf"],
        [
            "Die Prüfung für Studenten über München ist schwer.",
            "Le résumé de l'été à Genève était très agréable.",
            "El niño celebró su cumpleaños en España con señor Muñoz.",
            "Café naïve façade crème brûlée déjà vu.",
        ],
        # A few legacy-looking words are not a legacy document.
        ["Hoï vaø teân", "Unicode text around it, nothing else"],
    ],
    ids=["unicode-vietnamese", "other-latin-languages", "too-few-legacy-words"],
)
def test_text_that_is_not_legacy_encoded_is_left_as_it_is(lines: list[str]) -> None:
    document = _document(*lines)

    assert transcode_legacy_vietnamese(document) == 0
    assert [item.text for item in document.texts] == lines


def test_a_word_valid_both_ways_is_transcoded_only_among_legacy_words() -> None:
    # "dù" is TCVN3 "dự" and Unicode "dù": next to "Thuộc" (Unicode only) it stays.
    document = _document(
        "Thuộc dù ¸n", "dù ¸n s¶n xuÊt thö nghiÖm", "cÊp quèc gia, th¸ng ®Õn"
    )

    transcode_legacy_vietnamese(document)

    assert [item.text for item in document.texts] == [
        "Thuộc dù án",
        "dự án sản xuất thử nghiệm",
        "cấp quốc gia, tháng đến",
    ]


def test_processing_a_workbook_reads_its_vni_cells_as_unicode() -> None:
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["STT", "Hoï vaø Teân", "Ñôn vò", "Teân ngaïch"])
    sheet.append([1, "Leâ Vaên Nam", "Phoøng Ñaøo taïo", "Giaûng vieân"])
    data = BytesIO()
    workbook.save(data)

    document = DoclingProcessor().process_bytes(data.getvalue(), file_name="ds.xlsx")

    (table,) = document.tables
    assert [cell.text for cell in table.data.table_cells] == [
        "STT", "Họ và Tên", "Đơn vị", "Tên ngạch",
        "1", "Lê Văn Nam", "Phòng Đào tạo", "Giảng viên",
    ]
