# Bài giảng: Chuẩn hóa cơ sở dữ liệu quan hệ

> TÀI LIỆU MẪU. Bài giảng này được soạn để minh họa cách trợ lý trả lời và ra câu hỏi từ một tài liệu học tập. Tên sinh viên và số liệu trong ví dụ đều là giả định.

## 1. Vì sao phải chuẩn hóa

### 1.1. Một bảng chứa quá nhiều chuyện

Một khoa lưu kết quả học tập trong một bảng duy nhất tên là DANGKY. Mỗi dòng ghi một sinh viên, khoa của sinh viên đó, một học phần và điểm của học phần.

| MaSV | TenSV | MaKhoa | TenKhoa | MaHP | TenHP | SoTC | Diem |
|---|---|---|---|---|---|---|---|
| SV01 | An | CN | Công nghệ | H1 | Cơ sở dữ liệu | 3 | 8,5 |
| SV01 | An | CN | Công nghệ | H2 | Mạng máy tính | 3 | 7,0 |
| SV02 | Bình | KT | Kinh tế | H1 | Cơ sở dữ liệu | 3 | 6,5 |
| SV03 | Chi | CN | Công nghệ | H1 | Cơ sở dữ liệu | 3 | 9,0 |
| SV03 | Chi | CN | Công nghệ | H3 | Toán rời rạc | 4 | 7,5 |

Bảng chỉ có năm dòng nhưng tên khoa Công nghệ đã được ghi bốn lần và tên học phần Cơ sở dữ liệu được ghi ba lần. Việc cùng một sự thật bị ghi ở nhiều nơi gọi là dư thừa dữ liệu.

### 1.2. Ba loại bất thường

Dư thừa không chỉ tốn chỗ lưu trữ. Nó gây ra ba loại bất thường khi dữ liệu thay đổi:

- Bất thường khi sửa: đổi tên khoa Công nghệ phải sửa bốn dòng; sót một dòng thì dữ liệu mâu thuẫn.
- Bất thường khi thêm: không thể ghi một học phần mới vào bảng nếu chưa có sinh viên nào đăng ký học phần đó.
- Bất thường khi xóa: xóa dòng duy nhất của học phần Toán rời rạc thì mất luôn thông tin học phần này có 4 tín chỉ.

Chuẩn hóa là quá trình tách một lược đồ quan hệ thành các lược đồ nhỏ hơn để giảm dư thừa và tránh các bất thường, mà không làm mất thông tin. Công cụ để biết nên tách ở đâu là phụ thuộc hàm.

## 2. Phụ thuộc hàm

### 2.1. Định nghĩa

Cho lược đồ quan hệ R và hai tập thuộc tính X, Y của R. Phụ thuộc hàm X → Y nghĩa là: hai bộ bất kỳ có cùng giá trị trên X thì cũng có cùng giá trị trên Y. Khi đó ta nói X xác định Y, hoặc Y phụ thuộc hàm vào X; X được gọi là vế trái, Y là vế phải.

Phụ thuộc hàm là quy tắc của nghiệp vụ, đúng với mọi dữ liệu có thể có của quan hệ. Nhìn vào một bảng cụ thể, ta chỉ có thể bác bỏ một phụ thuộc hàm chứ không thể chứng minh nó. Trong bảng DANGKY, hai dòng cùng MaKhoa là CN luôn cùng TenKhoa, điều này phù hợp với MaKhoa → TenKhoa. Ngược lại, SV01 có hai điểm khác nhau là 8,5 và 7,0, nên MaSV → Diem chắc chắn sai.

Phụ thuộc hàm X → Y gọi là tầm thường khi Y là tập con của X. Ví dụ {MaSV, MaHP} → MaSV luôn đúng và không cho biết thêm điều gì.

### 2.2. Các phụ thuộc hàm của ví dụ

Từ quy tắc nghiệp vụ, lược đồ DANGKY có bốn phụ thuộc hàm, đặt tên là tập F:

- MaSV → TenSV, MaKhoa: mỗi sinh viên có một tên và thuộc đúng một khoa.
- MaKhoa → TenKhoa: mỗi khoa có một tên.
- MaHP → TenHP, SoTC: mỗi học phần có một tên và một số tín chỉ.
- MaSV, MaHP → Diem: mỗi sinh viên có một điểm cho mỗi học phần.

### 2.3. Hệ tiên đề Armstrong

Từ một tập phụ thuộc hàm cho trước, ta suy ra được các phụ thuộc hàm khác nhờ ba luật cơ bản:

- Luật phản xạ: nếu Y là tập con của X thì X → Y.
- Luật tăng trưởng: nếu X → Y thì XZ → YZ với mọi tập thuộc tính Z.
- Luật bắc cầu: nếu X → Y và Y → Z thì X → Z.

Áp dụng luật bắc cầu cho MaSV → MaKhoa và MaKhoa → TenKhoa, ta được MaSV → TenKhoa. Chú ý rằng từ XZ → Y không suy ra được X → Y: MaSV, MaHP cùng xác định Diem, nhưng riêng MaSV thì không.

## 3. Bao đóng và khóa

### 3.1. Bao đóng của tập thuộc tính

Bao đóng của tập thuộc tính X đối với tập phụ thuộc hàm F, ký hiệu X+, là tập tất cả các thuộc tính được X xác định. Cách tính gồm ba bước:

1. Khởi tạo kết quả bằng chính X.
2. Với mỗi phụ thuộc hàm có vế trái nằm trọn trong kết quả hiện có, thêm vế phải của nó vào kết quả.
3. Lặp lại bước 2 cho đến khi kết quả không tăng thêm.

Ví dụ, tính bao đóng của {MaSV}. Ban đầu kết quả là {MaSV}. Dùng MaSV → TenSV, MaKhoa ta thêm TenSV và MaKhoa. Dùng MaKhoa → TenKhoa ta thêm TenKhoa. Không còn phụ thuộc hàm nào dùng được, nên {MaSV}+ = {MaSV, TenSV, MaKhoa, TenKhoa}. Bao đóng này thiếu MaHP, TenHP, SoTC và Diem.

Bao đóng trả lời ngay câu hỏi một phụ thuộc hàm có được suy ra từ F hay không: X → Y suy ra được từ F khi và chỉ khi Y nằm trong X+.

### 3.2. Siêu khóa, khóa và thuộc tính khóa

Tập thuộc tính X là siêu khóa của R khi X+ chứa mọi thuộc tính của R. Khóa là siêu khóa tối tiểu: bỏ đi bất kỳ thuộc tính nào thì nó không còn là siêu khóa. Một lược đồ có thể có nhiều khóa; người thiết kế chọn một khóa làm khóa chính. Thuộc tính khóa là thuộc tính nằm trong ít nhất một khóa; các thuộc tính còn lại là thuộc tính không khóa.

Khi tìm khóa, có một mẹo nhỏ: thuộc tính không xuất hiện ở vế phải của phụ thuộc hàm nào thì phải nằm trong mọi khóa. Với DANGKY, hai thuộc tính MaSV và MaHP không xuất hiện ở vế phải nào. Tính {MaSV, MaHP}+ ta được đủ tám thuộc tính. Vậy {MaSV, MaHP} là khóa, và là khóa duy nhất của DANGKY.

## 4. Các dạng chuẩn

### 4.1. Dạng chuẩn 1 (1NF)

Một quan hệ ở dạng chuẩn 1 khi mọi thuộc tính chỉ chứa giá trị nguyên tố, tức mỗi ô chỉ có một giá trị không chia nhỏ hơn trong ngữ cảnh sử dụng. Nếu cột MaHP của một dòng chứa chuỗi "H1, H2" thì quan hệ chưa đạt 1NF, vì một ô đang chứa hai mã học phần. Cách sửa là tách mỗi học phần thành một dòng riêng, đúng như bảng DANGKY ở mục 1.1.

### 4.2. Dạng chuẩn 2 (2NF)

Phụ thuộc hàm X → A là phụ thuộc đầy đủ khi không thể bỏ bớt thuộc tính nào khỏi X mà vẫn xác định được A. Nếu bỏ bớt được, A phụ thuộc một phần vào X.

Một quan hệ ở dạng chuẩn 2 khi nó ở 1NF và mọi thuộc tính không khóa đều phụ thuộc đầy đủ vào mọi khóa. Hệ quả: quan hệ ở 1NF mà mọi khóa chỉ có một thuộc tính thì đương nhiên ở 2NF, vì không thể có phụ thuộc một phần vào khóa.

DANGKY không đạt 2NF. Khóa là {MaSV, MaHP}, nhưng TenSV chỉ phụ thuộc vào MaSV, còn TenHP và SoTC chỉ phụ thuộc vào MaHP. Ta tách các phần phụ thuộc một phần thành quan hệ riêng:

| Quan hệ sau khi tách | Thuộc tính | Khóa |
|---|---|---|
| SV_KHOA | MaSV, TenSV, MaKhoa, TenKhoa | MaSV |
| HOCPHAN | MaHP, TenHP, SoTC | MaHP |
| KETQUA | MaSV, MaHP, Diem | MaSV, MaHP |

Cả ba quan hệ đều đạt 2NF. Tuy vậy, SV_KHOA vẫn lặp tên khoa ở mỗi sinh viên cùng khoa: sinh viên SV01 và SV03 cùng mang giá trị Công nghệ.

### 4.3. Dạng chuẩn 3 (3NF)

Thuộc tính không khóa A phụ thuộc bắc cầu vào khóa K khi có tập thuộc tính Y sao cho K → Y, Y → A, trong khi Y không xác định K và A không nằm trong Y.

Một quan hệ ở dạng chuẩn 3 khi nó ở 2NF và không có thuộc tính không khóa nào phụ thuộc bắc cầu vào khóa. Có một cách kiểm tra tương đương: với mọi phụ thuộc hàm không tầm thường X → A, hoặc X là siêu khóa, hoặc A là thuộc tính khóa.

Trong SV_KHOA, khóa là MaSV, ta có MaSV → MaKhoa và MaKhoa → TenKhoa, nên TenKhoa phụ thuộc bắc cầu vào MaSV. Quan hệ này không đạt 3NF. Tách phụ thuộc gây lỗi ra, ta được hai quan hệ SINHVIEN(MaSV, TenSV, MaKhoa) và KHOA(MaKhoa, TenKhoa). Thuộc tính MaKhoa ở lại SINHVIEN làm khóa ngoại tham chiếu đến KHOA.

Lược đồ cuối cùng gồm bốn quan hệ: SINHVIEN, KHOA, HOCPHAN và KETQUA. Với dữ liệu ở mục 1.1, SINHVIEN có 3 dòng, KHOA có 2 dòng, HOCPHAN có 3 dòng và KETQUA có 5 dòng. Tên khoa Công nghệ giờ chỉ được ghi một lần, nên đổi tên khoa chỉ cần sửa một dòng.

### 4.4. Dạng chuẩn Boyce–Codd (BCNF)

Một quan hệ ở dạng chuẩn Boyce–Codd khi với mọi phụ thuộc hàm không tầm thường X → A, X là siêu khóa. BCNF chặt hơn 3NF vì bỏ đi ngoại lệ "A là thuộc tính khóa". Mọi quan hệ ở BCNF đều ở 3NF, nhưng chiều ngược lại không đúng.

Xét quan hệ HUONGDAN(SinhVien, MonHoc, GiangVien) với hai quy tắc: mỗi sinh viên học một môn với đúng một giảng viên, tức SinhVien, MonHoc → GiangVien; mỗi giảng viên chỉ dạy một môn, tức GiangVien → MonHoc. Quan hệ có hai khóa là {SinhVien, MonHoc} và {SinhVien, GiangVien}, nên cả ba thuộc tính đều là thuộc tính khóa và quan hệ đạt 3NF. Nhưng GiangVien không phải siêu khóa, nên GiangVien → MonHoc vi phạm BCNF. Hậu quả là môn mà một giảng viên dạy bị ghi lặp lại ở mỗi sinh viên của người đó.

## 5. Phân rã bảo toàn thông tin

### 5.1. Điều kiện

Phân rã R thành R1 và R2 là bảo toàn thông tin khi kết nối tự nhiên R1 với R2 luôn cho lại đúng R, không thừa và không thiếu bộ nào. Phân rã sai không làm mất dòng mà sinh ra các dòng giả, khiến ta không còn biết dòng nào là thật.

Với phân rã thành hai quan hệ, có tiêu chuẩn đơn giản: phân rã bảo toàn thông tin khi phần thuộc tính chung của R1 và R2 xác định toàn bộ R1 hoặc toàn bộ R2. Nói cách khác, phần chung phải là siêu khóa của ít nhất một trong hai quan hệ.

### 5.2. Kiểm tra trên ví dụ

Khi tách SV_KHOA thành SINHVIEN và KHOA, thuộc tính chung là MaKhoa. Vì MaKhoa → TenKhoa nên MaKhoa là khóa của KHOA, do đó phân rã bảo toàn thông tin.

Giả sử có người tách SV_KHOA thành A(MaSV, TenSV, TenKhoa) và B(MaKhoa, TenKhoa). Thuộc tính chung là TenKhoa. Quy tắc nghiệp vụ không cấm hai khoa trùng tên, tức không có TenKhoa → MaKhoa, và TenKhoa cũng không xác định MaSV. Phần chung không là siêu khóa của quan hệ nào, nên phân rã này không bảo toàn thông tin.

### 5.3. Bảo toàn phụ thuộc hàm

Một phân rã bảo toàn phụ thuộc hàm khi mọi phụ thuộc hàm của F có thể kiểm tra được từ các phụ thuộc hàm trên từng quan hệ con, không cần kết nối. Luôn có thể phân rã một lược đồ về 3NF sao cho vừa bảo toàn thông tin vừa bảo toàn phụ thuộc hàm.

Với BCNF, ta luôn phân rã được mà bảo toàn thông tin, nhưng có thể mất phụ thuộc hàm. Tách HUONGDAN thành (GiangVien, MonHoc) và (SinhVien, GiangVien) là bảo toàn thông tin, vì phần chung GiangVien xác định MonHoc. Song phụ thuộc hàm SinhVien, MonHoc → GiangVien không còn nằm trong quan hệ nào, nên mỗi lần ghi dữ liệu phải kết nối hai quan hệ để kiểm tra. Khi gặp tình huống này, nhiều người thiết kế chọn dừng ở 3NF.

## 6. Quy trình chuẩn hóa và bài tập có lời giải

### 6.1. Quy trình năm bước

1. Liệt kê thuộc tính và phụ thuộc hàm từ quy tắc nghiệp vụ, không suy ra từ vài dòng dữ liệu.
2. Tính bao đóng để tìm mọi khóa, từ đó phân loại thuộc tính khóa và thuộc tính không khóa.
3. Xác định dạng chuẩn cao nhất hiện tại bằng cách tìm phụ thuộc hàm vi phạm.
4. Tách phụ thuộc hàm vi phạm ra thành quan hệ riêng, giữ lại vế trái ở quan hệ cũ làm khóa ngoại.
5. Kiểm tra phân rã có bảo toàn thông tin và phụ thuộc hàm hay không, rồi lặp lại với từng quan hệ con.

### 6.2. Bài tập 1

Cho R(A, B, C, D) với F = {A → B, B → C, C → D}. Tìm khóa và dạng chuẩn cao nhất.

Lời giải: A không xuất hiện ở vế phải nào nên A nằm trong mọi khóa. {A}+ = {A, B, C, D}, vậy A là khóa duy nhất. Khóa chỉ có một thuộc tính nên R đạt 2NF. Phụ thuộc hàm B → C có B không là siêu khóa và C không là thuộc tính khóa, nên R không đạt 3NF. Dạng chuẩn cao nhất của R là 2NF.

### 6.3. Bài tập 2

Cho S(A, B, C, D) với F = {AB → C, C → D, D → A}. Tìm các khóa và dạng chuẩn cao nhất.

Lời giải: B không xuất hiện ở vế phải nào nên B nằm trong mọi khóa. {B}+ = {B}, nên cần thêm thuộc tính. Tính lần lượt, {A, B}+, {B, C}+ và {B, D}+ đều bằng {A, B, C, D}. Vậy S có ba khóa là AB, BC và BD, và cả bốn thuộc tính đều là thuộc tính khóa. Do đó S đạt 3NF. Phụ thuộc hàm C → D có C không là siêu khóa, nên S không đạt BCNF.

### 6.4. Bài tập 3

Cho T(A, B, C) với F = {A → B}. So sánh hai cách tách: cách thứ nhất thành (A, B) và (A, C); cách thứ hai thành (A, B) và (B, C).

Lời giải: ở cách thứ nhất, phần chung là A và A → B, nên A là khóa của (A, B); phân rã bảo toàn thông tin. Ở cách thứ hai, phần chung là B; B không xác định A và cũng không xác định C, nên phân rã không bảo toàn thông tin.

### 6.5. Tóm tắt

| Dạng chuẩn | Yêu cầu thêm so với mức trước | Loại bỏ |
|---|---|---|
| 1NF | Mỗi ô chứa một giá trị nguyên tố | Nhóm lặp trong một ô |
| 2NF | Thuộc tính không khóa phụ thuộc đầy đủ vào khóa | Phụ thuộc một phần |
| 3NF | Thuộc tính không khóa không phụ thuộc bắc cầu vào khóa | Phụ thuộc bắc cầu |
| BCNF | Vế trái của mọi phụ thuộc hàm không tầm thường là siêu khóa | Vế trái không là siêu khóa |
