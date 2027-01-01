---
report: 1
type: internship
language: vi
school: TRƯỜNG ĐẠI HỌC MINH HỌA
faculty: KHOA CÔNG NGHỆ THÔNG TIN
kind_label: Báo cáo thực tập
title: Lập trình web full stack tại công ty Glostars Oy
supervisor: TS. Trần Minh Bình
students:
  - {name: Nguyễn Văn An, student_id: SV2600001, work: "", share: ""}
place_date: Tháng 12 năm 2026
layout: {font: Times New Roman, size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3.0, right: 2.0, page_number: bottom-center, header: chapter}
front: [acknowledgements, contents, tables, abbreviations]
acknowledgements: "Báo cáo này được viết lại bằng tiếng Việt từ báo cáo thực tập của Md Julhas Hossain, sinh viên University of Liberal Arts Bangladesh. Người viết xin cảm ơn tác giả đã công bố báo cáo theo giấy phép cho phép sử dụng lại.\n\nTrong báo cáo gốc, tác giả cảm ơn giảng viên hướng dẫn Md Anowarul Abedin, giám đốc điều hành Sajib Saha đã theo sát và hướng dẫn suốt kỳ thực tập, các thành viên nhóm Glostars BD, các thầy cô trong khoa và gia đình."
abbreviations:
  API: Giao diện lập trình ứng dụng (Application Programming Interface)
  CEO: Giám đốc điều hành (Chief Executive Officer)
  CORS: Chia sẻ tài nguyên giữa các nguồn gốc khác nhau (Cross-Origin Resource Sharing)
  CSDL: Cơ sở dữ liệu
  CSS: Ngôn ngữ định kiểu trang web (Cascading Style Sheets)
  DOM: Mô hình đối tượng tài liệu (Document Object Model)
  HTML: Ngôn ngữ đánh dấu siêu văn bản (HyperText Markup Language)
  IDE: Môi trường phát triển tích hợp (Integrated Development Environment)
  IIS: Máy chủ web của Microsoft (Internet Information Services)
  MVC: Mô hình Model, View, Controller
  SSD: Ổ cứng thể rắn (Solid State Drive)
references:
  bao-cao-glostars: {text: "Md Julhas Hossain, “Full Stack Development at Glostars Oy,” báo cáo thực tập hè 2017, Department of Computer Science and Engineering, University of Liberal Arts Bangladesh, Dhaka, Bangladesh. Công bố trên Zenodo, 2025, DOI: 10.5281/zenodo.17216064, giấy phép CC BY 4.0."}
ai_statement: Báo cáo mẫu này do trợ lý AI soạn từ tài liệu có thật nêu ở mục tài liệu tham khảo. Trường, người viết và giảng viên trên bìa là tên giữ chỗ; người thực tập và làm các công việc được mô tả là tác giả của tài liệu đó. Khi viết bài của mình, người viết cần tự kiểm tra lại từng thông tin và chịu trách nhiệm về nội dung.
---

# Mở đầu {-}

Glostars là website chia sẻ ảnh dành cho người yêu nhiếp ảnh. Khi kỳ thực tập bắt đầu, website đang có nhiều lỗi: màu sắc không khớp nhau, một số chức năng và phần kiểm tra dữ liệu nhập chưa đúng, giao diện chưa hiển thị tốt trên mọi kích thước màn hình [@bao-cao-glostars]. Sửa các lỗi này và đưa thiết kế mới vào website là công việc chính của kỳ thực tập.

Báo cáo này được viết lại bằng tiếng Việt từ báo cáo thực tập đã công bố của Md Julhas Hossain, sinh viên ngành Khoa học và Kỹ thuật Máy tính của University of Liberal Arts Bangladesh [@bao-cao-glostars]. Trong các chương sau, “thực tập sinh” là chỉ tác giả này. Người đứng tên trên bìa không tham gia kỳ thực tập.

Kỳ thực tập diễn ra trong chương trình thực tập hè 2017 và kéo dài ba tháng. Thực tập sinh làm lập trình viên full stack ASP.NET trong nhóm web của Glostars Oy, với trách nhiệm học, triển khai và phân tích kết quả của công việc phát triển web [@bao-cao-glostars].

Kỳ thực tập có các mục tiêu chính sau [@bao-cao-glostars]:

- làm quen với hoạt động của bộ phận phát triển web, sản phẩm, khách hàng và cách làm việc của công ty;
- tìm hiểu những thách thức của ngành phần mềm và cách Glostars phát triển hệ thống;
- có kinh nghiệm thực tế về phát triển web, quy ước viết mã và làm việc nhóm;
- trình bày trách nhiệm của thực tập sinh và các bài học rút ra.

Phạm vi của báo cáo là phần việc trên website. Ứng dụng Android và iOS chỉ được nhắc đến khi giới thiệu sản phẩm, công nghệ và thiết kế hệ thống.

Báo cáo gồm bốn chương. Chương 1 giới thiệu công ty, sản phẩm và tình trạng website lúc đầu. Chương 2 trình bày công nghệ và thiết kế hệ thống. Chương 3 mô tả bài kiểm tra đầu vào và bốn nhiệm vụ, kèm từng vấn đề và cách giải quyết. Chương 4 tổng hợp kết quả, bài học và khuyến nghị.

# Công ty Glostars Oy và website chia sẻ ảnh

Chương này giới thiệu nơi thực tập: công ty làm gì, người dùng chia sẻ ảnh ra sao, các bộ phận được tổ chức thế nào và website có những vấn đề gì khi thực tập sinh bắt đầu.

## Công ty và sản phẩm

Glostars Oy là công ty phát triển phần mềm của Phần Lan, hoạt động trong lĩnh vực mạng xã hội. Công ty bắt đầu hoạt động từ năm 2016. Người dùng chính là các nhiếp ảnh gia [@bao-cao-glostars].

Công ty chỉ có một sản phẩm là Glostars, một môi trường mạng xã hội tương tự Facebook nhưng dành cho nhiếp ảnh gia. Mục tiêu của công ty là tìm ra những nhiếp ảnh gia giỏi nhất cùng ảnh của họ. Cá nhân, nhóm hoặc tổ chức đều có thể dùng website để đưa ảnh đến người xem trên toàn cầu, hoặc chỉ chia sẻ với bạn bè [@bao-cao-glostars].

Sản phẩm này có hai phiên bản đang được sử dụng. Phiên bản web ở địa chỉ www.glostars.com có ít nhất 4 nghìn người dùng. Ứng dụng Android có tên Glostars beta trên Google Play, cho phép chụp ảnh bằng điện thoại rồi tải lên máy chủ. Ứng dụng iOS còn đang được phát triển [@bao-cao-glostars].

## Cách chia sẻ ảnh và cuộc thi ảnh

Người dùng có thể đăng ảnh theo ba cách, khác nhau ở người được xem và mục đích [@bao-cao-glostars]. [#cach-chia-se] tóm tắt ba cách này.

Bảng: Ba cách chia sẻ ảnh trên Glostars {#cach-chia-se}

| Loại ảnh | Người xem hoặc mục đích |
|---|---|
| Ảnh theo dõi lẫn nhau (Mutual Follower Photo) | Chia sẻ giữa hai người dùng đang theo dõi nhau |
| Ảnh công khai (Public Photo) | Mọi người dùng Glostars đều xem được |
| Ảnh dự thi (Competition Photo) | Người dùng đăng ảnh đẹp nhất của mình để tranh giải |

Cuộc thi ảnh là điểm riêng của Glostars. Nếu Facebook đếm lượt thích thì Glostars đếm số sao mà người dùng bình chọn cho từng ảnh. Ảnh được bình chọn cao nhất được tìm ra mỗi tuần; công ty có giải tuần, giải tháng và một giải lớn vào cuối mỗi kỳ thi dài 4 tháng [@bao-cao-glostars].

Sau mỗi kỳ thi, công ty tổ chức triển lãm những ảnh được bình chọn nhiều nhất. Tính đến lúc báo cáo thực tập được viết, Glostars đã trao giải cho hơn 80 bức ảnh từ nhiều nơi trên thế giới và tổ chức 3 triển lãm ảnh quốc tế tại Phần Lan với hơn 150 ảnh được bình chọn cao [@bao-cao-glostars].

Cách hoạt động này cho thấy phần bình chọn, trang ảnh và trang giải thưởng giữ vai trò quan trọng. Một số lỗi được giao ở Chương 3 nằm đúng ở các trang đó.

## Các bộ phận phát triển

Công ty chia việc phát triển sản phẩm thành ba bộ phận theo nền tảng: web, Android và iOS [@bao-cao-glostars]. [#nhan-su] cho biết số người của từng bộ phận.

Bảng: Nhân sự phát triển theo bộ phận {#nhan-su}

| Bộ phận | Thành phần | Số người |
|---|---|---|
| Web | 2 lập trình viên web, 2 lập trình viên giao diện, 1 thực tập sinh | 5 |
| Android | 3 lập trình viên Android | 3 |
| iOS | 3 lập trình viên iOS | 3 |
| Tổng | | 11 |

Thực tập sinh là người thực tập duy nhất của bộ phận web. CEO Sajib Saha quản lý công việc của các lập trình viên và hướng dẫn thực tập sinh trong suốt kỳ thực tập [@bao-cao-glostars].

## Tình trạng website khi bắt đầu thực tập

Phần lớn công việc trên website có sẵn được giao cho thực tập sinh. Khi tìm hiểu website, thực tập sinh ghi nhận nhiều vấn đề [@bao-cao-glostars]. [#van-de] xếp các vấn đề này thành bốn nhóm.

Bảng: Các vấn đề của website khi bắt đầu thực tập {#van-de}

| Nhóm | Vấn đề |
|---|---|
| Giao diện | Màu sắc không khớp; lỗi trong tệp CSS; thanh điều hướng của thiết kế mới chưa hoạt động đúng; giao diện chưa thích ứng với mọi độ phân giải màn hình |
| Liên kết và nội dung trang | Các trang chưa liên kết đúng với nhau do lỗi chức năng; một số trang chưa phải trang động |
| Nhập liệu, đăng nhập và trò chuyện | Kiểm tra dữ liệu nhập chưa đúng; chức năng đăng nhập chưa được khai báo rõ trong mã nguồn; chưa có ứng dụng trò chuyện, phần trò chuyện chưa được phát triển theo hướng mã hóa đầu cuối |
| Tốc độ | Website phản hồi chậm |

Các vấn đề nằm ở cả giao diện, phần xử lý và tốc độ. Muốn sửa được, thực tập sinh phải hiểu những công nghệ mà website đang dùng. Đây là nội dung của Chương 2.

# Công nghệ và thiết kế hệ thống

Chương này trình bày công nghệ của website, mô hình MVC và thư viện ReactJS, sau đó là thiết kế hệ thống nhiều tầng. Phần cuối chương so sánh thiết kế với các công nghệ đang dùng.

## Công nghệ đang dùng

Website được xây dựng chủ yếu trên nền tảng của Microsoft. JavaScript là ngôn ngữ chính ở phía giao diện, còn C# là ngôn ngữ chính ở phía máy chủ [@bao-cao-glostars]. [#cong-nghe] liệt kê công nghệ theo từng phần việc.

Bảng: Công nghệ và công cụ phát triển website {#cong-nghe}

| Phần việc | Công nghệ, công cụ | Vai trò |
|---|---|---|
| Cấu trúc và hình thức trang | HTML5, CSS | Thiết kế trang |
| Hiệu ứng, thao tác trên trang | JavaScript, jQuery | Xử lý chức năng phía người dùng |
| Khung giao diện | AngularJS 1, Bootstrap 3 | Khung JavaScript; thiết kế thích ứng với màn hình |
| Quản lý trạng thái | ReactJS | Thư viện xây dựng giao diện người dùng |
| Phía máy chủ | ASP.NET MVC 4.5, ASP.NET Web API, C# | Khung web; xây dựng dịch vụ HTTP |
| Trò chuyện | SignalR, ASP.NET MVC | Xây dựng tính năng trò chuyện |
| Truy cập dữ liệu | Entity Framework, LINQ, Code First Migration | Ánh xạ đối tượng với CSDL quan hệ bằng Entity Framework |
| CSDL | Microsoft SQL Server 2014 | Lưu dữ liệu |
| Máy chủ web | IIS | Đưa website lên Internet |
| Công cụ viết mã | Visual Studio 2013, Visual Studio Code | Viết mã phía máy chủ; viết mã giao diện |

Hai công cụ viết mã được dùng cho hai việc khác nhau. Visual Studio dùng để lập trình phía máy chủ. Visual Studio Code dùng cho giao diện vì nhẹ hơn, và có sẵn gỡ lỗi, Git, tô màu cú pháp cùng gợi ý mã [@bao-cao-glostars].

SQL Server được chọn vì website viết bằng C# trên ASP.NET MVC. Dữ liệu người dùng, ảnh và tin nhắn đều nằm trong CSDL này [@bao-cao-glostars].

IIS là máy chủ web của Microsoft, hỗ trợ các giao thức như HTTP, HTTP/2 và HTTPS. Trong hệ thống của Glostars, IIS mở cổng HTTP để website kết nối được với Internet. Cả máy chủ, CSDL và không gian lưu trữ đều do Microsoft cung cấp [@bao-cao-glostars], nên hệ thống phụ thuộc nhiều vào một nhà cung cấp. Chương 4 sẽ trở lại điểm này.

## Mô hình MVC

MVC là mẫu thiết kế chia ứng dụng thành ba phần. Khi tạo dự án ASP.NET MVC trong Visual Studio, ba phần này tương ứng với ba thư mục Model, View và Controller [@bao-cao-glostars]. Nhiệm vụ của mỗi phần như sau:

- Model chứa các lớp mô tả những trường dữ liệu cần lưu vào CSDL.
- View là phần hiển thị, chẳng hạn trang chủ giới thiệu (landing page) mà người dùng nhìn thấy.
- Controller điều khiển Model và View, nối hai phần này với nhau và với CSDL.

Trong dự án ASP.NET, một trang HTML phải được chuyển thành tệp `.cshtml` để làm View [@bao-cao-glostars]. Vì vậy, nhận một thiết kế HTML mới chỉ là bước đầu. Thiết kế đó còn phải được chuyển đổi và nối với phần xử lý phía máy chủ.

## Thư viện ReactJS

ReactJS là thư viện JavaScript để xây dựng giao diện người dùng. Thư viện này cho phép tạo ứng dụng web lớn có dữ liệu thay đổi theo thời gian mà không phải tải lại trang [@bao-cao-glostars]. Thực tập sinh dùng ReactJS để làm phần giao diện nhanh hơn.

Ba đặc điểm chính của ReactJS là [@bao-cao-glostars]:

- Dữ liệu một chiều: thuộc tính được truyền xuống thành phần con. Thành phần con không sửa trực tiếp các thuộc tính này mà gọi hàm được truyền kèm để thay đổi dữ liệu ở một nơi duy nhất.
- DOM ảo: React giữ một bản cấu trúc trang trong bộ nhớ, tính phần khác biệt rồi chỉ cập nhật phần thật sự thay đổi trên trình duyệt.
- JSX: phần mở rộng cú pháp của JavaScript, cho phép viết thành phần giao diện bằng các thẻ giống HTML.

## Thiết kế hệ thống nhiều tầng

Ngoài các công nghệ đang dùng, báo cáo thực tập trình bày một thiết kế hệ thống được đề xuất. Đây là kiến trúc khách-chủ nhiều tầng, phục vụ trình duyệt web, thiết bị Android và thiết bị iOS qua một API chung ở phía máy chủ [@bao-cao-glostars]. Mỗi tầng giữ một trách nhiệm riêng, như [#cac-tang].

Bảng: Các tầng của thiết kế hệ thống đề xuất {#cac-tang}

| Tầng | Thành phần | Trách nhiệm chính |
|---|---|---|
| Ứng dụng khách | Web, Android, iOS | Giao tiếp trực tiếp với người dùng |
| Cổng API | Một điểm vào duy nhất | Xác thực, giới hạn tần suất, CORS, định tuyến yêu cầu, kết thúc SSL |
| Cân bằng tải | Bộ cân bằng tải | Chia yêu cầu cho nhiều bản chạy của dịch vụ, theo dõi tình trạng dịch vụ |
| Vi dịch vụ | Xác thực, nghiệp vụ, tệp, thông báo, phân tích | Xử lý từng mảng chức năng |
| Lưu trữ và dịch vụ ngoài | CSDL quan hệ, Redis, lưu trữ đám mây, dịch vụ bên ngoài | Lưu dữ liệu và bổ sung chức năng |

Mục tiêu của thiết kế là hệ thống dễ mở rộng, dễ bảo trì, không phụ thuộc vào một nền tảng và cho trải nghiệm thống nhất trên mọi thiết bị [@bao-cao-glostars].

### Tầng ứng dụng khách

Ứng dụng web thường được xây dựng bằng khung JavaScript hiện đại như React, Angular hoặc Vue.js. Ứng dụng Android viết bằng Kotlin hoặc Java, ứng dụng iOS viết bằng Swift [@bao-cao-glostars].

Cả ba ứng dụng trao đổi dữ liệu với máy chủ qua HTTPS/REST API. Chúng lưu đệm dữ liệu tại máy người dùng và hỗ trợ làm việc ngoại tuyến ở những chỗ phù hợp. Ứng dụng di động còn nhận thông báo đẩy của từng nền tảng [@bao-cao-glostars].

### Tầng cổng API và cân bằng tải

Mọi yêu cầu từ ứng dụng khách đều đi qua cổng API. Nhờ xử lý xác thực, giới hạn tần suất và định tuyến ở một nơi, ứng dụng khách đơn giản hơn và quy tắc bảo mật được áp dụng thống nhất [@bao-cao-glostars].

Sau cổng API, bộ cân bằng tải chia yêu cầu cho nhiều bản chạy của các dịch vụ để không bản nào bị quá tải. Bộ này liên tục theo dõi tình trạng dịch vụ, chuyển yêu cầu khỏi bản bị lỗi và cho phép mở rộng theo chiều ngang khi nhu cầu tăng cao [@bao-cao-glostars].

### Tầng vi dịch vụ

Phần nghiệp vụ được chia thành năm dịch vụ [@bao-cao-glostars]. [#dich-vu] nêu việc của từng dịch vụ.

Bảng: Năm vi dịch vụ trong thiết kế đề xuất {#dich-vu}

| Dịch vụ | Công việc |
|---|---|
| Xác thực | Đăng ký, đăng nhập, quản lý phiên và chính sách bảo mật bằng JWT và OAuth2 |
| Nghiệp vụ | Chức năng cốt lõi, quy tắc nghiệp vụ, kiểm tra dữ liệu, điều phối quy trình |
| Tệp | Tải lên, tải xuống, quản lý lưu trữ, kết nối với mạng phân phối nội dung |
| Thông báo | Gửi thông báo đẩy, thư điện tử và tin nhắn SMS |
| Phân tích | Thu thập và xử lý dữ liệu hành vi người dùng và chỉ số hiệu năng |

Với một website chia sẻ ảnh, dịch vụ tệp đáng chú ý nhất, vì tải ảnh lên là thao tác chính của người dùng. Tách riêng dịch vụ này giúp phần xử lý ảnh không nằm chung với phần nghiệp vụ.

### Tầng lưu trữ và dịch vụ bên ngoài

Mỗi loại dữ liệu có nơi lưu riêng. Dữ liệu có cấu trúc như thông tin người dùng và giao dịch nằm trong CSDL quan hệ, thường là PostgreSQL hoặc MySQL. Redis giữ trong bộ nhớ dữ liệu phiên và những thông tin hay được truy cập. Tệp lớn nằm trên dịch vụ lưu trữ đám mây như AWS S3 [@bao-cao-glostars].

Hệ thống còn kết nối với dịch vụ bên ngoài cho thông báo đẩy (Firebase Cloud Messaging, Apple Push Notification Service), thanh toán (Stripe, PayPal), thư điện tử (SendGrid, Amazon SES) và phân tích (Google Analytics). Cách này bổ sung chức năng mà không phải tự xây lại những phần phức tạp [@bao-cao-glostars].

## So sánh thiết kế đề xuất với công nghệ đang dùng

Thiết kế ở mục 2.4 là thiết kế được đề xuất và khác với công nghệ website đang dùng ở nhiều điểm. [#so-sanh] đặt hai bên cạnh nhau, theo các công nghệ được nêu trong báo cáo thực tập [@bao-cao-glostars].

Bảng: Công nghệ đang dùng và thiết kế đề xuất {#so-sanh}

| Thành phần | Đang dùng | Thiết kế đề xuất |
|---|---|---|
| Giao diện web | AngularJS 1, ReactJS, Bootstrap 3, jQuery | Khung hiện đại như React, Angular hoặc Vue.js |
| Ứng dụng Android | Java, React Native, XML | Kotlin hoặc Java |
| Ứng dụng iOS | Swift, Objective-C | Swift |
| Phía máy chủ | ASP.NET MVC, ASP.NET Web API | Cổng API, cân bằng tải và các vi dịch vụ |
| CSDL | Microsoft SQL Server 2014 | PostgreSQL hoặc MySQL, kèm Redis |
| Nơi lưu ảnh | Microsoft SQL Server 2014 | Lưu trữ đám mây như AWS S3 |

Khác biệt lớn nhất nằm ở phía máy chủ và nơi lưu dữ liệu. Ảnh hiện được lưu chung trong SQL Server với dữ liệu người dùng và tin nhắn, còn thiết kế đề xuất tách tệp lớn sang nơi lưu trữ riêng [@bao-cao-glostars].

Bốn nhiệm vụ ở Chương 3 đều được thực hiện trên website có sẵn, với ASP.NET MVC và Bootstrap 3, chứ không phải trên kiến trúc đề xuất.

# Các nhiệm vụ đã thực hiện

Chương này mô tả công việc theo thứ tự được giao: bài kiểm tra đầu vào, sau đó là bốn nhiệm vụ trên website. Với mỗi nhiệm vụ, báo cáo nêu yêu cầu, nguyên nhân khi có và cách giải quyết.

## Tổng quan công việc

Công việc bắt đầu bằng phần giao diện và thiết kế lại website, sau đó chuyển dần sang sửa lỗi [@bao-cao-glostars]. [#tong-quan] cho thấy nội dung của bốn nhiệm vụ và số yêu cầu được mô tả trong mỗi nhiệm vụ.

Bảng: Nội dung và số yêu cầu của bốn nhiệm vụ {#tong-quan}

| Nhiệm vụ | Nội dung chính | Số yêu cầu |
|---|---|---|
| Nhiệm vụ 1 | Đưa thiết kế mới vào website có sẵn | 5 |
| Nhiệm vụ 2 | Sửa lỗi sau khi thay giao diện | 6 |
| Nhiệm vụ 3 | Chỉnh thanh điều hướng, trang chủ giới thiệu và khả năng thích ứng | 10 |
| Nhiệm vụ 4 | Sửa trang thông báo, tìm kiếm, ảnh và giải thưởng | 7 |
| Tổng | | 28 |

Ngoài website Glostars, thực tập sinh còn tham gia hai dự án khác là Chat in Room và Pocket Bank với vai trò lập trình viên Android [@bao-cao-glostars]. Các mục sau chỉ trình bày phần việc trên website.

## Bài kiểm tra đầu vào

Trước khi nhận việc, thực tập sinh được phỏng vấn và làm một bài kiểm tra: xây dựng chức năng đăng ký và đăng nhập. Công ty đưa một trang chỉ viết bằng HTML và CSS. Yêu cầu là chuyển trang đó sang thiết kế ASP.NET rồi kết nối với phía máy chủ [@bao-cao-glostars]. Người dùng phải bấm được nút đăng ký, điền biểu mẫu và đăng nhập vào website.

Biểu mẫu đăng ký có tám trường: FirstName, LastName, Email, Password, Gender, Day, Month và Year [@bao-cao-glostars]. Mỗi trường trên biểu mẫu cần một trường tương ứng trong Model. Từ đó, bài làm được chia theo mô hình MVC như [#bai-kiem-tra].

Bảng: Ba thành phần MVC của bài kiểm tra đầu vào {#bai-kiem-tra}

| Thành phần | Tên trong dự án | Việc đảm nhận |
|---|---|---|
| Model | `RegisterViewModel` | Khai báo các trường của biểu mẫu đăng ký |
| View | `landingpage` | Hiển thị trang, được chuyển từ HTML sang `.cshtml` |
| Controller | `AccountController` | Nhận dữ liệu từ biểu mẫu, kiểm tra theo logic đã viết |

Khi người dùng gửi biểu mẫu, dữ liệu được xử lý theo bốn bước [@bao-cao-glostars]:

1. Trang chủ giới thiệu gửi dữ liệu của biểu mẫu đến Controller.
2. Controller đối chiếu dữ liệu với Model.
3. Controller kiểm tra các điều kiện đã đặt ra.
4. Nếu dữ liệu đạt yêu cầu, Controller lưu vào CSDL và việc đăng ký thành công.

Công ty hài lòng với bài làm và đưa bản thỏa thuận để thực tập sinh làm lập trình viên full stack ASP.NET [@bao-cao-glostars]. Quy trình chuyển HTML sang `.cshtml` rồi nối với Controller cũng là nền tảng của nhiệm vụ đầu tiên.

## Nhiệm vụ 1: Đưa thiết kế mới vào website

Công ty đã có thiết kế giao diện mới viết bằng HTML, CSS và JavaScript. Nhiệm vụ là đưa thiết kế đó vào website đang chạy, gồm năm yêu cầu [@bao-cao-glostars]:

- thay toàn bộ trang chủ giới thiệu;
- thay thanh điều hướng của cả website;
- đổi biểu tượng của nút thông báo;
- kết nối thiết kế mới với ASP.NET MVC và phía máy chủ;
- đổi thanh điều hướng của các trang trước khi đăng nhập và sau khi đăng nhập.

Khó khăn lớn nhất là xung đột phiên bản. Mã thiết kế được giao dùng Bootstrap 4, còn website dùng Bootstrap 3. Vì vậy, trang chủ giới thiệu không tương thích với website và thanh điều hướng mới không hoạt động. Mất khoảng một tuần để giải quyết vấn đề này [@bao-cao-glostars].

Thực tập sinh chọn viết lại thiết kế bằng Bootstrap 3 để khớp với website. Sau khi có giao diện, việc tích hợp được làm theo các bước sau [@bao-cao-glostars]:

1. Viết lại trang chủ giới thiệu và hai thanh điều hướng bằng Bootstrap 3.
2. Chuyển thiết kế sang định dạng của ASP.NET, tạo View và tệp `layout.cshtml`.
3. Đọc mã của dự án có sẵn để tìm những dòng viết cho thanh điều hướng cũ.
4. Thay mã của trang chủ giới thiệu và của hai thanh điều hướng trên các trang.

Nhiệm vụ hoàn thành đúng hạn và được bàn giao cho CEO. Sau đó, công ty gửi thêm các lỗi cần sửa. Để tìm lỗi, thực tập sinh dùng công cụ gỡ lỗi của Visual Studio cho mã C# và chức năng Inspect Element của Google Chrome cho giao diện [@bao-cao-glostars].

Cách viết lại thiết kế cho khớp với website có ưu điểm là không đổi phiên bản thư viện của các trang khác. Đổi lại, phần thiết kế đã có phải làm thêm một lần nữa.

## Nhiệm vụ 2: Sửa lỗi sau khi thay giao diện

Khi thiết kế mới đã có trên website, công ty tìm ra một số lỗi và giao lại cho thực tập sinh [@bao-cao-glostars]. [#nhiem-vu-2] trình bày sáu yêu cầu và cách giải quyết.

Bảng: Vấn đề và cách giải quyết trong nhiệm vụ 2 {#nhiem-vu-2}

| STT | Vấn đề hoặc yêu cầu | Cách giải quyết |
|---|---|---|
| 1 | Biểu mẫu đăng ký phải kiểm tra dữ liệu khi người dùng đăng ký | Dùng thuộc tính `required` của HTML cho biểu mẫu trong cửa sổ đăng ký |
| 2 | Thay ảnh nền của trang chủ giới thiệu | Thay ảnh cũ bằng ảnh mới trong mã nguồn |
| 3 | Thay nội dung của trang chủ giới thiệu | Sửa nội dung trong các thẻ HTML theo bản do công ty cung cấp |
| 4 | Đổi thanh điều hướng của các trang About, FAQ, Contact Us và Media | Tạo một trang bố cục chung trong thư mục View, rồi gọi bố cục này từ cả bốn trang |
| 5 | Đổi nút đăng ký từ màu đỏ sang màu xanh lá | Sửa giá trị màu của nút trong tệp CSS |
| 6 | Nút điều khoản sử dụng trong cửa sổ đăng ký không hoạt động | Tìm hiểu cửa sổ bật lên (modal) của Bootstrap 3, rồi liên kết nút với cửa sổ đó |

Với yêu cầu thứ nhất, có thể kiểm tra dữ liệu bằng thuộc tính HTML hoặc ngay trong lớp Model. Thực tập sinh chọn cách dùng thuộc tính HTML [@bao-cao-glostars].

Yêu cầu thứ tư cho thấy lợi ích của bố cục dùng chung. Bốn trang cùng gọi một tệp bố cục nên chỉ cần viết thanh điều hướng một lần. Cách này được dùng lại để sửa nhiều trang trong nhiệm vụ 4.

## Nhiệm vụ 3: Chỉnh thanh điều hướng và khả năng thích ứng

Nhiệm vụ thứ ba có mười yêu cầu, được thực tập sinh đánh giá là khó hơn các lỗi trước [@bao-cao-glostars]. [#nhiem-vu-3] trình bày chín yêu cầu có cách xử lý cụ thể, giữ số thứ tự ban đầu. Yêu cầu số 6 là bỏ một đường kẻ thừa cạnh phần vinh danh người dùng.

Bảng: Vấn đề và cách giải quyết trong nhiệm vụ 3 {#nhiem-vu-3}

| STT | Vấn đề hoặc yêu cầu | Cách giải quyết |
|---|---|---|
| 1 | Thanh điều hướng của trang chủ giới thiệu nằm quá sát bên trái | Giảm lề của thẻ `ul` trong tệp CSS |
| 2 | Sau khi đăng nhập, ô tìm kiếm và nút tải ảnh nằm quá xa về bên phải | Chỉnh lề trong tệp CSS: `margin-right: -22px;` |
| 3 | Khi thu nhỏ màn hình, tên người dùng không nằm cạnh ảnh đại diện | Tên và ảnh vốn ở hai phần riêng; sửa thẻ HTML và chuyển tên về cạnh ảnh |
| 4 | Nút tải ảnh phản hồi chậm | Nút không có lỗi; máy chủ phản hồi chậm ngay sau khi đưa bản mới lên và nhanh trở lại sau một thời gian |
| 5 | Bỏ liên kết ứng dụng iOS khỏi trang chủ giới thiệu | Chuyển dòng HTML chứa biểu tượng và liên kết thành chú thích để không hiển thị |
| 7 | Thanh điều hướng phải luôn nằm ở đầu trang khi cuộn | Thêm `position: fixed` cho thẻ `nav` |
| 8 | Nút nguồn và nút tải ảnh không có hiệu ứng khi rê chuột | Thêm hiệu ứng hover cho nút tải ảnh trong tệp CSS |
| 9 | Trang chủ giới thiệu chưa thích ứng khi thu nhỏ như trang About | Sửa phần lề thừa bên trái trong mã thích ứng của tệp CSS Bootstrap |
| 10 | Nút trên thanh điều hướng của trang About không phản hồi khi bấm | Thư viện jQuery chưa được đưa vào dự án; dùng hàm `click` của thư viện này để mở các lựa chọn đăng nhập |

Yêu cầu số 9 cần tìm nguyên nhân kỹ hơn cả. Công cụ gỡ lỗi chỉ ra vấn đề nằm trong tệp CSS mặc định của Bootstrap. Ở phần mã thích ứng, một số đoạn thêm lề và khoảng đệm thừa từ bên trái. Sau khi sửa các đoạn này, trang hiển thị đúng khi thu nhỏ [@bao-cao-glostars].

Yêu cầu số 4 lại cho thấy một tình huống khác: biểu hiện nằm ở nút bấm nhưng nguyên nhân nằm ở máy chủ [@bao-cao-glostars]. Trong trường hợp này, sửa mã của nút sẽ không có tác dụng.

Với yêu cầu số 7, thuộc tính `position` của CSS đủ để giải quyết trên các trang, vì trang nào cũng dùng thẻ `nav` cho thanh điều hướng [@bao-cao-glostars].

## Nhiệm vụ 4: Sửa trang thông báo, tìm kiếm và ảnh

Nhiệm vụ cuối có bảy yêu cầu, liên quan đến hộp thông báo, kết quả tìm kiếm, thanh điều hướng của các trang còn lại và màu của sao bình chọn [@bao-cao-glostars]. Bốn yêu cầu từ 3 đến 6 được xử lý chung nên nằm cùng một dòng trong [#nhiem-vu-4].

Bảng: Vấn đề và cách giải quyết trong nhiệm vụ 4 {#nhiem-vu-4}

| STT | Vấn đề hoặc yêu cầu | Cách giải quyết |
|---|---|---|
| 1 | Khi bấm nút thông báo, phần thời gian bị rơi ra ngoài hộp | Chỉnh thẻ `span` chứa thời gian để nội dung không bị ngắt riêng |
| 2 | Mục “see all people” trong kết quả tìm kiếm không hoạt động | Chưa có trang nào phía sau mục này; tạo một View mới và hiển thị người dùng trên đó |
| 3 đến 6 | Thanh điều hướng chưa đổi ở trang `Home/glostarsphoto`, trang `Home/Notifications`, trang mở từ hashtag và trang kết quả tìm kiếm; cần cập nhật hai phần trên trang `Home/Prizes` | Chọn từng trang và thay tệp bố cục cũ bằng tệp bố cục mới |
| 7 | Đổi màu sao bình chọn từ hồng sang tím | Tìm đoạn khai báo màu trong tệp CSS và đổi sang màu tím |

Nguyên nhân chung của nhóm lỗi 3 đến 6 là các trang chưa dùng bố cục có thanh điều hướng mới. Khi tệp bố cục được thay, tất cả các trang này đều có thanh điều hướng mới. Trên trang ảnh Glostars, thanh điều hướng chuyển từ màu hồng sang màu tím và một số chức năng cũng thay đổi [@bao-cao-glostars].

Việc đổi màu sao vì thế phù hợp với màu mới của trang ảnh. Đây là thay đổi nhỏ về mã, nhưng nằm ở chức năng bình chọn, phần riêng của Glostars đã nêu ở mục 1.2.

Kết thúc nhiệm vụ 4, thực tập sinh đã xử lý các yêu cầu được giao và công ty hài lòng với công việc [@bao-cao-glostars]. Chương tiếp theo nhìn lại toàn bộ kết quả.

# Kết quả, bài học và khuyến nghị

Chương này tổng hợp kết quả của kỳ thực tập, phân loại nguyên nhân lỗi, rồi nêu bài học và khuyến nghị.

## Kết quả đạt được

Thực tập sinh đã làm phần giao diện của bốn trang, sửa ít nhất 40 lỗi và đưa công việc lên máy chủ đang chạy của website Glostars [@bao-cao-glostars]. Con số 40 tính cho cả kỳ thực tập, nên lớn hơn 28 yêu cầu được mô tả ở Chương 3.

[#doi-chieu] đối chiếu các vấn đề lúc đầu ở mục 1.4 với phần việc đã được mô tả [@bao-cao-glostars].

Bảng: Đối chiếu vấn đề ban đầu với công việc đã làm {#doi-chieu}

| Vấn đề ban đầu | Công việc liên quan |
|---|---|
| Lỗi CSS, màu sắc không khớp | Chỉnh lề, màu nút, màu sao và hiệu ứng trong nhiệm vụ 2, 3 và 4 |
| Thanh điều hướng mới chưa hoạt động | Viết lại bằng Bootstrap 3 trong nhiệm vụ 1; áp dụng cho các trang còn lại trong nhiệm vụ 2 và 4 |
| Giao diện chưa thích ứng với mọi màn hình | Sửa thanh điều hướng và trang chủ giới thiệu khi thu nhỏ trong nhiệm vụ 3 |
| Kiểm tra dữ liệu nhập chưa đúng | Thêm kiểm tra cho biểu mẫu đăng ký trong nhiệm vụ 2 |
| Chưa có ứng dụng trò chuyện | Dùng ASP.NET MVC và SignalR để tạo tính năng trò chuyện |
| Website phản hồi chậm | Được đưa vào khuyến nghị thay đổi kiến trúc hệ thống |

Kết quả rõ nhất nằm ở giao diện. Tốc độ là vấn đề còn lại: không có nhiệm vụ nào xử lý riêng việc này, và công ty vẫn được khuyến nghị làm hệ thống nhanh hơn.

## Phân loại nguyên nhân lỗi

Các nhiệm vụ 2, 3 và 4 có 23 yêu cầu, trong đó 22 yêu cầu có nêu cách xử lý. Người viết xếp 22 yêu cầu này theo nơi đã xử lý, dựa trên ba bảng của Chương 3. Kết quả ở [#phan-loai].

Bảng: Phân loại 22 yêu cầu theo nơi xử lý {#phan-loai}

| Nơi xử lý | Yêu cầu | Số lượng |
|---|---|---|
| Tệp CSS | Nhiệm vụ 2: 5; nhiệm vụ 3: 1, 2, 7, 8, 9; nhiệm vụ 4: 7 | 7 |
| Mã HTML, hình ảnh và nội dung trang | Nhiệm vụ 2: 1, 2, 3; nhiệm vụ 3: 3, 5; nhiệm vụ 4: 1 | 6 |
| Tệp bố cục và View | Nhiệm vụ 2: 4; nhiệm vụ 4: 2, 3, 4, 5, 6 | 6 |
| Thư viện Bootstrap và jQuery | Nhiệm vụ 2: 6; nhiệm vụ 3: 10 | 2 |
| Máy chủ | Nhiệm vụ 3: 4 | 1 |
| Tổng | | 22 |

Nhóm CSS có nhiều yêu cầu nhất, với 7 trên 22. Nhóm bố cục và View có 6 yêu cầu, trong đó 5 yêu cầu được giải quyết bằng cùng một cách là thay hoặc dùng chung tệp bố cục. Như vậy, nhiều lỗi nhìn thấy ở các trang khác nhau thực ra có chung một nguyên nhân.

## Bài học rút ra

Chương trình thực tập tạo cơ hội để sinh viên áp dụng kiến thức đã học trong 3,5 năm vào môi trường làm việc thật và tự đánh giá mình [@bao-cao-glostars]. Với thực tập sinh, kỳ thực tập có ý nghĩa ở các điểm sau [@bao-cao-glostars]:

- thử sức với nghề để biết mình có phù hợp hay không;
- tích lũy kỹ năng mới và hiểu nghề từ góc nhìn thực tế;
- tự tin hơn, có thêm động lực và thói quen làm việc;
- có kinh nghiệm phù hợp với nghề để ghi vào hồ sơ xin việc;
- mở rộng quan hệ với những người gặp trong kỳ thực tập.

Về chuyên môn, mỗi lỗi được sửa đem lại một kiến thức mới hoặc tên một công nghệ mới [@bao-cao-glostars]. Từ các nhiệm vụ ở Chương 3, có thể rút ra thêm bốn bài học kỹ thuật:

- Kiểm tra phiên bản thư viện trước khi tích hợp. Khác biệt giữa Bootstrap 3 và Bootstrap 4 đã làm mất khoảng một tuần của nhiệm vụ 1.
- Đặt phần dùng chung vào tệp bố cục. Thanh điều hướng nằm trong một tệp thì chỉ cần sửa ở một nơi.
- Tìm đúng nguyên nhân trước khi sửa. Nút tải ảnh chậm là do máy chủ, không phải do mã của nút.
- Dùng công cụ gỡ lỗi phù hợp với từng phần: Visual Studio cho mã C#, Inspect Element cho giao diện.

Kiến thức HTML, CSS, JavaScript và C# là điều kiện để xử lý được các yêu cầu này [@bao-cao-glostars]. Những phần chưa biết, như cửa sổ bật lên của Bootstrap 3, được học ngay khi công việc cần đến.

## Khuyến nghị

Các khuyến nghị dưới đây dựa trên kinh nghiệm làm việc của thực tập sinh tại công ty [@bao-cao-glostars]. [#khuyen-nghi] xếp chúng theo ba nhóm.

Bảng: Khuyến nghị đối với công ty {#khuyen-nghi}

| Nhóm | Khuyến nghị |
|---|---|
| Dịch vụ | Nâng cấp website để thu hút thêm khách hàng; thay đổi thiết kế kiến trúc để hệ thống nhanh hơn; thêm mục trợ giúp và góp ý cho khách hàng |
| Phần cứng và phần mềm | Nâng cấp phần cứng lên ổ SSD; cân nhắc dùng thêm công nghệ mã nguồn mở vì hệ thống đang phụ thuộc hoàn toàn vào Microsoft |
| Hoạt động khác | Nâng cấp đường truyền Internet; lưu trữ hồ sơ hiệu quả hơn; đào tạo tốt hơn cho nhân viên mới vào nghề |

Trong các khuyến nghị này, thay đổi kiến trúc liên quan trực tiếp nhất đến vấn đề tốc độ còn lại. Thiết kế ở mục 2.4 là một hướng để công ty xem xét, vì có cân bằng tải, bộ nhớ đệm và nơi lưu riêng cho tệp lớn. Thiết kế đó cũng dùng CSDL như PostgreSQL hoặc MySQL thay cho SQL Server, phù hợp với đề xuất giảm phụ thuộc vào một nhà cung cấp.

Mục trợ giúp và góp ý có phạm vi nhỏ hơn nhiều so với việc đổi kiến trúc. Công ty có thể làm phần này trước để nghe ý kiến của người dùng trong khi chuẩn bị cho thay đổi lớn.

# Kết luận {-}

Báo cáo đã trình bày kỳ thực tập ba tháng của Md Julhas Hossain tại Glostars Oy, công ty phát triển mạng xã hội chia sẻ ảnh cho nhiếp ảnh gia. Từ bài kiểm tra đầu vào về đăng ký và đăng nhập, thực tập sinh tiếp tục đưa thiết kế mới vào website, sửa thanh điều hướng, khả năng thích ứng và nhiều lỗi giao diện. Tổng cộng có ít nhất 40 lỗi được sửa trong kỳ thực tập [@bao-cao-glostars].

Khó khăn lớn nhất là xung đột giữa Bootstrap 3 và Bootstrap 4. Qua các nhiệm vụ, có thể thấy lỗi giao diện thường bắt nguồn từ tệp CSS hoặc tệp bố cục, nên tìm đúng nguyên nhân chung sẽ tiết kiệm công sức hơn là sửa từng trang.

Vấn đề còn lại của website là tốc độ. Thiết kế nhiều tầng với cổng API, cân bằng tải và vi dịch vụ mới là đề xuất, không nằm trong bốn nhiệm vụ đã mô tả. Nếu phát triển tiếp, công ty nên xem xét phần kiến trúc này cùng với mục trợ giúp và góp ý cho khách hàng.
