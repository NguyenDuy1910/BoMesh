# BoMesh landing page

Landing page giới thiệu BoMesh với khách hàng doanh nghiệp. Người đọc chính là
người ra quyết định **không chuyên kỹ thuật**: nội dung dùng ngôn ngữ kinh
doanh, không nêu tên công nghệ hay kiến trúc. HTML tĩnh, Sass và một ít
vanilla JS, song ngữ Tiếng Việt / English.

Thư mục này độc lập với prototype sản phẩm `../ux-preview.html`: không dùng
chung file, token hay script.

## Chạy và build

Mở `index.html` trực tiếp trong trình duyệt (`file://`) là xem được ngay. CSS
đã biên dịch nằm sẵn ở `assets/css/main.css`.

Section **Dùng thử** nhúng prototype `../ux-preview.html` (thư mục cha). Khi
đưa landing lên server, triển khai cả thư mục `apps/ux_preview` để đường dẫn
tương đối này vẫn đúng (landing ở `/landing/`, prototype ở
`/ux-preview.html`). Prototype chỉ được tải vào iframe khi người xem bấm
"Bắt đầu dùng thử"; "Mở toàn màn hình" mở nó ở tab mới.

Khi sửa SCSS (repo dùng Bun; `npm run …` cũng chạy được):

```bash
cd apps/ux_preview/landing
bun install          # cài Dart Sass (devDependency)
bun run dev          # theo dõi src/scss → assets/css/main.css (có source map)
bun run build        # biên dịch bản minify, không source map
```

`assets/css/main.css` là file sinh ra: chỉ sửa trong `src/scss/` rồi chạy
`bun run build` trước khi commit.

## Cấu trúc

```text
index.html                  toàn bộ nội dung (Tiếng Việt), icon sprite inline
assets/css/main.css         CSS đã biên dịch (sinh ra từ src/scss)
assets/images/screens/      ảnh chụp sản phẩm thật (xem "Ảnh chụp sản phẩm")
src/js/i18n.js              bản dịch tiếng Anh + chuỗi giao diện (ui.*)
src/js/main.js              chuyển ngôn ngữ, menu mobile, active nav, reveal khi cuộn,
                            tab, accordion, form liên hệ
src/scss/
  main.scss                 entry: base → layout → components → sections
  abstracts/                _variables (design token dạng Sass map), _functions, _mixins
  base/                     reset, typography
  layout/                   container, navbar, section, footer
  components/               primitives (icon, chip, placeholder, cite, check-list),
                            button, brand + lang-switch, frame (khung trình duyệt,
                            callout), tabs, accordion, form
  sections/                 hero (+ dải nguồn tài liệu), overview (vấn đề, giải pháp,
                            bento tính năng), deep-dive, how-it-works, use-cases,
                            security (+ tích hợp), conversion (kết quả, liên hệ)
```

### Design token và mixin

Mọi màu, khoảng cách, font, breakpoint, shadow, radius, z-index và thời lượng
animation nằm trong `src/scss/abstracts/_variables.scss` và chỉ được đọc qua
các hàm trong `_functions.scss`:

| Hàm | Ví dụ |
| --- | --- |
| `color($name, $alpha: 1)` | `color('primary')`, `color('dark-bg', 0.5)` |
| `palette($hue, $shade, $alpha: 1)` | `palette('indigo', 400)` |
| `space($step)` | `space(6)` → `1.5rem` |
| `radius()`, `shadow()`, `font()`, `weight()`, `z()`, `duration()`, `ease()` | `radius('lg')` |

Gọi token không tồn tại sẽ làm build lỗi (`@error`), không sinh CSS hỏng.

Mixin (`_mixins.scss`): `respond(sm|md|lg|xl)` (mobile-first),
`respond-below()`, `type(display|h2|h3|h4|lead|body|small|caption|eyebrow)`,
`motion-safe`, `focus-ring`, `card-surface`, `card-hover`,
`card-surface-dark`, `mock-panel`, `icon-tile`, `container`.

Tên class theo BEM (`block__element--modifier`). Module dùng `@use` /
`@forward`, không có `@import`.

## Chỉnh nội dung

- **Tiếng Việt** (ngôn ngữ gốc) sửa thẳng trong `index.html`.
- **Tiếng Anh** sửa trong `src/js/i18n.js`, cùng key với thuộc tính
  `data-i18n` của phần tử.
- Thêm một đoạn chữ mới: đặt `data-i18n="khu-vuc.ten"` lên phần tử trong
  `index.html`, rồi thêm key đó vào `en` trong `i18n.js`. Thuộc tính
  (aria-label, content…) dùng `data-i18n-attr="aria-label:khoa"`.
- Ngôn ngữ được chọn lưu trong `localStorage`; có thể ép bằng `?lang=en`
  hoặc `?lang=vi`.
- **Logo:** thay `<span class="brand__mark">` ở navbar và footer bằng
  `<img src="assets/images/logo.svg" alt="BoMesh">`.
- **Liên hệ:** email `nguyendqduy@gmail.com`, điện thoại `0793 584 279`
  (link `tel:+84793584279`), hiển thị ở section Liên hệ và footer.
- **Form liên hệ:** mặc định không cần backend. Khi gửi, form kiểm tra dữ liệu
  rồi mở ứng dụng email của người xem với thư gửi tới địa chỉ trong
  `data-mailto`, tiêu đề và nội dung đã điền sẵn. Muốn nhận form ngay trên
  trang, đặt `data-endpoint="https://…"`: form gửi `POST` JSON
  `{ name, company, title, email, need, language }` và coi mọi phản hồi 2xx là
  thành công.

## Quy tắc nội dung

Chỉ đưa lên trang những gì có trong code hoặc trong `backend/docs_design`.
Không bịa số liệu, logo khách hàng, testimonial hay chứng chỉ. Chỗ còn thiếu
dữ liệu dùng `<span class="placeholder">[CẦN …]</span>`.

Viết cho người không chuyên kỹ thuật: nói lợi ích ("mỗi người chỉ thấy tài
liệu mình được xem"), không nói cơ chế ("lọc trước trong chỉ mục vector").
Không nêu tên hạ tầng (PostgreSQL, Qdrant, Docker…), thuật ngữ AI (RAG,
embedding…) hay thuật ngữ bảo mật kỹ thuật (JWT, AES-GCM…). Tên công cụ người
dùng biết (Confluence, Google Drive, Word, Excel) thì được.

Những điều **không được ghi** vì chưa có trong code: SSO SAML/MFA; kết nối
SharePoint, Notion, Slack, Jira; BI/phân tích dữ liệu kiểu dashboard; AI chạy
hoàn toàn nội bộ ("on-premise hoàn toàn" là sai vì mô hình AI vẫn gọi qua dịch
vụ bên ngoài); kiến trúc phân tán; mọi chứng chỉ bảo mật.

## Ảnh chụp sản phẩm

Ảnh trong `assets/images/screens/` được chụp từ `apps/web` chạy local với
backend thật và workspace mẫu của trường HCMUTE (thanh bên thu gọn để không lộ
lịch sử trò chuyện; độ phân giải 2x, định dạng WebP). Câu trả lời trong
`chat*.webp` là câu trả lời thật của trợ lý với model cấu hình trong `.env`.

| File | Nội dung | Dùng ở |
| --- | --- | --- |
| `chat.webp` | Câu trả lời có trích dẫn, toàn màn hình | Hero (desktop/tablet) |
| `chat-answer.webp` | Cận cảnh câu trả lời | Hero (điện thoại), bento "Hỏi bằng ngôn ngữ tự nhiên" |
| `citation-panel.webp` | Tài liệu gốc mở từ trích dẫn, đoạn trích được tô sáng | Đi sâu › Kiểm chứng |
| `map-detail.webp` | Bản đồ tài liệu | Bento "Bản đồ tri thức" |
| `studio-detail.webp` | Bảng quản lý tài liệu | Đi sâu › Kiểm duyệt |
| `contribute.webp` | Hộp thoại gửi tài liệu | Đi sâu › Kiểm duyệt (ảnh chồng), Tích hợp |
| `knowledge.webp` | Trang Tài liệu | Cách hoạt động |
| `taxonomy.webp` | Bộ phân loại theo lĩnh vực, nghiệp vụ, loại tài liệu, đối tượng | Đi sâu › Phân loại (ảnh chồng) |
| `classify-suggestions.webp` | Mục Gợi ý: nhãn trợ lý đề xuất, chấp nhận một cú bấm | Đi sâu › Phân loại |
| `ux-preview.webp` | Prototype `ux-preview.html`, workspace mẫu Northwind (thanh điều khiển ẩn) | Ảnh chờ của section Dùng thử |

Khi có workspace demo mang dữ liệu doanh nghiệp, chụp lại cùng khung hình
(viewport 1440×900, device scale 2) và giữ nguyên tên file; `width`/`height`
trong `index.html` là kích thước pixel thật của ảnh.

### Tính năng → Lợi ích → Người hưởng lợi (kèm bằng chứng)

Đường dẫn tính từ gốc repo.

| Tính năng | Lợi ích kinh doanh | Ai được lợi | Bằng chứng |
| --- | --- | --- | --- |
| Trích dẫn tới tài liệu và đúng phiên bản | Kiểm chứng câu trả lời trong vài giây, giảm rủi ro quyết định dựa trên thông tin sai | Nhân viên, khối tuân thủ, ban lãnh đạo | `backend/bomesh/agent/citation_stream.py`, `backend/api/v1/conversations.py` |
| Kiểm tra quyền trước truy xuất, kiểm tra lại trong PostgreSQL | AI không trở thành kênh rò rỉ dữ liệu; giữ nguyên mô hình phân quyền | CISO, Head of IT, DPO | `backend/bomesh/iam/visibility.py`, `backend/bomesh/document_index/_qdrant.py` |
| Tìm kiếm hybrid có ngữ cảnh hóa (dense + BM25, RRF) | Tìm đúng tài liệu kể cả khi dùng thuật ngữ nội bộ, không nhớ từ khóa | Nhân viên, bộ phận hỗ trợ | `backend/bomesh/document_index/`, `backend/bomesh/knowledge/retriever.py` |
| Connector Confluence và Google Drive, credential mã hóa AES-GCM | Dùng nguồn sẵn có, không phải di chuyển dữ liệu thủ công | Khối CNTT, người phụ trách tri thức | `backend/bomesh/connector/registry.py`, `backend/bomesh/services/ingestion/credentials.py` |
| Xử lý đa định dạng: OCR bản scan, Office, file nén | Khai thác được cả kho tài liệu cũ và bản scan | Khối vận hành, văn thư | `backend/bomesh/connector/file/`, `backend/bomesh/connector/processing/` |
| Xử lý theo yêu cầu; chỉ tài liệu đã xuất bản mới tạo embedding | Kiểm soát chi phí AI; chỉ tri thức đã duyệt mới đến tay AI | CFO, khối CNTT | `backend/bomesh/services/ingestion/`, `backend/docs_design/item_model.md` |
| Duyệt đóng góp, phiên bản bất biến, xác nhận đánh giá giá trị có ghi audit | Tri thức có người chịu trách nhiệm, truy vết được | Người quản lý tri thức, khối tuân thủ | `backend/bomesh/services/knowledge_curation/`, `backend/bomesh/services/taxonomy/assessment/` |
| IAM theo workspace / bộ sưu tập / space, audit log xuất CSV | Đáp ứng kiểm toán nội bộ; phân quyền không cần viết code | Head of IT, kiểm toán nội bộ | `backend/bomesh/iam/catalog.py`, `backend/bomesh/services/kernel/audit.py` |
| Cách ly tenant (SQL, Qdrant, tiền tố kho lưu trữ) | Nhiều đơn vị, công ty con dùng chung một nền tảng mà dữ liệu không lẫn | Tập đoàn, khối CNTT | `backend/bomesh/iam/visibility.py`, `backend/bomesh/storage/keys.py` |
| Sandbox Docker cho việc xử lý file | Phân tích bảng tính, soạn tài liệu bằng AI mà không mở mạng hay hệ thống nội bộ | Chuyên viên phân tích, đội bảo mật | `backend/bomesh/services/agent_runtime/docker_sandbox.py`, `backend/bomesh/agent/skills/builtin/` |
| Container, kho S3-compatible, nhà cung cấp LLM chọn bằng cấu hình | Dữ liệu gốc nằm trên hạ tầng của bạn; không bị khóa vào một nhà cung cấp | CTO, bộ phận mua hàng | `deployment/compose.yml`, `backend/.env.example` |
| Console vận hành, health check, tracing | Phát hiện sớm sự cố xử lý và lập chỉ mục | Đội vận hành | `backend/bomesh/health.py`, `apps/web/src/app/p/` |
| REST API theo Google AIP, có OpenAPI | Tích hợp vào hệ thống nội bộ theo hợp đồng rõ ràng | Kiến trúc sư, lập trình viên | `backend/docs_design/openapi.yaml` |

## Placeholder cần bổ sung

| Key (`data-i18n`) | Vị trí | Cần gì |
| --- | --- | --- |
| *(logo)* | Navbar, footer (`.brand__mark`) | File logo BoMesh (SVG) |
| `ph.stat1` | Kết quả | % giảm thời gian tìm tài liệu |
| `ph.stat2` | Kết quả | % câu trả lời có trích dẫn hợp lệ |
| `ph.stat3` | Kết quả | Số tài liệu đã lập chỉ mục trong một triển khai |
| `ph.stat4` | Kết quả | Số tuần triển khai thí điểm |
| `ph.caseStudy` | Use case | Case study khách hàng thí điểm: ngành, kết quả |
| `ph.deployModel` | An toàn › Triển khai; FAQ "Dữ liệu được lưu ở đâu?" | Các hình thức triển khai thương mại (SaaS, private cloud, on-premise) |
| `ph.connectors` | Tích hợp | Lộ trình kết nối SharePoint, Notion, Slack |
| `ph.rollout` | FAQ "Cần chuẩn bị gì để bắt đầu?" | Thời gian triển khai điển hình |
| `ph.legal` | Footer | Tên pháp nhân, chính sách bảo mật, điều khoản |
| *(ảnh)* | Toàn trang | Ảnh chụp từ workspace mang dữ liệu doanh nghiệp (hiện là dữ liệu trường đại học) |

Khi bổ sung, sửa bản tiếng Việt trong `index.html` và bản tiếng Anh trong
`src/js/i18n.js`, rồi bỏ class `placeholder`.
