---
# Báo cáo viết tay: thứ tự khóa và khoảng trắng không theo chuẩn
title:   'Ứng dụng "ghi chú" cho sinh viên: bản nháp'
report: 1   # dòng này làm cho bản nháp thành báo cáo
type: course  

students:
  - name: Lê Thị Hoa
    student_id: "22119999"
  - name: Phạm Văn Nam
    student_id: '22118888'
    share: 40%
course:
supervisor: "TS. Trần Văn \"An\""
layout:
  size: 14
  font: Arial
  left: 3.5
  header: none
front:
  - contents
  - declaration
declaration: |
  Tôi xin cam đoan đây là bài làm của nhóm.

  Mọi tài liệu tham khảo đều được trích dẫn.
references:
  sgk:
    text: Giáo trình Cơ sở dữ liệu, NXB Giáo dục, 2020.
  web: { text: 'Trang "W3Schools": SQL Tutorial', source: /doc/00000000-0000-0000-0000-000000000005 }
abbreviations: {SQL: Structured Query Language, "CSDL": Cơ sở dữ liệu}
---
Ghi chú trước tiêu đề đầu tiên: đoạn này không thuộc mục nào. [CẦN BỔ SUNG: chuyển vào phần mở đầu]


  # Giới thiệu   
Đoạn văn nằm ngay dưới tiêu đề, không có dòng trống.   
Dòng thứ hai của cùng đoạn [@sgk].

#không-phải-tiêu-đề vì thiếu dấu cách

## Mục tiêu {-}
- Ghi chú nhanh bằng `Markdown`
- Tìm kiếm theo từ khóa
  dòng nối tiếp của mục thứ hai
  	 
1. Bước một
2. Bước hai

#### Tiêu đề cấp bốn đọc như cấp ba

Công thức $a_i + b_{j} [#y] = c$ không chứa tham chiếu, giá $5 và $6 là tiền, còn [#y] thì có. Mã `[@x]` và ``[#z] `lồng` `` không được đọc; \$[@web]\$ thì có.

$$
\sum_{i=1}^{n} x_i [@trong-cong-thuc]
$$

```python
# không phải tiêu đề
print("[@x] [CẦN BỔ SUNG: không phải chỗ trống]")

## cũng không phải tiêu đề
```

~~~
```
# vẫn là mã
~~~

# Cài đặt
##
Table: Một dòng chú thích không có bảng theo sau

Dữ liệu được lưu như sau:
Bảng: Các bảng dữ liệu {#bang-du-lieu}
| Bảng | Khóa |
|:--|--:|
| ghi_chu | id |
dòng không có dấu gạch đứng vẫn thuộc bảng

| Cột | Kiểu |
|---|---|
| id | số nguyên |

Dòng có ảnh ![ảnh trong dòng](/doc/00000000-0000-0000-0000-000000000006) vẫn là đoạn văn.

	![Ảnh chụp màn hình {#man-hinh}](erd.png)   

a | b
---
không phải bảng vì dòng gạch không có dấu gạch đứng

# Kết luận{-}

Xem [#bang-du-lieu] và [#man-hinh].

```
khối mã chưa đóng
# không phải tiêu đề


