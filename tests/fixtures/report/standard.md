---
report: 1
type: course
school: TRƯỜNG ĐẠI HỌC CÔNG NGHỆ KỸ THUẬT | THÀNH PHỐ HỒ CHÍ MINH
faculty: KHOA CÔNG NGHỆ THÔNG TIN
kind_label: Báo cáo cuối kỳ
course: Cơ sở dữ liệu
title: Thiết kế cơ sở dữ liệu quản lý đăng ký học phần
supervisor: "[CẦN BỔ SUNG: họ tên giảng viên]"
class_code: ""
students:
  - {name: Nguyễn Minh Anh, student_id: "22110101", work: "Khảo sát yêu cầu, viết Chương 1 và Chương 3", share: 50%}
  - {name: Trần Quốc Bảo, student_id: "22110102", work: "Thiết kế lược đồ, viết Chương 2", share: 50%}
place_date: TP. Hồ Chí Minh, tháng 12 năm 2026
layout: {font: Times New Roman, size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3.0, right: 2.0, page_number: bottom-center, header: chapter}
front: [assignments, contents, figures, tables, abbreviations]
abbreviations:
  CSDL: Cơ sở dữ liệu
  1NF, 2NF, 3NF: Các dạng chuẩn 1, 2, 3
  BCNF: Dạng chuẩn Boyce–Codd
  ERD: Sơ đồ thực thể – kết hợp (Entity–Relationship Diagram)
references:
  codd: {text: "E. F. Codd, “A relational model of data for large shared data banks,” *Communications of the ACM*, vol. 13, no. 6, pp. 377–387, 1970."}
  elmasri: {text: "R. Elmasri and S. B. Navathe, *Fundamentals of Database Systems*, 7th ed. Pearson, 2016."}
  slide: {text: "[CẦN BỔ SUNG: tên giảng viên], “Chuẩn hóa lược đồ quan hệ,” bài giảng môn Cơ sở dữ liệu, 2026."}
---

# Mở đầu {-}

Đăng ký học phần là nghiệp vụ lặp lại mỗi học kỳ và liên quan tới sinh viên, giảng viên, phòng đào tạo. Khi dữ liệu được lưu trong một bảng tính chung, cùng một thông tin về học phần hoặc giảng viên bị ghi lại nhiều lần, dễ lệch nhau sau mỗi lần sửa.

Báo cáo này thiết kế một CSDL quan hệ cho nghiệp vụ đăng ký học phần, dùng phụ thuộc hàm và các dạng chuẩn để loại bỏ dư thừa. Phạm vi gồm phân tích yêu cầu, thiết kế lược đồ và cài đặt truy vấn chính. Báo cáo không xét học phí và xếp thời khóa biểu.

# Cơ sở lý thuyết

## Mô hình quan hệ

Mô hình quan hệ biểu diễn dữ liệu bằng các quan hệ, tách cách tổ chức logic khỏi cách lưu trữ vật lý [@codd]. Mỗi quan hệ có một hoặc nhiều khóa để xác định duy nhất từng bộ.

## Phụ thuộc hàm và dạng chuẩn

Phụ thuộc hàm X → Y đúng khi hai bộ bất kỳ giống nhau trên X thì cũng giống nhau trên Y [@slide]. [#dang-chuan] tóm tắt điều kiện của các dạng chuẩn được dùng khi kiểm tra lược đồ.

Bảng: Điều kiện của các dạng chuẩn dùng trong báo cáo {#dang-chuan}

| Dạng chuẩn | Điều kiện | Loại bỏ |
|---|---|---|
| 1NF | Mọi thuộc tính chỉ chứa giá trị nguyên tố | Nhóm lặp |
| 2NF | Thuộc tính không khóa phụ thuộc đầy đủ vào khóa | Phụ thuộc một phần |
| 3NF | Không có phụ thuộc bắc cầu vào khóa | Phụ thuộc bắc cầu |
| BCNF | Mọi định thức là siêu khóa | Định thức không phải khóa |

Phép tách về BCNF luôn bảo toàn thông tin nhưng có thể làm mất phụ thuộc hàm [@slide], [@elmasri]. Vì vậy báo cáo chọn 3NF làm mục tiêu và chỉ tách tiếp khi không mất phụ thuộc nào.

# Phân tích và thiết kế

## Yêu cầu nghiệp vụ

Hệ thống cần đáp ứng ba yêu cầu chính:

- Sinh viên đăng ký hoặc hủy lớp học phần trong thời gian mở đăng ký.
- Mỗi lớp học phần thuộc một học phần, do một giảng viên phụ trách và có sĩ số tối đa.
- Phòng đào tạo tra cứu danh sách sinh viên của từng lớp học phần.

## Mô hình thực thể – kết hợp

Bốn thực thể chính là sinh viên, học phần, giảng viên và lớp học phần. Quan hệ đăng ký nối sinh viên với lớp học phần theo kiểu nhiều – nhiều, như [#erd].

![Sơ đồ ERD của nghiệp vụ đăng ký học phần {#erd}](/doc/00000000-0000-0000-0000-000000000001)

## Lược đồ quan hệ

### Lược đồ ban đầu

Nếu lưu tất cả trong một bảng, khóa chính là cặp (MaSV, MaLHP). Khi đó TenSV chỉ phụ thuộc vào MaSV nên vi phạm 2NF.

### Lược đồ sau chuẩn hóa

Tách các phụ thuộc một phần và bắc cầu cho năm quan hệ ở [#luoc-do]. Mỗi quan hệ đều đạt 3NF.

Bảng: Lược đồ quan hệ sau khi chuẩn hóa {#luoc-do}

| Quan hệ | Thuộc tính | Khóa chính |
|---|---|---|
| SinhVien | MaSV, TenSV, Email | MaSV |
| GiangVien | MaGV, TenGV | MaGV |
| HocPhan | MaHP, TenHP, SoTC | MaHP |
| LopHocPhan | MaLHP, MaHP, MaGV, HocKy, SiSo | MaLHP |
| DangKy | MaSV, MaLHP, NgayDK | MaSV, MaLHP |

# Cài đặt và đánh giá

## Truy vấn kiểm tra sĩ số

Truy vấn sau liệt kê các lớp học phần còn chỗ:

```sql
SELECT l.MaLHP, l.SiSo - COUNT(d.MaSV) AS ConLai
FROM LopHocPhan l
LEFT JOIN DangKy d ON d.MaLHP = l.MaLHP
GROUP BY l.MaLHP, l.SiSo
HAVING COUNT(d.MaSV) < l.SiSo;
```

## Kết quả thử nghiệm

[CẦN BỔ SUNG: số bản ghi thử nghiệm, thời gian chạy và ảnh kết quả do nhóm thực hiện]

# Kết luận {-}

Báo cáo đã xây dựng lược đồ gồm năm quan hệ đạt 3NF cho nghiệp vụ đăng ký học phần, loại bỏ việc lặp thông tin sinh viên, học phần và giảng viên. Hướng phát triển tiếp theo là bổ sung điều kiện tiên quyết và kiểm tra trùng lịch học.
