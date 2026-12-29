---
report: 1
type: internship
language: vi
school: TRƯỜNG ĐẠI HỌC MINH HỌA
faculty: KHOA CÔNG NGHỆ THÔNG TIN
kind_label: Báo cáo thực tập
title: Xây dựng chức năng đặt lịch và quản lý lịch hẹn cho website phòng khám nha khoa
supervisor: ThS. Lê Thu Hà
students:
  - {name: Trần Minh An, student_id: SV2300417, work: "", share: ""}
place_date: Tháng 9 năm 2026
layout: {font: Times New Roman, size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3.0, right: 2.0, page_number: bottom-center, header: chapter}
front: [acknowledgements, contents, tables, abbreviations]
acknowledgements: "Em xin cảm ơn Công ty TNHH Phần mềm Mây Trắng đã nhận em vào thực tập và giao cho em một phần việc thật của dự án LịchKhám.\n\nEm cảm ơn anh Phạm Quang Huy, trưởng nhóm phát triển web, đã hướng dẫn em cách đọc dự án, cùng em thiết kế bảng lịch hẹn và góp ý thẳng thắn trong suốt tám tuần. Em cảm ơn các anh chị trong nhóm đã duyệt mã và chỉ ra những chỗ em làm chưa tốt.\n\nEm cảm ơn cô Lê Thu Hà đã hướng dẫn em trong kỳ thực tập và khi viết báo cáo này."
abbreviations:
  API: Giao diện lập trình ứng dụng (Application Programming Interface)
  CSDL: Cơ sở dữ liệu
  TNHH: Trách nhiệm hữu hạn
  UTC: Giờ phối hợp quốc tế (Coordinated Universal Time)
references:
  nhatky: {text: "Trần Minh An, “Nhật ký thực tập lập trình web,” ghi chép cá nhân tại Công ty TNHH Phần mềm Mây Trắng, 06/07/2026 – 28/08/2026."}
  nhanxet: {text: "Phạm Quang Huy, “Nhận xét của người hướng dẫn tại công ty,” trong Nhật ký thực tập lập trình web, mục 4, 2026."}
ai_statement: Báo cáo mẫu này do trợ lý AI soạn từ nhật ký thực tập. Sinh viên, người hướng dẫn, trường, công ty và mọi số liệu đều là giả định. Khi viết báo cáo của mình, người viết cần đọc lại từng đoạn, đối chiếu với ghi chép và chịu trách nhiệm về nội dung.
---

# Mở đầu {-}

Báo cáo này trình bày kỳ thực tập lập trình web của em tại Công ty TNHH Phần mềm Mây Trắng. Kỳ thực tập kéo dài 8 tuần, từ 06/07/2026 đến 28/08/2026, mỗi tuần 5 ngày và mỗi ngày 8 giờ [@nhatky].

Em tham gia dự án LịchKhám, một website đặt lịch hẹn cho phòng khám nha khoa. Khi em vào, dự án đã có trang chủ, đăng nhập và danh mục bác sĩ; phần còn thiếu là đặt lịch và quản lý lịch hẹn [@nhatky]. Đây cũng là phần việc chính của em.

Em đặt ra ba mục tiêu: làm quen với quy trình phát triển phần mềm của một nhóm chuyên nghiệp, hoàn thành trọn vẹn một chức năng từ giao diện đến cơ sở dữ liệu, và nhận ra những kiến thức còn thiếu để học thêm [@nhatky].

Báo cáo gồm ba chương. Chương 1 giới thiệu đơn vị thực tập và dự án. Chương 2 mô tả công việc đã làm và cách giải quyết các khó khăn kỹ thuật. Chương 3 tổng hợp kết quả, nhận xét của người hướng dẫn, bài học và đề xuất.

# Đơn vị thực tập và dự án

## Công ty TNHH Phần mềm Mây Trắng

Công ty thành lập năm 2019, chuyên làm phần mềm quản lý và website theo đơn đặt hàng cho phòng khám, trung tâm đào tạo và cửa hàng bán lẻ [@nhatky]. Trong nhóm khách hàng phòng khám có phòng khám nha khoa của dự án mà em tham gia.

Công ty có 35 người, chia thành bốn bộ phận như [#bo-phan]. Bộ phận Phát triển đông nhất với 22 người, chiếm gần hai phần ba nhân sự [@nhatky].

Bảng: Nhân sự của công ty theo bộ phận {#bo-phan}

| Bộ phận | Số người |
|---|---|
| Phát triển | 22 |
| Kiểm thử | 5 |
| Thiết kế | 3 |
| Kinh doanh và vận hành | 5 |
| Tổng | 35 |

## Nhóm phát triển web

Em làm việc trong nhóm web thuộc bộ phận Phát triển. Nhóm có 6 người: một trưởng nhóm, hai lập trình viên giao diện, hai lập trình viên máy chủ và một kiểm thử viên biệt phái từ bộ phận Kiểm thử [@nhatky]. Người hướng dẫn em là anh Phạm Quang Huy, trưởng nhóm.

Nhóm họp nhanh 15 phút lúc 9 giờ mỗi sáng và làm việc theo chu kỳ hai tuần [@nhatky]. Nhờ vậy, mỗi vướng mắc đều có dịp được nêu ra trong vòng một ngày.

Mọi thay đổi mã nguồn đều đi qua cùng một quy trình. Người viết tạo một nhánh riêng, gửi yêu cầu hợp nhất, và phải có ít nhất một người khác duyệt thì thay đổi mới được gộp vào nhánh chính [@nhatky].

## Dự án LịchKhám

LịchKhám phục vụ ba nhóm người dùng. Người bệnh chọn bác sĩ, ngày và khung giờ; lễ tân xác nhận, đổi hoặc hủy lịch; quản lý xem số lịch hẹn theo ngày [@nhatky].

Các công nghệ và công cụ của dự án được tóm tắt trong [#cong-nghe]. Giao diện và máy chủ là hai phần riêng, trao đổi dữ liệu với nhau qua API [@nhatky].

Bảng: Công nghệ và công cụ của dự án LịchKhám {#cong-nghe}

| Phần việc | Công nghệ, công cụ |
|---|---|
| Giao diện | React, TypeScript |
| Máy chủ | Node.js với Express |
| Cơ sở dữ liệu | PostgreSQL |
| Quản lý mã nguồn | Git trên GitLab |
| Thiết kế giao diện | Figma |
| Thử API | Postman |
| Đóng gói và triển khai | Docker |

# Công việc đã thực hiện

## Kế hoạch theo tuần

Công việc đi từ dễ đến khó: hai tuần đầu làm quen và dựng thành phần giao diện, ba tuần giữa xây chức năng, ba tuần cuối kiểm thử, triển khai thử và bàn giao. [#theo-tuan] ghi nội dung chính và số yêu cầu hợp nhất của từng tuần [@nhatky].

Bảng: Công việc và số yêu cầu hợp nhất theo tuần {#theo-tuan}

| Tuần | Thời gian | Nội dung chính | Yêu cầu hợp nhất |
|---|---|---|---|
| 1 | 06/07 – 10/07 | Làm quen dự án | 2 |
| 2 | 13/07 – 17/07 | Thành phần giao diện dùng chung | 4 |
| 3 | 20/07 – 24/07 | Trang đặt lịch | 3 |
| 4 | 27/07 – 31/07 | API lịch hẹn | 3 |
| 5 | 03/08 – 07/08 | Trang quản lý lịch hẹn | 2 |
| 6 | 10/08 – 14/08 | Kiểm thử | 4 |
| 7 | 17/08 – 21/08 | Triển khai thử | 3 |
| 8 | 24/08 – 28/08 | Hoàn thiện và bàn giao | 1 |
| Tổng | | | 22 |

## Làm quen và dựng thành phần giao diện

Trong tuần đầu, em cài môi trường, đọc quy ước viết mã và chạy được dự án trên máy cá nhân từ ngày thứ hai. Hai yêu cầu hợp nhất đầu tiên là sửa nhãn sai trên trang danh mục bác sĩ và bổ sung hướng dẫn cài đặt cho hệ điều hành Windows [@nhatky].

Khó khăn lớn nhất lúc này là chưa quen đọc một dự án có nhiều thư mục. Theo lời khuyên của anh Huy, em bắt đầu từ một màn hình cụ thể rồi lần theo dữ liệu từ nút bấm đến câu truy vấn, thay vì đọc từng tệp theo thứ tự [@nhatky].

Sang tuần thứ hai, em dựng 4 thành phần giao diện dùng chung theo bản thiết kế: nút bấm, ô nhập, hộp chọn và hộp thoại. Mỗi thành phần có đủ trạng thái bình thường, đang tải, lỗi và vô hiệu hóa, và dùng được bằng bàn phím. Hộp thoại mới thay cho 3 hộp thoại viết riêng lẻ trước đó [@nhatky].

Yêu cầu hợp nhất đầu tiên của tuần này nhận 17 góp ý, phần lớn về đặt tên và kiểu dữ liệu. Em tự đối chiếu với danh sách quy ước trước mỗi lần gửi, và yêu cầu cuối tuần chỉ còn 3 góp ý [@nhatky].

## Xây dựng trang đặt lịch

Trang đặt lịch cho phép người bệnh chọn bác sĩ, chọn ngày và chọn khung giờ 30 phút. Do máy chủ chưa có API, em dùng dữ liệu giả theo cấu trúc đã thống nhất với nhóm máy chủ, nên hai bên làm việc song song được [@nhatky].

Lỗi khó nhất của kỳ thực tập xuất hiện ở đây: khung giờ hiển thị lệch 7 giờ so với giờ thực tế. Nguyên nhân là ngày giờ bị đổi sang giờ UTC khi chuyển thành chuỗi, trong khi giao diện coi chuỗi đó là giờ Việt Nam [@nhatky].

Em sửa bằng cách luôn gửi thời điểm kèm múi giờ và chỉ đổi sang giờ địa phương khi hiển thị. Lỗi này tốn gần hai ngày [@nhatky], một phần vì em tự tìm quá lâu trước khi hỏi.

## Viết API và chống đặt trùng lịch

Tuần thứ tư, em viết 4 API lịch hẹn gồm lấy danh sách, tạo mới, đổi giờ và hủy, đồng thời thiết kế bảng lịch hẹn cùng anh Huy. Sau đó giao diện chuyển từ dữ liệu giả sang dữ liệu thật [@nhatky].

Khi thử, em phát hiện hai người cùng đặt một khung giờ thì cả hai đều được báo thành công. Kiểm tra khung giờ trống rồi mới ghi là chưa đủ, vì hai yêu cầu có thể cùng kiểm tra trước khi có yêu cầu nào ghi xong [@nhatky].

Giải pháp là thêm ràng buộc duy nhất trên cặp bác sĩ và giờ bắt đầu trong CSDL. Người đến sau nhận thông báo khung giờ vừa có người đặt và được gợi ý khung giờ khác [@nhatky]. Với cách này, hai yêu cầu đến gần như cùng lúc vẫn chỉ có một yêu cầu ghi được.

## Trang quản lý lịch hẹn và tối ưu tốc độ

Trang danh sách lịch hẹn giúp lễ tân lọc theo bác sĩ, theo ngày và theo trạng thái. Với bộ dữ liệu thử gồm 12.000 lịch hẹn, bản đầu tiên mất 2,4 giây để tải danh sách [@nhatky].

Ban đầu em định tối ưu phần giao diện, nhưng đo thời gian cho thấy phần lớn thời gian nằm ở câu truy vấn. Em phân trang 50 dòng mỗi trang và thêm chỉ mục trên cột ngày hẹn; thời gian tải giảm còn 0,6 giây [@nhatky], tức nhanh gấp bốn lần.

## Kiểm thử, triển khai thử và bàn giao

Em viết 28 ca kiểm thử tự động cho phần đặt lịch, gồm 18 ca cho giao diện và 10 ca cho máy chủ. Các ca này phát hiện 3 lỗi, trong đó có lỗi cho phép đặt lịch vào ngày đã qua; cả 3 lỗi được sửa trong tuần [@nhatky].

Vài ca kiểm thử lúc đạt lúc không vì phụ thuộc vào giờ hiện tại của máy. Em sửa bằng cách truyền thời điểm giả định vào hàm cần kiểm tra [@nhatky].

Ở tuần thứ bảy, em viết cấu hình Docker cho máy chủ thử nghiệm và tham gia buổi dùng thử với 5 lễ tân. Buổi này thu được 11 góp ý; nhóm xử lý 8 góp ý trong tuần và chuyển 3 góp ý sang giai đoạn sau [@nhatky].

Góp ý đáng nhớ nhất là nút Hủy lịch quá gần nút Xác nhận nên dễ bấm nhầm. Tuần cuối, em tách hai nút, thêm bước hỏi lại trước khi hủy, viết tài liệu mô tả API và trình bày phần việc trước nhóm trong 20 phút [@nhatky].

# Kết quả, bài học và đề xuất

## Kết quả đạt được

Sau 8 tuần, em hoàn thành 22 yêu cầu hợp nhất trong 320 giờ làm việc. Phần đặt lịch và quản lý lịch hẹn chạy trên máy chủ thử nghiệm và được bàn giao cho hai lập trình viên của nhóm [@nhatky].

[#chi-so] so sánh ba chỉ số đo được trước và sau khi cải thiện [@nhatky].

Bảng: Ba chỉ số trước và sau khi cải thiện {#chi-so}

| Chỉ số | Trước | Sau |
|---|---|---|
| Thời gian tải danh sách 12.000 lịch hẹn | 2,4 giây | 0,6 giây |
| Tỷ lệ mã được kiểm thử của phần đặt lịch | 41% | 76% |
| Thời gian chạy quy trình tích hợp | 9 phút | 5 phút |

Ba góp ý của người dùng chưa làm trong kỳ thực tập là nhắc lịch qua tin nhắn, in danh sách trong ngày và đặt lịch cho người thân [@nhatky].

## Nhận xét của người hướng dẫn tại công ty

Anh Phạm Quang Huy ghi nhận em đi làm đúng giờ, hỏi khi cần, ghi chép cẩn thận, và từ tuần thứ tư đã tự nhận việc, tự theo việc đến khi xong [@nhanxet]. Điểm từng tiêu chí ở [#danh-gia]; điểm trung bình là 4,4 trên 5 và kết quả thực tập được xếp mức tốt [@nhanxet].

Bảng: Đánh giá của người hướng dẫn tại công ty {#danh-gia}

| Tiêu chí | Điểm (thang 5) |
|---|---|
| Kỷ luật và thái độ | 5 |
| Kiến thức chuyên môn | 4 |
| Làm việc nhóm | 4 |
| Giao tiếp | 4 |
| Chủ động | 5 |

Hai điểm cần cải thiện là ước lượng thời gian và trao đổi sớm hơn khi bị vướng, thay vì tự tìm quá lâu [@nhanxet]. Em đồng ý với cả hai: lỗi múi giờ ở tuần thứ ba là ví dụ rõ nhất.

## Bài học rút ra

Kỳ thực tập để lại cho em bốn bài học [@nhatky]:

- Đo trước khi tối ưu. Nếu không đo ở tuần thứ năm, em đã sửa sai chỗ.
- Ràng buộc quan trọng phải nằm trong CSDL, không chỉ trong mã chương trình.
- Người dùng thật nhìn thấy những lỗi mà người viết không thấy.
- Hỏi sớm rẻ hơn tự tìm lâu. Lỗi múi giờ đã có người trong nhóm từng gặp.

Kiến thức em dùng nhiều nhất là các môn Cơ sở dữ liệu, Lập trình web và Công nghệ phần mềm. Phần còn yếu là ước lượng thời gian: em thường đoán ngắn hơn thực tế [@nhatky].

## Đề xuất

Với công ty, em đề xuất một bản hướng dẫn đọc dự án cho người mới, đi theo một màn hình cụ thể từ giao diện đến CSDL [@nhatky]. Chính cách đọc này đã giúp em vượt qua khó khăn của tuần đầu.

Với khoa, em đề xuất thêm bài thực hành về múi giờ và về nhiều người dùng cùng ghi dữ liệu, vì hai tình huống này đều gặp trong dự án thật [@nhatky].

# Kết luận {-}

Trong 8 tuần tại Công ty TNHH Phần mềm Mây Trắng, em đã xây dựng và bàn giao chức năng đặt lịch và quản lý lịch hẹn của dự án LịchKhám, từ thành phần giao diện, API, ràng buộc dữ liệu đến kiểm thử và triển khai thử [@nhatky]. Cả ba mục tiêu nêu ở phần mở đầu đều đạt, dù phần múi giờ và phần nhiều người cùng ghi dữ liệu còn phải học thêm [@nhatky].

Chức năng còn ba góp ý của người dùng chưa thực hiện và mới chạy trên máy chủ thử nghiệm, chưa đưa vào sử dụng chính thức. Về phía mình, em cần luyện cách ước lượng thời gian và thói quen trao đổi sớm. Đây là hai việc em sẽ chú ý trước tiên trong những dự án sau.
