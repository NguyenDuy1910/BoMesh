# Nhật ký thực tập lập trình web

> TÀI LIỆU MẪU. Nhật ký này được soạn để minh họa cách trợ lý viết báo cáo từ ghi chép của sinh viên. Sinh viên, người hướng dẫn, trường, công ty và mọi số liệu đều là giả định.

## 1. Thông tin chung

| Mục | Nội dung |
|---|---|
| Sinh viên | Trần Minh An, mã số SV2300417, lớp KTPM-K23A |
| Trường | Trường Đại học Minh Họa, Khoa Công nghệ thông tin |
| Giảng viên hướng dẫn | ThS. Lê Thu Hà |
| Đơn vị thực tập | Công ty TNHH Phần mềm Mây Trắng (công ty giả định) |
| Người hướng dẫn tại công ty | Anh Phạm Quang Huy, trưởng nhóm phát triển web |
| Vị trí | Thực tập sinh lập trình web |
| Thời gian | Từ 06/07/2026 đến 28/08/2026, 8 tuần, 5 ngày mỗi tuần, 8 giờ mỗi ngày |

### 1.1. Đơn vị thực tập

Công ty TNHH Phần mềm Mây Trắng thành lập năm 2019, chuyên làm phần mềm quản lý và website theo đơn đặt hàng cho phòng khám, trung tâm đào tạo và cửa hàng bán lẻ. Công ty có 35 người, chia thành bốn bộ phận: Phát triển 22 người, Kiểm thử 5 người, Thiết kế 3 người, Kinh doanh và vận hành 5 người.

Nhóm web nơi tôi thực tập thuộc bộ phận Phát triển, có 6 người: một trưởng nhóm, hai lập trình viên giao diện, hai lập trình viên máy chủ và một kiểm thử viên biệt phái từ bộ phận Kiểm thử. Nhóm họp nhanh 15 phút lúc 9 giờ mỗi sáng và làm việc theo chu kỳ hai tuần.

### 1.2. Dự án tham gia

Tôi tham gia dự án LịchKhám, một website đặt lịch hẹn cho phòng khám nha khoa. Người bệnh chọn bác sĩ, ngày và khung giờ; lễ tân xác nhận, đổi hoặc hủy lịch; quản lý xem số lịch hẹn theo ngày. Trước khi tôi vào, dự án đã có trang chủ, đăng nhập và danh mục bác sĩ. Phần còn thiếu là đặt lịch và quản lý lịch hẹn.

Công nghệ của dự án gồm React và TypeScript cho giao diện, Node.js với Express cho máy chủ, PostgreSQL cho cơ sở dữ liệu. Mã nguồn được quản lý bằng Git trên GitLab, thiết kế giao diện nằm trên Figma, API được thử bằng Postman và ứng dụng được đóng gói bằng Docker.

### 1.3. Mục tiêu của tôi

Trước ngày đầu tiên, tôi đặt ba mục tiêu: làm quen với quy trình phát triển phần mềm của một nhóm chuyên nghiệp; hoàn thành trọn vẹn một chức năng từ giao diện đến cơ sở dữ liệu; nhận ra những kiến thức còn thiếu để học thêm.

## 2. Nhật ký theo tuần

### Tuần 1 (06/07 – 10/07): Làm quen

Việc đã làm: nhận máy, cài môi trường, đọc tài liệu quy ước viết mã và quy trình làm việc với Git của nhóm. Mỗi thay đổi được viết trên một nhánh riêng, gửi yêu cầu hợp nhất (merge request) và phải có ít nhất một người khác duyệt mới được gộp vào nhánh chính.

Kết quả: chạy được dự án trên máy cá nhân từ ngày thứ hai. Tôi hoàn thành 2 yêu cầu hợp nhất đầu tiên, gồm sửa nhãn sai trên trang danh mục bác sĩ và bổ sung hướng dẫn cài đặt cho hệ điều hành Windows.

Khó khăn: chưa quen đọc một dự án có nhiều thư mục. Anh Huy khuyên bắt đầu từ một màn hình cụ thể, lần theo dữ liệu từ nút bấm đến câu truy vấn thay vì đọc từng tệp theo thứ tự.

### Tuần 2 (13/07 – 17/07): Thành phần giao diện dùng chung

Việc đã làm: dựng 4 thành phần giao diện dùng chung theo bản thiết kế Figma là nút bấm, ô nhập, hộp chọn và hộp thoại. Mỗi thành phần có trạng thái bình thường, đang tải, lỗi và vô hiệu hóa, dùng được bằng bàn phím.

Kết quả: 4 yêu cầu hợp nhất được duyệt. Hộp thoại mới thay cho 3 hộp thoại viết riêng lẻ trước đó.

Khó khăn: yêu cầu hợp nhất đầu tiên của tuần nhận 17 góp ý, phần lớn về đặt tên và kiểu dữ liệu. Sau đó tôi tự đối chiếu với danh sách quy ước trước khi gửi, và yêu cầu cuối tuần chỉ còn 3 góp ý.

### Tuần 3 (20/07 – 24/07): Trang đặt lịch

Việc đã làm: làm trang đặt lịch gồm chọn bác sĩ, chọn ngày và chọn khung giờ 30 phút. Do máy chủ chưa có API, tôi dùng dữ liệu giả theo cấu trúc đã thống nhất với nhóm máy chủ.

Kết quả: 3 yêu cầu hợp nhất. Trang đặt lịch hiển thị đúng trên điện thoại và máy tính.

Khó khăn: khung giờ hiển thị lệch 7 giờ so với giờ thực tế. Nguyên nhân là ngày giờ bị đổi sang giờ quốc tế UTC khi chuyển thành chuỗi, trong khi giao diện coi chuỗi đó là giờ Việt Nam. Tôi sửa bằng cách luôn gửi thời điểm kèm múi giờ và chỉ đổi sang giờ địa phương khi hiển thị. Lỗi này tốn của tôi gần hai ngày.

### Tuần 4 (27/07 – 31/07): API lịch hẹn

Việc đã làm: viết 4 API lịch hẹn gồm lấy danh sách, tạo mới, đổi giờ và hủy; thiết kế bảng lịch hẹn cùng anh Huy.

Kết quả: 3 yêu cầu hợp nhất. Giao diện đặt lịch chuyển từ dữ liệu giả sang dữ liệu thật.

Khó khăn: khi hai người cùng đặt một khung giờ, cả hai đều được báo thành công. Kiểm tra khung giờ trống rồi mới ghi là chưa đủ, vì hai yêu cầu có thể cùng kiểm tra trước khi có yêu cầu nào ghi xong. Tôi thêm ràng buộc duy nhất trên cặp bác sĩ và giờ bắt đầu trong cơ sở dữ liệu; người đến sau nhận thông báo khung giờ vừa có người đặt và được gợi ý khung giờ khác.

### Tuần 5 (03/08 – 07/08): Trang quản lý lịch hẹn

Việc đã làm: làm trang danh sách lịch hẹn cho lễ tân, có lọc theo bác sĩ, theo ngày và theo trạng thái; tối ưu tốc độ tải trang.

Kết quả: 2 yêu cầu hợp nhất. Với bộ dữ liệu thử gồm 12.000 lịch hẹn, thời gian tải danh sách giảm từ 2,4 giây xuống 0,6 giây nhờ phân trang 50 dòng mỗi trang và thêm chỉ mục trên cột ngày hẹn.

Khó khăn: ban đầu tôi định tối ưu phần giao diện, nhưng đo thời gian cho thấy phần lớn thời gian nằm ở câu truy vấn. Bài học là phải đo trước khi sửa.

### Tuần 6 (10/08 – 14/08): Kiểm thử

Việc đã làm: viết 28 ca kiểm thử tự động cho phần đặt lịch, gồm 18 ca cho giao diện và 10 ca cho máy chủ. Tôi cùng kiểm thử viên lập bảng tình huống trước khi viết mã.

Kết quả: 4 yêu cầu hợp nhất. Tỷ lệ mã được kiểm thử của phần đặt lịch tăng từ 41% lên 76%. Các ca kiểm thử phát hiện 3 lỗi, trong đó có lỗi cho phép đặt lịch vào ngày đã qua. Cả 3 lỗi được sửa trong tuần.

Khó khăn: vài ca kiểm thử lúc đạt lúc không vì phụ thuộc vào giờ hiện tại của máy. Tôi sửa bằng cách truyền thời điểm giả định vào hàm cần kiểm tra.

### Tuần 7 (17/08 – 21/08): Triển khai thử và lấy ý kiến người dùng

Việc đã làm: viết cấu hình Docker cho máy chủ thử nghiệm, chỉnh quy trình tích hợp tự động trên GitLab, tham gia buổi dùng thử với 5 lễ tân của phòng khám.

Kết quả: 3 yêu cầu hợp nhất. Thời gian chạy quy trình tích hợp giảm từ 9 phút xuống 5 phút nhờ lưu lại các gói thư viện giữa các lần chạy. Buổi dùng thử thu được 11 góp ý; nhóm xử lý 8 góp ý trong tuần và chuyển 3 góp ý sang giai đoạn sau.

Khó khăn: lễ tân thấy nút Hủy lịch quá gần nút Xác nhận nên dễ bấm nhầm. Khi tự thử, tôi không nhận ra điều này vì đã quá quen với màn hình.

### Tuần 8 (24/08 – 28/08): Hoàn thiện và bàn giao

Việc đã làm: tách hai nút dễ bấm nhầm và thêm bước hỏi lại trước khi hủy lịch, viết tài liệu mô tả API, trình bày phần việc của mình trước nhóm trong 20 phút.

Kết quả: 1 yêu cầu hợp nhất. Phần đặt lịch và quản lý lịch hẹn chạy trên máy chủ thử nghiệm và được bàn giao cho hai lập trình viên của nhóm. Ba góp ý còn lại của người dùng là nhắc lịch qua tin nhắn, in danh sách trong ngày và đặt lịch cho người thân.

## 3. Tổng hợp kết quả

| Tuần | Nội dung chính | Yêu cầu hợp nhất | Giờ làm việc |
|---|---|---|---|
| 1 | Làm quen dự án | 2 | 40 |
| 2 | Thành phần giao diện dùng chung | 4 | 40 |
| 3 | Trang đặt lịch | 3 | 40 |
| 4 | API lịch hẹn | 3 | 40 |
| 5 | Trang quản lý lịch hẹn | 2 | 40 |
| 6 | Kiểm thử | 4 | 40 |
| 7 | Triển khai thử | 3 | 40 |
| 8 | Hoàn thiện và bàn giao | 1 | 40 |
| Tổng | | 22 | 320 |

Sau 8 tuần, tôi hoàn thành 22 yêu cầu hợp nhất trong 320 giờ làm việc. Kiến thức dùng nhiều nhất là các môn Cơ sở dữ liệu, Lập trình web và Công nghệ phần mềm. Phần tôi thấy mình còn yếu là ước lượng thời gian: tôi thường đoán ngắn hơn thực tế, rõ nhất là ở tuần 3.

## 4. Nhận xét của người hướng dẫn tại công ty

Anh Phạm Quang Huy nhận xét: "An đi làm đúng giờ, hỏi khi cần và ghi chép cẩn thận. Từ tuần thứ tư, An tự nhận việc và tự theo việc đến khi xong. An cần luyện thêm cách ước lượng thời gian và mạnh dạn trao đổi sớm hơn khi bị vướng, thay vì tự tìm quá lâu."

| Tiêu chí | Điểm (thang 5) |
|---|---|
| Kỷ luật và thái độ | 5 |
| Kiến thức chuyên môn | 4 |
| Làm việc nhóm | 4 |
| Giao tiếp | 4 |
| Chủ động | 5 |

Điểm trung bình của năm tiêu chí là 4,4 trên 5. Công ty đánh giá kết quả thực tập ở mức tốt.

## 5. Điều tôi rút ra

- Đo trước khi tối ưu. Nếu không đo ở tuần 5, tôi đã sửa sai chỗ.
- Ràng buộc quan trọng phải nằm trong cơ sở dữ liệu, không chỉ trong mã chương trình.
- Người dùng thật nhìn thấy những lỗi mà người viết không thấy.
- Hỏi sớm rẻ hơn tự tìm lâu. Lỗi múi giờ ở tuần 3 đã có người trong nhóm từng gặp.

Nhìn lại, cả ba mục tiêu đặt ra lúc đầu đều đạt, dù phần múi giờ và phần nhiều người cùng ghi dữ liệu còn phải học thêm.

Đề xuất với công ty: nên có một bản hướng dẫn đọc dự án cho người mới, đi theo một màn hình cụ thể từ giao diện đến cơ sở dữ liệu. Đề xuất với khoa: nên thêm bài thực hành về múi giờ và về nhiều người dùng cùng ghi dữ liệu, vì hai tình huống này đều gặp trong dự án thật.
