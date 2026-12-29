---
report: 1
type: thesis
language: vi
school: TRƯỜNG ĐẠI HỌC SƯ PHẠM KỸ THUẬT | THÀNH PHỐ HỒ CHÍ MINH
faculty: KHOA CÔNG NGHỆ THÔNG TIN
kind_label: Khóa luận tốt nghiệp
title: Hệ thống gợi ý tài liệu học tập cho sinh viên
supervisor: ""
students:
  - {name: "", student_id: "", work: "", share: ""}
place_date: "[CẦN BỔ SUNG: nơi và tháng năm bảo vệ]"
logo: ""
draft: /doc/00000000-0000-0000-0000-000000000009
layout: {font: Times New Roman, size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3.5, right: 2.0, page_number: bottom-center, header: chapter}
front: [declaration, acknowledgements, summary, contents, figures, tables, abbreviations]
declaration: ""
acknowledgements: "[CẦN BỔ SUNG: lời cảm ơn của tác giả]"
abbreviations:
  CF: Lọc cộng tác (Collaborative Filtering)
  "k-NN, SVD": Hai thuật toán gợi ý được so sánh
references:
  ricci: {text: "F. Ricci, L. Rokach và B. Shapira, *Recommender Systems Handbook*, 2nd ed. Springer, 2015."}
  khaosat: {text: ""}
  baigiang: {text: "[CẦN BỔ SUNG: tác giả], “Hệ gợi ý,” bài giảng, [CẦN BỔ SUNG: năm].", source: "/doc/00000000-0000-0000-0000-000000000002?rev=3"}
ai_statement: ""
---

# Mở đầu {-}

# Tổng quan

## Bài toán gợi ý

Hệ gợi ý chọn ra những mục phù hợp với từng người dùng [@ricci]. Số liệu khảo sát của nhóm được nêu trong [@khao-sat-2026] và ở [#so-do-tong-the].

## Các hướng tiếp cận

### Lọc cộng tác

### Lọc theo nội dung

[CẦN BỔ SUNG: mô tả phương pháp và ví dụ từ tài liệu của khoa]

# Thiết kế hệ thống

## Kiến trúc

Kiến trúc gồm ba tầng như [#kien-truc]. [CẦN BỔ SUNG: lý do chọn kiến trúc] Độ đo dùng là $P@k$, còn `[@khong-phai-trich-dan]` chỉ là mã.

![Kiến trúc tổng thể của hệ thống {#kien-truc}]()

![Luồng xử lý một yêu cầu gợi ý {#kien-truc}](/doc/00000000-0000-0000-0000-000000000003)

Bảng: Các thành phần của hệ thống {#thanh-phan}

| Thành phần | Vai trò |
|---|---|
| Thu thập | Ghi lại lượt đọc |
| Gợi ý | Xếp hạng tài liệu |

## Dữ liệu

# Kết luận {-}

[CẦN BỔ SUNG]

# Phụ lục A. Bảng câu hỏi khảo sát

## Câu hỏi dành cho sinh viên

1. Bạn tìm tài liệu học tập ở đâu?
2. Mỗi tuần bạn đọc bao nhiêu tài liệu?
