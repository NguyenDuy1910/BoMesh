'use strict';
/* Community seeds (docs/COMMUNITY.md). Loaded after campus.js and knowledge.js; adds to the existing workspaces through
   seedWorkspace(), never replaces them. Admin seeds the knowledge; AI and members grow the community: every space here
   starts from documents its admin added on the day it was created (no `contributed`), and everything after that — documents
   members contributed, content they made with the assistant, discussions — carries who and when, so the preview can show the
   same space on its first day (Prototype bar → Journeys → Community lifecycle).
     UTE  · Ôn thi Toán rời rạc – UTE (study group, open)       a course community: units from the syllabus, past-exam practice
     UTE  · Nhóm nghiên cứu Hệ thống Thông minh (research)     a research community: literature, comparisons, discussions
     Finx · Backend Engineering Guild (community of practice)  decisions, incident lessons, review practice
     Finx · AWS Solutions Architect – Associate (study group)  a certification community: units from the exam guide
   All content here is fictional mock data: exam papers, answer keys, papers, practice sets, postmortems and people are invented.
   Space fields used by the community: template ('learning'), illustrative (its academic or certification content is mock),
   desc (description), purpose (what members come to do),
   learning { basis { kind: syllabus | guide | derived, doc?, label? } (what the unit order follows), organizedAt,
     reviewed { by, at } | null, findings [{ kind: structure | practice | gap | conflict | outdated, text, docs }] (what the
     assistant understood about the documents), units [{ id, title, summary, minutes, concepts, docs [{ doc, pages, why }],
     points [{ text, cite { item, page, quote } }], examples [{ title, text, cite }], practice and more [{ id, origin: source |
     ai, type: choice | short | open, q, choices?, correct?, accept?, hint, answer, explain, from? { doc, page, label } (an
     exercise in a document) | basis? { doc, page } (written by the assistant from that passage), revisit? (index into points)
    }], background? (general knowledge, not from the documents), lesson? (the unit taught concept by concept: see seedUnit) }] }
    (features/space-learning.js; seedUnit / seedPractice),
  progress { [userId]: { last, units { [unitId]: { opened, understood?, attempts { [practiceId]: { result, hint, at } },
    checks? { [conceptId]: { result: correct | incorrect | skipped, at } } } } } }
   (each member's own, never aggregated), pinned [{ doc, note, by }] (shown first in Documents),
   posts [{ id, kind: question | note | answer | solution | correction, unit, cap (the capability that made an answer), by, at,
   title, text, docs, replies [{ id, by, at, text, docs }], accepted, answer { q, text, citations }, practice (a solution's
   item), point (a correction's key point), confirms [{ by, at }] (members who compared it with its sources) }].
   Documents members added after creation carry contributed { by, at }. D.learningSamples { uploads, thin, updates } holds what
   the setup and update flows add in the prototype: DocSpecs, not in D.docs until the feature materialises them. */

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
/** A learning unit (features/space-learning.js). Tuples keep the seeds readable: docs [[doc, pages, why]], points [[text, doc,
    page, quote]], examples [[title, text, doc, page, quote]]; practice and more are seedPractice items, numbered `${id}-p${n}`
    and `${id}-m${n}`. lesson (optional) teaches the unit concept by concept, each built from one source passage:
    { title, why, point (the key idea it teaches), source [doc, page, quote] (verbatim), explain, simpler (the assistant's
    words), example? { title, cite [doc, page, quote], steps [[ask?, text]] } (an example in examples with the same cite
    isn't listed again), pitfall?,
    check [q, choices, correct, explain] (a quick check the assistant wrote from the passage) }, numbered `${id}-c${n}`. */
const seedUnit = ({ id, title, summary, minutes, concepts, docs, points, examples = [], practice, more, background, lesson }) => ({
  id, title, summary, minutes, concepts,
  docs: docs.map(([doc, pages, why]) => ({ doc, pages, why })),
  points: points.map(([text, item, page, quote]) => ({ text, cite: { item, page, quote } })),
  examples: examples.map(([t, text, item, page, quote]) => ({ title: t, text, cite: { item, page, quote } })),
  practice: practice.map((p, i) => ({ id: `${id}-p${i + 1}`, ...p })),
  more: more.map((p, i) => ({ id: `${id}-m${i + 1}`, ...p })),
  ...(background ? { background } : {}),
  ...(lesson ? { lesson: lesson.map((c, i) => ({
    id: `${id}-c${i + 1}`, title: c.title, why: c.why, point: c.point, explain: c.explain, simpler: c.simpler, pitfall: c.pitfall || '',
    source: { item: c.source[0], page: c.source[1], quote: c.source[2] },
    ...(c.example ? { example: { title: c.example.title, cite: { item: c.example.cite[0], page: c.example.cite[1], quote: c.example.cite[2] }, steps: c.example.steps.map(([ask, text]) => ({ ask, text })) } } : {}),
    check: { q: c.check[0], choices: c.check[1], correct: c.check[2], explain: c.check[3] },
  })) } : {}),
});
/** Practice items: choice(q, choices, correct, o), short(q, accept, o), open(q, o). o: { hint, answer, explain, revisit?, and
    from: [doc, page, label] (the exercise appears in that document) or basis: [doc, page] (the assistant wrote it from that passage) }. */
const seedPractice = (() => {
  const item = (type, q, { from, basis, ...o }) => ({ origin: from ? 'source' : 'ai', type, q, ...o,
    ...(from ? { from: { doc: from[0], page: from[1], label: from[2] } } : { basis: { doc: basis[0], page: basis[1] } }) });
  return {
    choice: (q, choices, correct, o) => item('choice', q, { choices, correct, ...o }),
    short: (q, accept, o) => item('short', q, { accept, ...o }),
    open: (q, o) => item('open', q, o),
  };
})();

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
      { id: 'po-isl-1', kind: 'answer', unit: 'r1', cap: 'literature', by: 'u-ute-khoa', at: P(2, 3), docs: ['ute-isl-survey', 'ute-isl-yolo', 'ute-isl-lite'],
        title: 'Tổng quan: nhận diện bệnh lá lúa ngoài ruộng', text: 'Mình nhờ trợ lý tổng hợp ba bài nền tảng để viết phần Related work. Đã đọc lại phần số liệu.',
        answer: { q: 'Tổng quan các bài về nhận diện bệnh lá lúa ngoài ruộng: phương pháp, dữ liệu, kết quả và điểm khác biệt.',
          text: '## Từng bài\n- **Khảo sát 2023**: tổng hợp 140 nghiên cứu; độ chính xác trong phòng thí nghiệm hiếm khi giữ được ngoài ruộng vì ánh sáng và nền ảnh khác [1].\n- **YOLOv8 (2024)**: tinh chỉnh trên 6.200 ảnh chụp ngoài ruộng, bốn loại bệnh; báo cáo mAP@0.5 theo từng bệnh và các lỗi khi nắng gắt [2].\n- **CNN gọn nhẹ (2025)**: so sánh MobileNetV3, EfficientNet-Lite và YOLOv8n đã cắt tỉa trên Raspberry Pi 5 về độ chính xác, độ trễ và điện năng [3].\n## Điểm thống nhất\n- Dữ liệu chụp ngoài ruộng quan trọng hơn kiến trúc mô hình [1][2].\n## Điểm khác biệt\n- Bài 2024 tối ưu độ chính xác; bài 2025 chấp nhận giảm độ chính xác để chạy được trên thiết bị [2][3].',
          citations: [cite(1, 'ute-isl-survey', 3, 'Of the 140 studies, fewer than one in five evaluate on images taken in the field.'), cite(2, 'ute-isl-yolo', 6, 'mAP@0.5 drops from 0.91 to 0.78 on images taken in direct sunlight.'), cite(3, 'ute-isl-lite', 5, 'The pruned YOLOv8n runs at 11 FPS on a Raspberry Pi 5 at 4.1 W.')] },
        confirms: [{ by: 'u-ute-thao', at: P(2) }], replies: [{ id: 're-isl-1', by: 'u-ute-thao', at: P(2), docs: [], text: 'Số liệu khớp với bản gốc. Phần “Điểm khác biệt” nên thêm bài benchmark knowledge tracing nếu mở rộng sang giáo dục.' }] },
      { id: 'po-isl-2', kind: 'answer', unit: 'r3', cap: 'compare', by: 'u-ute-thao', at: P(1, 2), docs: ['ute-isl-lite', 'ute-isl-exp'],
        title: 'YOLOv8n hay MobileNetV3 cho thiết bị ngoài ruộng?', text: 'So sánh bài 2025 với nhật ký thí nghiệm tháng 10 của nhóm.',
        answer: { q: 'So sánh YOLOv8n và MobileNetV3 theo bài 2025 và nhật ký thí nghiệm của nhóm.',
          text: '| | YOLOv8n (cắt tỉa) | MobileNetV3 |\n|---|---|---|\n| Theo bài 2025 | 11 FPS, 4,1 W trên Raspberry Pi 5 [1] | nhanh hơn nhưng chỉ phân loại, không định vị vết bệnh [1] |\n| Thí nghiệm của nhóm | mAP 0,74 trên tập v2 [2] | độ chính xác 0,86, không có khung vết bệnh [2] |\n\nNếu cần chỉ ra vị trí vết bệnh, YOLOv8n là lựa chọn duy nhất trong hai; nếu chỉ cần cảnh báo có bệnh, MobileNetV3 nhẹ hơn [1][2].',
          citations: [cite(1, 'ute-isl-lite', 5, 'The pruned YOLOv8n runs at 11 FPS on a Raspberry Pi 5 at 4.1 W.'), cite(2, 'ute-isl-exp', 1, 'Run 9 — YOLOv8n pruned 30%: mAP 0.74. Run 11 — MobileNetV3-Small: accuracy 0.86.')] },
        confirms: [], replies: [] },
      { id: 'po-isl-3', kind: 'question', unit: 'r2', by: 'u-ute-khoa', at: P(0, 6), docs: ['ute-isl-yolo', 'ute-isl-exp'],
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
      { id: 'po-trr-sg', kind: 'answer', unit: 's4', cap: 'study-guide', by: 'u-ute-khoa', at: P(5, 4), docs: ['ute-trr-c5', 'ute-trr-n-graph'],
        title: 'Đề cương ôn tập Chương 5 — Đồ thị và cây', text: 'Soạn cùng trợ lý từ bài giảng Chương 5 và lời giải bài tập; mình đã đọc lại từng mục.',
        answer: { q: 'Soạn đề cương ôn tập phần Đồ thị & cây từ bài giảng Chương 5 và lời giải bài tập Chương 5.',
          text: '## 1. Biểu diễn đồ thị\n- Ma trận kề và danh sách kề; đồ thị có hướng, vô hướng và có trọng số [1].\n## 2. Euler và Hamilton\n- **Chu trình Euler**: đồ thị liên thông và mọi đỉnh bậc chẵn; **đường đi Euler**: đúng hai đỉnh bậc lẻ [1].\n- **Hamilton** không có điều kiện cần và đủ đơn giản; định lý Dirac dùng để khẳng định [1].\n## 3. Đường đi ngắn nhất — Dijkstra\n- Mỗi bước cố định đỉnh có nhãn tạm nhỏ nhất rồi cập nhật các đỉnh kề; chỉ dùng cho trọng số không âm [1].\n- Ví dụ chạy tay từng bước: bài 7 [2].\n## 4. Cây và cây khung nhỏ nhất\n- Cây n đỉnh có đúng n − 1 cạnh [1]. **Kruskal** thêm cạnh nhỏ nhất không tạo chu trình; **Prim** mở rộng từ một đỉnh [1].\n- Lời giải mẫu cả hai thuật toán trên cùng một đồ thị: bài 15–16 [2].',
          citations: [cite(1, 'ute-trr-c5', 4, 'Chương 5 gồm: biểu diễn đồ thị; đồ thị Euler và Hamilton; đường đi ngắn nhất (Dijkstra); cây và cây khung nhỏ nhất (Kruskal, Prim).'), cite(2, 'ute-trr-n-graph', 3, 'Bài 7 — chạy Dijkstra từ đỉnh a: bảng nhãn qua 6 bước. Bài 15–16 — Kruskal và Prim trên cùng đồ thị G.')] },
        confirms: [{ by: 'u-ute-vy', at: P(5) }, { by: 'u-ute-linh', at: P(3) }], replies: [] },
      { id: 'po-trr-pq', kind: 'answer', unit: 's1', cap: 'practice', by: 'u-ute-huy', at: P(3, 2), docs: ['ute-trr-de-2023', 'ute-trr-de-2025', 'ute-trr-gk-2025', 'ute-trr-c2'],
        title: 'Câu luyện tập Logic & chứng minh từ đề 2023–2025', text: 'Ba câu đầu là câu gốc trong đề; hai câu cuối trợ lý soạn thêm theo dạng trong Chương 2.',
        answer: { q: 'Cho mình câu luyện tập về Logic & chứng minh từ các đề đã chọn, ưu tiên câu có sẵn trong đề.',
          text: '## Câu gốc trong đề\n- **Câu 1.** Chứng minh rằng (p → q) ∧ (q → r) → (p → r) là hằng đúng. Đề cuối kỳ 2023, câu 1 [1]\n- **Câu 2.** Chứng minh rằng mọi số nguyên n ≥ 12 đều viết được thành tổng của các số 4 và 5. Đề cuối kỳ 2025, câu 2 [2]\n- **Câu 3.** Viết phủ định của ∀x ∃y (x + y = 0) và cho biết giá trị chân lý trên ℤ. Đề giữa kỳ 2025, câu 1 [3]\n## Luyện thêm (do trợ lý soạn)\n- **Câu 4.** Chứng minh bằng quy nạp: 1 + 3 + … + (2n − 1) = n² với mọi n ≥ 1 [4]\n- **Câu 5.** Chứng minh mọi n ≥ 8 viết được thành tổng các số 3 và 5 bằng quy nạp mạnh [4]\n\nĐây là câu đã ra và câu luyện thêm, không phải dự đoán đề năm nay.',
          citations: [cite(1, 'ute-trr-de-2023', 1, 'Câu 1 (2 điểm). Chứng minh rằng (p → q) ∧ (q → r) → (p → r) là hằng đúng.'), cite(2, 'ute-trr-de-2025', 1, 'Câu 2 (2 điểm). Chứng minh rằng mọi số nguyên n ≥ 12 đều viết được thành tổng của các số 4 và 5.'), cite(3, 'ute-trr-gk-2025', 1, 'Câu 1. Viết phủ định của mệnh đề ∀x ∃y (x + y = 0) và cho biết giá trị chân lý của nó trên tập số nguyên.'), cite(4, 'ute-trr-c2', 17, 'Quy nạp mạnh: giả thiết đúng với mọi k ≤ n, dùng khi P(n + 1) phụ thuộc vào một giá trị nhỏ hơn n.')] },
        confirms: [{ by: 'u-ute-khoa', at: P(2) }], replies: [{ id: 're-trr-5', by: 'u-ute-linh', at: P(2, 6), docs: ['ute-trr-n-quynap'], text: 'Câu 5 giống dạng 3 trong ghi chú quy nạp của Vy, làm xong có thể so lời giải ở đó.' }] },
      { id: 'po-trr-2', kind: 'answer', unit: 's4', cap: 'exam-analysis', by: 'u-ute-anh', at: P(1, 4), docs: ['ute-trr-de-2023', 'ute-trr-de-2025', 'ute-trr-de-2024', 'ute-trr-syl'],
        title: 'Các dạng bài đồ thị trong đề cuối kỳ 2023–2025',
        text: 'Mình hỏi trợ lý để biết nên ôn phần đồ thị thế nào. Mọi người kiểm tra lại nguồn giúp nhé.',
        answer: { q: 'Đề cuối kỳ 2023–2025 có những dạng bài đồ thị nào?',
          text: 'Trong ba đề cuối kỳ, phần đồ thị có ba dạng:\n\n- **Đường đi ngắn nhất bằng Dijkstra** trên đồ thị có trọng số — đề 2023 câu 4 và đề 2025 câu 3 [1][2].\n- **Đồ thị Euler và Hamilton**, chỉ ra chu trình — đề 2023 câu 5 [1].\n- **Cây khung nhỏ nhất** bằng Kruskal hoặc Prim — đề 2025 câu 4 [2].\n\nĐề 2024 không có câu về đồ thị [3]. Đây là các dạng **đã xuất hiện** trong đề cũ, không phải dự đoán đề năm nay; đề cương vẫn yêu cầu học toàn bộ Chương 5 [4].',
          citations: [cite(1, 'ute-trr-de-2023', 2, 'Câu 4 (2 điểm). Dùng thuật toán Dijkstra tìm đường đi ngắn nhất từ a đến z trên đồ thị G. Câu 5 (2 điểm). G có chu trình Euler không? Nếu có, hãy chỉ ra.'), cite(2, 'ute-trr-de-2025', 2, 'Câu 3 (2 điểm). Tìm đường đi ngắn nhất từ đỉnh s bằng thuật toán Dijkstra. Câu 4 (1,5 điểm). Tìm cây khung nhỏ nhất của G bằng thuật toán Kruskal.'), cite(3, 'ute-trr-de-2024', 1, 'Đề thi gồm 5 câu: logic mệnh đề, quan hệ tương đương, bài toán đếm, hệ thức truy hồi và rút gọn hàm Boole.'), cite(4, 'ute-trr-syl', 3, 'Chương 5. Đồ thị và cây (9 tiết): đồ thị Euler và Hamilton, đường đi ngắn nhất, cây, cây khung nhỏ nhất.')] },
        confirms: [{ by: 'u-ute-vy', at: P(1, 1) }],
        replies: [{ id: 're-trr-3', by: 'u-ute-vy', at: P(1, 1), docs: [], text: 'Mình đã đối chiếu với ba đề gốc, trích dẫn khớp.' }] },
      { id: 'po-trr-1', kind: 'question', unit: 's1', by: 'u-ute-huy', at: P(2, 3), docs: ['ute-trr-de-2025', 'ute-trr-c2'],
        title: 'Khi nào nên dùng quy nạp mạnh thay vì quy nạp thường?',
        text: 'Câu 2 đề cuối kỳ 2025: chứng minh mọi số nguyên n ≥ 12 viết được thành tổng các số 4 và 5. Mình làm quy nạp thường thì bị kẹt ở bước n → n + 1. Có cách nhận biết trước không?',
        replies: [
          { id: 're-trr-1', by: 'u-ute-vy', at: P(2, 1), docs: ['ute-trr-n-quynap'], text: 'Khi bước chứng minh cho n + 1 cần đến một giá trị nhỏ hơn n (ở đây là n − 3), quy nạp thường không đủ. Chương 2 mục 2.4 có đúng dạng này; ghi chú “5 dạng chứng minh quy nạp” có lời giải mẫu.' },
          { id: 're-trr-2', by: 'u-ute-khoa', at: P(1, 20), docs: [], text: 'Bổ sung: bước nhảy là 4 nên phải kiểm tra đủ bốn trường hợp cơ sở 12, 13, 14 và 15.' },
        ], accepted: 're-trr-1' },
      { id: 'po-trr-3', kind: 'note', unit: 's4', by: 'u-ute-khoa', at: P(3), docs: ['ute-trr-c5', 'ute-trr-n-graph'],
        title: 'Mẹo nhận biết nhanh đồ thị Euler và Hamilton',
        text: 'Euler: đồ thị liên thông, mọi đỉnh bậc chẵn thì có chu trình Euler; đúng hai đỉnh bậc lẻ thì có đường đi Euler. Hamilton không có điều kiện cần và đủ đơn giản: dùng định lý Dirac hoặc Ore để khẳng định, muốn phủ định thì tìm đỉnh cắt. Ví dụ đầy đủ trong lời giải bài tập Chương 5.',
        replies: [] },
      { id: 'po-trr-4', kind: 'question', unit: 's5', by: 'u-ute-anh', at: P(0, 5), docs: ['ute-trr-de-2024', 'ute-trr-n-kmap'],
        title: 'Câu 5 đề 2024: rút gọn ra khác đáp án',
        text: 'Đề: rút gọn F(x, y, z, t) = Σ(0, 2, 5, 7, 8, 10, 13, 15). Mình được F = yt + x̄ȳt̄ + xȳt̄, còn đáp án là F = ȳt̄ + yt. Có phải mình chưa gộp nhóm bốn ô ở bốn góc không?',
        replies: [] },
      { id: 'po-trr-5', kind: 'solution', unit: 's5', practice: 's5-p1', by: 'u-ute-khoa', at: P(0, 3), docs: ['ute-trr-de-2024', 'ute-trr-n-kmap'],
        title: 'Lời giải của mình: câu 5 đề 2024 (bìa Karnaugh)',
        text: 'Mình vẽ bìa với hàng xy và cột zt theo thứ tự 00, 01, 11, 10. Tám ô 1 tạo thành hai tế bào 4 ô:\n- Bốn góc: ô 0, 2, 8, 10, chung y = 0 và t = 0 → ȳt̄.\n- Bốn ô giữa: ô 5, 7, 13, 15, chung y = 1 và t = 1 → yt.\nVậy F = ȳt̄ + yt, khớp đáp án. Hai hạng x̄ȳt̄ + xȳt̄ vẫn đúng giá trị nhưng chưa gộp hết: gộp lại chính là tế bào bốn góc.',
        replies: [], confirms: [] },
    ],
    created: P(45),
  });

  /* ── Learning (features/space-learning.js): what the assistant organised from each community's documents: what it found in
     them, and units to Understand, Practice and Review. A unit's documents are read in order (pages, why); its points and
     examples cite them; each practice item says where it comes from (an exercise in a document, or written by the assistant
     from a passage). Documents members add later join the unit they belong to. ── */
  const unit = seedUnit, { choice, short, open } = seedPractice;
  Object.assign(D.spaces.find(s => s.id === 'sp-ute-trr'), {
    template: 'learning', illustrative: true,
    learning: {
      basis: { kind: 'syllabus', doc: 'ute-trr-syl', label: 'Đề cương học phần MATH1301' },
      organizedAt: P(45), reviewed: { by: 'u-ute-vy', at: P(44) },
      findings: [
        { kind: 'structure', text: 'Đi theo sáu chương của đề cương MATH1301; Chương 1 và 2 gộp thành phần Logic và chứng minh, phần cuối là luyện đề.', docs: ['ute-trr-syl'] },
        { kind: 'practice', text: 'Có 4 đề đã ra: cuối kỳ 2023, 2024, 2025 và giữa kỳ 2025. Đề cuối kỳ 2024 và 2025 có đáp án; đề cuối kỳ 2023 không kèm đáp án.', docs: ['ute-trr-de-2023', 'ute-trr-de-2024', 'ute-trr-de-2025', 'ute-trr-gk-2025'] },
        { kind: 'practice', text: 'Bộ 120 bài tập theo chương chỉ có hướng dẫn giải cho các bài đánh dấu sao.', docs: ['ute-trr-bt'] },
        { kind: 'gap', text: 'Chương 6 (Đại số Boole) ít bài có lời giải: ngoài đáp án các đề cuối kỳ, chỉ có ghi chú bìa Karnaugh của một thành viên.', docs: ['ute-trr-c6', 'ute-trr-n-kmap'] },
        { kind: 'gap', text: 'Đề luyện của lớp chất lượng cao nằm trong bộ sưu tập giới hạn: chỉ lớp CLC mở được, nên không dùng cho phần luyện tập.', docs: ['ute-trr-clc-1'] },
      ],
      units: [
        unit({ id: 's1', title: 'Logic và chứng minh', minutes: 240,
          summary: 'Đọc và viết được mệnh đề có lượng từ, kiểm tra một công thức là hằng đúng và chọn đúng cách chứng minh, nhất là quy nạp mạnh.',
          concepts: ['Hằng đúng', 'Phủ định mệnh đề có lượng từ', 'Quy nạp toán học', 'Quy nạp mạnh'],
          docs: [['ute-trr-c1', 'tr. 1–34', 'Mệnh đề, vị từ và lượng từ'], ['ute-trr-c2', 'tr. 1–28', 'Các phương pháp chứng minh và quy nạp'], ['ute-trr-n-quynap', '', 'Năm dạng quy nạp hay gặp trong đề, có lời giải mẫu']],
          points: [
            ['Một công thức là hằng đúng khi nó đúng với mọi dòng của bảng chân trị; với ba biến, bảng có 8 dòng.', 'ute-trr-c1', 9, 'Công thức hằng đúng là công thức nhận giá trị đúng với mọi bộ giá trị của các biến mệnh đề.'],
            ['Phủ định đổi ∀ thành ∃ và ngược lại, rồi phủ định vị từ bên trong.', 'ute-trr-c1', 23, '¬∀x P(x) ≡ ∃x ¬P(x) và ¬∃x P(x) ≡ ∀x ¬P(x).'],
            ['Chứng minh quy nạp có hai bước: bước cơ sở và bước quy nạp P(n) → P(n + 1); thiếu bước nào thì lời giải chưa hoàn chỉnh.', 'ute-trr-c2', 6, 'Nguyên lý quy nạp: nếu P(1) đúng và P(n) → P(n + 1) đúng với mọi n ≥ 1 thì P(n) đúng với mọi n ≥ 1.'],
            ['Dùng quy nạp mạnh khi bước chứng minh cho n + 1 cần một giá trị nhỏ hơn n; kiểm tra đủ các trường hợp cơ sở.', 'ute-trr-c2', 17, 'Quy nạp mạnh: giả thiết đúng với mọi k ≤ n, dùng khi P(n + 1) phụ thuộc vào một giá trị nhỏ hơn n.'],
          ],
          examples: [
            ['Chứng minh tương đương bằng các luật logic', '¬(p ∨ (¬p ∧ q)) ≡ ¬p ∧ ¬(¬p ∧ q) (De Morgan) ≡ ¬p ∧ (p ∨ ¬q) (De Morgan, phủ định kép) ≡ (¬p ∧ p) ∨ (¬p ∧ ¬q) (phân phối) ≡ F ∨ (¬p ∧ ¬q) ≡ ¬p ∧ ¬q. Mỗi bước ghi rõ luật đã dùng, không cần lập bảng chân trị.', 'ute-trr-c1', 14, 'Ví dụ 1.7. Chứng minh ¬(p ∨ (¬p ∧ q)) ≡ ¬p ∧ ¬q bằng các luật tương đương logic.'],
            ['Quy nạp: tổng 1 + 2 + … + n', 'Cơ sở n = 1: vế trái bằng 1, vế phải 1·2/2 = 1. Bước quy nạp: giả sử 1 + 2 + … + k = k(k + 1)/2. Cộng (k + 1) vào hai vế: k(k + 1)/2 + (k + 1) = (k + 1)(k + 2)/2, đúng là công thức với n = k + 1.', 'ute-trr-c2', 8, 'Ví dụ 2.5. Chứng minh rằng 1 + 2 + … + n = n(n + 1)/2 với mọi số nguyên dương n.'],
          ],
          lesson: [
            { title: 'Hằng đúng và bảng chân trị', point: 0,
              why: 'Nhiều câu trong đề yêu cầu chứng minh một công thức là hằng đúng.',
              source: ['ute-trr-c1', 9, 'Công thức hằng đúng là công thức nhận giá trị đúng với mọi bộ giá trị của các biến mệnh đề. Với n biến mệnh đề, bảng chân trị có 2ⁿ dòng.'],
              explain: 'Mỗi biến mệnh đề chỉ nhận hai giá trị, đúng (T) hoặc sai (F), nên n biến cho 2ⁿ cách gán. Bảng chân trị liệt kê đủ mọi cách gán đó. Công thức là hằng đúng khi cột kết quả đúng ở mọi dòng; chỉ cần một dòng sai là không phải.',
              simpler: 'Coi mỗi dòng của bảng là một trường hợp có thể xảy ra. Hằng đúng nghĩa là: rơi vào trường hợp nào thì công thức vẫn đúng. Hai biến có 4 trường hợp, ba biến có 8.',
              example: { title: 'Chứng minh p → (p ∨ q) là hằng đúng', cite: ['ute-trr-c1', 10, 'Ví dụ 1.3. Chứng minh p → (p ∨ q) là hằng đúng.'], steps: [
                ['Công thức có mấy biến, và bảng cần bao nhiêu dòng?', 'Hai biến p, q nên bảng có 2² = 4 dòng: TT, TF, FT, FF.'],
                ['Tính cột p ∨ q trước. Nó sai ở dòng nào?', 'p ∨ q chỉ sai khi cả p và q đều sai, tức dòng FF. Ba dòng còn lại đúng.'],
                ['Bây giờ tính p → (p ∨ q). Phép kéo theo chỉ sai khi nào?', 'A → B chỉ sai khi A đúng mà B sai. Ở hai dòng p đúng thì p ∨ q cũng đúng; ở hai dòng p sai thì phép kéo theo luôn đúng. Không dòng nào sai.'],
                ['', 'Cột cuối đúng ở cả 4 dòng, nên p → (p ∨ q) là hằng đúng.'],
              ] },
              pitfall: 'Lập thiếu dòng (ba biến phải đủ 8 dòng), hoặc nhầm hằng đúng với “đúng ở ít nhất một dòng”.',
              check: ['Một công thức có 3 biến mệnh đề. Bảng chân trị của nó có bao nhiêu dòng?', ['3', '6', '8', '9'], 2, 'Mỗi biến có 2 giá trị, nên 3 biến cho 2 · 2 · 2 = 2³ = 8 cách gán, tức 8 dòng.'] },
            { title: 'Phủ định mệnh đề có lượng từ', point: 1,
              why: 'Viết đúng phủ định là bước đầu của chứng minh phản chứng, và có trong đề giữa kỳ.',
              source: ['ute-trr-c1', 23, 'Phủ định của mệnh đề có lượng từ: ¬∀x P(x) ≡ ∃x ¬P(x) và ¬∃x P(x) ≡ ∀x ¬P(x). Với nhiều lượng từ, áp dụng lần lượt từ trái sang phải.'],
              explain: '“Không phải mọi x đều có tính chất P” nghĩa là “có ít nhất một x không có P”: ¬∀ thành ∃¬. Ngược lại, “không có x nào có P” nghĩa là “mọi x đều không có P”: ¬∃ thành ∀¬. Khi có nhiều lượng từ, đưa dấu ¬ từ ngoài vào trong, đổi loại từng lượng từ nó đi qua, cuối cùng phủ định vị từ.',
              simpler: 'Phủ định của “Mọi bạn trong lớp đều đậu” là “Có ít nhất một bạn rớt”, không phải “Mọi bạn đều rớt”. Chỉ cần một ví dụ ngược là câu “mọi” đã sai.',
              example: { title: 'Viết phủ định của ∃x ∀y (x·y = y)', cite: ['ute-trr-c1', 24, 'Ví dụ 1.12. Viết phủ định của ∃x ∀y (x·y = y).'], steps: [
                ['Lượng từ ngoài cùng là gì? Dấu ¬ đi qua nó thì nó thành gì?', '¬∃x ∀y (x·y = y) ≡ ∀x ¬∀y (x·y = y): ∃x đổi thành ∀x, dấu ¬ đi vào trong.'],
                ['Dấu ¬ đang đứng trước lượng từ nào? Làm tiếp tương tự.', '≡ ∀x ∃y ¬(x·y = y): ∀y đổi thành ∃y.'],
                ['', '≡ ∀x ∃y (x·y ≠ y): cuối cùng phủ định vị từ, “=” thành “≠”.'],
              ] },
              pitfall: 'Chỉ đổi lượng từ đầu tiên rồi dừng, hoặc quên phủ định vị từ ở cuối. Lượng từ nào dấu ¬ đi qua cũng phải đổi loại.',
              check: ['Phủ định của ∀x (x² ≥ 0) là gì?', ['∀x (x² < 0)', '∃x (x² < 0)', '∃x (x² ≥ 0)', '∀x (x² ≤ 0)'], 1, '∀ đổi thành ∃, và “≥ 0” đổi thành “< 0”. Chọn ∀x (x² < 0) là lỗi hay gặp: quên đổi lượng từ.'] },
            { title: 'Quy nạp toán học', point: 2,
              why: 'Phần lớn câu chứng minh trong đề cuối kỳ dùng quy nạp.',
              source: ['ute-trr-c2', 6, 'Nguyên lý quy nạp: nếu P(1) đúng và P(n) → P(n + 1) đúng với mọi n ≥ 1 thì P(n) đúng với mọi n ≥ 1.'],
              explain: 'Để chứng minh P(n) đúng với mọi n ≥ n₀ cần hai việc: P(n₀) đúng (bước cơ sở), và nếu P(k) đúng thì P(k + 1) đúng, với k ≥ n₀ bất kỳ (bước quy nạp). Hai việc này kéo theo P đúng lần lượt với n₀, n₀ + 1, n₀ + 2, …, tức với mọi n ≥ n₀.',
              simpler: 'Giống xếp domino: đẩy được quân đầu tiên (bước cơ sở), và quân nào đổ cũng làm quân kế tiếp đổ (bước quy nạp), thì cả hàng đều đổ. Thiếu một trong hai điều thì chưa kết luận được.',
              example: { title: 'Chứng minh 1 + 2 + … + n = n(n + 1)/2', cite: ['ute-trr-c2', 8, 'Ví dụ 2.5. Chứng minh rằng 1 + 2 + … + n = n(n + 1)/2 với mọi số nguyên dương n.'], steps: [
                ['Bước cơ sở: kiểm tra với n bằng bao nhiêu?', 'n = 1: vế trái là 1, vế phải là 1·2/2 = 1. Đúng.'],
                ['Bước quy nạp: được giả sử điều gì, và cần chứng minh điều gì?', 'Giả sử 1 + 2 + … + k = k(k + 1)/2 (giả thiết quy nạp). Cần chứng minh 1 + 2 + … + k + (k + 1) = (k + 1)(k + 2)/2.'],
                ['Dùng giả thiết thế nào để đi từ k sang k + 1?', 'Cộng (k + 1) vào hai vế của giả thiết: k(k + 1)/2 + (k + 1) = (k + 1)(k/2 + 1) = (k + 1)(k + 2)/2.'],
                ['', 'Đó chính là công thức với n = k + 1. Theo nguyên lý quy nạp, công thức đúng với mọi n ≥ 1.'],
              ] },
              pitfall: 'Dùng luôn điều cần chứng minh cho k + 1 làm giả thiết, hoặc bỏ bước cơ sở: lời giải khi đó chưa hoàn chỉnh dù phần đại số đúng.',
              check: ['Trong bước quy nạp, ta được phép giả sử điều gì?', ['P(k + 1) đúng', 'P(k) đúng, với một k ≥ n₀ bất kỳ', 'P(n) đúng với mọi n', 'P(n₀) sai'], 1, 'Giả thiết quy nạp là P(k) với k ≥ n₀ bất kỳ; điều cần chứng minh là P(k + 1). Giả sử P(k + 1) hay P(n) với mọi n là dùng điều chưa được chứng minh.'] },
            { title: 'Quy nạp mạnh', point: 3,
              why: 'Đề cuối kỳ 2025 có một câu cần quy nạp mạnh.',
              source: ['ute-trr-c2', 17, 'Quy nạp mạnh: giả thiết đúng với mọi k ≤ n, dùng khi P(n + 1) phụ thuộc vào một giá trị nhỏ hơn n.'],
              explain: 'Quy nạp thường chỉ cho dùng P(n) để suy ra P(n + 1). Khi P(n + 1) cần một giá trị nhỏ hơn, như P(n − 2), ta dùng quy nạp mạnh: giả sử P đúng với mọi k từ n₀ đến n. Bước quy nạp lùi xa bao nhiêu thì cần bấy nhiêu trường hợp cơ sở liên tiếp, để mọi giá trị đều nối được về cơ sở.',
              simpler: 'Như leo cầu thang mỗi lần ba bậc: muốn chắc chắn lên được mọi bậc, bạn phải tự đứng được ở ba bậc đầu. Từ mỗi bậc đó, bước ba bậc một là phủ kín cả cầu thang.',
              example: { title: 'Chứng minh mọi n ≥ 8 viết được thành tổng các số 3 và 5', cite: ['ute-trr-c2', 18, 'Ví dụ 2.9. Chứng minh mọi số nguyên n ≥ 8 đều viết được thành tổng của các số 3 và 5.'], steps: [
                ['Để có n + 1, thêm một số 3 vào cách viết của số nào?', 'n + 1 = (n − 2) + 3. Nếu viết được n − 2 thì thêm một số 3 là viết được n + 1.'],
                ['Bước này dùng P(n − 2) chứ không phải P(n). Vậy cần mấy trường hợp cơ sở?', 'Bước nhảy là 3, nên cần ba trường hợp cơ sở liên tiếp: 8 = 3 + 5, 9 = 3 + 3 + 3, 10 = 5 + 5.'],
                ['', 'Bước quy nạp: với n ≥ 10, giả sử mọi k mà 8 ≤ k ≤ n đều viết được. Vì 8 ≤ n − 2 ≤ n nên n − 2 viết được, suy ra n + 1 viết được. Vậy mọi n ≥ 8 đều viết được.'],
              ] },
              pitfall: 'Chỉ kiểm tra n = 8 rồi làm bước quy nạp: khi đó 9 và 10 không được chứng minh, vì bước quy nạp chỉ đi từ n − 2 lên n + 1.',
              check: ['Bước quy nạp dùng P(n − 2) để suy ra P(n + 1). Cần ít nhất bao nhiêu trường hợp cơ sở liên tiếp?', ['1', '2', '3', '4'], 2, 'Từ n − 2 lên n + 1 là nhảy 3 đơn vị, nên cần 3 giá trị cơ sở liên tiếp. Thiếu một giá trị thì mọi số cách nó 3, 6, 9… đều không được chứng minh.'] },
          ],
          practice: [
            open('Chứng minh rằng (p → q) ∧ (q → r) → (p → r) là hằng đúng.', { from: ['ute-trr-de-2023', 1, 'Đề cuối kỳ 2023 · câu 1'], revisit: 0,
              hint: 'Công thức A → B chỉ sai khi A đúng mà B sai. Thử giả sử p → r sai: khi đó p và r phải nhận giá trị gì?',
              answer: 'Cách 1: lập bảng chân trị 8 dòng, cả 8 dòng công thức đều đúng.\nCách 2 (phản chứng): giả sử công thức sai, tức (p → q) ∧ (q → r) đúng và p → r sai. p → r sai nên p = 1, r = 0. Từ p → q đúng và p = 1 suy ra q = 1; từ q → r đúng và q = 1 suy ra r = 1, mâu thuẫn với r = 0. Vậy công thức là hằng đúng (quy tắc tam đoạn luận).',
              explain: 'Chỉ cần chứng tỏ trường hợp làm công thức sai không thể xảy ra. Lỗi hay gặp: bảng chân trị thiếu dòng (ba biến phải đủ 2³ = 8 dòng) hoặc tính sai p → q khi p sai (khi đó p → q luôn đúng).' }),
            choice('Phủ định của ∀x ∃y (x + y = 0) là gì, và phủ định đó đúng hay sai trên ℤ?', ['∃x ∀y (x + y ≠ 0); phủ định sai', '∃x ∀y (x + y ≠ 0); phủ định đúng', '∀x ∃y (x + y ≠ 0); phủ định sai', '∃x ∃y (x + y ≠ 0); phủ định đúng'], 0,
              { from: ['ute-trr-gk-2025', 1, 'Đề giữa kỳ 2025 · câu 1'], revisit: 1,
                hint: 'Đi từ trái sang phải: mỗi lượng từ đổi loại, cuối cùng phủ định vị từ. Để biết mệnh đề gốc đúng hay sai, thử tìm y cho một x bất kỳ.',
                answer: 'Phủ định: ∃x ∀y (x + y ≠ 0). Mệnh đề gốc đúng trên ℤ vì với mọi x chọn được y = −x, nên phủ định của nó sai.',
                explain: 'Phủ định đổi ∀ ↔ ∃ ở mọi lượng từ rồi phủ định vị từ bên trong; mệnh đề và phủ định của nó luôn có giá trị chân lý ngược nhau. Lỗi hay gặp: chỉ đổi lượng từ đầu tiên, ra ∃x ∃y (x + y ≠ 0).' }),
            open('Chứng minh rằng mọi số nguyên n ≥ 12 đều viết được thành tổng của các số 4 và 5.', { from: ['ute-trr-de-2025', 1, 'Đề cuối kỳ 2025 · câu 2'], revisit: 3,
              hint: 'Để có n + 1, thử thêm một số 4 vào cách viết của một số nhỏ hơn. Số đó nhỏ hơn n + 1 bao nhiêu, và vì vậy cần bao nhiêu trường hợp cơ sở?',
              answer: 'Quy nạp mạnh. Cơ sở: 12 = 4 + 4 + 4, 13 = 4 + 4 + 5, 14 = 4 + 5 + 5, 15 = 5 + 5 + 5.\nBước quy nạp: với n ≥ 15, giả sử mọi k mà 12 ≤ k ≤ n đều viết được. Khi đó n + 1 = (n − 3) + 4 và 12 ≤ n − 3 ≤ n, nên n − 3 viết được; thêm một số 4 là có cách viết cho n + 1.',
              explain: 'Bước quy nạp lùi từ n + 1 về n − 3 nên quy nạp thường (chỉ dùng P(n)) không đủ, và cần đủ bốn trường hợp cơ sở liên tiếp từ 12 đến 15. Lỗi hay gặp: chỉ kiểm tra n = 12 rồi làm bước quy nạp, khi đó 13, 14 và 15 không được chứng minh.' }),
            open('Chứng minh bằng quy nạp: 1 + 3 + … + (2n − 1) = n² với mọi n ≥ 1.', { basis: ['ute-trr-c2', 6], revisit: 2,
              hint: 'Viết rõ P(n) và P(n + 1). Sau số hạng 2n − 1, số lẻ tiếp theo là số nào?',
              answer: 'Cơ sở n = 1: vế trái 1, vế phải 1² = 1.\nBước quy nạp: giả sử 1 + 3 + … + (2n − 1) = n². Cộng số lẻ tiếp theo 2(n + 1) − 1 = 2n + 1 vào hai vế: 1 + 3 + … + (2n − 1) + (2n + 1) = n² + 2n + 1 = (n + 1)². Vậy đẳng thức đúng với mọi n ≥ 1.',
              explain: 'Ở đây quy nạp thường là đủ vì P(n + 1) chỉ cần P(n). Lỗi hay gặp: cộng thêm 2n − 1 thay vì 2n + 1 (số hạng thứ n + 1), hoặc dùng luôn điều cần chứng minh cho n + 1 trong bước quy nạp.' }),
          ],
          more: [
            choice('Công thức nào tương đương logic với ¬(p → q)?', ['¬p → ¬q', 'p ∧ ¬q', '¬p ∨ q', '¬p ∧ q'], 1, { basis: ['ute-trr-c1', 12], revisit: 0,
              hint: 'Viết p → q chỉ bằng ¬ và ∨, rồi áp dụng luật De Morgan.',
              answer: 'p → q ≡ ¬p ∨ q, nên ¬(p → q) ≡ ¬(¬p ∨ q) ≡ p ∧ ¬q (De Morgan và phủ định kép).',
              explain: 'p → q chỉ sai khi p đúng và q sai, đúng như p ∧ ¬q. Lỗi hay gặp: chọn ¬p → ¬q; công thức này vẫn đúng khi p sai, nên không thể là phủ định của p → q.' }),
            open('Chứng minh bằng quy nạp rằng 2ⁿ > n với mọi số nguyên n ≥ 1.', { basis: ['ute-trr-c2', 6], revisit: 2,
              hint: 'Ở bước quy nạp, viết 2ⁿ⁺¹ = 2·2ⁿ rồi dùng giả thiết 2ⁿ > n.',
              answer: 'Cơ sở n = 1: 2¹ = 2 > 1.\nBước quy nạp: giả sử 2ⁿ > n với n ≥ 1. Khi đó 2ⁿ⁺¹ = 2·2ⁿ > 2n = n + n ≥ n + 1 (vì n ≥ 1). Vậy 2ⁿ⁺¹ > n + 1.',
              explain: 'Bước cuối cần n ≥ 1 để có n + n ≥ n + 1: đó là chỗ dùng đến điều kiện của n. Lỗi hay gặp: viết 2ⁿ⁺¹ > 2n rồi dừng, chưa so 2n với n + 1.' }),
          ] }),
        unit({ id: 's2', title: 'Tập hợp, ánh xạ và quan hệ', minutes: 180,
          summary: 'Phân biệt đơn ánh, toàn ánh, song ánh; kiểm tra một quan hệ có phải quan hệ tương đương và chỉ ra các lớp tương đương.',
          concepts: ['Đơn ánh, toàn ánh, song ánh', 'Ánh xạ ngược', 'Quan hệ tương đương', 'Lớp tương đương'],
          docs: [['ute-trr-c3', 'tr. 1–30', 'Tập hợp, ánh xạ, quan hệ tương đương và thứ tự'], ['ute-trr-gk-2025', 'câu 2–4', 'Đề giữa kỳ gồm đúng phần này']],
          points: [
            ['Ánh xạ là song ánh khi vừa đơn ánh vừa toàn ánh; khi đó nó có ánh xạ ngược.', 'ute-trr-c3', 11, 'f là song ánh khi và chỉ khi f vừa là đơn ánh vừa là toàn ánh.'],
            ['Quan hệ tương đương cần đủ ba tính chất: phản xạ, đối xứng, bắc cầu.', 'ute-trr-c3', 19, 'Quan hệ R trên A là quan hệ tương đương nếu R có tính phản xạ, đối xứng và bắc cầu.'],
            ['Các lớp tương đương rời nhau và phủ kín tập A: chúng tạo thành một phân hoạch của A.', 'ute-trr-c3', 21, 'Các lớp tương đương của R tạo thành một phân hoạch của A.'],
          ],
          examples: [
            ['Đơn ánh nhưng không toàn ánh', 'g: ℤ → ℤ, g(x) = 2x. Từ g(a) = g(b) suy ra 2a = 2b nên a = b: g là đơn ánh. Nhưng không có số nguyên x nào để 2x = 1, nên 1 không có tạo ảnh: g không là toàn ánh. Cùng công thức đó trên ℝ → ℝ lại là song ánh: tập nguồn và tập đích quyết định kết quả.', 'ute-trr-c3', 10, 'Ví dụ 3.4. g: ℤ → ℤ, g(x) = 2x là đơn ánh nhưng không là toàn ánh.'],
          ],
          practice: [
            open('Trên ℤ, a R b khi a − b chia hết cho 3. Chứng minh R là quan hệ tương đương và tìm các lớp tương đương.', { from: ['ute-trr-de-2024', 1, 'Đề cuối kỳ 2024 · câu 2'], revisit: 1,
              hint: 'Kiểm tra lần lượt ba tính chất. Với tính bắc cầu, thử viết a − c qua a − b và b − c.',
              answer: 'Phản xạ: a − a = 0 chia hết cho 3. Đối xứng: nếu 3 | a − b thì 3 | −(a − b) = b − a. Bắc cầu: nếu 3 | a − b và 3 | b − c thì 3 | (a − b) + (b − c) = a − c. Vậy R là quan hệ tương đương.\nCác lớp: [0] = {…, −3, 0, 3, 6, …}, [1] = {…, −2, 1, 4, 7, …}, [2] = {…, −1, 2, 5, 8, …}, ứng với ba số dư khi chia cho 3.',
              explain: 'Mỗi tính chất phải được chứng minh cho mọi phần tử, không chỉ thử vài số. Lỗi hay gặp: xếp sai các số âm, ví dụ đặt −1 vào [1]; thực ra −1 = 3·(−1) + 2 nên −1 thuộc [2].' }),
            short('Cho A = {1, 2, 3, 4, 5, 6} và quan hệ a R b khi a + b chẵn. R là quan hệ tương đương; R có bao nhiêu lớp tương đương?', ['2'], { from: ['ute-trr-gk-2025', 2, 'Đề giữa kỳ 2025 · câu 3'], revisit: 2,
              hint: 'Khi nào tổng của hai số là số chẵn?',
              answer: 'a + b chẵn khi a và b cùng chẵn hoặc cùng lẻ. Có hai lớp: [1] = {1, 3, 5} và [2] = {2, 4, 6}.',
              explain: 'R chia A theo tính chẵn lẻ. Lỗi hay gặp: đếm mỗi cặp (a, b) thỏa mãn như một lớp; các lớp là những tập con rời nhau phủ kín A, không phải các cặp.' }),
            choice('Ánh xạ nào sau đây là song ánh?', ['f: ℤ → ℤ, f(x) = 2x', 'f: ℝ → ℝ, f(x) = x²', 'f: ℝ → ℝ, f(x) = x³', 'f: ℕ → ℕ, f(x) = x + 1'], 2, { basis: ['ute-trr-c3', 11], revisit: 0,
              hint: 'Với mỗi ánh xạ, hỏi hai câu: hai phần tử khác nhau có thể cho cùng một ảnh không? Có phần tử nào của tập đích không có tạo ảnh không?',
              answer: 'f(x) = x³ trên ℝ tăng ngặt nên là đơn ánh, và mọi y có x = ∛y nên là toàn ánh. 2x trên ℤ không đạt số lẻ; x² trên ℝ có f(−1) = f(1) và không đạt số âm; x + 1 trên ℕ không đạt phần tử nhỏ nhất của ℕ.',
              explain: 'Song ánh phụ thuộc vào cả tập nguồn và tập đích. Lỗi hay gặp: chọn x + 1 vì nó “dịch đều”; trên ℤ thì đúng là song ánh, nhưng trên ℕ phần tử nhỏ nhất không có tạo ảnh.' }),
            open('Ánh xạ f: ℝ → ℝ, f(x) = 2x + 1 có phải song ánh không? Nếu có, tìm ánh xạ ngược.', { basis: ['ute-trr-c3', 11], revisit: 0,
              hint: 'Đơn ánh: từ f(a) = f(b) suy ra được gì? Toàn ánh: với y cho trước, giải phương trình 2x + 1 = y.',
              answer: 'Có. f(a) = f(b) ⇒ 2a + 1 = 2b + 1 ⇒ a = b, nên f là đơn ánh. Với mọi y ∈ ℝ, x = (y − 1)/2 cho f(x) = y, nên f là toàn ánh. Ánh xạ ngược: f⁻¹(y) = (y − 1)/2.',
              explain: 'Ánh xạ ngược tìm được bằng cách giải y = f(x) theo x. Lỗi hay gặp: chỉ chứng minh đơn ánh rồi kết luận song ánh, hoặc viết f⁻¹(y) = 1/(2y + 1), nhầm ánh xạ ngược với nghịch đảo.' }),
          ],
          more: [
            choice('Quan hệ a R b khi a ≤ b trên ℤ có những tính chất nào?', ['Phản xạ, đối xứng, bắc cầu', 'Phản xạ, phản xứng, bắc cầu', 'Đối xứng và bắc cầu', 'Chỉ bắc cầu'], 1, { basis: ['ute-trr-c3', 24], revisit: 1,
              hint: 'Thử một cặp a ≠ b: nếu a ≤ b thì b ≤ a có đúng không?',
              answer: 'a ≤ a (phản xạ); a ≤ b và b ≤ a thì a = b (phản xứng); a ≤ b và b ≤ c thì a ≤ c (bắc cầu). Không đối xứng: 1 ≤ 2 nhưng 2 ≰ 1. Đây là quan hệ thứ tự, không phải quan hệ tương đương.',
              explain: 'Quan hệ thứ tự cần phản xạ, phản xứng, bắc cầu; quan hệ tương đương cần đối xứng thay cho phản xứng. Lỗi hay gặp: hiểu phản xứng là “không đối xứng”; phản xứng chỉ cấm a R b và b R a cùng xảy ra khi a ≠ b.' }),
            short('Có bao nhiêu đơn ánh từ một tập 3 phần tử vào một tập 4 phần tử?', ['24'], { basis: ['ute-trr-c3', 11], revisit: 0,
              hint: 'Chọn ảnh lần lượt cho từng phần tử của tập nguồn; đơn ánh nghĩa là không được dùng lại ảnh đã chọn.',
              answer: '4 cách cho phần tử thứ nhất, 3 cho phần tử thứ hai, 2 cho phần tử thứ ba: 4 · 3 · 2 = 24.',
              explain: 'Đây là số chỉnh hợp chập 3 của 4. Lỗi hay gặp: tính 4³ = 64, đó là số mọi ánh xạ, kể cả các ánh xạ không đơn ánh.' }),
          ] }),
        unit({ id: 's3', title: 'Tổ hợp và hệ thức truy hồi', minutes: 240,
          summary: 'Đếm đúng bằng hoán vị và tổ hợp, dùng được nguyên lý Dirichlet và giải hệ thức truy hồi tuyến tính thuần nhất.',
          concepts: ['Tổ hợp C(n, k)', 'Nguyên lý Dirichlet', 'Hệ thức truy hồi tuyến tính', 'Phương trình đặc trưng'],
          docs: [['ute-trr-c4', 'tr. 1–36', 'Nguyên lý đếm, Dirichlet và hệ thức truy hồi'], ['ute-trr-n-dem', '', 'Một trang công thức đếm'], ['ute-trr-bt', 'Chương 4', 'Bài tập có hướng dẫn giải']],
          points: [
            ['Chọn k phần tử không thứ tự từ n phần tử: C(n, k) = n! / (k!(n − k)!).', 'ute-trr-c4', 8, 'Số tổ hợp chập k của n phần tử là C(n, k) = n!/(k!(n − k)!).'],
            ['Nguyên lý Dirichlet: xếp N vật vào k hộp thì có hộp chứa ít nhất ⌈N/k⌉ vật.', 'ute-trr-c4', 15, 'Nếu đặt N vật vào k hộp thì tồn tại một hộp chứa ít nhất ⌈N/k⌉ vật.'],
            ['Hệ thức truy hồi tuyến tính thuần nhất bậc hai: giải phương trình đặc trưng rồi dùng điều kiện đầu để tìm hằng số.', 'ute-trr-c4', 27, 'Nếu phương trình đặc trưng có hai nghiệm phân biệt r₁, r₂ thì aₙ = α·r₁ⁿ + β·r₂ⁿ.'],
            ['Nếu phương trình đặc trưng có nghiệm kép r₀ thì aₙ = (α + βn)·r₀ⁿ.', 'ute-trr-c4', 29, 'Nếu phương trình đặc trưng có nghiệm kép r₀ thì aₙ = (α + βn)r₀ⁿ.'],
          ],
          examples: [
            ['Giải aₙ = aₙ₋₁ + 2aₙ₋₂ với a₀ = 2, a₁ = 7', 'Phương trình đặc trưng r² − r − 2 = 0 có nghiệm 2 và −1, nên aₙ = α·2ⁿ + β·(−1)ⁿ. Từ a₀ = 2: α + β = 2; từ a₁ = 7: 2α − β = 7. Suy ra α = 3, β = −1, vậy aₙ = 3·2ⁿ − (−1)ⁿ. Thử lại: a₂ = 7 + 2·2 = 11 và 3·4 − 1 = 11.', 'ute-trr-c4', 28, 'Ví dụ 4.18. Giải hệ thức aₙ = aₙ₋₁ + 2aₙ₋₂ với a₀ = 2, a₁ = 7.'],
            ['Chọn “chuồng” cho nguyên lý Dirichlet', 'Trong 5 số nguyên bất kỳ luôn có hai số cùng số dư khi chia cho 4: chuồng là 4 số dư 0, 1, 2, 3; thỏ là 5 số. Có chuồng chứa ít nhất ⌈5/4⌉ = 2 số.', 'ute-trr-n-dem', 1, 'Chuồng là các giá trị có thể có; thỏ là các đối tượng cần xếp.'],
          ],
          practice: [
            short('Có bao nhiêu xâu nhị phân độ dài 8 có đúng ba bit 1?', ['56', 'C(8,3)'], { from: ['ute-trr-de-2024', 2, 'Đề cuối kỳ 2024 · câu 3'], revisit: 0,
              hint: 'Một xâu như vậy được xác định hoàn toàn bởi vị trí của ba bit 1. Thứ tự chọn các vị trí có quan trọng không?',
              answer: 'Chọn 3 trong 8 vị trí để đặt bit 1, không phân biệt thứ tự: C(8, 3) = 8!/(3!·5!) = 56.',
              explain: 'Đổi thứ tự ba vị trí vẫn cho cùng một xâu, nên đây là tổ hợp. Lỗi hay gặp: dùng chỉnh hợp A(8, 3) = 336 (mỗi xâu bị đếm 3! = 6 lần) hoặc 2⁸ = 256 (mọi xâu độ dài 8).' }),
            open('Giải hệ thức truy hồi aₙ = 5aₙ₋₁ − 6aₙ₋₂ với a₀ = 1, a₁ = 0.', { from: ['ute-trr-de-2024', 2, 'Đề cuối kỳ 2024 · câu 4'], revisit: 2,
              hint: 'Thay aₙ = rⁿ vào hệ thức để được phương trình đặc trưng, rồi dùng a₀ và a₁ lập hệ hai ẩn.',
              answer: 'Phương trình đặc trưng r² − 5r + 6 = 0 có nghiệm 2 và 3, nên aₙ = α·2ⁿ + β·3ⁿ. Từ a₀ = 1: α + β = 1; từ a₁ = 0: 2α + 3β = 0. Suy ra α = 3, β = −2. Vậy aₙ = 3·2ⁿ − 2·3ⁿ. Thử lại: a₂ = 5·0 − 6·1 = −6 và 3·4 − 2·9 = −6.',
              explain: 'Nghiệm tổng quát có hai hằng số nên cần đúng hai điều kiện đầu. Lỗi hay gặp: viết sai dấu phương trình đặc trưng (r² + 5r + 6 = 0 do chưa chuyển vế), và không thử lại a₂ để phát hiện sai.' }),
            open('Chứng minh rằng trong 13 người luôn có ít nhất hai người sinh cùng tháng.', { basis: ['ute-trr-n-dem', 1], revisit: 1,
              hint: 'Xác định đâu là “thỏ” và đâu là “chuồng”.',
              answer: 'Chuồng là 12 tháng, thỏ là 13 người. Theo nguyên lý Dirichlet có một tháng chứa ít nhất ⌈13/12⌉ = 2 người, tức có hai người sinh cùng tháng.',
              explain: 'Chỉ cần 13 > 12; không cần biết ai sinh tháng nào. Lỗi hay gặp: cố liệt kê các trường hợp, hoặc lập luận bằng xác suất; nguyên lý Dirichlet cho kết luận chắc chắn.' }),
            choice('Có bao nhiêu cách chọn một ban cán sự 3 người, không phân chức vụ, từ một lớp 10 sinh viên?', ['30', '120', '720', '1000'], 1, { basis: ['ute-trr-c4', 8], revisit: 0,
              hint: 'Đổi thứ tự ba người được chọn có cho ra một ban khác không?',
              answer: 'Không phân chức vụ nên thứ tự không quan trọng: C(10, 3) = 10·9·8 / 3! = 120.',
              explain: 'Nếu có chức vụ (lớp trưởng, lớp phó, thủ quỹ) thì thứ tự mới quan trọng và đáp số là A(10, 3) = 720. Lỗi hay gặp: chọn 720 vì quên chia cho 3! cách sắp xếp ba người.' }),
          ],
          more: [
            open('Giải hệ thức truy hồi aₙ = 4aₙ₋₁ − 4aₙ₋₂ với a₀ = 1, a₁ = 6.', { basis: ['ute-trr-c4', 29], revisit: 3,
              hint: 'Phương trình đặc trưng ở đây có nghiệm gì đặc biệt? Khi đó dạng nghiệm tổng quát khác gì trường hợp hai nghiệm phân biệt?',
              answer: 'r² − 4r + 4 = 0 có nghiệm kép r₀ = 2, nên aₙ = (α + βn)·2ⁿ. Từ a₀ = 1: α = 1; từ a₁ = 6: (1 + β)·2 = 6, β = 2. Vậy aₙ = (1 + 2n)·2ⁿ. Thử lại: a₂ = 4·6 − 4·1 = 20 và (1 + 4)·4 = 20.',
              explain: 'Với nghiệm kép phải dùng (α + βn)·r₀ⁿ. Lỗi hay gặp: viết aₙ = α·2ⁿ + β·2ⁿ; thực chất chỉ còn một hằng số nên không khớp được cả a₀ và a₁.' }),
            short('Phải chọn ít nhất bao nhiêu sinh viên để chắc chắn có 3 người sinh cùng tháng?', ['25'], { basis: ['ute-trr-c4', 15], revisit: 1,
              hint: 'Nghĩ đến trường hợp xấu nhất: mỗi tháng có tối đa bao nhiêu người mà vẫn chưa tháng nào đủ 3?',
              answer: 'Xấu nhất mỗi tháng có 2 người: 24 người vẫn chưa có 3 người cùng tháng. Thêm một người nữa là 25, và ⌈25/12⌉ = 3.',
              explain: 'Muốn chắc chắn có k vật trong một hộp với m hộp cần (k − 1)·m + 1 vật. Lỗi hay gặp: trả lời 36 (3 · 12) hoặc 24 (quên cộng thêm 1).' }),
          ] }),
        unit({ id: 's4', title: 'Đồ thị và cây', minutes: 300,
          summary: 'Nhận biết đồ thị Euler, chạy tay thuật toán Dijkstra và tìm cây khung nhỏ nhất bằng Kruskal hoặc Prim.',
          concepts: ['Chu trình và đường đi Euler', 'Thuật toán Dijkstra', 'Cây khung nhỏ nhất', 'Kruskal và Prim'],
          docs: [['ute-trr-c5', 'trang chiếu 4–52', 'Euler, Hamilton, Dijkstra, cây khung'], ['ute-trr-n-graph', '', 'Lời giải từng bước 18 bài tập đồ thị'], ['ute-trr-n-dijkstra', '', 'Bảng nhãn từng bước trên đồ thị đề 2025']],
          points: [
            ['Đồ thị liên thông có chu trình Euler khi mọi đỉnh bậc chẵn; có đường đi Euler khi đúng hai đỉnh bậc lẻ.', 'ute-trr-c5', 18, 'Đồ thị liên thông G có chu trình Euler khi và chỉ khi mọi đỉnh của G đều có bậc chẵn.'],
            ['Hamilton không có điều kiện cần và đủ đơn giản; định lý Dirac cho một điều kiện đủ: đồ thị đơn n ≥ 3 đỉnh, mọi đỉnh bậc ít nhất n/2.', 'ute-trr-c5', 24, 'Định lý Dirac. Nếu G là đồ thị đơn n đỉnh (n ≥ 3) và mọi đỉnh có bậc ít nhất n/2 thì G có chu trình Hamilton.'],
            ['Dijkstra mỗi bước cố định đỉnh có nhãn tạm nhỏ nhất rồi cập nhật các đỉnh kề; chỉ dùng cho trọng số không âm.', 'ute-trr-c5', 31, 'Thuật toán Dijkstra chỉ áp dụng cho đồ thị có trọng số không âm.'],
            ['Cây n đỉnh có n − 1 cạnh. Kruskal thêm cạnh nhỏ nhất không tạo chu trình; Prim mở rộng cây từ một đỉnh.', 'ute-trr-c5', 44, 'Cây có n đỉnh thì có đúng n − 1 cạnh.'],
          ],
          examples: [
            ['Bài 7: chạy tay Dijkstra từ đỉnh a', 'Lời giải lập bảng: mỗi cột là một đỉnh, mỗi dòng là một bước. Ban đầu nhãn của a là 0, các đỉnh khác là ∞. Mỗi bước cố định đỉnh có nhãn tạm nhỏ nhất, rồi với mỗi đỉnh kề v chưa cố định, đặt nhãn v = min(nhãn v, nhãn đỉnh vừa cố định + trọng số cạnh) và ghi lại đỉnh trước. Sau 6 bước mọi đỉnh đã cố định; đường đi đọc ngược theo cột “đỉnh trước”.', 'ute-trr-n-graph', 3, 'Bài 7 — chạy Dijkstra từ đỉnh a: bảng nhãn qua 6 bước.'],
            ['Bài 15–16: Kruskal và Prim trên cùng một đồ thị', 'Kruskal sắp các cạnh theo trọng số tăng dần và thêm cạnh nếu không tạo chu trình; Prim bắt đầu từ một đỉnh và mỗi bước thêm cạnh nhỏ nhất nối cây với một đỉnh ngoài cây. Hai thuật toán chọn cạnh theo thứ tự khác nhau nhưng cho cùng tổng trọng số; khi có cạnh bằng nhau, hai cây có thể khác nhau mà tổng vẫn bằng nhau.', 'ute-trr-n-graph', 9, 'Bài 15–16: Kruskal và Prim cho cùng tổng trọng số của cây khung nhỏ nhất.'],
          ],
          practice: [
            open('Đồ thị G trong đề có chu trình Euler không? Nếu có, hãy chỉ ra.', { from: ['ute-trr-de-2023', 2, 'Đề cuối kỳ 2023 · câu 5'], revisit: 0,
              hint: 'Trên hình có hai điều kiện cần kiểm tra. Điều kiện về bậc của các đỉnh là gì?',
              answer: 'Đề 2023 không kèm đáp án, nên đây là cách làm chứ không phải đáp án chính thức: kiểm tra G liên thông, rồi ghi bậc từng đỉnh lên hình. Nếu mọi đỉnh bậc chẵn thì G có chu trình Euler. Để chỉ ra chu trình, đi từ một đỉnh, không đi lại cạnh đã đi, chỉ đi qua cầu khi không còn cạnh nào khác (thuật toán Fleury), rồi kiểm tra đã dùng đủ mọi cạnh.',
              explain: 'Lỗi hay gặp: kết luận chỉ dựa vào bậc mà quên kiểm tra liên thông, hoặc nhầm với chu trình Hamilton. Chu trình Euler đi qua mọi cạnh, mỗi cạnh đúng một lần; chu trình Hamilton đi qua mọi đỉnh.' }),
            open('Tìm đường đi ngắn nhất từ đỉnh s bằng thuật toán Dijkstra.', { from: ['ute-trr-de-2025', 2, 'Đề cuối kỳ 2025 · câu 3'], revisit: 2,
              hint: 'Lập bảng: mỗi dòng là một bước, ghi nhãn tạm của mọi đỉnh, đỉnh vừa được cố định và đỉnh trước của nó.',
              answer: 'Chạy từng bước, mỗi bước cố định một đỉnh và cập nhật nhãn các đỉnh kề chưa cố định. Đối chiếu bảng của bạn với đáp án đề 2025 và với “Bảng chạy tay Dijkstra — đồ thị đề 2025”; đường đi đọc ngược theo đỉnh trước từ đích về s.',
              explain: 'Nhãn của một đỉnh chỉ cố định khi nó nhỏ nhất trong các nhãn tạm. Lỗi hay gặp: cập nhật lại nhãn của đỉnh đã cố định, hoặc chỉ ghi khoảng cách mà quên ghi đỉnh trước nên không dựng lại được đường đi.' }),
            open('Tìm cây khung nhỏ nhất của G bằng thuật toán Kruskal.', { from: ['ute-trr-de-2025', 2, 'Đề cuối kỳ 2025 · câu 4'], revisit: 3,
              hint: 'Bắt đầu bằng việc sắp các cạnh theo trọng số. Khi nào phải bỏ qua một cạnh, và khi nào dừng?',
              answer: 'Sắp các cạnh theo trọng số tăng dần; lần lượt thêm cạnh nếu nó không tạo chu trình với các cạnh đã chọn, bỏ qua nếu tạo chu trình; dừng khi đủ n − 1 cạnh. So với đáp án đề 2025: tổng trọng số phải khớp; các cạnh có thể khác nếu có cạnh cùng trọng số.',
              explain: 'Lỗi hay gặp: dừng khi mọi đỉnh đã được chạm tới nhưng chưa đủ n − 1 cạnh (cây chưa liên thông), hoặc thêm cạnh nối hai đỉnh đã nằm trong cùng một thành phần.' }),
            short('Một cây có 10 đỉnh thì có bao nhiêu cạnh?', ['9'], { basis: ['ute-trr-c5', 44], revisit: 3,
              hint: 'Thử với các cây nhỏ có 2, 3, 4 đỉnh và tìm quy luật.',
              answer: '9 cạnh: cây n đỉnh có đúng n − 1 cạnh. Thêm một cạnh sẽ tạo chu trình, bớt một cạnh sẽ mất liên thông.',
              explain: 'Lỗi hay gặp: trả lời 10 khi hình dung các đỉnh nối thành vòng; vòng là chu trình, nên không phải cây.' }),
          ],
          more: [
            choice('Đồ thị liên thông G có 5 đỉnh với bậc lần lượt 2, 3, 4, 3, 2. Khẳng định nào đúng?', ['G có chu trình Euler', 'G có đường đi Euler nhưng không có chu trình Euler', 'G không có đường đi Euler', 'Không đủ thông tin để kết luận'], 1, { basis: ['ute-trr-c5', 18], revisit: 0,
              hint: 'Đếm số đỉnh bậc lẻ.',
              answer: 'Có đúng hai đỉnh bậc lẻ (hai đỉnh bậc 3) và G liên thông, nên G có đường đi Euler nối hai đỉnh đó, nhưng không có chu trình Euler vì chu trình cần mọi đỉnh bậc chẵn.',
              explain: 'Đường đi Euler phải bắt đầu ở một đỉnh bậc lẻ và kết thúc ở đỉnh bậc lẻ còn lại. Lỗi hay gặp: chọn “không đủ thông tin”; với đồ thị liên thông, bậc các đỉnh đủ để kết luận về Euler (khác với Hamilton).' }),
            choice('Vì sao không dùng Dijkstra cho đồ thị có cạnh trọng số âm?', ['Vì thuật toán không dừng', 'Vì một đỉnh đã cố định nhãn vẫn có thể có đường ngắn hơn đi qua cạnh âm', 'Vì Dijkstra chỉ dùng cho đồ thị vô hướng', 'Vì ma trận kề không biểu diễn được trọng số âm'], 1, { basis: ['ute-trr-c5', 31], revisit: 2,
              hint: 'Dijkstra cố định một đỉnh vì tin rằng không đường nào khác ngắn hơn được nữa. Điều gì làm niềm tin đó sai?',
              answer: 'Khi cố định đỉnh có nhãn nhỏ nhất, Dijkstra giả sử mọi đường khác đều dài hơn vì trọng số không âm. Với cạnh âm, một đường dài hơn lúc đầu có thể ngắn lại sau khi đi qua cạnh âm, nên nhãn đã cố định có thể sai.',
              explain: 'Thuật toán vẫn dừng, nhưng kết quả có thể sai. Lỗi hay gặp: nghĩ Dijkstra chỉ dùng cho đồ thị vô hướng; nó chạy đúng trên đồ thị có hướng miễn là trọng số không âm.' }),
          ],
          background: 'Thuật toán Dijkstra và các biến thể được dùng để tìm đường trong bản đồ số và để định tuyến gói tin trong mạng máy tính (giao thức OSPF), nơi trọng số là độ dài, thời gian hoặc chi phí và không âm. Cây khung nhỏ nhất xuất hiện khi thiết kế mạng điện, mạng cáp hay đường ống nối mọi điểm với tổng chi phí thấp nhất.' }),
        unit({ id: 's5', title: 'Đại số Boole', minutes: 180,
          summary: 'Viết dạng chuẩn tắc tuyển của hàm Boole và rút gọn hàm 3–4 biến bằng bìa Karnaugh.',
          concepts: ['Hàm Boole', 'Dạng chuẩn tắc tuyển', 'Bìa Karnaugh', 'Tế bào'],
          docs: [['ute-trr-c6', 'tr. 1–26', 'Hàm Boole, dạng chuẩn tắc, bìa Karnaugh'], ['ute-trr-n-kmap', '', 'Ví dụ từng bước, gồm nhóm bốn góc']],
          points: [
            ['Dạng chuẩn tắc tuyển là tổng các tiểu hạng ứng với các bộ giá trị làm hàm bằng 1.', 'ute-trr-c6', 8, 'Mỗi hàm Boole khác 0 biểu diễn duy nhất dưới dạng tổng các tiểu hạng ứng với các bộ giá trị mà hàm nhận giá trị 1.'],
            ['Trên bìa Karnaugh, gộp các ô 1 thành nhóm 1, 2, 4 hoặc 8 ô kề nhau, kể cả các ô ở mép và bốn góc.', 'ute-trr-c6', 17, 'Các ô ở hai mép đối diện, kể cả bốn góc, được xem là kề nhau.'],
            ['Chọn tế bào càng lớn càng tốt và dùng ít tế bào nhất để phủ hết các ô 1; mỗi tế bào 2ᵏ ô bỏ đi k biến.', 'ute-trr-c6', 19, 'Mỗi tế bào gồm 2ᵏ ô kề nhau thì hội tương ứng mất đi k biến.'],
          ],
          examples: [
            ['Rút gọn F(x, y, z) = Σ(1, 3, 5, 6, 7)', 'Bốn ô 1, 3, 5, 7 cùng có z = 1, tạo thành tế bào 4 ô: z. Ô 6 gộp với ô 7 (cùng x = 1, y = 1): xy. Hai tế bào phủ hết năm ô 1, nên F = z + xy.', 'ute-trr-n-kmap', 1, 'Ví dụ 1 — F(x, y, z) = Σ(1, 3, 5, 6, 7): nhóm bốn ô cho z, nhóm hai ô 6–7 cho xy.'],
          ],
          practice: [
            open('Rút gọn F(x, y, z, t) = Σ(0, 2, 5, 7, 8, 10, 13, 15) bằng bìa Karnaugh.', { from: ['ute-trr-de-2024', 3, 'Đề cuối kỳ 2024 · câu 5'], revisit: 1,
              hint: 'Đánh dấu tám ô 1 trên bìa 4 biến. Những ô nào nằm ở mép và góc bìa, và chúng có kề nhau không?',
              answer: 'Ô 0, 2, 8, 10 nằm ở bốn góc bìa và kề nhau, tạo thành tế bào 4 ô có y = 0, t = 0: ȳt̄. Ô 5, 7, 13, 15 nằm giữa bìa, có y = 1, t = 1: yt. Hai tế bào phủ hết tám ô 1, nên F = ȳt̄ + yt.',
              explain: 'Mỗi tế bào 4 ô bỏ đi hai biến. Lỗi hay gặp: gộp các ô góc thành hai nhóm 2 ô (x̄ȳt̄ và xȳt̄); vẫn đúng giá trị nhưng chưa tối thiểu, vì bốn góc kề nhau và gộp được thành một tế bào.' }),
            open('Viết dạng chuẩn tắc tuyển của F(x, y) = x → y.', { basis: ['ute-trr-c6', 8], revisit: 0,
              hint: 'Liệt kê các bộ (x, y) làm x → y bằng 1, rồi viết tiểu hạng cho từng bộ.',
              answer: 'x → y bằng 1 tại các bộ (0, 0), (0, 1), (1, 1). Dạng chuẩn tắc tuyển: F = x̄ȳ + x̄y + xy.',
              explain: 'Mỗi bộ làm hàm bằng 1 ứng với một tiểu hạng chứa đủ mọi biến. Lỗi hay gặp: viết x̄ + y; biểu thức này tương đương nhưng là dạng đã rút gọn, không phải dạng chuẩn tắc tuyển.' }),
            short('Trên bìa Karnaugh 4 biến, một tế bào gồm 8 ô cho một hội có bao nhiêu biến?', ['1'], { basis: ['ute-trr-c6', 19], revisit: 2,
              hint: 'Mỗi lần số ô trong tế bào gấp đôi, hội tương ứng mất một biến.',
              answer: '8 = 2³ ô nên mất 3 trong 4 biến: hội chỉ còn 1 biến, ví dụ y hoặc t̄.',
              explain: 'Tế bào 2ᵏ ô của bìa n biến cho hội n − k biến. Lỗi hay gặp: trả lời 3, nhầm số biến bị bỏ với số biến còn lại.' }),
          ],
          more: [
            open('Rút gọn F(x, y, z) = Σ(0, 1, 2, 4, 5, 6) bằng bìa Karnaugh.', { basis: ['ute-trr-n-kmap', 1], revisit: 1,
              hint: 'Có những ô 1 nào ở hai cột mép trái và mép phải của bìa? Thử tìm hai tế bào 4 ô.',
              answer: 'Bốn ô 0, 1, 4, 5 có y = 0: ȳ. Bốn ô 0, 2, 4, 6 có z = 0 (hai cột ở hai mép bìa, kề nhau): z̄. F = ȳ + z̄. Kiểm tra: F chỉ bằng 0 ở ô 3 và 7, đúng là khi y = z = 1.',
              explain: 'Một ô có thể thuộc nhiều tế bào; dùng lại ô 0 và 4 giúp tế bào lớn hơn. Lỗi hay gặp: không gộp hai cột ở mép bìa nên ra nhiều hội hai biến thay vì hai hội một biến.' }),
            choice('Hàm F(x, y, z) = xy + x̄z + yz rút gọn được thành biểu thức nào?', ['xy + x̄z', 'xy + yz', 'x + z', 'y + z'], 0, { basis: ['ute-trr-c6', 19], revisit: 2,
              hint: 'Đánh dấu các ô 1 của từng hạng lên bìa 3 biến. Có hạng nào mà mọi ô của nó đã được các hạng khác phủ?',
              answer: 'Các ô 1 là 1, 3, 6, 7. x̄z phủ ô 1, 3; xy phủ ô 6, 7; các ô của yz (3 và 7) đã được hai hạng kia phủ, nên yz thừa: F = xy + x̄z.',
              explain: 'Một tế bào chỉ cần giữ lại khi nó phủ ít nhất một ô mà các tế bào khác không phủ. Lỗi hay gặp: giữ yz vì nó cũng là một tế bào 2 ô hợp lệ; hợp lệ nhưng không cần thiết.' }),
          ] }),
        unit({ id: 's6', title: 'Luyện đề tổng hợp', minutes: 270,
          summary: 'Làm trọn một đề cuối kỳ trong 90 phút rồi tự chấm theo đáp án đi kèm để biết phần nào cần ôn lại.',
          concepts: ['Cấu trúc đề cuối kỳ', 'Phân bổ thời gian', 'Tự chấm theo thang điểm'],
          docs: [['ute-trr-syl', 'tr. 2–3', 'Cấu trúc đề và cách tính điểm'], ['ute-trr-de-2025', '', 'Đề gần nhất, có đáp án'], ['ute-trr-de-2024', '', 'Có đáp án'], ['ute-trr-de-2023', '', 'Không có đáp án: so lời giải trong Thảo luận']],
          points: [
            ['Đề cuối kỳ 90 phút, 5 câu tự luận và chiếm 50% điểm học phần.', 'ute-trr-syl', 2, 'Đánh giá: quá trình 30%, giữa kỳ 20%, cuối kỳ 50% (tự luận, 90 phút).'],
            ['Đây là những đề đã ra, không phải dự đoán đề năm nay: đề cương vẫn yêu cầu cả sáu chương.', 'ute-trr-syl', 3, 'Nội dung thi cuối kỳ: toàn bộ sáu chương.'],
          ],
          practice: [
            open('Làm trọn đề cuối kỳ 2025 trong 90 phút, không xem tài liệu.', { from: ['ute-trr-de-2025', 3, 'Đề cuối kỳ 2025'], revisit: 0,
              hint: 'Trước khi bắt đầu, chia thời gian theo điểm từng câu: với thang 10 điểm, khoảng 9 phút cho mỗi điểm.',
              answer: 'Chấm theo đáp án và thang điểm đi kèm đề (tr. 3–5). Câu nào dưới nửa số điểm thì quay lại phần tương ứng: logic và quy nạp ở phần 1, đồ thị ở phần 4, đại số Boole ở phần 5.',
              explain: 'Thang điểm cho biết mất điểm ở bước nào, không chỉ đúng hay sai. Lỗi hay gặp: chỉ so đáp số cuối cùng và bỏ qua điểm của từng bước lập luận.' }),
            open('Làm trọn đề cuối kỳ 2024 trong 90 phút.', { from: ['ute-trr-de-2024', 3, 'Đề cuối kỳ 2024'], revisit: 0,
              hint: 'Làm câu chắc điểm trước; đánh dấu câu đang kẹt rồi quay lại sau.',
              answer: 'Chấm theo đáp án đi kèm đề (tr. 3–5). Đề có năm câu: logic mệnh đề, quan hệ tương đương, bài toán đếm, hệ thức truy hồi và rút gọn hàm Boole, tương ứng các phần 1, 2, 3 và 5.',
              explain: 'Ghi lại thời gian thực tế cho từng câu để lần sau phân bổ tốt hơn. Lỗi hay gặp: dành quá nhiều thời gian cho một câu và bỏ trắng câu cuối.' }),
            open('Làm trọn đề cuối kỳ 2023 trong 90 phút.', { from: ['ute-trr-de-2023', 1, 'Đề cuối kỳ 2023'], revisit: 1,
              hint: 'Đề không kèm đáp án: viết lời giải đủ bước để người khác đọc và kiểm tra được.',
              answer: 'Đề 2023 không có đáp án chính thức. So lời giải với các bạn trong Thảo luận, hoặc với các câu cùng dạng ở phần 1 (hằng đúng), phần 3 (đếm) và phần 4 (Dijkstra, Euler).',
              explain: 'Không có đáp án thì lời giải càng cần đủ bước để tự kiểm tra. Lỗi hay gặp: coi lời giải đầu tiên tìm được trên mạng là đáp án chính thức.' }),
          ],
          more: [
            open('Viết một bảng tóm tắt một trang cho cả sáu chương: mỗi chương một định nghĩa hoặc định lý, một công thức và một dạng bài.', { basis: ['ute-trr-syl', 3], revisit: 1,
              hint: 'Bắt đầu từ danh sách nội dung từng chương trong đề cương.',
              answer: '- Chương 1: hằng đúng; ¬∀x P(x) ≡ ∃x ¬P(x); dạng bài: chứng minh hằng đúng, phủ định mệnh đề có lượng từ.\n- Chương 2: nguyên lý quy nạp; dạng bài: quy nạp thường và quy nạp mạnh.\n- Chương 3: quan hệ tương đương (phản xạ, đối xứng, bắc cầu); dạng bài: chứng minh và tìm các lớp tương đương.\n- Chương 4: C(n, k) = n!/(k!(n − k)!), phương trình đặc trưng; dạng bài: bài toán đếm, giải hệ thức truy hồi.\n- Chương 5: điều kiện Euler, cây n đỉnh có n − 1 cạnh; dạng bài: chạy tay Dijkstra, Kruskal hoặc Prim.\n- Chương 6: tiểu hạng, tế bào 2ᵏ ô; dạng bài: rút gọn bằng bìa Karnaugh.',
              explain: 'Tự viết lại giúp lộ ra chỗ còn mơ hồ. Lỗi hay gặp: chép nguyên đề cương mà không ghi dạng bài, nên bảng tóm tắt không giúp gì khi làm đề.' }),
            choice('Khẳng định nào đúng về các đề đã ra?', ['Dạng bài đã ra năm trước chắc chắn sẽ ra lại', 'Đề cuối kỳ gồm toàn bộ sáu chương, nên chương nào cũng có thể được hỏi', 'Chỉ cần ôn các chương có trong đề 2025', 'Đề 2024 không có câu đồ thị nên năm nay chắc chắn có'], 1, { basis: ['ute-trr-syl', 3], revisit: 1,
              hint: 'Đề cương nói gì về nội dung thi cuối kỳ?',
              answer: 'Đề cương ghi nội dung thi cuối kỳ là toàn bộ sáu chương. Các đề cũ cho biết những dạng bài đã từng ra, không cho biết đề năm nay.',
              explain: 'Đề cũ dùng để luyện cách làm và phân bổ thời gian. Lỗi hay gặp: bỏ qua một chương vì nó không có trong đề gần nhất.' }),
          ] }),
      ],
    },
    progress: {
      // The Student persona: finished Logic và chứng minh (one item wrong, one partly right with a hint), just opened unit 2.
      'u-ute-anh': { last: 's2', units: {
        s1: { opened: P(6, 3), understood: P(5, 20), attempts: {
          's1-p1': { result: 'got', hint: false, at: P(5, 19) },
          's1-p2': { result: 'incorrect', hint: false, at: P(5, 18) },
          's1-p3': { result: 'partly', hint: true, at: P(5, 17) },
          's1-p4': { result: 'got', hint: false, at: P(5, 16) },
        } },
        s2: { opened: P(2, 4), attempts: {} },
      } },
    },
  });

  Object.assign(nckh, {
    template: 'learning', illustrative: true,
    learning: {
      basis: { kind: 'derived' },
      organizedAt: P(4, 2), reviewed: { by: 'u-ute-hung', at: P(4) },
      findings: [
        { kind: 'structure', text: 'Không có đề cương: thứ tự do trợ lý sắp, từ bài tổng quan đến mô hình gốc, cách chạy trên thiết bị, hướng giáo dục, rồi dữ liệu và thí nghiệm của nhóm.', docs: ['ute-isl-survey', 'ute-isl-yolo', 'ute-isl-lite', 'ute-isl-exp'] },
        { kind: 'practice', text: 'Các bài báo không có bài tập: mọi câu luyện tập do trợ lý soạn từ các đoạn trong bài báo và nhật ký thí nghiệm.', docs: ['ute-isl-survey', 'ute-isl-exp'] },
        { kind: 'gap', text: 'Hướng giáo dục chỉ có hai bài báo, chưa có dữ liệu hay thí nghiệm của nhóm.', docs: ['ute-isl-kt', 'ute-isl-phobert'] },
        { kind: 'gap', text: 'Bài YOLOv8 2024 và nhật ký thí nghiệm đo trên hai tập dữ liệu khác nhau; chưa có lần chạy lại mô hình gốc trên tập v2.', docs: ['ute-isl-yolo', 'ute-isl-exp'] },
      ],
      units: [
        unit({ id: 'r1', title: 'Bức tranh chung', minutes: 120,
          summary: 'Biết lĩnh vực đã làm gì và vì sao kết quả trong phòng thí nghiệm khó giữ được khi ra ruộng.',
          concepts: ['Đánh giá ngoài ruộng', 'Bộ dữ liệu bệnh cây trồng', 'Backbone CNN và transformer'],
          docs: [['ute-isl-survey', 'pp. 1–12', 'Survey of 140 studies']],
          points: [['Fewer than one in five studies evaluate on images taken in the field.', 'ute-isl-survey', 3, 'Of the 140 studies, fewer than one in five evaluate on images taken in the field.']],
          practice: [
            open('Vì sao độ chính xác trong phòng thí nghiệm hiếm khi giữ được ngoài ruộng?', { basis: ['ute-isl-survey', 3], revisit: 0,
              hint: 'Nghĩ về điều kiện chụp ảnh: ánh sáng, nền ảnh, góc chụp.',
              answer: 'Ảnh ngoài ruộng khác ảnh chụp trong phòng về ánh sáng, nền và góc chụp; mà theo bài khảo sát, chưa đến một phần năm số nghiên cứu đánh giá trên ảnh chụp ngoài ruộng. Vì vậy con số cao trong phòng thí nghiệm phần lớn chưa được kiểm chứng ở điều kiện thật.',
              explain: 'Ý chính là dữ liệu lúc dùng khác dữ liệu lúc huấn luyện. Lỗi hay gặp: cho rằng chỉ cần mô hình lớn hơn; bài khảo sát nhấn mạnh dữ liệu chụp ngoài ruộng.' }),
            choice('Theo bài khảo sát, trong 140 nghiên cứu, bao nhiêu nghiên cứu đánh giá trên ảnh chụp ngoài ruộng?', ['Hơn một nửa', 'Khoảng một phần ba', 'Chưa đến một phần năm', 'Không nghiên cứu nào'], 2, { basis: ['ute-isl-survey', 3], revisit: 0,
              hint: 'Tìm câu nói về “images taken in the field” ở trang 3.',
              answer: 'Chưa đến một phần năm (“fewer than one in five”).',
              explain: 'Có nghiên cứu đánh giá ngoài ruộng, nhưng rất ít. Lỗi hay gặp: nhớ thành “không nghiên cứu nào”.' }),
          ],
          more: [
            open('Nhóm chỉ có ảnh chụp trong phòng. Bạn đề xuất đánh giá mô hình thế nào để kết quả đáng tin hơn?', { basis: ['ute-isl-survey', 3], revisit: 0,
              hint: 'Kết quả nào thì bài khảo sát cho là thiếu trong phần lớn nghiên cứu?',
              answer: 'Giữ riêng một tập kiểm tra chụp ngoài ruộng, dù nhỏ; báo cáo kết quả trên tập đó tách khỏi kết quả trên ảnh trong phòng; ghi rõ điều kiện chụp (ánh sáng, nền) của từng tập.',
              explain: 'Một tập kiểm tra ngoài ruộng nhỏ vẫn có giá trị hơn nhiều ảnh trong phòng. Lỗi hay gặp: trộn ảnh trong phòng và ngoài ruộng vào cùng tập kiểm tra rồi chỉ báo cáo một con số.' }),
            short('Bài khảo sát tổng hợp bao nhiêu nghiên cứu?', ['140'], { basis: ['ute-isl-survey', 3], revisit: 0,
              hint: 'Con số này xuất hiện ngay trong câu về ảnh chụp ngoài ruộng.',
              answer: '140 nghiên cứu.',
              explain: 'Lỗi hay gặp: nhầm với số ảnh của một bộ dữ liệu được nhắc trong bài.' }),
          ] }),
        unit({ id: 'r2', title: 'Mô hình gốc: YOLOv8 ngoài ruộng', minutes: 90,
          summary: 'Hiểu mô hình gốc, dữ liệu của nó và những trường hợp nó sai.',
          concepts: ['YOLOv8', 'mAP@0.5', 'Trường hợp lỗi khi nắng gắt'],
          docs: [['ute-isl-yolo', 'pp. 4–8', 'Method, results per disease, failure cases']],
          points: [['mAP@0.5 drops from 0.91 to 0.78 on images taken in direct sunlight.', 'ute-isl-yolo', 6, 'mAP@0.5 drops from 0.91 to 0.78 on images taken in direct sunlight.']],
          practice: [
            short('Khi nắng gắt, mAP@0.5 của mô hình gốc giảm xuống còn bao nhiêu?', ['0.78', '0,78'], { basis: ['ute-isl-yolo', 6], revisit: 0,
              hint: 'Xem phần các trường hợp lỗi (failure cases).',
              answer: 'Từ 0,91 xuống 0,78.',
              explain: 'Đây là mAP@0.5, chỉ số duy nhất bài báo báo cáo. Lỗi hay gặp: nhớ thành mAP@0.5:0.95, chỉ số bài này không báo cáo.' }),
            choice('mAP@0.5 khác mAP@0.5:0.95 thế nào?', ['mAP@0.5 dùng một ngưỡng IoU 0,5; mAP@0.5:0.95 lấy trung bình trên các ngưỡng IoU từ 0,5 đến 0,95, nên thường thấp hơn', 'mAP@0.5:0.95 chỉ dùng một nửa tập kiểm tra', 'Hai chỉ số giống nhau, chỉ khác cách làm tròn', 'mAP@0.5 chỉ tính trên một nửa số lớp'], 0, { basis: ['ute-isl-yolo', 5], revisit: 0,
              hint: 'Con số sau dấu @ là ngưỡng IoU để một khung dự đoán được tính là đúng.',
              answer: 'mAP@0.5 tính một khung là đúng khi IoU ≥ 0,5. mAP@0.5:0.95 lấy trung bình mAP trên các ngưỡng 0,5; 0,55; …; 0,95, khắt khe hơn về vị trí khung nên thường thấp hơn.',
              explain: 'Vì vậy báo cáo cả hai chỉ số sẽ trông “kém hơn” bài gốc chỉ báo cáo mAP@0.5. Lỗi hay gặp: so trực tiếp mAP@0.5:0.95 của mình với mAP@0.5 của bài khác.' }),
          ],
          more: [
            choice('Mô hình gốc được tinh chỉnh trên bao nhiêu ảnh và mấy loại bệnh?', ['6.200 ảnh, bốn loại bệnh', '4.800 ảnh, bốn loại bệnh', '6.200 ảnh, sáu loại bệnh', '16.000 ảnh, bốn loại bệnh'], 0, { basis: ['ute-isl-yolo', 4], revisit: 0,
              hint: 'Xem phần dữ liệu của bài YOLOv8 2024, không phải dataset card của nhóm.',
              answer: '6.200 ảnh chụp ngoài ruộng, bốn loại bệnh.',
              explain: 'Lỗi hay gặp: nhầm với 4.800 ảnh, là kích thước tập v2 của nhóm.' }),
            open('Vì sao không nên so trực tiếp mAP của nhóm trên tập v2 với con số trong bài YOLOv8 2024?', { basis: ['ute-isl-yolo', 6], revisit: 0,
              hint: 'Hai con số được đo trên dữ liệu nào?',
              answer: 'Hai con số đo trên hai tập dữ liệu khác nhau (6.200 ảnh của tác giả và 4.800 ảnh của nhóm), với điều kiện chụp và phân bố bệnh khác nhau. Muốn so công bằng cần chạy lại mô hình gốc trên tập v2 với cùng cách đánh giá.',
              explain: 'Một con số cao hơn trên tập khác không cho biết mô hình nào tốt hơn. Lỗi hay gặp: đặt hai con số cạnh nhau trong bảng kết quả mà không ghi tập dữ liệu.' }),
          ] }),
        unit({ id: 'r3', title: 'Chạy trên thiết bị', minutes: 90,
          summary: 'So sánh được độ chính xác, độ trễ và điện năng của các mô hình nhẹ trên Raspberry Pi 5.',
          concepts: ['MobileNetV3', 'EfficientNet-Lite', 'Cắt tỉa mô hình', 'Độ trễ và điện năng'],
          docs: [['ute-isl-lite', 'pp. 3–7', 'MobileNetV3, EfficientNet-Lite, pruned YOLOv8n on a Raspberry Pi 5']],
          points: [['The pruned YOLOv8n runs at 11 FPS on a Raspberry Pi 5 at 4.1 W.', 'ute-isl-lite', 5, 'The pruned YOLOv8n runs at 11 FPS on a Raspberry Pi 5 at 4.1 W.']],
          practice: [
            short('YOLOv8n đã cắt tỉa chạy được bao nhiêu khung hình mỗi giây trên Raspberry Pi 5?', ['11', '11 FPS'], { basis: ['ute-isl-lite', 5], revisit: 0,
              hint: 'Xem bảng kết quả trên Raspberry Pi 5.',
              answer: '11 FPS, ở mức điện năng 4,1 W.',
              explain: 'Con số đi kèm điện năng; hai chỉ số này cần đọc cùng nhau. Lỗi hay gặp: nhớ con số của mô hình chưa cắt tỉa.' }),
            choice('Bài 2025 so sánh ba mô hình theo những tiêu chí nào?', ['Độ chính xác, độ trễ và điện năng', 'Độ chính xác, kích thước dữ liệu và giá thiết bị', 'Chỉ độ chính xác', 'Độ trễ và chi phí điện toán đám mây'], 0, { basis: ['ute-isl-lite', 1], revisit: 0,
              hint: 'Thiết bị ngoài ruộng chạy bằng pin; bài báo quan tâm đến những gì?',
              answer: 'Độ chính xác, độ trễ và điện năng, đo trên Raspberry Pi 5.',
              explain: 'Với thiết bị ngoài ruộng, điện năng quan trọng không kém độ chính xác. Lỗi hay gặp: chỉ so độ chính xác.' }),
          ],
          more: [
            choice('Ở 11 FPS, mỗi khung hình mất khoảng bao lâu?', ['Khoảng 9 ms', 'Khoảng 91 ms', 'Khoảng 0,9 giây', 'Khoảng 11 ms'], 1, { basis: ['ute-isl-lite', 5], revisit: 0,
              hint: 'Thời gian mỗi khung hình là nghịch đảo của số khung hình mỗi giây.',
              answer: '1/11 giây ≈ 0,091 giây ≈ 91 ms.',
              explain: 'Lỗi hay gặp: đọc 11 FPS thành 11 ms mỗi khung hình.' }),
            open('Một trạm ngoài ruộng chạy pin chỉ cần chụp một ảnh mỗi phút. Tiêu chí nào trong bài 2025 quan trọng nhất, và vì sao?', { basis: ['ute-isl-lite', 5], revisit: 0,
              hint: 'Với một ảnh mỗi phút, tốc độ 11 FPS có còn là giới hạn không?',
              answer: 'Điện năng (và độ chính xác): một ảnh mỗi phút thì mọi mô hình trong bài đều đủ nhanh, còn pin quyết định trạm chạy được bao lâu. Nên so điện năng tiêu thụ cho mỗi lần suy luận và cho phép thiết bị nghỉ giữa các lần chụp.',
              explain: 'Tiêu chí quan trọng phụ thuộc cách dùng. Lỗi hay gặp: chọn mô hình nhanh nhất theo FPS khi tốc độ không phải là giới hạn.' }),
          ] }),
        unit({ id: 'r4', title: 'Hướng giáo dục', minutes: 120,
          summary: 'Nắm hai bài nền cho hướng thứ hai của nhóm: học máy trong giáo dục.',
          concepts: ['Knowledge tracing', 'PhoBERT', 'Phản hồi của sinh viên'],
          docs: [['ute-isl-kt', '', 'Knowledge tracing benchmark'], ['ute-isl-phobert', '', 'PhoBERT on student feedback']],
          points: [
            ['Six knowledge-tracing models are benchmarked on submissions from three programming courses.', 'ute-isl-kt', 1, 'We benchmark six knowledge-tracing models on submissions from three programming courses.'],
            ['PhoBERT is fine-tuned on 16,000 course-feedback sentences to classify sentiment and topic.', 'ute-isl-phobert', 1, 'We fine-tune PhoBERT on 16,000 course-feedback sentences for sentiment and topic classification.'],
          ],
          practice: [
            choice('Bài benchmark knowledge tracing dùng dữ liệu từ đâu?', ['Bài nộp của ba môn lập trình', 'Câu hỏi trắc nghiệm của một môn toán', 'Phản hồi của sinh viên về môn học', 'Nhật ký đăng nhập hệ thống học tập'], 0, { basis: ['ute-isl-kt', 1], revisit: 0,
              hint: 'Xem câu đầu phần tóm tắt của bài.',
              answer: 'Bài nộp (submissions) của ba môn lập trình.',
              explain: 'Lỗi hay gặp: nhầm với bài PhoBERT, bài đó dùng phản hồi của sinh viên về môn học.' }),
            short('Bài benchmark so sánh bao nhiêu mô hình knowledge tracing?', ['6', 'sáu'], { basis: ['ute-isl-kt', 1], revisit: 0,
              hint: 'Con số nằm cùng câu với nguồn dữ liệu.',
              answer: 'Sáu mô hình.',
              explain: 'Lỗi hay gặp: trả lời 3, là số môn lập trình cung cấp dữ liệu.' }),
          ],
          more: [
            short('Bài PhoBERT tinh chỉnh trên bao nhiêu câu phản hồi?', ['16000', '16.000', '16,000'], { basis: ['ute-isl-phobert', 1], revisit: 1,
              hint: 'Xem phần dữ liệu ở trang đầu.',
              answer: '16.000 câu phản hồi về môn học.',
              explain: 'Lỗi hay gặp: nhầm với 6.200, là số ảnh của bài YOLOv8.' }),
            choice('Bài PhoBERT phân loại phản hồi theo những gì?', ['Cảm xúc và chủ đề', 'Điểm số và môn học', 'Giảng viên và học kỳ', 'Độ dài và ngôn ngữ'], 0, { basis: ['ute-isl-phobert', 1], revisit: 1,
              hint: 'Hai nhãn được gán cho mỗi câu phản hồi.',
              answer: 'Cảm xúc (sentiment) và chủ đề (topic).',
              explain: 'Lỗi hay gặp: nghĩ mô hình dự đoán điểm số; bài chỉ phân loại nội dung câu phản hồi.' }),
          ] }),
        unit({ id: 'r5', title: 'Dữ liệu và thí nghiệm của nhóm', minutes: 60,
          summary: 'Biết tập ảnh v2 được thu thập thế nào và các lần huấn luyện đã cho kết quả gì.',
          concepts: ['Tập ảnh lá lúa v2', 'Gán nhãn', 'mAP và độ chính xác phân loại'],
          docs: [['ute-isl-dataset', '', 'How the 4,800 images were collected and labelled'], ['ute-isl-exp', '', '12 training runs: configuration, mAP, latency']],
          points: [
            ['Tập v2 gồm 4.800 ảnh lá lúa, mỗi ảnh do hai người gán nhãn.', 'ute-isl-dataset', 1, 'UTE Rice Leaf Images v2: 4,800 images, each labelled by two annotators.'],
            ['Lần chạy 9 (YOLOv8n cắt tỉa 30%) đạt mAP 0,74; lần 11 (MobileNetV3-Small) đạt độ chính xác 0,86.', 'ute-isl-exp', 1, 'Run 9 — YOLOv8n pruned 30%: mAP 0.74. Run 11 — MobileNetV3-Small: accuracy 0.86.'],
          ],
          practice: [
            choice('Nếu cần chỉ ra vị trí vết bệnh, nên chọn mô hình nào trong hai mô hình nhóm đã thử?', ['YOLOv8n (cắt tỉa)', 'MobileNetV3-Small', 'Cả hai đều được', 'Không mô hình nào'], 0, { basis: ['ute-isl-exp', 1], revisit: 1,
              hint: 'Mô hình nào cho ra khung vết bệnh, mô hình nào chỉ cho ra một nhãn?',
              answer: 'YOLOv8n: đó là mô hình phát hiện, cho ra khung vết bệnh. MobileNetV3 chỉ phân loại cả ảnh.',
              explain: 'Lỗi hay gặp: chọn MobileNetV3 vì con số 0,86 cao hơn 0,74; hai con số đo hai việc khác nhau.' }),
            short('Lần chạy 9 (YOLOv8n cắt tỉa 30%) đạt mAP bao nhiêu?', ['0.74', '0,74'], { basis: ['ute-isl-exp', 1], revisit: 1,
              hint: 'Xem dòng Run 9 trong nhật ký.',
              answer: 'mAP 0,74.',
              explain: 'Lỗi hay gặp: nhầm với 0,86, là độ chính xác phân loại của MobileNetV3 ở lần chạy 11.' }),
          ],
          more: [
            open('Độ chính xác 0,86 của MobileNetV3 và mAP 0,74 của YOLOv8n có so sánh trực tiếp được không? Vì sao?', { basis: ['ute-isl-exp', 1], revisit: 1,
              hint: 'Mỗi con số đo việc gì?',
              answer: 'Không. 0,86 là độ chính xác phân loại cả ảnh; 0,74 là mAP của bài toán phát hiện, đòi hỏi cả nhãn đúng lẫn khung đúng vị trí. Hai chỉ số đo hai bài toán khác nhau.',
              explain: 'So sánh chỉ có nghĩa khi cùng bài toán, cùng chỉ số, cùng tập dữ liệu. Lỗi hay gặp: kết luận MobileNetV3 “chính xác hơn”.' }),
            choice('Nhóm nên làm gì trước khi so kết quả của mình với bài YOLOv8 2024?', ['Chạy lại mô hình gốc trên tập v2 với cùng cách đánh giá', 'Lấy thẳng con số 0,91 trong bài để so', 'Chỉ báo cáo mAP@0.5:0.95', 'Thu thêm ảnh cho đủ 6.200'], 0, { basis: ['ute-isl-dataset', 1], revisit: 0,
              hint: 'Điều kiện nào phải giống nhau để hai con số so được với nhau?',
              answer: 'Chạy lại mô hình gốc trên tập v2, cùng chỉ số và cùng cách chia dữ liệu, rồi mới so.',
              explain: 'Lỗi hay gặp: so với con số trong bài, vốn đo trên tập dữ liệu của tác giả.' }),
          ] }),
      ],
    },
  });

  /* ── Samples for the setup and update flows (features/space-learning.js): files the prototype "uploads". ── */
  D.learningSamples = {
    uploads: [
      { id: 'ute-up-scan', name: 'Bài giảng Chương 4 — bản chụp.pdf', concepts: cptAssign(['lv-dm-comb'], ['lt-baigiang']), summary: 'Bản chụp bài giảng Chương 4, không có lớp chữ.', pages: 18, lang: 'vi', fails: 'no-text' },
      { id: 'ute-up-notes', name: 'Ghi chú lớp — tuần 1–3.docx', concepts: cptAssign(['lv-dm-logic'], ['lt-ghichu']), summary: 'Ghi chú ba tuần đầu: mệnh đề, bảng chân trị, lượng từ và hai ví dụ chứng minh quy nạp.', pages: 9, lang: 'vi' },
    ],
    thin: [
      { id: 'ute-up-lich', name: 'Lịch học nhóm — học kỳ 1.xlsx', concepts: cptAssign(['lv-math-dm']), summary: 'Lịch họp nhóm hằng tuần: ngày, giờ, phòng và chương ôn của từng buổi.', pages: 1, lang: 'vi', learnable: false },
    ],
    updates: {
      'sp-ute-trr': [
        { doc: { id: 'ute-trr-gk-2026', name: 'Đề thi giữa kỳ Toán rời rạc 2026 (có đáp án).pdf', concepts: cptAssign(['lv-dm-logic', 'lv-dm-set'], ['lt-dethi']), summary: 'Đề giữa kỳ 2026, 60 phút, Chương 1 đến Chương 3, có đáp án và thang điểm.', pages: 4, lang: 'vi' },
          kind: 'practice', unit: 's1', note: 'Thêm 2 câu từ đề giữa kỳ 2026 (có đáp án) vào Logic và chứng minh.',
          add: {
            practice: [
              { id: 's1-p5', ...choice('Mệnh đề nào tương đương logic với ¬(p ∧ q) → r?', ['(p ∧ q) ∨ r', '(¬p ∨ ¬q) ∨ r', '(p ∧ q) ∧ ¬r', '¬(p ∨ q) ∨ r'], 0, { from: ['ute-trr-gk-2026', 1, 'Đề giữa kỳ 2026 · câu 1'], revisit: 0,
                hint: 'Viết A → B thành ¬A ∨ B, với A = ¬(p ∧ q).',
                answer: '¬(p ∧ q) → r ≡ ¬¬(p ∧ q) ∨ r ≡ (p ∧ q) ∨ r.',
                explain: 'Phép kéo theo đổi thành phép tuyển sau khi phủ định vế trái. Lỗi hay gặp: áp dụng De Morgan cho ¬(p ∧ q) mà quên phủ định vế trái khi bỏ phép kéo theo, ra (¬p ∨ ¬q) ∨ r.' }) },
              { id: 's1-p6', ...open('Chứng minh bằng quy nạp rằng n³ − n chia hết cho 6 với mọi số nguyên n ≥ 1.', { from: ['ute-trr-gk-2026', 2, 'Đề giữa kỳ 2026 · câu 2'], revisit: 2,
                hint: 'Khai triển (n + 1)³ − (n + 1) và tìm trong đó biểu thức n³ − n.',
                answer: 'Cơ sở n = 1: 1 − 1 = 0 chia hết cho 6.\nBước quy nạp: giả sử 6 | n³ − n. Ta có (n + 1)³ − (n + 1) = n³ + 3n² + 3n + 1 − n − 1 = (n³ − n) + 3n(n + 1). n(n + 1) là tích hai số nguyên liên tiếp nên chẵn, do đó 3n(n + 1) chia hết cho 6. Cả hai số hạng chia hết cho 6 nên (n + 1)³ − (n + 1) chia hết cho 6.',
                explain: 'Bước cuối cần thêm một lập luận: n(n + 1) chẵn. Lỗi hay gặp: chỉ thấy 3n(n + 1) chia hết cho 3 rồi kết luận chia hết cho 6.' }) },
            ],
            docs: [{ doc: 'ute-trr-gk-2026', pages: 'câu 1–2', why: 'Đề giữa kỳ gần nhất, có đáp án' }],
          } },
        { doc: { id: 'ute-trr-n-euler', name: 'Ghi chú — tìm chu trình Euler bằng thuật toán Fleury.md', concepts: cptAssign(['lv-dm-graph'], ['lt-ghichu']), summary: 'Các bước của thuật toán Fleury và một ví dụ chạy tay trên đồ thị 5 đỉnh.', pages: 2, lang: 'vi' },
          kind: 'enrich', unit: 's4', note: 'Thêm một ví dụ chạy tay thuật toán Fleury vào Đồ thị và cây.',
          add: {
            examples: [{ title: 'Tìm chu trình Euler bằng thuật toán Fleury', text: 'Đồ thị “hình nơ” gồm hai tam giác abc và cde chung đỉnh c: bậc của a, b, d, e là 2, bậc của c là 4, nên có chu trình Euler. Bắt đầu từ a: đi a–b, b–c. Tại c còn ba cạnh c–a, c–d, c–e; lúc này c–a là cầu (đi qua nó sẽ bỏ lại tam giác cde), nên đi c–d, d–e, e–c, cuối cùng c–a. Chu trình a, b, c, d, e, c, a dùng đủ 6 cạnh, mỗi cạnh một lần.',
              cite: { item: 'ute-trr-n-euler', page: 1, quote: 'Fleury: đi từ một đỉnh bất kỳ, xóa cạnh vừa đi; chỉ đi qua cầu khi không còn cạnh nào khác.' } }],
            docs: [{ doc: 'ute-trr-n-euler', pages: '', why: 'Ví dụ chạy tay thuật toán Fleury' }],
          } },
        { doc: { id: 'ute-trr-c5b', name: 'Bài giảng bổ sung — Luồng cực đại trên mạng.pdf', concepts: cptAssign(['lv-dm-graph'], ['lt-baigiang']), summary: 'Mạng, luồng và lát cắt; thuật toán Ford–Fulkerson và định lý luồng cực đại – lát cắt cực tiểu.', pages: 22, lang: 'vi' },
          kind: 'new-unit', after: 's4', note: 'Bài giảng về luồng trên mạng chưa thuộc phần nào và không có trong đề cương hiện tại: đề xuất một phần mới sau Đồ thị và cây.',
          newUnit: unit({ id: 's7', title: 'Luồng trên mạng', minutes: 150,
            summary: 'Hiểu mạng, luồng và lát cắt; tìm luồng cực đại bằng thuật toán Ford–Fulkerson.',
            concepts: ['Mạng và luồng', 'Đường tăng luồng', 'Ford–Fulkerson', 'Lát cắt cực tiểu'],
            docs: [['ute-trr-c5b', 'tr. 1–22', 'Mạng, luồng, lát cắt và Ford–Fulkerson']],
            points: [
              ['Luồng trên mỗi cung không vượt quá khả năng thông qua, và tại mỗi đỉnh khác nguồn s và đích t, tổng luồng vào bằng tổng luồng ra.', 'ute-trr-c5b', 3, 'Luồng f thỏa mãn 0 ≤ f(e) ≤ c(e) trên mọi cung và điều kiện cân bằng tại mọi đỉnh khác s và t.'],
              ['Ford–Fulkerson lặp lại: tìm một đường tăng luồng từ s đến t rồi tăng luồng theo khả năng thặng dư nhỏ nhất trên đường đó.', 'ute-trr-c5b', 9, 'Mỗi bước, tăng luồng dọc theo đường tăng một lượng bằng khả năng thặng dư nhỏ nhất trên đường.'],
              ['Giá trị luồng cực đại bằng khả năng thông qua của lát cắt cực tiểu.', 'ute-trr-c5b', 15, 'Định lý: giá trị luồng cực đại bằng khả năng thông qua nhỏ nhất của một lát cắt (s, t).'],
            ],
            examples: [
              ['Luồng cực đại trên mạng 4 đỉnh', 'Mạng có các cung s→a (3), s→b (2), a→b (1), a→t (2), b→t (3). Đường tăng s, a, t: tăng 2. Đường s, b, t: tăng 2. Đường s, a, b, t: tăng 1. Không còn đường tăng: luồng cực đại bằng 5, đúng bằng khả năng của lát cắt {s} | {a, b, t} là 3 + 2 = 5.', 'ute-trr-c5b', 11, 'Ví dụ 6.3: mạng 4 đỉnh s, a, b, t; luồng cực đại bằng 5.'],
            ],
            practice: [
              short('Mạng có các cung s→a (4), s→b (3), a→t (2), b→t (5), a→b (2). Tìm giá trị luồng cực đại từ s đến t.', ['7'], { from: ['ute-trr-c5b', 21, 'Bài giảng bổ sung · bài tập 2'], revisit: 1,
                hint: 'Tìm lần lượt các đường tăng luồng. Khi không còn đường nào, so tổng với khả năng của một lát cắt.',
                answer: 'Đường s, a, t: tăng 2. Đường s, b, t: tăng 3. Đường s, a, b, t: tăng 2 (s→a còn 2, a→b là 2, b→t còn 2). Tổng 7. Lát cắt {s} | {a, b, t} có khả năng 4 + 3 = 7, nên 7 là cực đại.',
                explain: 'Một lát cắt có khả năng bằng giá trị luồng chứng tỏ không thể tăng thêm. Lỗi hay gặp: dừng ở 5 sau hai đường đầu, bỏ sót đường đi qua cung a→b.' }),
              choice('Một lát cắt (S, T) có khả năng thông qua 9. Điều nào chắc chắn đúng?', ['Luồng cực đại không lớn hơn 9', 'Luồng cực đại bằng 9', 'Luồng cực đại lớn hơn 9', 'Không suy ra được gì'], 0, { basis: ['ute-trr-c5b', 15], revisit: 2,
                hint: 'Mọi luồng từ s đến t đều phải đi qua lát cắt này.',
                answer: 'Mọi luồng đều phải đi qua các cung từ S sang T, nên giá trị luồng không vượt quá 9. Chỉ khi đó là lát cắt cực tiểu thì luồng cực đại mới bằng 9.',
                explain: 'Mỗi lát cắt cho một cận trên của luồng. Lỗi hay gặp: chọn “bằng 9” khi chưa biết đó có phải lát cắt cực tiểu.' }),
            ],
            more: [
              choice('Trong Ford–Fulkerson, mỗi lần tăng luồng theo một đường tăng, lượng tăng bằng bao nhiêu?', ['Khả năng thặng dư nhỏ nhất trên đường đó', 'Khả năng lớn nhất trên đường đó', 'Tổng khả năng các cung trên đường', 'Luôn bằng 1'], 0, { basis: ['ute-trr-c5b', 9], revisit: 1,
                hint: 'Cung nào trên đường đi sẽ đầy trước?',
                answer: 'Khả năng thặng dư nhỏ nhất trên đường: tăng nhiều hơn thì cung đó vượt quá khả năng thông qua.',
                explain: 'Lỗi hay gặp: lấy khả năng lớn nhất, làm luồng vượt quá khả năng của cung hẹp nhất.' }),
              short('Đỉnh a nhận luồng 3 từ s và 2 từ b, và chỉ có một cung ra là a→t. Luồng trên a→t bằng bao nhiêu?', ['5'], { basis: ['ute-trr-c5b', 3], revisit: 0,
                hint: 'Tại một đỉnh trung gian, luồng vào và luồng ra quan hệ thế nào?',
                answer: 'Theo điều kiện cân bằng, luồng ra bằng luồng vào: 3 + 2 = 5.',
                explain: 'Lỗi hay gặp: chỉ tính luồng từ s, quên luồng đến từ b.' }),
            ] }) },
        { doc: { id: 'ute-trr-syl-2026', name: 'Đề cương học phần MATH1301 (cập nhật 2026–2027).pdf', concepts: cptAssign(['lv-math-dm'], ['lt-decuong']), summary: 'Đề cương cập nhật cho năm học 2026–2027: nội dung sáu chương giữ nguyên; đánh giá quá trình 20%, giữa kỳ 20%, cuối kỳ 60%.', pages: 6, lang: 'vi' },
          kind: 'conflict', note: 'Đề cương cập nhật 2026–2027 đổi tỷ trọng: đề cuối kỳ chiếm 60% thay vì 50%.',
          conflict: { unit: 's6', point: 0, newer: { text: 'Đề cuối kỳ 90 phút, 5 câu tự luận và chiếm 60% điểm học phần (đề cương 2026–2027).', cite: { item: 'ute-trr-syl-2026', page: 2, quote: 'Đánh giá: quá trình 20%, giữa kỳ 20%, cuối kỳ 60% (tự luận, 90 phút).' } } } },
        { doc: { id: 'ute-trr-lich', name: 'Lịch thi học kỳ 1 — Khoa CNTT.xlsx', concepts: cptAssign(['lv-it']), summary: 'Lịch thi cuối kỳ của mọi học phần Khoa CNTT: ngày, ca thi và phòng.', pages: 3, lang: 'vi', learnable: false },
          kind: 'out-of-scope', note: 'Lịch thi của cả khoa, không có nội dung để học: không thêm vào phần nào.' },
      ],
    },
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
      { id: 'po-fx-1', kind: 'question', unit: 'g2', by: 'u-fx-huy', at: P(1, 6), docs: ['fx-eng-adr031', 'fx-pay-postmortem'],
        title: 'Dedupe QR callbacks on the idempotency key or on a payload hash?',
        text: 'The QR outage postmortem says duplicate callbacks were replayed. ADR-031 covers client requests, not provider callbacks. What do other teams do?',
        replies: [
          { id: 're-fx-1', by: 'u-fx-nam', at: P(1, 3), docs: ['fx-eng-apiguide'], text: 'Use the provider’s transaction reference as the key, never a payload hash: providers re-send with a new timestamp, so the hash changes. The API design guidelines say the same in the idempotency section.' },
          { id: 're-fx-2', by: 'u-fx-khoa', at: P(1, 1), docs: ['fx-guild-idem'], text: 'Our consumer stores the reference under a unique constraint and returns the first result. Details are in my talk notes.' },
        ], accepted: 're-fx-1' },
      { id: 'po-fx-2', kind: 'answer', unit: 'g3', cap: 'lessons', by: 'u-fx-khoa', at: P(0, 8), docs: ['fx-pay-postmortem', 'fx-eng-adr031', 'fx-pay-runbook'],
        title: 'What changed after the QR payments outage',
        text: 'Useful for anyone touching callback consumers.',
        answer: { q: 'What did the QR outage postmortem change in our retry and callback handling?',
          text: 'Three changes came out of the 14 October outage [1]:\n\n- Callbacks are retried with **exponential backoff and jitter**, capped at 5 attempts, instead of a fixed 2-second loop [1].\n- The consumer **deduplicates on the provider reference** before posting to the ledger [1][2].\n- The gateway timeout runbook now starts by checking the depth of the callback queue [3].\n\nA fourth action, a load test for callback bursts, is still open [1].',
          citations: [cite(1, 'fx-pay-postmortem', 2, 'Action items: exponential backoff with jitter, max 5 attempts; deduplicate on provider reference before ledger posting; update the gateway timeout runbook; load test callback bursts (open).'), cite(2, 'fx-eng-adr031', 1, 'The first result for an idempotency key is stored and returned for retries within 24 hours.'), cite(3, 'fx-pay-runbook', 1, 'Step 1: check the depth of the callback queue before restarting any gateway pod.')] },
        confirms: [{ by: 'u-fx-ha', at: P(0, 4) }], replies: [] },
      { id: 'po-fx-3', kind: 'note', unit: 'g1', by: 'u-fx-vy', at: P(5), docs: ['fx-guild-review'],
        title: 'What we check before merging a change to a ledger consumer',
        text: 'Three items we added to the review checklist after the duplicate-refunds incident: a replay test with the same provider reference, a money type check (no floats), and no personal data in logs.',
        replies: [{ id: 're-fx-3', by: 'u-fx-minh', at: P(4, 20), docs: [], text: 'We adopted the replay test in Cards too. It caught one bug in its first week.' }] },
    ],
    joinRequests: [], created: P(120),
  });

  /* ── Learning (features/space-learning.js): see the campus seed above. ── */
  const unit = seedUnit, { choice, short, open } = seedPractice;
  Object.assign(D.spaces.find(s => s.id === 'sp-fx-guild'), {
    template: 'learning', illustrative: true,
    learning: {
      basis: { kind: 'derived' },
      organizedAt: P(120), reviewed: { by: 'u-fx-ha', at: P(119) },
      findings: [
        { kind: 'structure', text: 'No syllabus: the order follows how a change moves through the guild: review checklist, idempotency and retries, incident lessons, decisions on record.', docs: ['fx-guild-review', 'fx-eng-adr031', 'fx-guild-pmtpl', 'fx-eng-adr027'] },
        { kind: 'practice', text: 'The documents have no exercises; every practice item is written by the assistant from the checklist, the ADRs and the postmortem.', docs: ['fx-guild-review', 'fx-eng-adr031', 'fx-pay-postmortem'] },
        { kind: 'gap', text: 'ADR-031 covers client requests, not provider callbacks; how to deduplicate callbacks is only settled in a discussion, not in a document.', docs: ['fx-eng-adr031'] },
        { kind: 'gap', text: 'The QR outage postmortem and the Incident Response Plan live in other teams’ collections; members without access see them locked.', docs: ['fx-pay-postmortem', 'fx-sec-incident'] },
      ],
      units: [
        unit({ id: 'g1', title: 'How the guild reviews a change', minutes: 45,
          summary: 'Know what a reviewer checks before approving a change to a payment service.',
          concepts: ['Idempotency on every write', 'Bounded retries', 'Money types', 'Personal data in logs'],
          docs: [['fx-guild-review', '', 'The checklist reviewers use']],
          points: [
            ['Reviewers check idempotency, retries, money types and personal data in logs before approving.', 'fx-guild-review', 1, 'Before approving: idempotency on every write, bounded retries, no floats for money, no personal data in logs.'],
            ['A change to a ledger consumer also needs a replay test that sends the same provider reference twice.', 'fx-guild-review', 2, 'Ledger consumers: add a replay test that sends the same provider reference twice.'],
          ],
          practice: [
            open('Name the four things a reviewer checks before approving a change to a payment service.', { basis: ['fx-guild-review', 1], revisit: 0,
              hint: 'Think of what can go wrong when a payment request is repeated, retried, stored or logged.',
              answer: 'Idempotency on every write, bounded retries, money types (no floats) and no personal data in logs.',
              explain: 'Each item guards against a way a payment service fails or leaks: double charges, retry storms, rounding errors, exposed customer data. Common mistake: listing test coverage or code style; the checklist is about failure modes that move or expose money.' }),
            choice('A pull request stores payment amounts as a double. What should the reviewer ask for?', ['Integer amounts in minor units with a currency code', 'Round to two decimals before saving', 'Use float instead of double', 'Nothing, as long as the tests pass'], 0, { basis: ['fx-guild-review', 1], revisit: 0,
              hint: 'What does the checklist say about floating-point types and money?',
              answer: 'Integer amounts in the minor unit (for example đồng or cents) with an ISO 4217 currency code. Binary floating point cannot represent most decimal amounts exactly.',
              explain: 'Rounding before saving still does arithmetic in floating point, so errors creep into sums. Common mistake: accepting the change because the tests pass; small examples rarely show the rounding error.' }),
          ],
          more: [
            choice('Which of these may a payment service write to its logs?', ['The transaction reference', 'The customer’s full name and phone number', 'The full card number', 'The customer’s national ID number'], 0, { basis: ['fx-guild-review', 1], revisit: 0,
              hint: 'Which value identifies the payment without identifying the person?',
              answer: 'The transaction reference: it lets you trace the payment without exposing personal or card data.',
              explain: 'Names, phone numbers, ID numbers and card numbers are personal or card data and stay out of logs. Common mistake: logging the full request body “for debugging”, which carries all of them.' }),
            open('Describe a replay test for a ledger consumer.', { basis: ['fx-guild-review', 2], revisit: 1,
              hint: 'What should happen the second time the consumer sees the same provider reference?',
              answer: 'Send the same event twice with the same provider reference. Assert that exactly one ledger entry is written, the balance changes once, and the second delivery is acknowledged with the first result instead of failing.',
              explain: 'The test proves the consumer is idempotent under redelivery, which queues do. Common mistake: asserting only that the second call does not throw; it must also not post a second entry.' }),
          ] }),
        unit({ id: 'g2', title: 'Idempotency and retries', minutes: 90,
          summary: 'Make a write safe to repeat, and retry only what is safe to retry.',
          concepts: ['Idempotency-Key', 'Provider reference', 'Exponential backoff with jitter', 'Retry budget'],
          docs: [['fx-eng-adr031', '', 'The decision on idempotency keys'], ['fx-guild-idem', '', 'Talk notes: dedupe keys and the outbox'], ['fx-guild-retry', '', 'When to retry and what never to retry']],
          points: [
            ['Every POST to a payment API carries an idempotency key; a repeat returns the first result.', 'fx-eng-adr031', 1, 'All POST requests to payment APIs must carry an Idempotency-Key; a repeated key returns the stored first response.'],
            ['Retry with exponential backoff and jitter, within a retry budget; never retry a request that may have moved money without its key.', 'fx-guild-retry', 1, 'Exponential backoff with jitter, within a retry budget. Never retry a money-moving call without its idempotency key.'],
          ],
          examples: [
            ['Storing the first result', 'The consumer writes the provider reference into a table with a unique constraint, in the same transaction as the ledger entry. A duplicate delivery hits the constraint; the consumer then reads the stored result and returns it, so the caller sees the same answer and no second entry is posted.', 'fx-guild-idem', 2, 'Store the provider reference under a unique constraint in the same transaction as the ledger write; on a duplicate, return the stored result.'],
          ],
          practice: [
            choice('A provider re-sends a callback with a new timestamp. What do you deduplicate on?', ['The provider’s transaction reference', 'A hash of the payload', 'The callback’s timestamp', 'The request ID set by our load balancer'], 0, { basis: ['fx-guild-idem', 2], revisit: 0,
              hint: 'Which value stays the same every time the provider re-sends the same payment?',
              answer: 'The provider’s transaction reference: it identifies the payment and does not change between re-sends.',
              explain: 'A payload hash changes when the timestamp does, so duplicates slip through. Common mistake: choosing the hash because it “covers everything”; covering the timestamp is exactly the problem.' }),
            choice('A client retries a POST with the same Idempotency-Key two hours after the first request succeeded. What does the gateway return?', ['The stored first response, without processing the payment again', 'A 409 Conflict error', 'A new response after processing the payment again', 'A 404, because the key has expired'], 0, { basis: ['fx-eng-adr031', 1], revisit: 0,
              hint: 'How long does ADR-031 keep the first response?',
              answer: 'The stored first response: ADR-031 replays it for any retry with the same key within 24 hours, without doing the work again.',
              explain: 'A replay is a success, which is what makes retries safe. Common mistake: expecting an error for a repeated key.' }),
            choice('A call that moves money timed out and you do not know whether it succeeded. What is safe?', ['Retry with the same idempotency key, with exponential backoff and jitter', 'Retry immediately without a key, as fast as possible', 'Never retry; ask the customer to pay again', 'Retry with a new idempotency key'], 0, { basis: ['fx-guild-retry', 1], revisit: 1,
              hint: 'If the first call did succeed, what makes the retry harmless?',
              answer: 'Retry with the same key: if the first call succeeded, the gateway replays its result; if not, the payment runs once. Back off exponentially with jitter, within the retry budget.',
              explain: 'Common mistake: retrying with a new key; the gateway then treats it as a new payment and may charge twice.' }),
          ],
          more: [
            short('The first retry waits 1 second and each later retry doubles the wait. Before jitter, how many seconds is the wait before the third retry?', ['4', '4s', '4 seconds'], { basis: ['fx-guild-retry', 1], revisit: 1,
              hint: 'Write the waits out: first retry, second retry, third retry.',
              answer: '1 second, then 2, then 4: the third retry waits 4 seconds.',
              explain: 'Common mistake: answering 8 by counting one doubling too many, or 3 by adding one second each time (linear, not exponential).' }),
            choice('Why add jitter to exponential backoff?', ['So clients that failed together do not all retry at the same moment', 'To make each retry faster', 'To avoid needing an idempotency key', 'To guarantee the call succeeds'], 0, { basis: ['fx-guild-retry', 1], revisit: 1,
              hint: 'Picture a thousand clients that all timed out at the same second.',
              answer: 'Without jitter, clients that failed together retry together and hit the recovering service in waves. Random jitter spreads the retries out.',
              explain: 'Jitter is about load on the service, not about the outcome of one call. Common mistake: thinking jitter replaces the idempotency key; it does not make a retry safe.' }),
          ] }),
        unit({ id: 'g3', title: 'Learning from incidents', minutes: 60,
          summary: 'Write a blameless incident review, and know what the last outage changed.',
          concepts: ['Blameless review', 'Severity 1', 'Callback retries', 'Action items'],
          docs: [['fx-guild-pmtpl', '', 'The template for every review'], ['fx-pay-postmortem', '', 'The QR payments outage, 14 Oct'], ['fx-sec-incident', '', 'Severity levels and who to call']],
          points: [
            ['The QR outage changed callback retries to exponential backoff with jitter, capped at 5 attempts.', 'fx-pay-postmortem', 2, 'Action items: exponential backoff with jitter, max 5 attempts; deduplicate on provider reference before ledger posting.'],
            ['A Severity 1 incident is declared in #incident within 15 minutes of detection.', 'fx-sec-incident', 2, 'A Severity 1 incident must be declared in the #incident channel within 15 minutes of detection.'],
          ],
          practice: [
            short('After the QR outage, at most how many attempts are made for a callback?', ['5'], { basis: ['fx-pay-postmortem', 2], revisit: 0,
              hint: 'Look at the first action item of the postmortem.',
              answer: 'At most 5 attempts, with exponential backoff and jitter.',
              explain: 'Common mistake: remembering the old fixed 2-second loop, which had no cap and filled the callback queue.' }),
            choice('Within how long of detection must a Severity 1 incident be declared?', ['15 minutes', '5 minutes', '1 hour', '24 hours'], 0, { basis: ['fx-sec-incident', 2], revisit: 1,
              hint: 'The Incident Response Plan gives one deadline for declaring and another for notifying the regulator.',
              answer: '15 minutes, in the #incident channel.',
              explain: 'Common mistake: answering 24 hours; that is the deadline for notifying the State Bank of Vietnam when customer funds are affected.' }),
            open('Write the contributing-factors section for the QR outage in a blameless style.', { basis: ['fx-guild-pmtpl', 1], revisit: 0,
              hint: 'Describe what the system and the process allowed, not who did what.',
              answer: 'For example: callbacks were retried in a fixed 2-second loop with no cap, so a provider slowdown filled the callback queue; duplicate callbacks were not deduplicated before ledger posting; the timeout runbook did not start with the queue depth, so the first response was to restart gateway pods.',
              explain: 'A blameless review names conditions that can be fixed. Common mistake: naming a person (“X forgot backoff”); that hides the missing safeguard that let anyone make the same mistake.' }),
          ],
          more: [
            choice('Which sentence is written in a blameless style?', ['The callback queue filled because retries ran in a fixed 2-second loop', 'Khoa forgot to configure backoff', 'The on-call engineer reacted too slowly', 'The provider’s team caused the outage'], 0, { basis: ['fx-guild-pmtpl', 1], revisit: 0,
              hint: 'Which sentence points at something the team can change?',
              answer: 'The first: it describes a condition in the system that an action item can fix.',
              explain: 'Common mistake: blaming the provider; even when the trigger is external, the review asks why our system amplified it.' }),
            choice('Which action from the QR outage postmortem is still open?', ['A load test for callback bursts', 'Exponential backoff with jitter', 'Deduplicating on the provider reference', 'Updating the gateway timeout runbook'], 0, { basis: ['fx-pay-postmortem', 2], revisit: 0,
              hint: 'One action item is marked “(open)”.',
              answer: 'The load test for callback bursts.',
              explain: 'Common mistake: assuming every action item is done once the postmortem is published; check the status of each.' }),
          ] }),
        unit({ id: 'g4', title: 'Decisions on record', minutes: 45,
          summary: 'Know the architecture decisions new work must follow.',
          concepts: ['Event-driven ledger', 'LedgerEntryPosted', 'Superseded decisions'],
          docs: [['fx-eng-adr027', '', 'Event-driven ledger updates']],
          points: [['Ledger balances change only through events; services never write balances directly.', 'fx-eng-adr027', 1, 'Ledger balances are updated only by consuming LedgerEntryPosted events.']],
          practice: [
            choice('Can a service write a ledger balance directly?', ['No: balances change only by consuming ledger events', 'Yes, if it holds a database lock', 'Yes, for refunds only', 'Only during a cutover'], 0, { basis: ['fx-eng-adr027', 1], revisit: 0,
              hint: 'What does ADR-027 say is the only way a balance changes?',
              answer: 'No. Balances are updated only by consuming LedgerEntryPosted events.',
              explain: 'One write path keeps the ledger auditable and replayable. Common mistake: carving out an exception for refunds; a refund is a ledger event like any other.' }),
            choice('Which earlier decision does ADR-027 supersede?', ['ADR-008, synchronous ledger writes from the gateway', 'ADR-031, idempotency keys', 'ADR-012, the transactional outbox', 'ADR-014, money as integer minor units'], 0, { basis: ['fx-eng-adr027', 1], revisit: 0,
              hint: 'Which decision let the gateway write to the ledger itself?',
              answer: 'ADR-008, which had the gateway write to the ledger synchronously.',
              explain: 'Common mistake: picking ADR-012; the outbox complements event-driven updates rather than being replaced by them.' }),
          ],
          more: [
            open('A new feature must show a balance right after a payment. Following ADR-027, how should it get the balance?', { basis: ['fx-eng-adr027', 1], revisit: 0,
              hint: 'Who owns the balance, and how does it change?',
              answer: 'Read it from the ledger, which updates it from LedgerEntryPosted events, and accept that it can lag the payment briefly (show “pending” until the event is consumed). The feature never computes and writes the balance itself.',
              explain: 'Common mistake: updating a local copy of the balance in the feature’s own service; that creates a second write path the ledger does not know about.' }),
            choice('Which event updates ledger balances?', ['LedgerEntryPosted', 'PaymentCaptured', 'BalanceUpdated', 'AccountCreated'], 0, { basis: ['fx-eng-adr027', 1], revisit: 0,
              hint: 'The event is named after what the ledger records.',
              answer: 'LedgerEntryPosted.',
              explain: 'Common mistake: PaymentCaptured; a captured payment becomes a ledger entry first, and only the posted entry changes the balance.' }),
          ] }),
      ],
    },
  });

  /* ── A certification community: the organiser added the exam guide, AWS whitepaper summaries, two authorized practice sets
     and the team's reference architecture on day one; a member contributed notes. ── */
  D.kbs.push({ id: 'kb-fx-aws', name: 'AWS certification study', desc: 'Exam guide, AWS whitepaper summaries, authorized practice sets, our reference architecture and members’ notes for the Solutions Architect – Associate study group.', color: '#C2620F', general: 'workspace', access: { engineer: 'viewer', lead: 'owner', analyst: 'viewer' }, shares: [{ kind: 'user', id: 'u-fx-ha', role: 'owner' }], updated: P(9), created: P(30) });
  const aws = (id, name, topics, summary, o = {}) => D.docs.push(Object.assign(mkDoc('kb-fx-aws', id, name, { addedBy: o.by || 'Lê Thu Hà', updated: P(o.days || 30), size: o.size || 640e3, pages: o.pages || 12, passages: o.passages || 70 }),
    { concepts: subj(topics), lang: 'en', summary, views: o.views || 90, ...(o.contributed ? { contributed: o.contributed } : {}) }));
  aws('fx-aws-guide', 'AWS Certified Solutions Architect – Associate (SAA-C03) — Exam guide.pdf', ['t-cloud', 't-arch'], 'What the exam covers: four content domains (secure, resilient, high-performing and cost-optimized architectures) with their task statements, and the format: 65 questions in 130 minutes.', { pages: 22, views: 160 });
  aws('fx-aws-waf', 'AWS Well-Architected Framework — pillar summaries.pdf', ['t-arch', 't-cloud'], 'The six pillars (operational excellence, security, reliability, performance efficiency, cost optimization, sustainability) and their design principles.', { pages: 14 });
  aws('fx-aws-iam', 'IAM best practices (2021 edition).pdf', ['t-infosec', 't-cloud'], 'Least privilege, IAM users and groups for people, roles for workloads, MFA, the root user and access key rotation.', { pages: 10 });
  aws('fx-aws-vpc', 'VPC security — security groups and network ACLs.pdf', ['t-infosec', 't-cloud'], 'How security groups and network ACLs differ: where they apply, statefulness, allow and deny rules, defaults and rule order.', { pages: 8 });
  aws('fx-aws-s3', 'Amazon S3 storage classes and lifecycle rules.pdf', ['t-cloud'], 'Standard, Intelligent-Tiering, Standard-IA, One Zone-IA and the Glacier classes: availability, retrieval and cost; lifecycle transitions and expiry.', { pages: 9 });
  aws('fx-aws-refarch', 'Finx reference architecture — Multi-AZ payments API.pdf', ['t-arch', 't-reliability', 't-payments'], 'How our payments API runs on AWS: an Auto Scaling group across three Availability Zones behind an ALB, RDS for PostgreSQL Multi-AZ with a read replica for reporting, and ElastiCache for merchant configuration.', { by: 'Nguyễn Hoàng Nam', pages: 12, views: 140 });
  aws('fx-aws-ps1', 'SAA-C03 practice questions — set 1 (authorized provider).pdf', ['t-cloud'], '30 exam-style questions with answers and explanations, each tagged with its exam domain.', { pages: 14, views: 150 });
  aws('fx-aws-ps2', 'SAA-C03 practice questions — set 2 (authorized provider).pdf', ['t-cloud'], '30 more exam-style questions with answers and explanations, weighted toward performance and cost.', { pages: 16, views: 120 });
  aws('fx-aws-n-msg', 'Notes — SQS vs SNS vs EventBridge.md', ['t-arch', 't-cloud'], 'When to use a queue, a topic or an event bus, with the fan-out pattern we use for payment callbacks.', { by: 'Trần Minh Khoa', days: 9, size: 30e3, pages: 3, passages: 16, views: 45, contributed: { by: 'u-fx-khoa', at: P(9) } });

  D.spaces.splice(3, 0, {
    id: 'sp-fx-aws', type: 'study', template: 'learning', illustrative: true, name: 'AWS Solutions Architect – Associate study group', code: 'SAA', term: 'Oct 2026 – Jan 2027', color: '#C2620F',
    desc: 'Engineers preparing together for the AWS Certified Solutions Architect – Associate exam (SAA-C03).',
    purpose: 'Understand the four exam domains, practise with authorized question sets and connect each topic to how Finx runs on AWS.',
    schedule: 'Study session Tuesdays 17:30 · Floor 12', memberCount: 34, visibility: 'discoverable', join: 'open', kbs: ['kb-fx-aws'],
    members: [{ user: 'u-fx-ha', role: 'organiser' }, { user: 'u-fx-khoa', role: 'member' }, { user: 'u-fx-huy', role: 'member' }, { user: 'u-fx-vy', role: 'member' }, { user: 'u-fx-minh', role: 'member' }],
    pinned: [
      { doc: 'fx-aws-guide', note: 'Start here: the four domains the units follow.', by: 'u-fx-ha' },
      { doc: 'fx-aws-refarch', note: 'How the exam’s ideas look in our own payments API.', by: 'u-fx-ha' },
    ],
    announcements: [{ id: 'an-fx-aws-1', by: 'u-fx-ha', at: P(2), title: 'This fortnight: resilient architectures', text: 'Work through unit 2 before Tuesday’s session and bring the practice questions you got wrong to Discussions.', pinned: true }],
    posts: [
      { id: 'po-aws-1', kind: 'answer', unit: 'a1', cap: 'compare', by: 'u-fx-huy', at: P(6, 3), docs: ['fx-aws-vpc', 'fx-aws-ps1'],
        title: 'Security groups vs network ACLs, side by side', text: 'Made this with the assistant after getting practice set 1 Q9 wrong. Checked against the VPC security document.',
        answer: { q: 'Compare security groups and network ACLs.',
          text: '| | Security group | Network ACL |\n|---|---|---|\n| Applies to | instances (their network interfaces) [1] | the whole subnet [1] |\n| Rules | allow rules only [1] | allow and deny rules, evaluated in number order [1] |\n| Return traffic | stateful: allowed automatically [1] | stateless: needs its own rule [1] |\n| Default | a new group allows no inbound and all outbound traffic [1] | the default ACL allows everything; a custom ACL denies everything until you add rules [1] |\n\nPractice set 1, Q9 is the stateless case: a custom ACL that allows inbound 443 but has no outbound rule for the clients’ ephemeral ports blocks the responses [2].',
          citations: [cite(1, 'fx-aws-vpc', 3, 'Security groups are stateful and support allow rules only; network ACLs are stateless, support allow and deny rules, and are evaluated in rule-number order.'), cite(2, 'fx-aws-ps1', 6, 'Q9. Because network ACLs are stateless, the subnet also needs an outbound rule for ephemeral ports 1024–65535.')] },
        confirms: [{ by: 'u-fx-ha', at: P(5, 20) }], replies: [] },
      { id: 'po-aws-2', kind: 'question', unit: 'a2', by: 'u-fx-vy', at: P(3, 4), docs: ['fx-aws-ps1', 'fx-aws-refarch'],
        title: 'Multi-AZ or a read replica for the payments database?',
        text: 'Practice set 1 Q15 says Multi-AZ, but our reference architecture also has a read replica. If a replica already exists in another AZ, why do we need Multi-AZ as well?',
        replies: [
          { id: 're-aws-1', by: 'u-fx-ha', at: P(3, 1), docs: ['fx-aws-refarch'], text: 'They solve different problems. Multi-AZ is for availability: a synchronous standby in another AZ that RDS fails over to automatically, behind the same endpoint. A read replica is for read scaling: it replicates asynchronously, can lag, and promoting it is a manual step. Our reference architecture uses both: Multi-AZ for the payments database, the replica for reporting (pp. 3–4).' },
          { id: 're-aws-2', by: 'u-fx-khoa', at: P(2, 22), docs: [], text: 'And in a Multi-AZ DB instance the standby does not serve reads, so it does not help with the reporting load either.' },
        ], accepted: 're-aws-1' },
    ],
    joinRequests: [], created: P(30),
    learning: {
      basis: { kind: 'guide', doc: 'fx-aws-guide', label: 'SAA-C03 exam guide' },
      organizedAt: P(30), reviewed: null,
      findings: [
        { kind: 'structure', text: 'Units follow the four content domains of the SAA-C03 exam guide: secure, resilient, high-performing and cost-optimized architectures.', docs: ['fx-aws-guide'] },
        { kind: 'practice', text: 'Two authorized practice sets with answers and explanations; each question is tagged with its exam domain.', docs: ['fx-aws-ps1', 'fx-aws-ps2'] },
        { kind: 'gap', text: 'Nothing covers hybrid connectivity (Site-to-Site VPN, Direct Connect), which the exam guide lists among network connection options.', docs: ['fx-aws-guide'] },
        { kind: 'outdated', text: 'IAM best practices is the 2021 edition, the oldest document in the set; check its advice on IAM users against newer guidance.', docs: ['fx-aws-iam'] },
        { kind: 'structure', text: 'The Finx reference architecture is internal: it shows the exam’s ideas in our payments API but is not exam material.', docs: ['fx-aws-refarch'] },
      ],
      units: [
        unit({ id: 'a1', title: 'Design secure architectures', minutes: 150,
          summary: 'Give people and workloads only the access they need, and control network traffic with security groups and network ACLs.',
          concepts: ['Least privilege', 'IAM roles', 'Security groups', 'Network ACLs', 'Encryption with AWS KMS'],
          docs: [['fx-aws-guide', 'Domain 1', 'The task statements this unit follows'], ['fx-aws-iam', 'pp. 1–6', 'Least privilege, users, roles, MFA'], ['fx-aws-vpc', 'pp. 2–5', 'Security groups and network ACLs'], ['fx-aws-ps1', 'Q4, Q9, Q12', 'Practice questions for this domain']],
          points: [
            ['Grant least privilege: give each identity only the permissions its task needs, and add more only when required.', 'fx-aws-iam', 2, 'Grant least privilege: give identities only the permissions required to perform their tasks.'],
            ['Create an individual IAM user for each person who needs AWS access, require MFA, and rotate their access keys regularly.', 'fx-aws-iam', 3, 'Create individual IAM users for people who need access to AWS, require MFA, and rotate access keys regularly.'],
            ['Use IAM roles for workloads: an EC2 instance or Lambda function gets temporary credentials from its role, so no access keys live in code or configuration.', 'fx-aws-iam', 4, 'Use IAM roles to give applications on EC2 and Lambda temporary credentials instead of long-term access keys.'],
            ['Security groups are stateful, allow-only and attach to instances; network ACLs are stateless, have allow and deny rules, and apply to a whole subnet.', 'fx-aws-vpc', 3, 'Security groups are stateful and support allow rules only; network ACLs are stateless, support allow and deny rules, and are evaluated in rule-number order.'],
          ],
          practice: [
            choice('An application on EC2 needs to read objects from one S3 bucket. What is the most secure way to give it access?', ['Attach an IAM role with read access to that bucket to the instance', 'Store an IAM user’s access keys in the application’s config file', 'Make the bucket public and check the caller’s IP in the application', 'Put the root user’s access keys in an environment variable'], 0, { from: ['fx-aws-ps1', 3, 'Practice set 1 · Q4'], revisit: 2,
              hint: 'Which option leaves no long-term secret on the instance?',
              answer: 'Attach an IAM role (through an instance profile) with a policy that allows s3:GetObject on that bucket. The instance receives temporary credentials that AWS rotates automatically.',
              explain: 'Roles give temporary, automatically rotated credentials. Common mistake: choosing access keys in a config file; they work, but they are long-term secrets that leak with the code, the image or a backup.' }),
            choice('A web tier allows inbound HTTPS from anywhere in its security group. The subnet has a custom network ACL with one inbound rule allowing TCP 443 from 0.0.0.0/0 and no outbound rules. Clients time out. What fixes it?', ['Add an outbound rule to the security group for ports 1024–65535', 'Add an outbound rule to the network ACL allowing TCP 1024–65535 to 0.0.0.0/0', 'Add an inbound rule to the network ACL for port 80', 'Attach a second internet gateway to the VPC'], 1, { from: ['fx-aws-ps1', 6, 'Practice set 1 · Q9'], revisit: 3,
              hint: 'Which of the two controls remembers that a response belongs to a request it already allowed?',
              answer: 'Add an outbound network ACL rule for the clients’ ephemeral ports (1024–65535). Network ACLs are stateless, so responses need their own rule; a custom ACL denies everything it does not explicitly allow.',
              explain: 'Common mistake: changing the security group; it is stateful, so responses to allowed inbound traffic already go out.' }),
            choice('Data in S3 must be encrypted at rest, and auditors need a record of every use of the encryption key. Which option meets this with the least operational effort?', ['SSE-KMS with a customer managed key', 'SSE-S3', 'Client-side encryption with keys stored on an EC2 instance', 'SSE-C, supplying the key with every request'], 0, { from: ['fx-aws-ps1', 7, 'Practice set 1 · Q12'], revisit: 0,
              hint: 'Which option puts the key in a service whose every use is logged?',
              answer: 'SSE-KMS with a customer managed key: S3 encrypts the objects, and every use of the KMS key is recorded in AWS CloudTrail. You also control the key policy and rotation.',
              explain: 'Common mistake: SSE-S3; it encrypts at rest, but the keys are managed entirely by S3 and their use is not auditable per key. Client-side and SSE-C work but leave key storage to you.' }),
            choice('What does AWS recommend for the root user of an account?', ['Enable MFA, create no access keys for it, and use it only for tasks that require root', 'Use it for daily administration with a strong password', 'Share it with the team lead and the on-call engineer', 'Create access keys for it to run automation'], 0, { basis: ['fx-aws-iam', 1], revisit: 0,
              hint: 'The root user has unrestricted access to everything in the account.',
              answer: 'Protect it with MFA, do not create access keys for it, and use it only for the few tasks that need root; everyday work uses other identities.',
              explain: 'Common mistake: using root for daily administration “because it always works”; that is exactly why its use should be rare.' }),
          ],
          more: [
            choice('You need to block one IP address range from reaching every instance in a subnet. Which control can do it?', ['A deny rule in the network ACL', 'A deny rule in the security group', 'An IAM policy', 'A route table entry'], 0, { basis: ['fx-aws-vpc', 3], revisit: 3,
              hint: 'Only one of the two network controls has deny rules.',
              answer: 'A network ACL deny rule for that range, numbered lower than any allow rule that would match it.',
              explain: 'Security groups have allow rules only, so they cannot block a range that another rule allows. Common mistake: giving the deny rule a higher number than a matching allow rule; ACL rules are evaluated in order and the first match wins.' }),
            choice('An application in one Finx AWS account must read a bucket in another Finx account. What should it use?', ['Assume an IAM role in the other account, allowed by that role’s trust policy', 'Copy an IAM user’s access keys from the other account', 'Make the bucket public while the job runs', 'Use the other account’s root credentials'], 0, { basis: ['fx-aws-iam', 4], revisit: 2,
              hint: 'How does a workload get temporary credentials for another account?',
              answer: 'Create a role in the bucket’s account whose trust policy allows the application’s role to assume it (through AWS STS), with read access to the bucket.',
              explain: 'Common mistake: copying access keys across accounts; they are long-term secrets with no expiry.' }),
          ],
          background: 'The shared responsibility model: AWS secures the infrastructure that runs its services; the customer secures what they put on it, such as identities and permissions, network rules, encryption settings and their own data. Most security questions are about the customer’s side.' }),
        unit({ id: 'a2', title: 'Design resilient architectures', minutes: 150,
          summary: 'Keep a workload running when an instance or an Availability Zone fails, and decouple components so one slow part does not break the rest.',
          concepts: ['Multi-AZ', 'Read replicas', 'Auto Scaling across AZs', 'Decoupling with queues and topics'],
          docs: [['fx-aws-guide', 'Domain 2', 'The task statements this unit follows'], ['fx-aws-refarch', 'pp. 2–5', 'How our payments API survives an AZ failure'], ['fx-aws-n-msg', '', 'Queues, topics and event buses'], ['fx-aws-ps1', 'Q15', 'Practice question'], ['fx-aws-ps2', 'Q6', 'Practice question']],
          points: [
            ['RDS Multi-AZ keeps a synchronous standby in another Availability Zone and fails over to it automatically; in a Multi-AZ DB instance the standby does not serve reads.', 'fx-aws-refarch', 3, 'The payments database runs on Amazon RDS for PostgreSQL Multi-AZ: a synchronous standby in a second AZ takes over automatically if the primary fails.'],
            ['Read replicas are asynchronous copies for scaling reads; they can lag and are not an automatic failover target.', 'fx-aws-refarch', 4, 'A read replica serves reporting queries; it replicates asynchronously and is not part of the failover plan.'],
            ['Run instances in at least two AZs behind a load balancer, in an Auto Scaling group that replaces unhealthy instances.', 'fx-aws-refarch', 2, 'The API runs in an Auto Scaling group across three Availability Zones behind an Application Load Balancer.'],
            ['Decouple with messaging: SQS buffers work for consumers that pull; SNS pushes one message to many subscribers; EventBridge routes events to targets by rules.', 'fx-aws-n-msg', 1, 'SQS: a queue, consumers pull. SNS: push fan-out to many subscribers. EventBridge: an event bus that routes events to targets by rules.'],
          ],
          examples: [
            ['What happens when one AZ fails (Finx payments API)', 'The load balancer stops sending traffic to targets in the failed AZ; the Auto Scaling group launches replacements in the other two; if the database primary was in that AZ, RDS promotes the standby and the endpoint name stays the same, so the API reconnects without a configuration change.', 'fx-aws-refarch', 5, 'If one AZ fails, the ALB stops routing to its targets, the Auto Scaling group launches replacements in the remaining AZs, and RDS fails over to the standby behind the same endpoint.'],
          ],
          practice: [
            choice('A production database on Amazon RDS must keep running if an Availability Zone fails, with no manual steps. What should the architect configure?', ['A Multi-AZ deployment', 'A read replica in another AZ', 'Hourly snapshots', 'A larger instance class'], 0, { from: ['fx-aws-ps1', 8, 'Practice set 1 · Q15'], revisit: 0,
              hint: 'Which option fails over by itself?',
              answer: 'Multi-AZ: RDS keeps a synchronous standby in another AZ and fails over automatically, behind the same endpoint.',
              explain: 'Common mistake: a read replica; it replicates asynchronously and has to be promoted by hand. Snapshots restore data but take time and steps.' }),
            choice('An order service gets bursts its workers cannot keep up with, and orders are lost when a worker fails. Which design makes it resilient?', ['Put an SQS queue between the front end and the workers, and scale the workers on queue depth', 'Publish each order to an SNS topic with an email subscription', 'Move the workers to a larger instance type', 'Call the workers synchronously and retry on errors'], 0, { from: ['fx-aws-ps2', 4, 'Practice set 2 · Q6'], revisit: 3,
              hint: 'Where can an order wait safely while no worker is free?',
              answer: 'An SQS queue: orders wait durably until a worker takes them, a message that a failed worker did not delete becomes visible again, and the worker group can scale on the number of messages waiting.',
              explain: 'Common mistake: a bigger instance; it raises the ceiling but still drops orders during a failure or a larger burst.' }),
            choice('One instance of the Finx payments API fails its health checks. What happens?', ['The load balancer stops sending it traffic and the Auto Scaling group replaces it', 'The whole Availability Zone is marked unhealthy', 'RDS fails over to its standby', 'Nothing until an engineer restarts it'], 0, { basis: ['fx-aws-refarch', 2], revisit: 2,
              hint: 'Which two components in the reference architecture watch instance health?',
              answer: 'The ALB stops routing to the unhealthy target, and the Auto Scaling group terminates and replaces it.',
              explain: 'Common mistake: expecting a database failover; RDS fails over for database failures, not for an unhealthy API instance.' }),
          ],
          more: [
            choice('One payment event must reach three independent services (ledger, notifications, analytics), each working at its own pace. Which pattern fits?', ['An SNS topic fanning out to three SQS queues', 'One SQS queue read by all three services', 'Three services polling the database', 'One Lambda function calling the three services in turn'], 0, { basis: ['fx-aws-n-msg', 1], revisit: 3,
              hint: 'How many consumers receive each message in one SQS queue?',
              answer: 'An SNS topic with one SQS queue per service: every service gets its own copy and works through it at its own pace.',
              explain: 'Common mistake: one shared queue; each message goes to only one consumer, so the three services would split the events between them.' }),
            choice('Reporting queries slow down the payments database. Which change helps without affecting failover?', ['Point reporting at a read replica', 'Send reporting queries to the Multi-AZ standby', 'Turn off Multi-AZ to free capacity', 'Take backups more often'], 0, { basis: ['fx-aws-refarch', 4], revisit: 1,
              hint: 'Which copy of the database exists to serve reads?',
              answer: 'A read replica: it takes the reporting reads off the primary, while the Multi-AZ standby stays reserved for failover.',
              explain: 'Common mistake: the standby; in a Multi-AZ DB instance it does not accept connections until it is promoted.' }),
          ] }),
        unit({ id: 'a3', title: 'Design high-performing architectures', minutes: 120,
          summary: 'Choose storage, databases and caching that keep latency low as load grows.',
          concepts: ['Caching with ElastiCache and CloudFront', 'EBS volume types', 'DynamoDB', 'Performance efficiency'],
          docs: [['fx-aws-guide', 'Domain 3', 'The task statements this unit follows'], ['fx-aws-waf', 'pp. 6–7', 'The performance efficiency pillar'], ['fx-aws-ps2', 'Q2, Q8, Q11', 'Practice questions for this domain'], ['fx-aws-refarch', 'p. 4', 'Where our API caches']],
          points: [
            ['Cache repeated reads: ElastiCache in front of a database, CloudFront in front of static and cacheable content.', 'fx-aws-waf', 6, 'Performance efficiency: select the right resource types and sizes, and use caching and content delivery to reduce latency.'],
            ['Pick EBS volumes by workload: gp3 for general purpose, io2 when a workload needs sustained high IOPS.', 'fx-aws-ps2', 9, 'gp3 is the general-purpose SSD volume; choose io2 when a workload needs sustained high IOPS with consistent latency.'],
            ['DynamoDB gives single-digit-millisecond reads and writes at any scale for key-value access; DAX adds an in-memory cache for microsecond reads.', 'fx-aws-ps2', 11, 'DynamoDB delivers single-digit millisecond performance at any scale; DAX adds an in-memory cache for microsecond reads.'],
            ['The payments API caches merchant configuration in ElastiCache, so a payment does not read it from the database on every request.', 'fx-aws-refarch', 4, 'Merchant configuration is cached in ElastiCache for Redis; the database is read only on a cache miss.'],
          ],
          practice: [
            choice('A read-heavy application runs the same queries against RDS over and over, and the database CPU is high. What improves performance with the least change?', ['Add ElastiCache and cache the query results', 'Enable Multi-AZ', 'Move the database to a larger EBS volume', 'Run the database on Spot Instances'], 0, { from: ['fx-aws-ps2', 2, 'Practice set 2 · Q2'], revisit: 0,
              hint: 'The same queries return the same results. Where could those results be kept?',
              answer: 'Cache the results in ElastiCache: repeated reads are served from memory, and the database only handles cache misses and writes.',
              explain: 'Common mistake: Multi-AZ; it adds a standby for availability, not capacity, so the primary still does all the work.' }),
            choice('Users around the world download the same large static files from an S3 bucket in one Region, and downloads are slow far from that Region. What is the best fix?', ['Serve the files through Amazon CloudFront', 'Enable S3 Versioning', 'Move the files to EBS volumes', 'Store the files in S3 Glacier Flexible Retrieval'], 0, { from: ['fx-aws-ps2', 5, 'Practice set 2 · Q8'], revisit: 0,
              hint: 'How can the files get physically closer to the users?',
              answer: 'CloudFront caches the files at edge locations near users, so most downloads never travel to the bucket’s Region.',
              explain: 'Common mistake: changing the storage class; that changes cost and retrieval time, not distance to the user.' }),
            choice('A database on EC2 needs a sustained 40,000 IOPS with consistent latency. Which EBS volume type fits?', ['Provisioned IOPS SSD (io2)', 'General Purpose SSD (gp3)', 'Throughput Optimized HDD (st1)', 'Cold HDD (sc1)'], 0, { from: ['fx-aws-ps2', 7, 'Practice set 2 · Q11'], revisit: 1,
              hint: 'Check the maximum IOPS of a single gp3 volume.',
              answer: 'io2: it is built for sustained high IOPS with consistent latency. A single gp3 volume tops out at 16,000 IOPS.',
              explain: 'Common mistake: an HDD type because it is “for big data”; st1 and sc1 are optimised for throughput on large sequential reads, not for IOPS.' }),
            choice('Why does the Finx payments API cache merchant configuration in ElastiCache?', ['It is read on every payment but changes rarely, so caching removes a database read from the hot path', 'ElastiCache is more durable than RDS', 'PCI DSS requires it', 'It makes database failover faster'], 0, { basis: ['fx-aws-refarch', 4], revisit: 3,
              hint: 'How often is merchant configuration read, and how often does it change?',
              answer: 'Every payment needs it, but it rarely changes: a cache serves it from memory and the database is read only on a miss.',
              explain: 'Common mistake: thinking the cache is the source of truth; it is a copy, and the database still holds the configuration.' }),
          ],
          more: [
            choice('A key-value lookup service needs consistent single-digit-millisecond latency at unpredictable scale. Which database fits best?', ['Amazon DynamoDB', 'Amazon RDS for MySQL on a large instance', 'Amazon Redshift', 'Amazon S3 Select'], 0, { basis: ['fx-aws-ps2', 11], revisit: 2,
              hint: 'Which option is built for key-value access and scales without choosing an instance size?',
              answer: 'DynamoDB: key-value access with single-digit-millisecond latency, scaling with demand.',
              explain: 'Common mistake: Redshift; it is a data warehouse for analytical queries, not low-latency lookups.' }),
            choice('Which of these is a performance efficiency practice in the Well-Architected Framework?', ['Use managed services and caching, and review resource choices as new options appear', 'Buy Reserved Instances for every workload', 'Run every workload on the largest instance type', 'Turn off monitoring to reduce overhead'], 0, { basis: ['fx-aws-waf', 6], revisit: 0,
              hint: 'Performance efficiency is about choosing and keeping the right resources, not about price.',
              answer: 'Use managed services and caching, choose resource types by workload, and review those choices as new options appear.',
              explain: 'Common mistake: Reserved Instances; they belong to cost optimization and do not make anything faster.' }),
          ] }),
        unit({ id: 'a4', title: 'Design cost-optimized architectures', minutes: 120,
          summary: 'Match storage classes and purchase options to how data and compute are actually used.',
          concepts: ['S3 storage classes', 'Lifecycle rules', 'Spot Instances', 'Savings Plans'],
          docs: [['fx-aws-guide', 'Domain 4', 'The task statements this unit follows'], ['fx-aws-s3', 'pp. 1–6', 'Storage classes and lifecycle rules'], ['fx-aws-waf', 'pp. 8–9', 'The cost optimization pillar'], ['fx-aws-ps2', 'Q14, Q17', 'Practice questions for this domain']],
          points: [
            ['S3 storage classes trade retrieval cost and speed for storage price: Standard for frequent access, Standard-IA for infrequent access with fast retrieval, Glacier classes for archives.', 'fx-aws-s3', 2, 'Storage classes trade retrieval cost and time for a lower storage price.'],
            ['S3 Intelligent-Tiering moves objects between access tiers automatically when access patterns are unknown or change.', 'fx-aws-s3', 4, 'S3 Intelligent-Tiering automatically moves objects between access tiers when access patterns change, for a small monthly monitoring fee per object.'],
            ['Lifecycle rules move objects to cheaper classes or delete them after a set age.', 'fx-aws-s3', 5, 'Lifecycle rules transition objects to another storage class or expire them after a number of days.'],
            ['Match EC2 purchase options to usage: Savings Plans or Reserved Instances for steady use, Spot for interruptible work, On-Demand for short or unpredictable use.', 'fx-aws-waf', 8, 'Cost optimization: match purchasing options to usage, with commitment discounts for steady state and Spot for fault-tolerant, flexible workloads.'],
          ],
          examples: [
            ['A lifecycle rule for logs', 'Logs are read often in their first month and rarely after. The rule moves them to S3 Standard-IA after 30 days, to S3 Glacier Deep Archive after 180 days, and deletes them after 7 years. Each step lowers the storage price as the chance of reading the logs drops.', 'fx-aws-s3', 5, 'Example: transition logs to S3 Standard-IA after 30 days and to S3 Glacier Deep Archive after 180 days, and expire them after 7 years.'],
          ],
          practice: [
            choice('Audit logs must be kept for 7 years, are almost never read, and a retrieval within 48 hours is acceptable. Which storage is cheapest?', ['S3 Glacier Deep Archive', 'S3 Standard-IA', 'S3 One Zone-IA', 'S3 Glacier Instant Retrieval'], 0, { from: ['fx-aws-ps2', 8, 'Practice set 2 · Q14'], revisit: 0,
              hint: 'How fast does a retrieval really need to be?',
              answer: 'S3 Glacier Deep Archive: the lowest storage price, with retrievals in hours (bulk retrievals within 48 hours), which the requirement allows.',
              explain: 'Common mistake: Glacier Instant Retrieval; it gives millisecond access you do not need, at a higher storage price.' }),
            choice('A nightly batch job can be interrupted and restarted without harm. How should it run at the lowest cost?', ['On EC2 Spot Instances', 'On On-Demand Instances', 'On Dedicated Hosts', 'On Reserved Instances with a 3-year term'], 0, { from: ['fx-aws-ps2', 10, 'Practice set 2 · Q17'], revisit: 3,
              hint: 'What does the job tolerate that most workloads do not?',
              answer: 'Spot Instances: spare capacity at a large discount, which AWS can reclaim with a two-minute warning. The job tolerates interruption, so it can use them.',
              explain: 'Common mistake: a 3-year Reserved Instance; it discounts capacity you pay for around the clock, but the job only runs at night.' }),
            choice('A data lake holds objects whose access patterns are unknown and change over time. The team wants to cut storage cost without managing rules.', ['S3 Intelligent-Tiering', 'S3 Standard with a lifecycle rule to Glacier after 30 days', 'S3 One Zone-IA', 'EBS Cold HDD (sc1) volumes'], 0, { basis: ['fx-aws-s3', 4], revisit: 1,
              hint: 'Which option decides the tier per object, based on how it is actually used?',
              answer: 'S3 Intelligent-Tiering: it moves each object between tiers by its own access, for a small monitoring fee.',
              explain: 'Common mistake: a fixed lifecycle rule; with unknown access it can move data that is still in use to a class with retrieval delays and fees.' }),
          ],
          more: [
            choice('Which S3 storage class keeps data in a single Availability Zone, and so suits only data you can re-create?', ['S3 One Zone-IA', 'S3 Standard-IA', 'S3 Glacier Flexible Retrieval', 'S3 Intelligent-Tiering'], 0, { basis: ['fx-aws-s3', 2], revisit: 0,
              hint: 'The name says it.',
              answer: 'S3 One Zone-IA: cheaper than Standard-IA because it stores data in one AZ, so data is lost if that AZ is destroyed.',
              explain: 'Common mistake: Standard-IA; it stores data across multiple AZs like Standard, just with a retrieval fee.' }),
            choice('An internal service runs steadily around the clock for the next three years on a mix of EC2 instance families. Which option gives a commitment discount and keeps the freedom to change instance family?', ['Compute Savings Plans', 'Standard Reserved Instances for one instance type', 'Spot Instances', 'On-Demand Capacity Reservations'], 0, { basis: ['fx-aws-waf', 8], revisit: 3,
              hint: 'Which commitment is made in dollars per hour rather than for a specific instance type?',
              answer: 'Compute Savings Plans: you commit to an amount of compute per hour, and the discount applies across instance families, Regions, Fargate and Lambda.',
              explain: 'Common mistake: Standard Reserved Instances; they are tied to an instance family, so a change of family loses the discount.' }),
          ] }),
      ],
    },
    progress: {
      // The Engineer persona: studied unit 1 (mixed results, one hint), has just opened unit 2.
      'u-fx-khoa': { last: 'a2', units: {
        a1: { opened: P(12, 2), understood: P(11, 20), attempts: {
          'a1-p1': { result: 'correct', hint: false, at: P(11, 19) },
          'a1-p2': { result: 'incorrect', hint: true, at: P(11, 18) },
          'a1-p3': { result: 'correct', hint: false, at: P(11, 17) },
          'a1-p4': { result: 'correct', hint: false, at: P(11, 16) },
        } },
        a2: { opened: P(2, 5), attempts: {} },
      } },
    },
  });

  /* ── Samples for the setup and update flows (features/space-learning.js): files the prototype "uploads". ── */
  D.learningSamples = {
    uploads: [
      { id: 'fx-up-scan', name: 'Scanned — AWS training handout.pdf', concepts: cptAssign(['t-cloud']), summary: 'A scanned training handout with no text layer.', pages: 12, lang: 'en', fails: 'no-text' },
      { id: 'fx-up-iam', name: 'Notes — IAM policy evaluation logic.md', concepts: cptAssign(['t-infosec', 't-cloud']), summary: 'How AWS decides whether a request is allowed: an explicit deny wins, then SCPs, resource-based and identity-based policies, permissions boundaries and session policies.', pages: 3, lang: 'en' },
      { id: 'fx-up-ha', name: 'Slides — High availability on AWS.pptx', concepts: cptAssign(['t-reliability', 't-cloud']), summary: 'Regions and Availability Zones, load balancing, Auto Scaling, Multi-AZ databases and backups.', pages: 24, lang: 'en' },
    ],
    thin: [
      { id: 'fx-up-roster', name: 'Study group roster and exam dates.xlsx', concepts: cptAssign(['t-cloud']), summary: 'Who is in the study group and the date each person booked for the exam.', pages: 1, lang: 'en', learnable: false },
    ],
    updates: {
      'sp-fx-aws': [
        { doc: { id: 'fx-aws-ps3', name: 'SAA-C03 practice questions — set 3 (authorized provider).pdf', concepts: cptAssign(['t-cloud']), summary: '30 exam-style questions with answers and explanations, mostly on cost and networking.', pages: 16, lang: 'en' },
          kind: 'practice', unit: 'a4', note: 'Adds 2 practice-set questions to Design cost-optimized architectures.',
          add: {
            practice: [
              { id: 'a4-p4', ...choice('Instances in private subnets download large amounts of data from S3 through a NAT gateway, and NAT data processing charges are high. What reduces the cost?', ['Add an S3 gateway VPC endpoint and route S3 traffic through it', 'Replace the NAT gateway with a larger one', 'Move the instances to public subnets with Elastic IP addresses', 'Enable S3 Transfer Acceleration'], 0, { from: ['fx-aws-ps3', 6, 'Practice set 3 · Q9'],
                hint: 'Is there a way for S3 traffic to skip the NAT gateway entirely?',
                answer: 'An S3 gateway endpoint: S3 traffic from the VPC is routed to S3 directly, without passing through the NAT gateway, and gateway endpoints have no hourly or data processing charge.',
                explain: 'Common mistake: public subnets; it removes the NAT cost but exposes the instances, which the design kept private on purpose.' }) },
              { id: 'a4-p5', ...choice('Objects are read often for 30 days, then rarely, but must still be retrievable in milliseconds when needed. Which lifecycle transition fits?', ['S3 Standard → S3 Glacier Instant Retrieval after 30 days', 'S3 Standard → S3 Glacier Deep Archive after 30 days', 'S3 Standard → S3 One Zone-IA after 1 day', 'Keep everything in S3 Standard'], 0, { from: ['fx-aws-ps3', 11, 'Practice set 3 · Q18'], revisit: 2,
                hint: 'Which archive class still answers in milliseconds?',
                answer: 'Glacier Instant Retrieval after 30 days: a much lower storage price for rarely read data, with millisecond retrieval.',
                explain: 'Common mistake: Deep Archive; it is cheaper still, but retrievals take hours.' }) },
            ],
            docs: [{ doc: 'fx-aws-ps3', pages: 'Q9, Q18', why: 'Cost questions with explanations' }],
          } },
        { doc: { id: 'fx-aws-refarch-v2', name: 'Finx reference architecture — Multi-AZ payments API (v2).pdf', concepts: cptAssign(['t-arch', 't-reliability', 't-payments']), summary: 'Adds the callback path (SNS fan-out to one SQS queue per consumer, with dead-letter queues) and the results of the October database failover test.', pages: 14, lang: 'en' },
          kind: 'enrich', unit: 'a2', note: 'Adds the callback path and the October failover test to Design resilient architectures.',
          add: {
            points: [{ text: 'Each callback consumer reads its own SQS queue with a dead-letter queue, so one slow or failing consumer does not hold up the others.', cite: { item: 'fx-aws-refarch-v2', page: 6, quote: 'Every consumer reads its own SQS queue subscribed to the callbacks topic; messages that fail 5 times move to that queue’s dead-letter queue.' } }],
            examples: [{ title: 'The October failover test', text: 'The team forced a failover with a reboot of the primary. RDS promoted the standby in 74 seconds; the API returned errors for 41 seconds while its connection pool reconnected to the same endpoint, and no payments were lost because clients retried with their idempotency keys.', cite: { item: 'fx-aws-refarch-v2', page: 9, quote: 'Forced failover (reboot with failover): standby promoted after 74 s; API errors for 41 s while connections were re-established; no payments lost.' } }],
            docs: [{ doc: 'fx-aws-refarch-v2', pages: 'pp. 5–9', why: 'Callback path and failover test' }],
          } },
        { doc: { id: 'fx-aws-iam-2026', name: 'IAM best practices (2026 revision).pdf', concepts: cptAssign(['t-infosec', 't-cloud']), summary: 'Revised guidance: people sign in through IAM Identity Center with temporary credentials; IAM users with long-term keys only where nothing else works.', pages: 10, lang: 'en' },
          kind: 'conflict', note: 'Newer IAM guidance replaces “an IAM user per person” with IAM Identity Center and temporary credentials.',
          conflict: { unit: 'a1', point: 1, newer: { text: 'Give people access through IAM Identity Center, federated with the company identity provider, so they use temporary credentials; avoid IAM users with long-term access keys.', cite: { item: 'fx-aws-iam-2026', page: 2, quote: 'Require human users to use federation with an identity provider to access AWS using temporary credentials.' } } } },
        { doc: { id: 'fx-aws-hybrid', name: 'Hybrid connectivity — Site-to-Site VPN and Direct Connect.pdf', concepts: cptAssign(['t-cloud', 't-reliability']), summary: 'Connecting data centers to a VPC: Site-to-Site VPN over the internet, AWS Direct Connect, and VPN as a backup for Direct Connect.', pages: 11, lang: 'en' },
          kind: 'new-unit', after: 'a3', note: 'No unit covers hybrid connectivity: proposes a new unit after Design high-performing architectures.',
          newUnit: unit({ id: 'a5', title: 'Hybrid connectivity', minutes: 60,
            summary: 'Choose between Site-to-Site VPN and Direct Connect to link a data center to AWS, and keep the link resilient.',
            concepts: ['Site-to-Site VPN', 'AWS Direct Connect', 'Backup connections'],
            docs: [['fx-aws-hybrid', 'pp. 1–8', 'VPN, Direct Connect and how to combine them']],
            points: [
              ['Site-to-Site VPN is an encrypted IPsec connection over the internet: quick to set up, but bandwidth and latency depend on the internet path.', 'fx-aws-hybrid', 2, 'Each Site-to-Site VPN connection has two IPsec tunnels over the internet.'],
              ['Direct Connect is a dedicated private connection with consistent latency; a new connection can take weeks, and traffic is not encrypted by default.', 'fx-aws-hybrid', 4, 'Direct Connect provides a dedicated network connection; provisioning can take weeks. Traffic is not encrypted by default.'],
              ['For resilience, back up Direct Connect with a Site-to-Site VPN, or with a second connection at another location.', 'fx-aws-hybrid', 6, 'Use a Site-to-Site VPN as a lower-cost backup for Direct Connect, or a second connection at a different location for higher resiliency.'],
            ],
            practice: [
              choice('A company needs an encrypted link from its data center to AWS within a week, with modest bandwidth. What fits?', ['AWS Site-to-Site VPN', 'AWS Direct Connect', 'VPC peering', 'An S3 gateway endpoint'], 0, { basis: ['fx-aws-hybrid', 2], revisit: 0,
                hint: 'Which option can be set up in days and is encrypted by default?',
                answer: 'Site-to-Site VPN: it runs over the existing internet connection, is encrypted with IPsec, and can be set up quickly.',
                explain: 'Common mistake: Direct Connect; it needs a physical connection that can take weeks, and it is not encrypted by default.' }),
              choice('A workload needs consistent low latency and high throughput between the data center and AWS, and the traffic must be encrypted. What fits?', ['Direct Connect, with an IPsec VPN or MACsec for encryption', 'Site-to-Site VPN over the internet only', 'Direct Connect alone, because it is private', 'Amazon CloudFront'], 0, { basis: ['fx-aws-hybrid', 4], revisit: 1,
                hint: 'Which option gives consistent latency, and what does it lack by default?',
                answer: 'Direct Connect for consistent latency and throughput, with encryption added on top (an IPsec VPN over the connection, or MACsec where supported).',
                explain: 'Common mistake: assuming private means encrypted; Direct Connect traffic is private but not encrypted by default.' }),
              choice('Direct Connect is the only link to AWS. What is the lowest-cost way to stay connected if it fails?', ['Add a Site-to-Site VPN as a backup', 'Add a second Direct Connect connection at another location', 'Increase the Direct Connect port speed', 'Add VPC peering'], 0, { basis: ['fx-aws-hybrid', 6], revisit: 2,
                hint: 'Which backup needs no new physical connection?',
                answer: 'A Site-to-Site VPN over the internet as a backup path: cheaper than a second Direct Connect, at the cost of lower and less predictable performance during the failure.',
                explain: 'Common mistake: a second Direct Connect; it is the more resilient choice, but not the lowest-cost one.' }),
            ],
            more: [
              choice('How many IPsec tunnels does one AWS Site-to-Site VPN connection provide?', ['Two', 'One', 'Four', 'One per Availability Zone'], 0, { basis: ['fx-aws-hybrid', 2], revisit: 0,
                hint: 'AWS builds in redundancy on its side of the connection.',
                answer: 'Two tunnels, for redundancy; configure both on your side.',
                explain: 'Common mistake: configuring only one tunnel on the customer gateway, which removes the redundancy.' }),
              choice('Which statement about Direct Connect is true?', ['Traffic is private but not encrypted by default', 'It can be set up in minutes from the console', 'It always runs over the public internet', 'It is encrypted with IPsec by default'], 0, { basis: ['fx-aws-hybrid', 4], revisit: 1,
                hint: 'Private and encrypted are two different properties.',
                answer: 'Traffic is private, on a dedicated connection, but not encrypted unless you add encryption.',
                explain: 'Common mistake: treating private as encrypted.' }),
            ] }) },
        { doc: { id: 'fx-aws-offsite', name: 'Engineering offsite — agenda, December 2026.docx', concepts: cptAssign(['t-hr']), summary: 'Two-day engineering offsite: talks, team sessions, travel and dinner.', pages: 3, lang: 'en', learnable: false },
          kind: 'out-of-scope', note: 'An event agenda with nothing to study: not added to any unit.' },
      ],
    },
  };
});
