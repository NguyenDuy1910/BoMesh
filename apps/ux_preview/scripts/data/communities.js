'use strict';
/* Community seeds (docs/COMMUNITY.md). Loaded after campus.js and knowledge.js; adds to the existing workspaces through
   seedWorkspace(), never replaces them. Admin seeds the knowledge; AI and members grow the community: every space here
   starts from documents its admin added on the day it was created (no `contributed`), and everything after that — documents
   members contributed, content they made with the assistant, discussions — carries who and when, so the preview can show the
   same space on its first day (Prototype bar → Journeys → Community lifecycle).
     UTE  · Ôn thi Toán rời rạc – UTE (study group, open)       a course community: study guides, practice questions, exam analysis
     UTE  · Nhóm nghiên cứu Hệ thống Thông minh (research)     a research community: literature overview, comparisons, discussions
     Finx · Backend Engineering Guild (community of practice)  decisions, incident lessons, review practice
   All content here is fictional mock data: exam papers, answer keys, papers, postmortems and people are invented.
   Space fields used by the community: desc (description), purpose (what members come to do), guide (the path the assistant
   built from the documents: stages with their documents, key points and review questions — features/space-path.js),
   progress { [userId]: { done, marks } } (each member's own), pinned [{ doc, note, by }] (shown first in Documents),
   posts [{ id, kind: question | note | answer, cap (the capability that made an answer), by, at, title, text, docs,
   replies [{ id, by, at, text, docs }], accepted, answer { q, text, citations }, confirms [{ by, at }] (members who compared
   it with its sources) }]. Documents members added after creation carry contributed { by, at }. */

/** Accepted concept assignments: the first concept of `primary` is the document's primary one; the rest as the classifier filed them. */
const cptAssign = (primary, rest = []) => [
  ...primary.map((id, i) => ({ id, state: 'accepted', primary: i === 0, source: 'llm', conf: 0.9 - i * 0.03 })),
  ...rest.map(id => ({ id, state: 'accepted', source: id.startsWith('lt-') ? 'rule' : 'llm', conf: id.startsWith('lt-') ? 1 : 0.87 })),
];
/** A concept record in the shape of the classification seeds (data/campus.js CPT). */
const cptRecord = (id, scheme, notation, vi, o = {}) => ({
  id, scheme, notation, pref: { vi, ...(o.en ? { en: o.en } : {}) }, alt: o.alt || [], hidden: [], definition: o.def || '', scope: o.scope || '',
  examples: [], ...(o.color ? { color: o.color, icon: o.icon } : {}), patterns: [], timeSensitive: false, state: 'published',
  replacedBy: [], broader: o.broader || [], related: o.related || [], mappings: [],
});
const cite = (n, item, page, quote) => ({ n, item, highlights: [{ pageNumber: page }], quote });
/** A path stage (features/space-path.js): docs [[doc, pages, why]], points [[text, doc, page, quote]], review [[q, answer, doc?, page?, label?]]
    — a review question without a document was written by the assistant. */
const pathStage = (id, title, goal, minutes, docs, points, review) => ({ id, title, goal, minutes, docs: docs.map(([doc, pages, why]) => ({ doc, pages, why })), points: points.map(([text, doc, page, quote]) => ({ text, cite: { item: doc, page, quote } })), review: review.map(([q, answer, doc, page, label], i) => ({ id: `${id}-q${i + 1}`, q, answer, ...(doc ? { from: { doc, page, label } } : {}) })) });

seedWorkspace('ws-campus', () => {
  const P = (d, h = 0) => NOW - d * DAY - h * HOUR;
  const NOREADER = { newstudent: null, applicant: null };

  /* ── Classification: discrete mathematics joins Lĩnh vực; three document types join Loại tài liệu. Workspace concepts, usable by
     every document and every space, not a taxonomy of one space. ── */
  const LV = (id, n, vi, o) => cptRecord(id, 'domain', n, vi, o), LT = (id, n, vi, o) => cptRecord(id, 'document-type', n, vi, o);
  D.concepts.push(
    LV('lv-math', 'math', 'Toán học', { en: 'Mathematics', color: '#7A4FBF', icon: 'compass', alt: [['en', 'mathematics']], def: 'Toán học nền tảng cho kỹ thuật và công nghệ.' }),
    LV('lv-math-dm', 'discrete-math', 'Toán rời rạc', { en: 'Discrete mathematics', broader: ['lv-math'], related: ['lv-it'], alt: [['en', 'discrete mathematics']], def: 'Các cấu trúc rời rạc dùng trong tin học: logic, tập hợp, tổ hợp, đồ thị và đại số Boole.' }),
    LV('lv-dm-logic', 'logic-proofs', 'Logic & chứng minh', { en: 'Logic & proofs', broader: ['lv-math-dm'], alt: [['vi', 'quy nạp'], ['en', 'induction']], def: 'Mệnh đề, vị từ, lượng từ, quy tắc suy luận và các phương pháp chứng minh, trong đó có quy nạp.', related: ['lv-dm-set'] }),
    LV('lv-dm-set', 'sets-relations', 'Tập hợp, ánh xạ & quan hệ', { en: 'Sets, functions & relations', broader: ['lv-math-dm'], def: 'Tập hợp, ánh xạ, quan hệ tương đương và quan hệ thứ tự.', related: ['lv-dm-logic'] }),
    LV('lv-dm-comb', 'combinatorics', 'Tổ hợp & đếm', { en: 'Combinatorics & counting', broader: ['lv-math-dm'], alt: [['vi', 'nguyên lý Dirichlet'], ['vi', 'hệ thức truy hồi']], def: 'Nguyên lý đếm, hoán vị, tổ hợp, nguyên lý Dirichlet và hệ thức truy hồi.' }),
    LV('lv-dm-graph', 'graphs-trees', 'Đồ thị & cây', { en: 'Graphs & trees', broader: ['lv-math-dm'], alt: [['vi', 'Dijkstra'], ['vi', 'cây khung']], def: 'Đồ thị, đường đi Euler và Hamilton, đường đi ngắn nhất, cây và cây khung nhỏ nhất.', related: ['lv-dm-comb'] }),
    LV('lv-dm-bool', 'boolean-algebra', 'Đại số Boole', { en: 'Boolean algebra', broader: ['lv-math-dm'], alt: [['vi', 'bìa Karnaugh']], def: 'Hàm Boole, dạng chuẩn tắc, rút gọn bằng bìa Karnaugh và mạch logic.', related: ['lv-dm-logic'] }),
    LT('lt-baitap', 'bai-tap', 'Bài tập – câu hỏi', { alt: [['vi', 'bài tập'], ['vi', 'lời giải'], ['en', 'exercise'], ['en', 'problem set']], def: 'Bộ bài tập, câu hỏi luyện tập và lời giải.' }),
    LT('lt-baibao', 'bai-bao', 'Bài báo khoa học', { alt: [['vi', 'bài báo'], ['en', 'paper'], ['en', 'research paper']], def: 'Bài báo hội nghị, tạp chí và bản preprint.' }),
    LT('lt-ghichu', 'ghi-chu', 'Ghi chú – tóm tắt', { alt: [['vi', 'tóm tắt'], ['vi', 'ghi chú ôn tập'], ['en', 'notes'], ['en', 'cheat sheet']], def: 'Ghi chú, bản tóm tắt và sổ tay do người học hoặc người làm tự viết.' }),
  );

  /* ── Collections ── */
  D.kbs.push(
    // The study group's own collection: anyone in the workspace can read it (the group is open); members contribute, the
    // organiser reviews before anything is published.
    { id: 'kb-ute-trr', name: 'Ôn thi Toán rời rạc – UTE', desc: 'Đề cương, bài giảng, đề thi và ghi chú của nhóm ôn tập. Người lập nhóm duyệt trước khi công bố.', color: '#6B4FBF', general: 'workspace', access: { student: 'viewer', lecturer: 'viewer', newstudent: 'viewer', applicant: null }, shares: [{ kind: 'user', id: 'u-ute-vy', role: 'owner' }], updated: P(0, 9), created: P(45) },
    // Linked by the organiser, readable only by the high-quality-programme class: members outside it see it locked.
    { id: 'kb-ute-trr-clc', name: 'Toán rời rạc — Lớp chất lượng cao', desc: 'Bài giảng bổ sung và đề luyện của lớp chất lượng cao.', color: '#4F5865', general: 'restricted', access: { student: 'none', lecturer: 'viewer', ...NOREADER }, shares: [{ kind: 'user', id: 'u-ute-thao', role: 'owner' }], updated: P(6) },
    { id: 'kb-ute-islab', name: 'ISLab — Thư viện bài báo', desc: 'Bài báo, bộ dữ liệu và nhật ký thí nghiệm của Nhóm nghiên cứu Hệ thống Thông minh.', color: '#4E6B2E', general: 'restricted', access: { student: 'viewer', lecturer: 'owner', ...NOREADER }, shares: [{ kind: 'user', id: 'u-ute-hung', role: 'owner' }], updated: P(1, 2), created: P(4) },
  );

  /* ── Documents ── */
  const doc = (kb, id, name, concepts, o = {}) => Object.assign(mkDoc(kb, id, name, { size: o.size || 420e3, pages: o.pages || 12, passages: o.passages || 60, updated: o.updated, addedBy: o.addedBy }),
    { concepts, lang: o.lang || 'vi', views: o.views || 40, ...(o.summary ? { summary: o.summary } : {}), ...(o.contributed ? { contributed: o.contributed } : {}) });
  /** The admin's seed: what the organiser added when she created the study group. */
  const seed = (id, name, topics, type, summary, o = {}) => doc('kb-ute-trr', id, name, cptAssign(topics, [type]), { addedBy: 'Trần Thảo Vy', summary, updated: P(45), ...o });
  /** A member's contribution, after creation: reviewed, then published to the group's collection. */
  const contrib = (id, name, user, by, topics, type, summary, days, o = {}) => doc('kb-ute-trr', id, name, cptAssign(topics, [type]), { addedBy: by, summary, updated: P(days), size: 90e3, pages: 3, passages: 14, contributed: { by: user, at: P(days) }, ...o });
  const paper = (id, name, topics, summary, o = {}) => doc('kb-ute-islab', id, name, cptAssign(topics, [o.type || 'lt-baibao']), { addedBy: o.by || 'Lê Văn Hùng', summary, updated: o.updated || P(4), lang: o.lang || 'en', pages: o.pages || 10, passages: 80, ...o });
  D.docs.push(
    seed('ute-trr-syl', 'Đề cương học phần MATH1301 — Toán rời rạc.pdf', ['lv-math-dm'], 'lt-decuong', 'Sáu chương: logic, tập hợp – quan hệ, tổ hợp và hệ thức truy hồi, đồ thị – cây, đại số Boole. Đánh giá: quá trình 30%, giữa kỳ 20%, cuối kỳ 50%.', { views: 610, pages: 6 }),
    seed('ute-trr-c1', 'Chương 1 — Logic mệnh đề và logic vị từ.pdf', ['lv-dm-logic'], 'lt-baigiang', 'Mệnh đề, phép toán logic, tương đương logic, vị từ và lượng từ, quy tắc suy luận.', { pages: 34 }),
    seed('ute-trr-c2', 'Chương 2 — Phương pháp chứng minh và quy nạp.pdf', ['lv-dm-logic'], 'lt-baigiang', 'Chứng minh trực tiếp, phản chứng, quy nạp thường và quy nạp mạnh, với ví dụ về tổng các số.', { pages: 28 }),
    seed('ute-trr-c3', 'Chương 3 — Tập hợp, ánh xạ và quan hệ.pdf', ['lv-dm-set'], 'lt-baigiang', 'Phép toán tập hợp, đơn ánh – toàn ánh – song ánh, quan hệ tương đương và quan hệ thứ tự.', { pages: 30 }),
    seed('ute-trr-c4', 'Chương 4 — Tổ hợp và hệ thức truy hồi.pdf', ['lv-dm-comb'], 'lt-baigiang', 'Nguyên lý cộng và nhân, hoán vị, tổ hợp, nguyên lý Dirichlet và giải hệ thức truy hồi tuyến tính.', { pages: 36 }),
    seed('ute-trr-c5', 'Chương 5 — Đồ thị và cây.pptx', ['lv-dm-graph'], 'lt-baigiang', 'Biểu diễn đồ thị, đồ thị Euler và Hamilton, Dijkstra, cây và cây khung nhỏ nhất (Kruskal, Prim).', { pages: 52, views: 380 }),
    seed('ute-trr-c6', 'Chương 6 — Đại số Boole và bìa Karnaugh.pdf', ['lv-dm-bool'], 'lt-baigiang', 'Hàm Boole, dạng chuẩn tắc tuyển và hội, rút gọn bằng bìa Karnaugh, cổng logic.', { pages: 26 }),
    seed('ute-trr-bt', 'Bài tập Toán rời rạc — có hướng dẫn giải.pdf', ['lv-dm-logic', 'lv-dm-comb', 'lv-dm-graph'], 'lt-baitap', '120 bài tập theo chương, có hướng dẫn giải cho các bài đánh dấu sao.', { pages: 64, views: 520 }),
    seed('ute-trr-de-2023', 'Đề thi cuối kỳ Toán rời rạc 2023.pdf', ['lv-dm-logic', 'lv-dm-comb', 'lv-dm-graph'], 'lt-dethi', 'Đề cuối kỳ 2023, 90 phút, 5 câu tự luận. Không kèm đáp án.', { pages: 3, views: 470 }),
    seed('ute-trr-de-2024', 'Đề thi cuối kỳ Toán rời rạc 2024 (có đáp án).pdf', ['lv-dm-set', 'lv-dm-comb', 'lv-dm-bool'], 'lt-dethi', 'Đề cuối kỳ 2024, có đáp án và thang điểm.', { pages: 5, views: 590 }),
    seed('ute-trr-de-2025', 'Đề thi cuối kỳ Toán rời rạc 2025 (có đáp án).pdf', ['lv-dm-logic', 'lv-dm-graph', 'lv-dm-bool'], 'lt-dethi', 'Đề cuối kỳ 2025, có đáp án và thang điểm.', { pages: 5, views: 640 }),
    seed('ute-trr-gk-2025', 'Đề thi giữa kỳ Toán rời rạc 2025.pdf', ['lv-dm-logic', 'lv-dm-set'], 'lt-dethi', 'Đề giữa kỳ 2025, 60 phút, gồm Chương 1 đến Chương 3.', { pages: 2 }),
    contrib('ute-trr-n-quynap', 'Ghi chú — 5 dạng chứng minh quy nạp hay gặp.md', 'u-ute-vy', 'Trần Thảo Vy', ['lv-dm-logic'], 'lt-ghichu', 'Năm dạng quy nạp trong đề cũ, mỗi dạng một lời giải mẫu và lỗi hay gặp ở bước cơ sở.', 9),
    contrib('ute-trr-n-dem', 'Tóm tắt công thức đếm và nguyên lý Dirichlet.pdf', 'u-ute-huy', 'Đặng Quốc Huy', ['lv-dm-comb'], 'lt-ghichu', 'Một trang công thức hoán vị, tổ hợp, chỉnh hợp lặp và cách chọn “chuồng” cho nguyên lý Dirichlet.', 14),
    contrib('ute-trr-n-graph', 'Lời giải chi tiết bài tập đồ thị Chương 5.pdf', 'u-ute-khoa', 'Phan Đăng Khoa', ['lv-dm-graph'], 'lt-baitap', 'Lời giải từng bước 18 bài tập đồ thị: Euler, Hamilton, Dijkstra và cây khung.', 4, { pages: 11 }),
    contrib('ute-trr-n-dijkstra', 'Bảng chạy tay Dijkstra — đồ thị đề 2025.xlsx', 'u-ute-linh', 'Bùi Gia Linh', ['lv-dm-graph'], 'lt-baitap', 'Bảng nhãn từng bước khi chạy Dijkstra trên đồ thị câu 3 đề cuối kỳ 2025.', 2, { pages: 1 }),
    contrib('ute-trr-n-kmap', 'Bìa Karnaugh — ví dụ từng bước.md', 'u-ute-anh', 'Nguyễn Minh Anh', ['lv-dm-bool'], 'lt-ghichu', 'Rút gọn hàm Boole 3 và 4 biến bằng bìa Karnaugh, gồm cả cách gộp các ô ở bốn góc.', 1),
    doc('kb-ute-trr-clc', 'ute-trr-clc-1', 'Đề luyện Toán rời rạc — lớp chất lượng cao.pdf', cptAssign(['lv-dm-logic', 'lv-dm-graph'], ['lt-dethi']), { addedBy: 'Đỗ Phương Thảo', summary: 'Ba đề luyện 90 phút của lớp chất lượng cao.', updated: P(6) }),
    paper('ute-isl-yolo', 'YOLOv8 for Rice Leaf Disease Detection in Field Conditions (2024).pdf', ['lv-it-cv'], 'Fine-tunes YOLOv8 on 6,200 field images of rice leaves across four diseases; reports mAP@0.5 per disease and failure cases under strong light.'),
    paper('ute-isl-survey', 'Deep Learning for Plant Disease Recognition — A Survey (2023).pdf', ['lv-it-cv', 'lv-it-ai'], 'Reviews 140 studies: datasets, CNN and transformer backbones, and why lab accuracy rarely holds in the field.', { pages: 28 }),
    paper('ute-isl-lite', 'Lightweight CNNs for On-Device Crop Monitoring (2025).pdf', ['lv-it-cv', 'lv-ee-iot'], 'Compares MobileNetV3, EfficientNet-Lite and a pruned YOLOv8n on a Raspberry Pi 5: accuracy, latency and power.'),
    paper('ute-isl-kt', 'Knowledge Tracing for Programming Courses — A Benchmark (2024).pdf', ['lv-it-ai', 'lv-it-data'], 'Benchmarks six knowledge-tracing models on submissions from three programming courses.'),
    paper('ute-isl-phobert', 'Classifying Vietnamese Student Feedback with PhoBERT (2023).pdf', ['lv-it-ai'], 'Fine-tunes PhoBERT on 16,000 course-feedback sentences for sentiment and topic.'),
    paper('ute-isl-dataset', 'Dataset card — UTE Rice Leaf Images v2.md', ['lv-it-cv', 'lv-it-data'], 'How the 4,800 rice-leaf images were collected and labelled, the class balance and the licence.', { type: 'lt-baocao', by: 'Phan Đăng Khoa', lang: 'vi', pages: 3, updated: P(1, 5), contributed: { by: 'u-ute-khoa', at: P(1, 5) } }),
    paper('ute-isl-exp', 'Nhật ký thí nghiệm — YOLOv8n và MobileNetV3 (10-2026).xlsx', ['lv-it-cv'], 'Kết quả 12 lần huấn luyện trên tập ảnh lá lúa v2: cấu hình, mAP và thời gian suy luận.', { type: 'lt-baocao', by: 'Phan Đăng Khoa', lang: 'vi', pages: 1, updated: P(1), contributed: { by: 'u-ute-khoa', at: P(1) } }),
  );

  /* ── A research community: the PI added the papers; members made an overview and a comparison with the assistant ── */
  const nckh = D.spaces.find(s => s.id === 'sp-ute-nckh');
  Object.assign(nckh, {
    desc: 'Học máy ứng dụng cho nông nghiệp và giáo dục: bài báo, bộ dữ liệu và kết quả thí nghiệm của nhóm.',
    purpose: 'Theo dõi tài liệu về nhận diện bệnh cây trồng và chọn mô hình đủ nhẹ để chạy ngoài ruộng.',
    kbs: ['kb-ute-islab'], announcements: [], pinned: [
      { doc: 'ute-isl-survey', note: 'Đọc trước: bức tranh chung của lĩnh vực.', by: 'u-ute-hung' },
      { doc: 'ute-isl-yolo', note: 'Mô hình gốc nhóm đang so sánh.', by: 'u-ute-hung' },
    ],
    members: [...nckh.members, { user: 'u-ute-anh', role: 'member' }],
    posts: [
      { id: 'po-isl-1', kind: 'answer', cap: 'literature', by: 'u-ute-khoa', at: P(2, 3), docs: ['ute-isl-survey', 'ute-isl-yolo', 'ute-isl-lite'],
        title: 'Tổng quan: nhận diện bệnh lá lúa ngoài ruộng', text: 'Mình nhờ trợ lý tổng hợp ba bài nền tảng để viết phần Related work. Đã đọc lại phần số liệu.',
        answer: { q: 'Tổng quan các bài về nhận diện bệnh lá lúa ngoài ruộng: phương pháp, dữ liệu, kết quả và điểm khác biệt.',
          text: '## Từng bài\n- **Khảo sát 2023**: tổng hợp 140 nghiên cứu; độ chính xác trong phòng thí nghiệm hiếm khi giữ được ngoài ruộng vì ánh sáng và nền ảnh khác [1].\n- **YOLOv8 (2024)**: tinh chỉnh trên 6.200 ảnh chụp ngoài ruộng, bốn loại bệnh; báo cáo mAP@0.5 theo từng bệnh và các lỗi khi nắng gắt [2].\n- **CNN gọn nhẹ (2025)**: so sánh MobileNetV3, EfficientNet-Lite và YOLOv8n đã cắt tỉa trên Raspberry Pi 5 về độ chính xác, độ trễ và điện năng [3].\n## Điểm thống nhất\n- Dữ liệu chụp ngoài ruộng quan trọng hơn kiến trúc mô hình [1][2].\n## Điểm khác biệt\n- Bài 2024 tối ưu độ chính xác; bài 2025 chấp nhận giảm độ chính xác để chạy được trên thiết bị [2][3].',
          citations: [cite(1, 'ute-isl-survey', 3, 'Of the 140 studies, fewer than one in five evaluate on images taken in the field.'), cite(2, 'ute-isl-yolo', 6, 'mAP@0.5 drops from 0.91 to 0.78 on images taken in direct sunlight.'), cite(3, 'ute-isl-lite', 5, 'The pruned YOLOv8n runs at 11 FPS on a Raspberry Pi 5 at 4.1 W.')] },
        confirms: [{ by: 'u-ute-thao', at: P(2) }], replies: [{ id: 're-isl-1', by: 'u-ute-thao', at: P(2), docs: [], text: 'Số liệu khớp với bản gốc. Phần “Điểm khác biệt” nên thêm bài benchmark knowledge tracing nếu mở rộng sang giáo dục.' }] },
      { id: 'po-isl-2', kind: 'answer', cap: 'compare', by: 'u-ute-thao', at: P(1, 2), docs: ['ute-isl-lite', 'ute-isl-exp'],
        title: 'YOLOv8n hay MobileNetV3 cho thiết bị ngoài ruộng?', text: 'So sánh bài 2025 với nhật ký thí nghiệm tháng 10 của nhóm.',
        answer: { q: 'So sánh YOLOv8n và MobileNetV3 theo bài 2025 và nhật ký thí nghiệm của nhóm.',
          text: '| | YOLOv8n (cắt tỉa) | MobileNetV3 |\n|---|---|---|\n| Theo bài 2025 | 11 FPS, 4,1 W trên Raspberry Pi 5 [1] | nhanh hơn nhưng chỉ phân loại, không định vị vết bệnh [1] |\n| Thí nghiệm của nhóm | mAP 0,74 trên tập v2 [2] | độ chính xác 0,86, không có khung vết bệnh [2] |\n\nNếu cần chỉ ra vị trí vết bệnh, YOLOv8n là lựa chọn duy nhất trong hai; nếu chỉ cần cảnh báo có bệnh, MobileNetV3 nhẹ hơn [1][2].',
          citations: [cite(1, 'ute-isl-lite', 5, 'The pruned YOLOv8n runs at 11 FPS on a Raspberry Pi 5 at 4.1 W.'), cite(2, 'ute-isl-exp', 1, 'Run 9 — YOLOv8n pruned 30%: mAP 0.74. Run 11 — MobileNetV3-Small: accuracy 0.86.')] },
        confirms: [], replies: [] },
      { id: 'po-isl-3', kind: 'question', by: 'u-ute-khoa', at: P(0, 6), docs: ['ute-isl-yolo', 'ute-isl-exp'],
        title: 'Báo cáo mAP@0.5 hay mAP@0.5:0.95 trong bài nộp hội thảo?', text: 'Bài YOLOv8 2024 chỉ báo cáo mAP@0.5. Nếu mình báo cáo cả hai thì kết quả trông kém hơn bài gốc. Nhóm thường làm thế nào?',
        replies: [{ id: 're-isl-2', by: 'u-ute-hung', at: P(0, 3), docs: [], text: 'Báo cáo cả hai, và chạy lại mô hình gốc trên tập của nhóm để so sánh cùng điều kiện. So số liệu từ hai tập dữ liệu khác nhau thì không công bằng.' }], accepted: 're-isl-2' },
    ],
    created: P(4, 2),
  });

  /* ── A course community: the organiser added the syllabus, lectures, exercise book and past papers on day one; members
     contributed notes and made a study guide, practice questions and an exam analysis with the assistant ── */
  D.spaces.unshift({
    id: 'sp-ute-trr', type: 'study', name: 'Ôn thi Toán rời rạc – UTE', code: 'TRR', term: 'Học kỳ 1 · 2026–2027', color: '#6B4FBF',
    desc: 'Ôn thi cuối kỳ Toán rời rạc (MATH1301) cùng nhau, từ đề cương, bài giảng và đề thi các năm.',
    purpose: 'Hiểu chắc sáu chương và quen với dạng bài của đề cuối kỳ.',
    schedule: '', memberCount: 128, visibility: 'discoverable', kbs: ['kb-ute-trr', 'kb-ute-trr-clc'],
    members: [{ user: 'u-ute-vy', role: 'organiser' }, { user: 'u-ute-anh', role: 'member' }, { user: 'u-ute-huy', role: 'member' }, { user: 'u-ute-khoa', role: 'member' }, { user: 'u-ute-linh', role: 'member' }],
    pinned: [
      { doc: 'ute-trr-syl', note: 'Đọc trước: nội dung sáu chương và cách tính điểm.', by: 'u-ute-vy' },
      { doc: 'ute-trr-de-2025', note: 'Đề cuối kỳ gần nhất, có đáp án và thang điểm.', by: 'u-ute-vy' },
      { doc: 'ute-trr-bt', note: '120 bài theo chương, có hướng dẫn giải.', by: 'u-ute-vy' },
    ],
    announcements: [{ id: 'an-ute-trr-1', by: 'u-ute-vy', at: P(0, 20), title: 'Tuần này ôn: Đồ thị & cây', text: 'Mỗi tuần nhóm ôn một chương theo thứ tự đề cương. Tuần này là Chương 5; câu nào chưa làm được thì hỏi trong Thảo luận.', pinned: true }],
    posts: [
      { id: 'po-trr-sg', kind: 'answer', cap: 'study-guide', by: 'u-ute-khoa', at: P(5, 4), docs: ['ute-trr-c5', 'ute-trr-n-graph'],
        title: 'Đề cương ôn tập Chương 5 — Đồ thị và cây', text: 'Soạn cùng trợ lý từ bài giảng Chương 5 và lời giải bài tập; mình đã đọc lại từng mục.',
        answer: { q: 'Soạn đề cương ôn tập phần Đồ thị & cây từ bài giảng Chương 5 và lời giải bài tập Chương 5.',
          text: '## 1. Biểu diễn đồ thị\n- Ma trận kề và danh sách kề; đồ thị có hướng, vô hướng và có trọng số [1].\n## 2. Euler và Hamilton\n- **Chu trình Euler**: đồ thị liên thông và mọi đỉnh bậc chẵn; **đường đi Euler**: đúng hai đỉnh bậc lẻ [1].\n- **Hamilton** không có điều kiện cần và đủ đơn giản; định lý Dirac dùng để khẳng định [1].\n## 3. Đường đi ngắn nhất — Dijkstra\n- Mỗi bước cố định đỉnh có nhãn tạm nhỏ nhất rồi cập nhật các đỉnh kề; chỉ dùng cho trọng số không âm [1].\n- Ví dụ chạy tay từng bước: bài 7 [2].\n## 4. Cây và cây khung nhỏ nhất\n- Cây n đỉnh có đúng n − 1 cạnh [1]. **Kruskal** thêm cạnh nhỏ nhất không tạo chu trình; **Prim** mở rộng từ một đỉnh [1].\n- Lời giải mẫu cả hai thuật toán trên cùng một đồ thị: bài 15–16 [2].',
          citations: [cite(1, 'ute-trr-c5', 4, 'Chương 5 gồm: biểu diễn đồ thị; đồ thị Euler và Hamilton; đường đi ngắn nhất (Dijkstra); cây và cây khung nhỏ nhất (Kruskal, Prim).'), cite(2, 'ute-trr-n-graph', 3, 'Bài 7 — chạy Dijkstra từ đỉnh a: bảng nhãn qua 6 bước. Bài 15–16 — Kruskal và Prim trên cùng đồ thị G.')] },
        confirms: [{ by: 'u-ute-vy', at: P(5) }, { by: 'u-ute-linh', at: P(3) }], replies: [] },
      { id: 'po-trr-pq', kind: 'answer', cap: 'practice', by: 'u-ute-huy', at: P(3, 2), docs: ['ute-trr-de-2023', 'ute-trr-de-2025', 'ute-trr-gk-2025', 'ute-trr-c2'],
        title: 'Câu luyện tập Logic & chứng minh từ đề 2023–2025', text: 'Ba câu đầu là câu gốc trong đề; hai câu cuối trợ lý soạn thêm theo dạng trong Chương 2.',
        answer: { q: 'Cho mình câu luyện tập về Logic & chứng minh từ các đề đã chọn, ưu tiên câu có sẵn trong đề.',
          text: '## Câu gốc trong đề\n- **Câu 1.** Chứng minh rằng (p → q) ∧ (q → r) → (p → r) là hằng đúng. Đề cuối kỳ 2023, câu 1 [1]\n- **Câu 2.** Chứng minh rằng mọi số nguyên n ≥ 12 đều viết được thành tổng của các số 4 và 5. Đề cuối kỳ 2025, câu 2 [2]\n- **Câu 3.** Viết phủ định của ∀x ∃y (x + y = 0) và cho biết giá trị chân lý trên ℤ. Đề giữa kỳ 2025, câu 1 [3]\n## Luyện thêm (do trợ lý soạn)\n- **Câu 4.** Chứng minh bằng quy nạp: 1 + 3 + … + (2n − 1) = n² với mọi n ≥ 1 [4]\n- **Câu 5.** Chứng minh mọi n ≥ 8 viết được thành tổng các số 3 và 5 bằng quy nạp mạnh [4]\n\nĐây là câu đã ra và câu luyện thêm, không phải dự đoán đề năm nay.',
          citations: [cite(1, 'ute-trr-de-2023', 1, 'Câu 1 (2 điểm). Chứng minh rằng (p → q) ∧ (q → r) → (p → r) là hằng đúng.'), cite(2, 'ute-trr-de-2025', 1, 'Câu 2 (2 điểm). Chứng minh rằng mọi số nguyên n ≥ 12 đều viết được thành tổng của các số 4 và 5.'), cite(3, 'ute-trr-gk-2025', 1, 'Câu 1. Viết phủ định của mệnh đề ∀x ∃y (x + y = 0) và cho biết giá trị chân lý của nó trên tập số nguyên.'), cite(4, 'ute-trr-c2', 17, 'Quy nạp mạnh: giả thiết đúng với mọi k ≤ n, dùng khi P(n + 1) phụ thuộc vào một giá trị nhỏ hơn n.')] },
        confirms: [{ by: 'u-ute-khoa', at: P(2) }], replies: [{ id: 're-trr-5', by: 'u-ute-linh', at: P(2, 6), docs: ['ute-trr-n-quynap'], text: 'Câu 5 giống dạng 3 trong ghi chú quy nạp của Vy, làm xong có thể so lời giải ở đó.' }] },
      { id: 'po-trr-2', kind: 'answer', cap: 'exam-analysis', by: 'u-ute-anh', at: P(1, 4), docs: ['ute-trr-de-2023', 'ute-trr-de-2025', 'ute-trr-de-2024', 'ute-trr-syl'],
        title: 'Các dạng bài đồ thị trong đề cuối kỳ 2023–2025',
        text: 'Mình hỏi trợ lý để biết nên ôn phần đồ thị thế nào. Mọi người kiểm tra lại nguồn giúp nhé.',
        answer: { q: 'Đề cuối kỳ 2023–2025 có những dạng bài đồ thị nào?',
          text: 'Trong ba đề cuối kỳ, phần đồ thị có ba dạng:\n\n- **Đường đi ngắn nhất bằng Dijkstra** trên đồ thị có trọng số — đề 2023 câu 4 và đề 2025 câu 3 [1][2].\n- **Đồ thị Euler và Hamilton**, chỉ ra chu trình — đề 2023 câu 5 [1].\n- **Cây khung nhỏ nhất** bằng Kruskal hoặc Prim — đề 2025 câu 4 [2].\n\nĐề 2024 không có câu về đồ thị [3]. Đây là các dạng **đã xuất hiện** trong đề cũ, không phải dự đoán đề năm nay; đề cương vẫn yêu cầu học toàn bộ Chương 5 [4].',
          citations: [cite(1, 'ute-trr-de-2023', 2, 'Câu 4 (2 điểm). Dùng thuật toán Dijkstra tìm đường đi ngắn nhất từ a đến z trên đồ thị G. Câu 5 (2 điểm). G có chu trình Euler không? Nếu có, hãy chỉ ra.'), cite(2, 'ute-trr-de-2025', 2, 'Câu 3 (2 điểm). Tìm đường đi ngắn nhất từ đỉnh s bằng thuật toán Dijkstra. Câu 4 (1,5 điểm). Tìm cây khung nhỏ nhất của G bằng thuật toán Kruskal.'), cite(3, 'ute-trr-de-2024', 1, 'Đề thi gồm 5 câu: logic mệnh đề, quan hệ tương đương, bài toán đếm, hệ thức truy hồi và rút gọn hàm Boole.'), cite(4, 'ute-trr-syl', 3, 'Chương 5. Đồ thị và cây (9 tiết): đồ thị Euler và Hamilton, đường đi ngắn nhất, cây, cây khung nhỏ nhất.')] },
        confirms: [{ by: 'u-ute-vy', at: P(1, 1) }],
        replies: [{ id: 're-trr-3', by: 'u-ute-vy', at: P(1, 1), docs: [], text: 'Mình đã đối chiếu với ba đề gốc, trích dẫn khớp.' }] },
      { id: 'po-trr-1', kind: 'question', by: 'u-ute-huy', at: P(2, 3), docs: ['ute-trr-de-2025', 'ute-trr-c2'],
        title: 'Khi nào nên dùng quy nạp mạnh thay vì quy nạp thường?',
        text: 'Câu 2 đề cuối kỳ 2025: chứng minh mọi số nguyên n ≥ 12 viết được thành tổng các số 4 và 5. Mình làm quy nạp thường thì bị kẹt ở bước n → n + 1. Có cách nhận biết trước không?',
        replies: [
          { id: 're-trr-1', by: 'u-ute-vy', at: P(2, 1), docs: ['ute-trr-n-quynap'], text: 'Khi bước chứng minh cho n + 1 cần đến một giá trị nhỏ hơn n (ở đây là n − 3), quy nạp thường không đủ. Chương 2 mục 2.4 có đúng dạng này; ghi chú “5 dạng chứng minh quy nạp” có lời giải mẫu.' },
          { id: 're-trr-2', by: 'u-ute-khoa', at: P(1, 20), docs: [], text: 'Bổ sung: bước nhảy là 4 nên phải kiểm tra đủ bốn trường hợp cơ sở 12, 13, 14 và 15.' },
        ], accepted: 're-trr-1' },
      { id: 'po-trr-3', kind: 'note', by: 'u-ute-khoa', at: P(3), docs: ['ute-trr-c5', 'ute-trr-n-graph'],
        title: 'Mẹo nhận biết nhanh đồ thị Euler và Hamilton',
        text: 'Euler: đồ thị liên thông, mọi đỉnh bậc chẵn thì có chu trình Euler; đúng hai đỉnh bậc lẻ thì có đường đi Euler. Hamilton không có điều kiện cần và đủ đơn giản: dùng định lý Dirac hoặc Ore để khẳng định, muốn phủ định thì tìm đỉnh cắt. Ví dụ đầy đủ trong lời giải bài tập Chương 5.',
        replies: [] },
      { id: 'po-trr-4', kind: 'question', by: 'u-ute-anh', at: P(0, 5), docs: ['ute-trr-de-2024', 'ute-trr-n-kmap'],
        title: 'Câu 5 đề 2024: rút gọn ra khác đáp án',
        text: 'Đề: rút gọn F(x, y, z, t) = Σ(0, 2, 5, 7, 8, 10, 13, 15). Mình được F = yt + x̄ȳt̄ + xȳt̄, còn đáp án là F = ȳt̄ + yt. Có phải mình chưa gộp nhóm bốn ô ở bốn góc không?',
        replies: [] },
    ],
    created: P(45),
  });

  /* ── Paths (features/space-path.js): what the assistant built from each space's documents. A stage's documents are read in
     order (pages, why); its points cite them; its review questions say where they come from (a paper and its question, or
     none: written by the assistant). Documents members add later join the stage they belong to. ── */
  const st = pathStage;
  D.spaces.find(s => s.id === 'sp-ute-trr').guide = {
    title: 'Sáu chặng, từ đề cương đến luyện đề',
    intro: 'Lộ trình đi theo thứ tự sáu chương của đề cương. Mỗi chặng có bài giảng cần đọc, ý chính và câu đã ra trong đề các năm; chặng cuối là luyện đề trọn vẹn trong 90 phút.',
    builtAt: P(45), reviewed: { by: 'u-ute-vy', at: P(44) },
    stages: [
      st('s1', 'Logic và chứng minh', 'Đọc và viết được mệnh đề có lượng từ; chọn đúng cách chứng minh, nhất là quy nạp mạnh.', 240,
        [['ute-trr-c1', 'tr. 1–34', 'Mệnh đề, vị từ và lượng từ'], ['ute-trr-c2', 'tr. 1–28', 'Các phương pháp chứng minh và quy nạp'], ['ute-trr-n-quynap', '', 'Năm dạng quy nạp hay gặp trong đề, có lời giải mẫu']],
        [['Một công thức là hằng đúng khi nó đúng với mọi dòng của bảng chân trị; với ba biến, bảng có 8 dòng.', 'ute-trr-c1', 9, 'Công thức hằng đúng là công thức nhận giá trị đúng với mọi bộ giá trị của các biến mệnh đề.'],
          ['Phủ định đổi ∀ thành ∃ và ngược lại, rồi phủ định vị từ bên trong.', 'ute-trr-c1', 23, '¬∀x P(x) ≡ ∃x ¬P(x) và ¬∃x P(x) ≡ ∀x ¬P(x).'],
          ['Dùng quy nạp mạnh khi bước chứng minh cho n + 1 cần một giá trị nhỏ hơn n; kiểm tra đủ các trường hợp cơ sở.', 'ute-trr-c2', 17, 'Quy nạp mạnh: giả thiết đúng với mọi k ≤ n, dùng khi P(n + 1) phụ thuộc vào một giá trị nhỏ hơn n.']],
        [['Chứng minh rằng (p → q) ∧ (q → r) → (p → r) là hằng đúng.', 'Lập bảng chân trị 8 dòng: vế trái chỉ đúng khi p → q và q → r cùng đúng, khi đó p → r cũng đúng, nên mọi dòng đều đúng. Đây là quy tắc tam đoạn luận.', 'ute-trr-de-2023', 1, 'Đề cuối kỳ 2023 · câu 1'],
          ['Viết phủ định của ∀x ∃y (x + y = 0) và cho biết giá trị chân lý của nó trên ℤ.', 'Phủ định: ∃x ∀y (x + y ≠ 0). Mệnh đề gốc đúng trên ℤ (chọn y = −x), nên phủ định sai.', 'ute-trr-gk-2025', 1, 'Đề giữa kỳ 2025 · câu 1'],
          ['Chứng minh rằng mọi số nguyên n ≥ 12 đều viết được thành tổng của các số 4 và 5.', 'Quy nạp mạnh. Cơ sở: 12 = 4+4+4, 13 = 4+4+5, 14 = 4+5+5, 15 = 5+5+5. Bước: với n ≥ 15, n + 1 = (n − 3) + 4 và n − 3 ≥ 12 nên đúng theo giả thiết.', 'ute-trr-de-2025', 1, 'Đề cuối kỳ 2025 · câu 2'],
          ['Chứng minh bằng quy nạp: 1 + 3 + … + (2n − 1) = n² với mọi n ≥ 1.', 'Cơ sở n = 1: 1 = 1². Bước: nếu tổng đến (2n − 1) bằng n² thì cộng thêm (2n + 1) được n² + 2n + 1 = (n + 1)².']]),
      st('s2', 'Tập hợp, ánh xạ và quan hệ', 'Kiểm tra được một quan hệ có phải quan hệ tương đương và chỉ ra các lớp tương đương.', 180,
        [['ute-trr-c3', 'tr. 1–30', 'Tập hợp, ánh xạ, quan hệ tương đương và thứ tự'], ['ute-trr-gk-2025', 'câu 2–4', 'Đề giữa kỳ gồm đúng phần này']],
        [['Ánh xạ là song ánh khi vừa đơn ánh vừa toàn ánh; khi đó nó có ánh xạ ngược.', 'ute-trr-c3', 11, 'f là song ánh khi và chỉ khi f vừa là đơn ánh vừa là toàn ánh.'],
          ['Quan hệ tương đương cần đủ ba tính chất: phản xạ, đối xứng, bắc cầu.', 'ute-trr-c3', 19, 'Quan hệ R trên A là quan hệ tương đương nếu R có tính phản xạ, đối xứng và bắc cầu.']],
        [['Trên ℤ, a R b khi a − b chia hết cho 3. Chứng minh R là quan hệ tương đương và tìm các lớp tương đương.', 'Phản xạ: a − a = 0 chia hết cho 3. Đối xứng: nếu 3 | a − b thì 3 | b − a. Bắc cầu: a − c = (a − b) + (b − c). Có ba lớp: [0], [1], [2].', 'ute-trr-de-2024', 1, 'Đề cuối kỳ 2024 · câu 2'],
          ['Ánh xạ f: ℝ → ℝ, f(x) = 2x + 1 có phải song ánh không? Nếu có, tìm ánh xạ ngược.', 'Có. f(a) = f(b) suy ra a = b (đơn ánh); với mọi y, x = (y − 1)/2 cho f(x) = y (toàn ánh). f⁻¹(y) = (y − 1)/2.']]),
      st('s3', 'Tổ hợp và hệ thức truy hồi', 'Đếm đúng bằng tổ hợp, dùng được nguyên lý Dirichlet và giải hệ thức truy hồi tuyến tính.', 240,
        [['ute-trr-c4', 'tr. 1–36', 'Nguyên lý đếm, Dirichlet và hệ thức truy hồi'], ['ute-trr-n-dem', '', 'Một trang công thức đếm'], ['ute-trr-bt', 'Chương 4', 'Bài tập có hướng dẫn giải']],
        [['Chọn k phần tử không thứ tự từ n phần tử: C(n, k) = n! / (k!(n − k)!).', 'ute-trr-c4', 8, 'Số tổ hợp chập k của n phần tử là C(n, k) = n!/(k!(n − k)!).'],
          ['Hệ thức truy hồi tuyến tính thuần nhất bậc hai: giải phương trình đặc trưng rồi dùng điều kiện đầu để tìm hằng số.', 'ute-trr-c4', 27, 'Nếu phương trình đặc trưng có hai nghiệm phân biệt r₁, r₂ thì aₙ = α·r₁ⁿ + β·r₂ⁿ.']],
        [['Có bao nhiêu xâu nhị phân độ dài 8 có đúng ba bit 1?', 'Chọn 3 vị trí trong 8 cho bit 1: C(8, 3) = 56.', 'ute-trr-de-2024', 2, 'Đề cuối kỳ 2024 · câu 3'],
          ['Giải hệ thức truy hồi aₙ = 5aₙ₋₁ − 6aₙ₋₂ với a₀ = 1, a₁ = 0.', 'Phương trình đặc trưng r² − 5r + 6 = 0 có nghiệm 2 và 3. aₙ = α·2ⁿ + β·3ⁿ; từ a₀, a₁: α = 3, β = −2. Vậy aₙ = 3·2ⁿ − 2·3ⁿ.', 'ute-trr-de-2024', 2, 'Đề cuối kỳ 2024 · câu 4'],
          ['Chứng minh rằng trong 13 người luôn có ít nhất hai người sinh cùng tháng.', 'Có 12 tháng (12 “chuồng”) và 13 người: theo nguyên lý Dirichlet, ít nhất một tháng có hai người.']]),
      st('s4', 'Đồ thị và cây', 'Nhận biết đồ thị Euler, chạy tay Dijkstra và tìm cây khung nhỏ nhất.', 300,
        [['ute-trr-c5', 'trang chiếu 4–52', 'Euler, Hamilton, Dijkstra, cây khung'], ['ute-trr-n-graph', '', 'Lời giải từng bước 18 bài tập đồ thị'], ['ute-trr-n-dijkstra', '', 'Bảng nhãn từng bước trên đồ thị đề 2025']],
        [['Đồ thị liên thông có chu trình Euler khi mọi đỉnh bậc chẵn; có đường đi Euler khi đúng hai đỉnh bậc lẻ.', 'ute-trr-c5', 18, 'Đồ thị liên thông G có chu trình Euler khi và chỉ khi mọi đỉnh của G đều có bậc chẵn.'],
          ['Dijkstra mỗi bước cố định đỉnh có nhãn tạm nhỏ nhất rồi cập nhật các đỉnh kề; chỉ dùng cho trọng số không âm.', 'ute-trr-c5', 31, 'Thuật toán Dijkstra chỉ áp dụng cho đồ thị có trọng số không âm.'],
          ['Cây n đỉnh có n − 1 cạnh. Kruskal thêm cạnh nhỏ nhất không tạo chu trình; Prim mở rộng từ một đỉnh.', 'ute-trr-c5', 44, 'Cây có n đỉnh thì có đúng n − 1 cạnh.']],
        [['Đồ thị G trong đề có chu trình Euler không? Nếu có, hãy chỉ ra.', 'Đếm bậc từng đỉnh: G liên thông và mọi đỉnh bậc chẵn nên có chu trình Euler. Hình vẽ đồ thị và lời giải nằm trong đề và đáp án.', 'ute-trr-de-2023', 2, 'Đề cuối kỳ 2023 · câu 5'],
          ['Tìm đường đi ngắn nhất từ đỉnh s bằng thuật toán Dijkstra.', 'Chạy từng bước, mỗi bước cố định một đỉnh. Bảng nhãn đầy đủ có trong “Bảng chạy tay Dijkstra — đồ thị đề 2025”.', 'ute-trr-de-2025', 2, 'Đề cuối kỳ 2025 · câu 3'],
          ['Tìm cây khung nhỏ nhất của G bằng thuật toán Kruskal.', 'Sắp các cạnh theo trọng số tăng dần, lần lượt thêm cạnh không tạo chu trình cho đến khi đủ n − 1 cạnh.', 'ute-trr-de-2025', 2, 'Đề cuối kỳ 2025 · câu 4'],
          ['Một cây có 10 đỉnh thì có bao nhiêu cạnh? Vì sao?', '9 cạnh: cây n đỉnh có đúng n − 1 cạnh (thêm một cạnh sẽ tạo chu trình, bớt một cạnh sẽ mất liên thông).']]),
      st('s5', 'Đại số Boole', 'Viết dạng chuẩn tắc và rút gọn hàm Boole bằng bìa Karnaugh.', 180,
        [['ute-trr-c6', 'tr. 1–26', 'Hàm Boole, dạng chuẩn tắc, bìa Karnaugh'], ['ute-trr-n-kmap', '', 'Ví dụ từng bước, gồm nhóm bốn góc']],
        [['Trên bìa Karnaugh, gộp các ô 1 thành nhóm 1, 2, 4 hoặc 8 ô kề nhau, kể cả các ô ở mép và bốn góc.', 'ute-trr-c6', 17, 'Các ô ở hai mép đối diện, kể cả bốn góc, được xem là kề nhau.']],
        [['Rút gọn F(x, y, z, t) = Σ(0, 2, 5, 7, 8, 10, 13, 15).', 'Bốn góc (0, 2, 8, 10) cho ȳt̄; nhóm giữa (5, 7, 13, 15) cho yt. F = ȳt̄ + yt.', 'ute-trr-de-2024', 3, 'Đề cuối kỳ 2024 · câu 5'],
          ['Viết dạng chuẩn tắc tuyển của F(x, y) = x → y.', 'x → y đúng ở các bộ (0,0), (0,1), (1,1): F = x̄ȳ + x̄y + xy.']]),
      st('s6', 'Luyện đề tổng hợp', 'Làm trọn đề cũ trong 90 phút, rồi tự chấm theo đáp án đi kèm.', 270,
        [['ute-trr-syl', 'tr. 2–3', 'Cấu trúc đề và cách tính điểm'], ['ute-trr-de-2025', '', 'Đề gần nhất, có đáp án'], ['ute-trr-de-2024', '', 'Có đáp án'], ['ute-trr-de-2023', '', 'Không có đáp án: so lời giải trong Thảo luận']],
        [['Đề cuối kỳ 90 phút, 5 câu tự luận và chiếm 50% điểm học phần.', 'ute-trr-syl', 2, 'Đánh giá: quá trình 30%, giữa kỳ 20%, cuối kỳ 50% (tự luận, 90 phút).'],
          ['Đây là những đề đã ra, không phải dự đoán đề năm nay: đề cương vẫn yêu cầu cả sáu chương.', 'ute-trr-syl', 3, 'Nội dung thi cuối kỳ: toàn bộ sáu chương.']],
        [['Làm trọn đề cuối kỳ 2025 trong 90 phút, không xem tài liệu.', 'Chấm theo đáp án và thang điểm đi kèm đề (trang 3–5). Câu nào dưới nửa số điểm thì quay lại chặng tương ứng.', 'ute-trr-de-2025', 3, 'Đề cuối kỳ 2025'],
          ['Làm trọn đề cuối kỳ 2024 trong 90 phút.', 'Chấm theo đáp án đi kèm đề (trang 3–5).', 'ute-trr-de-2024', 3, 'Đề cuối kỳ 2024']]),
    ],
  };
  nckh.guide = {
    title: 'Từ bức tranh chung đến dữ liệu của nhóm',
    intro: 'Đọc theo thứ tự này để nắm hướng nhận diện bệnh lá lúa: bài tổng quan, mô hình gốc nhóm đang so sánh, cách chạy trên thiết bị, rồi dữ liệu và thí nghiệm của nhóm.',
    builtAt: P(4, 2), reviewed: { by: 'u-ute-hung', at: P(4) },
    stages: [
      st('r1', 'Bức tranh chung', 'Biết lĩnh vực đã làm gì và vì sao kết quả trong phòng thí nghiệm khó giữ khi ra ruộng.', 120,
        [['ute-isl-survey', 'pp. 1–12', 'Survey of 140 studies']],
        [['Fewer than one in five studies evaluate on images taken in the field.', 'ute-isl-survey', 3, 'Of the 140 studies, fewer than one in five evaluate on images taken in the field.']],
        [['Vì sao độ chính xác trong phòng thí nghiệm hiếm khi giữ được ngoài ruộng?', 'Ảnh ngoài ruộng khác ánh sáng và nền; phần lớn nghiên cứu chỉ đánh giá trên ảnh chụp trong phòng.', 'ute-isl-survey', 3, 'Survey 2023 · p. 3']]),
      st('r2', 'Mô hình gốc: YOLOv8 ngoài ruộng', 'Hiểu mô hình gốc, dữ liệu của nó và những trường hợp nó sai.', 90,
        [['ute-isl-yolo', 'pp. 4–8', 'Method, results per disease, failure cases']],
        [['mAP@0.5 drops from 0.91 to 0.78 on images taken in direct sunlight.', 'ute-isl-yolo', 6, 'mAP@0.5 drops from 0.91 to 0.78 on images taken in direct sunlight.']],
        [['Khi nắng gắt, mAP@0.5 của mô hình gốc giảm từ bao nhiêu xuống bao nhiêu?', 'Từ 0,91 xuống 0,78.', 'ute-isl-yolo', 6, 'YOLOv8 2024 · p. 6']]),
      st('r3', 'Chạy trên thiết bị', 'So sánh được độ chính xác, độ trễ và điện năng của các mô hình nhẹ.', 90,
        [['ute-isl-lite', 'pp. 3–7', 'MobileNetV3, EfficientNet-Lite, pruned YOLOv8n on a Raspberry Pi 5']],
        [['The pruned YOLOv8n runs at 11 FPS on a Raspberry Pi 5 at 4.1 W.', 'ute-isl-lite', 5, 'The pruned YOLOv8n runs at 11 FPS on a Raspberry Pi 5 at 4.1 W.']],
        [['YOLOv8n đã cắt tỉa chạy được bao nhiêu khung hình mỗi giây trên Raspberry Pi 5, với điện năng bao nhiêu?', '11 FPS ở 4,1 W.', 'ute-isl-lite', 5, 'Lightweight CNNs 2025 · p. 5']]),
      st('r4', 'Hướng giáo dục', 'Nắm hai bài nền cho hướng thứ hai của nhóm: học máy trong giáo dục.', 120,
        [['ute-isl-kt', '', 'Knowledge tracing benchmark'], ['ute-isl-phobert', '', 'PhoBERT on student feedback']],
        [['Six knowledge-tracing models are benchmarked on submissions from three programming courses.', 'ute-isl-kt', 1, 'We benchmark six knowledge-tracing models on submissions from three programming courses.']],
        [['Bài benchmark knowledge tracing dùng dữ liệu từ đâu?', 'Bài nộp của ba môn lập trình.', 'ute-isl-kt', 1, 'Knowledge Tracing 2024 · p. 1']]),
      st('r5', 'Dữ liệu và thí nghiệm của nhóm', 'Biết tập ảnh v2 được thu thập thế nào và các lần huấn luyện đã cho kết quả gì.', 60,
        [['ute-isl-dataset', '', 'How the 4,800 images were collected and labelled'], ['ute-isl-exp', '', '12 training runs: configuration, mAP, latency']],
        [['Lần chạy 9 (YOLOv8n cắt tỉa 30%) đạt mAP 0,74; lần 11 (MobileNetV3-Small) đạt độ chính xác 0,86.', 'ute-isl-exp', 1, 'Run 9 — YOLOv8n pruned 30%: mAP 0.74. Run 11 — MobileNetV3-Small: accuracy 0.86.']],
        [['Nếu cần chỉ ra vị trí vết bệnh, nên chọn mô hình nào trong hai mô hình nhóm đã thử?', 'YOLOv8n: MobileNetV3 chỉ phân loại, không định vị vết bệnh.']]),
    ],
  };

  /* ── A private conversation scoped to the study group: sharing its answer is an explicit step (Share to …). ── */
  D.convs.unshift({ id: 'ute-c6', owner: 'u-ute-anh', title: 'Quy nạp mạnh trong đề 2025', at: P(0, 2), scope: ['kb-ute-trr'], space: 'sp-ute-trr', messages: [
    { id: 'ute-m11', role: 'user', text: 'Giải thích quy nạp mạnh bằng câu 2 đề cuối kỳ 2025.' },
    { id: 'ute-m12', role: 'assistant', activity: [{ kind: 'search', label: 'Searched Ôn thi Toán rời rạc – UTE', detail: '1 search · 3 relevant passages' }],
      text: 'Câu 2 yêu cầu chứng minh mọi n ≥ 12 viết được thành tổng các số 4 và 5 [1].\n\n- **Bước cơ sở**: kiểm tra n = 12, 13, 14, 15 (12 = 4+4+4, 13 = 4+4+5, 14 = 4+5+5, 15 = 5+5+5) [2].\n- **Bước quy nạp mạnh**: giả sử đúng với mọi k từ 12 đến n, với n ≥ 15. Khi đó n + 1 = (n − 3) + 4 và n − 3 ≥ 12 nên đúng [2].\n\nQuy nạp thường không đủ vì bước n + 1 cần đến n − 3 chứ không phải n [3].',
      citations: [
        cite(1, 'ute-trr-de-2025', 1, 'Câu 2 (2 điểm). Chứng minh rằng mọi số nguyên n ≥ 12 đều viết được thành tổng của các số 4 và 5.'),
        cite(2, 'ute-trr-n-quynap', 2, 'Dạng 3 — bước nhảy k: kiểm tra đủ k trường hợp cơ sở, rồi dùng giả thiết quy nạp cho n − k + 1.'),
        cite(3, 'ute-trr-c2', 17, 'Quy nạp mạnh: giả thiết đúng với mọi k ≤ n, dùng khi P(n + 1) phụ thuộc vào một giá trị nhỏ hơn n.'),
      ] },
  ] });
});

seedWorkspace('ws-finx', () => {
  const P = (d, h = 0) => NOW - d * DAY - h * HOUR;
  const subj = ids => ids.map((id, i) => ({ id, state: 'accepted', primary: i === 0, source: 'llm', conf: 0.9 - i * 0.03 }));
  D.kbs.push({ id: 'kb-fx-guild', name: 'Backend Guild notes', desc: 'Checklists, talk notes and templates written by guild members. Stewards review them before they are published.', color: '#8A5A1F', general: 'workspace', access: { engineer: 'viewer', lead: 'owner', analyst: 'viewer' }, shares: [{ kind: 'user', id: 'u-fx-ha', role: 'owner' }], updated: P(0, 8), created: P(120) });
  const note = (id, name, by, user, topics, summary, upd) => D.docs.push(Object.assign(mkDoc('kb-fx-guild', id, name, { addedBy: by, updated: P(upd), size: 40e3, pages: 3, passages: 18 }), { concepts: subj(topics), lang: 'en', summary, views: 60, ...(user ? { contributed: { by: user, at: P(upd) } } : {}) }));
  note('fx-guild-review', 'Code review checklist — payment services.md', 'Đặng Quốc Huy', 'u-fx-huy', ['t-devex', 't-payments'], 'What reviewers check before approving a change to a payment service: idempotency, retries, money types, logging of personal data.', 6);
  note('fx-guild-idem', 'Talk notes — Designing idempotent consumers.md', 'Trần Minh Khoa', 'u-fx-khoa', ['t-api', 't-reliability'], 'Notes from the October guild talk: dedupe keys, the outbox, and storing the first result.', 11);
  note('fx-guild-retry', 'Retry and backoff cheat sheet.md', 'Nguyễn Hoàng Nam', null, ['t-reliability', 't-api'], 'When to retry, exponential backoff with jitter, retry budgets and what never to retry.', 118);
  note('fx-guild-pmtpl', 'Incident review template.docx', 'Lê Thu Hà', null, ['t-incident'], 'The template the guild uses for blameless incident reviews: timeline, impact, contributing factors, actions.', 119);
  // Documents from other teams' collections, linked as materials: each still needs its own access to open.
  ['fx-pay-postmortem', 'fx-pay-rb-qr', 'fx-sec-incident'].forEach(id => { const d = docById(id); if (d) d.contexts = [...new Set([...(d.contexts || []), 'sp-fx-guild'])]; });

  D.spaces.splice(2, 0, {
    id: 'sp-fx-guild', type: 'practice', name: 'Backend Engineering Guild', code: 'BEG', term: '', color: '#8A5A1F',
    desc: 'Engineers across teams sharing how we build payment-grade backends.',
    purpose: 'Make the same backend decision once: reuse the guild’s decisions, incident lessons and review practice.',
    schedule: 'Design review Thursdays 16:00', memberCount: 57, visibility: 'discoverable', kbs: ['kb-fx-guild', 'kb-fx-eng'],
    members: [{ user: 'u-fx-ha', role: 'steward' }, { user: 'u-fx-nam', role: 'steward' }, { user: 'u-fx-khoa', role: 'member' }, { user: 'u-fx-huy', role: 'member' }, { user: 'u-fx-vy', role: 'member' }, { user: 'u-fx-minh', role: 'member' }],
    pinned: [
      { doc: 'fx-eng-apiguide', note: 'The house rules for APIs, idempotency included.', by: 'u-fx-nam' },
      { doc: 'fx-guild-pmtpl', note: 'Use it for every incident review.', by: 'u-fx-ha' },
      { doc: 'fx-eng-sev', note: 'How we classify incidents before writing a review.', by: 'u-fx-ha' },
    ],
    announcements: [{ id: 'an-fx-guild-1', by: 'u-fx-ha', at: P(3), title: 'Design review moves to Thursdays 16:00', text: 'Post your design document in Discussions by Wednesday. We review two a week; the decisions go into an ADR in Engineering Handbook & Architecture.', pinned: true }],
    posts: [
      { id: 'po-fx-1', kind: 'question', by: 'u-fx-huy', at: P(1, 6), docs: ['fx-eng-adr031', 'fx-pay-postmortem'],
        title: 'Dedupe QR callbacks on the idempotency key or on a payload hash?',
        text: 'The QR outage postmortem says duplicate callbacks were replayed. ADR-031 covers client requests, not provider callbacks. What do other teams do?',
        replies: [
          { id: 're-fx-1', by: 'u-fx-nam', at: P(1, 3), docs: ['fx-eng-apiguide'], text: 'Use the provider’s transaction reference as the key, never a payload hash: providers re-send with a new timestamp, so the hash changes. The API design guidelines say the same in the idempotency section.' },
          { id: 're-fx-2', by: 'u-fx-khoa', at: P(1, 1), docs: ['fx-guild-idem'], text: 'Our consumer stores the reference under a unique constraint and returns the first result. Details are in my talk notes.' },
        ], accepted: 're-fx-1' },
      { id: 'po-fx-2', kind: 'answer', cap: 'lessons', by: 'u-fx-khoa', at: P(0, 8), docs: ['fx-pay-postmortem', 'fx-eng-adr031', 'fx-pay-runbook'],
        title: 'What changed after the QR payments outage',
        text: 'Useful for anyone touching callback consumers.',
        answer: { q: 'What did the QR outage postmortem change in our retry and callback handling?',
          text: 'Three changes came out of the 14 October outage [1]:\n\n- Callbacks are retried with **exponential backoff and jitter**, capped at 5 attempts, instead of a fixed 2-second loop [1].\n- The consumer **deduplicates on the provider reference** before posting to the ledger [1][2].\n- The gateway timeout runbook now starts by checking the depth of the callback queue [3].\n\nA fourth action, a load test for callback bursts, is still open [1].',
          citations: [cite(1, 'fx-pay-postmortem', 2, 'Action items: exponential backoff with jitter, max 5 attempts; deduplicate on provider reference before ledger posting; update the gateway timeout runbook; load test callback bursts (open).'), cite(2, 'fx-eng-adr031', 1, 'The first result for an idempotency key is stored and returned for retries within 24 hours.'), cite(3, 'fx-pay-runbook', 1, 'Step 1: check the depth of the callback queue before restarting any gateway pod.')] },
        confirms: [{ by: 'u-fx-ha', at: P(0, 4) }], replies: [] },
      { id: 'po-fx-3', kind: 'note', by: 'u-fx-vy', at: P(5), docs: ['fx-guild-review'],
        title: 'What we check before merging a change to a ledger consumer',
        text: 'Three items we added to the review checklist after the duplicate-refunds incident: a replay test with the same provider reference, a money type check (no floats), and no personal data in logs.',
        replies: [{ id: 're-fx-3', by: 'u-fx-minh', at: P(4, 20), docs: [], text: 'We adopted the replay test in Cards too. It caught one bug in its first week.' }] },
    ],
    joinRequests: [], created: P(120),
  });
  const st = pathStage;
  D.spaces.find(s => s.id === 'sp-fx-guild').guide = {
    title: 'Four stages to your first payment-grade change',
    intro: 'Start with how the guild reviews a change, then the two rules every payment service follows, what incidents taught us, and the decisions already on record.',
    builtAt: P(120), reviewed: { by: 'u-fx-ha', at: P(119) },
    stages: [
      st('g1', 'How the guild reviews a change', 'Know what a reviewer checks before approving a change to a payment service.', 45,
        [['fx-guild-review', '', 'The checklist reviewers use']],
        [['Reviewers check idempotency, retries, money types and personal data in logs before approving.', 'fx-guild-review', 1, 'Before approving: idempotency on every write, bounded retries, no floats for money, no personal data in logs.']],
        [['Name the four things a reviewer checks before approving a change to a payment service.', 'Idempotency on every write, bounded retries, money types (no floats) and no personal data in logs.', 'fx-guild-review', 1, 'Code review checklist · p. 1']]),
      st('g2', 'Idempotency and retries', 'Make a write safe to repeat, and retry only what is safe to retry.', 90,
        [['fx-eng-adr031', '', 'The decision on idempotency keys'], ['fx-guild-idem', '', 'Talk notes: dedupe keys and the outbox'], ['fx-guild-retry', '', 'When to retry and what never to retry']],
        [['Every POST to a payment API carries an idempotency key; a repeat returns the first result.', 'fx-eng-adr031', 1, 'All POST requests to payment APIs must carry an Idempotency-Key; a repeated key returns the stored first response.'],
          ['Retry with exponential backoff and jitter, within a retry budget; never retry a request that may have moved money without its key.', 'fx-guild-retry', 1, 'Exponential backoff with jitter, within a retry budget. Never retry a money-moving call without its idempotency key.']],
        [['A provider re-sends a callback with a new timestamp. What do you deduplicate on?', 'The provider’s transaction reference, never a payload hash: the hash changes when the timestamp does.'],
          ['What does a payment API return when it receives a key it has seen before?', 'The stored first response, without doing the work again.', 'fx-eng-adr031', 1, 'ADR-031 · p. 1']]),
      st('g3', 'Learning from incidents', 'Write a blameless incident review, and know what the last outage changed.', 60,
        [['fx-guild-pmtpl', '', 'The template for every review'], ['fx-pay-postmortem', '', 'The QR payments outage, 14 Oct'], ['fx-sec-incident', '', 'Severity levels and who to call']],
        [['The QR outage changed callback retries to exponential backoff with jitter, capped at 5 attempts.', 'fx-pay-postmortem', 2, 'Action items: exponential backoff with jitter, max 5 attempts; deduplicate on provider reference before ledger posting.']],
        [['After the QR outage, how many times is a callback retried?', 'At most 5 attempts, with exponential backoff and jitter.', 'fx-pay-postmortem', 2, 'QR outage postmortem · p. 2']]),
      st('g4', 'Decisions on record', 'Know the architecture decisions new work must follow.', 45,
        [['fx-eng-adr027', '', 'Event-driven ledger updates']],
        [['Ledger balances change only through events; services never write balances directly.', 'fx-eng-adr027', 1, 'Ledger balances are updated only by consuming LedgerEntryPosted events.']],
        [['Can a service write a ledger balance directly?', 'No: balances change only by consuming ledger events.', 'fx-eng-adr027', 1, 'ADR-027 · p. 1']]),
    ],
  };
});
