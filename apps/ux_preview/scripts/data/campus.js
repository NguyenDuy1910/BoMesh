'use strict';
/* Trường Đại học UTE — a university workspace on the Campus template (Spaces,
   Work and Requests on). Same platform records as Northwind and Finx
   (knowledge, people, sources, chats) plus courses, a research group and
   offices, events, work (quiz, study guide, notice draft) and requests.
   Knowledge follows the university's own levels: Khoa › Bộ môn › Nhóm ngành ›
   Chuyên ngành, offices (Phòng ban) with plain folders, and Biểu mẫu folders.
   UTE is PUBLIC (visibility public; the only public workspace, so where BoMesh opens signed out): visitors browse it, and applicants who sign in to act join as
   ordinary members (an Applicant persona and five more). Content is
   Vietnamese. Loaded after
   data/contributions.js. All UTE records are fictional demo data (see ws.demo). */

/* ═══════════════ Personas (demo people) ═══════════════ */
const UTE_LECTURER_PERMS = ['tenant.read', 'knowledge.read', 'knowledge.contribute', 'knowledge.manage', 'ingestion.read', 'ingestion.run'];
Object.assign(PERSONAS, {
  student: {
    id: 'u-ute-anh', name: 'Nguyễn Minh Anh', email: '22110101@student.ute.edu.vn', role: 'Sinh viên năm 3 · Công nghệ Thông tin', label: 'Student',
    perms: ['tenant.read', 'knowledge.read', 'knowledge.contribute'], workspaces: ['ws-campus'],
    profile: { team: 'Sinh viên K22 · CNTT', studentId: '22110101', program: 'Công nghệ Thông tin', cohort: 'K22', year: 3, advisor: 'Lê Văn Hùng' },
  },
  // Joined two days ago: no history yet, so New chat shows the newcomer's start (welcome, Getting started).
  newstudent: {
    id: 'u-ute-bao', name: 'Trương Gia Bảo', email: '25110072@student.ute.edu.vn', role: 'Tân sinh viên · Công nghệ Thông tin', label: 'New student',
    perms: ['tenant.read', 'knowledge.read', 'knowledge.contribute'], workspaces: ['ws-campus'],
    profile: { team: 'Sinh viên K25 · CNTT', studentId: '25110072', program: 'Công nghệ Thông tin', cohort: 'K25', year: 1, advisor: 'Đỗ Phương Thảo' },
  },
  lecturer: {
    id: 'u-ute-hung', name: 'Lê Văn Hùng', email: 'hunglv@ute.edu.vn', role: 'Giảng viên · Trưởng Bộ môn Hệ thống Thông tin', label: 'Lecturer',
    perms: UTE_LECTURER_PERMS, workspaces: ['ws-campus'],
    profile: { team: 'Bộ môn Hệ thống Thông tin' },
  },
  campusadmin: {
    id: 'u-ute-phuong', name: 'Trần Thị Mai Phương', email: 'phuongttm@ute.edu.vn', role: 'Chuyên viên Phòng Đào tạo · Quản trị workspace', label: 'Admin',
    perms: ALL_TENANT, workspaces: ['ws-campus'],
    profile: { team: 'Phòng Đào tạo' },
  },
});
/* An applicant who joined UTE through its public link (UTE is public): an ordinary member with the Member role. `joins` keeps the
   persona in UTE's prototype bar while they're out (left, or not joined yet); `workspaces` follows their membership
   (core/workspace.js syncMemberships). */
PERSONAS.applicant = {
  id: 'u-ute-khanh', name: 'Phạm Gia Khánh', email: 'giakhanh.pham2008@gmail.com', role: 'Thí sinh 2026', label: 'Applicant',
  perms: ['tenant.read', 'knowledge.read', 'knowledge.contribute'], workspaces: ['ws-campus'], joins: ['ws-campus'],
};
// The platform operator can open every demo workspace.
PERSONAS.operator.workspaces.push('ws-campus');

/* ═══════════════ Workspace record (platform) ═══════════════ */
(() => {
  const campus = {
    id: 'ws-campus', name: 'Trường Đại học UTE', code: 'ute', color: '#1F5FAD', members: 14260, docs: 7180, status: 'active', created: ago(150 * DAY), owner: 'Trần Thị Mai Phương', questions30: 48210,
    // Public: anyone can browse what all members read; anyone with a BoMesh account can join and becomes a member. The public
    // workspace with the most members (then by name) is where people land when they open BoMesh signed out.
    visibility: 'public',
    description: 'Thông tin tuyển sinh, quy chế đào tạo, học phí, học bổng và giới thiệu ngành của Trường Đại học UTE.',
    template: 'campus',
    // Campus levels plus 'Folder' for the plain sub-folders of offices (Quy chế, Lịch học, Học bổng…).
    mapLevels: ['Faculty', 'Academic department', 'Program group', 'Major', 'Administrative office', 'Forms', 'Folder'],
    // Knowledge map background (set by a workspace admin): a campus illustration, softened behind the atlas.
    mapBg: { src: 'assets/map-backgrounds/ute-campus.svg', name: 'ute-campus.svg', strength: 25, by: 'u-ute-phuong', at: ago(20 * DAY) },
    demo: 'Fictional records made for this prototype. They are not official UTE documents, regulations or people.',
  };
  D.workspaces.push(campus);
  D.pWorkspaces.splice(3, 0, campus);
})();

seedWorkspace('ws-campus', () => {
  const T = (d, h = 0) => NOW + d * DAY + h * HOUR;   // future
  const P = (d, h = 0) => NOW - d * DAY - h * HOUR;   // past
  const EOD = d => { const t = new Date(NOW); t.setHours(23, 59, 0, 0); return t.getTime() + d * DAY; };  // 23:59 in d days
  const V = (by, atDaysAgo, dueInDays) => ({ state: 'verified', by, at: P(atDaysAgo), due: dueInDays == null ? null : T(dueInDays) });

  /* Exact passages the assistant, quizzes, requests and work cite (the Reader puts them on the cited page). */
  const Q = {
    rut: 'Sinh viên được rút học phần đã đăng ký chậm nhất vào cuối tuần thứ 10 của học kỳ; học phần đã rút được ghi W trên bảng điểm và không tính vào điểm trung bình.',
    tinchi: 'Khối lượng đăng ký tối thiểu trong học kỳ chính là 14 tín chỉ; trường hợp thấp hơn phải được Khoa chấp thuận.',
    hoanphi: 'Học phí của học phần đã rút không được hoàn trả, trừ trường hợp lớp học phần bị Nhà trường hủy.',
    nghi: 'Sinh viên đã hoàn thành ít nhất một học kỳ được nghỉ học tạm thời tối đa hai học kỳ trong toàn khóa học.',
    phuckhao: 'Sinh viên được nộp đơn phúc khảo trong vòng 7 ngày kể từ ngày công bố điểm.',
    phuckhaoPhi: 'Lệ phí phúc khảo là 30.000 đồng/học phần và được hoàn lại nếu điểm thay đổi.',
    bangdiem: 'Bảng điểm chính thức được cấp trong 2 ngày làm việc, lệ phí 20.000 đồng/bản.',
    xacnhan: 'Giấy xác nhận sinh viên được cấp miễn phí và nhận tại phòng A1-108 vào ngày làm việc tiếp theo.',
    miengiam: 'Sinh viên thuộc hộ nghèo, hộ cận nghèo hoặc con của người có công được miễn hoặc giảm từ 50% đến 100% học phí.',
    hbkk: 'Học bổng khuyến khích học tập xét cho sinh viên có điểm trung bình học kỳ từ 3,2 trở lên, điểm rèn luyện từ loại Tốt và không có học phần bị điểm F.',
    nf1: 'Lược đồ ở dạng chuẩn 1NF khi mọi thuộc tính chỉ chứa giá trị nguyên tố.',
    nf2: 'Lược đồ ở dạng chuẩn 2NF khi ở 1NF và mọi thuộc tính không khóa phụ thuộc đầy đủ vào khóa chính.',
    nf3: 'Lược đồ ở dạng chuẩn 3NF khi không có thuộc tính không khóa nào phụ thuộc bắc cầu vào khóa chính.',
    bcnf: 'Lược đồ ở dạng chuẩn BCNF khi với mọi phụ thuộc hàm X → Y không tầm thường, X là siêu khóa.',
    tach: 'Phép tách về BCNF luôn bảo toàn thông tin (kết nối không mất mát) nhưng có thể không bảo toàn phụ thuộc hàm.',
    gd: 'Mô hình dự đoán ŷ = wᵀx và được huấn luyện bằng cách cực tiểu sai số bình phương trung bình giữa dự đoán và giá trị thật.',
    alpha: 'Nếu α quá lớn, gradient descent có thể vượt quá điểm cực tiểu và phân kỳ; nếu α quá nhỏ, quá trình hội tụ rất chậm.',
    scale: 'Chuẩn hóa mỗi đặc trưng về trung bình 0 và độ lệch chuẩn 1 trước khi chạy gradient descent.',
  };

  /* ═══════════════ People ═══════════════ */
  D.roles = [
    { id: 'r-admin', name: 'Workspace admin', system: true, desc: 'Full control of this workspace.', perms: ALL_TENANT },
    { id: 'r-member', name: 'Member', system: true, desc: 'Ask questions, browse the knowledge they can access, contribute documents for review and send requests.', perms: ['tenant.read', 'knowledge.read', 'knowledge.contribute'] },
    { id: 'r-gv', name: 'Giảng viên', system: false, desc: 'Phụ trách học liệu của bộ môn: đề cương, bài giảng, đề thi và câu hỏi của sinh viên.', perms: UTE_LECTURER_PERMS },
    { id: 'r-cb', name: 'Cán bộ phòng ban', system: false, desc: 'Xử lý yêu cầu của sinh viên và cập nhật quy định, biểu mẫu của phòng.', perms: ['tenant.read', 'knowledge.read', 'knowledge.contribute', 'knowledge.manage', 'audit.read'] },
  ];
  D.groups = [
    { id: 'g-ute-cntt', name: 'Khoa Công nghệ Thông tin', desc: 'Giảng viên và cán bộ Khoa Công nghệ Thông tin.' },
    { id: 'g-ute-httt', name: 'Bộ môn Hệ thống Thông tin', desc: 'Giảng viên Bộ môn Hệ thống Thông tin.' },
    { id: 'g-ute-ddt', name: 'Khoa Điện – Điện tử', desc: 'Giảng viên và cán bộ Khoa Điện – Điện tử.' },
    { id: 'g-ute-ck', name: 'Khoa Cơ khí Chế tạo máy', desc: 'Giảng viên và cán bộ Khoa Cơ khí Chế tạo máy.' },
    { id: 'g-ute-pdt', name: 'Phòng Đào tạo', desc: 'Kế hoạch đào tạo, đăng ký học phần, thi và học vụ.' },
    { id: 'g-ute-ctsv', name: 'Phòng Công tác Sinh viên', desc: 'Học bổng, rèn luyện, ký túc xá và hỗ trợ sinh viên.' },
    { id: 'g-ute-tccb', name: 'Phòng Tổ chức Cán bộ', desc: 'Tuyển dụng, hợp đồng và đánh giá viên chức.' },
    { id: 'g-ute-k22', name: 'Sinh viên K22 · CNTT', desc: 'Sinh viên ngành Công nghệ Thông tin khóa 2022.' },
    { id: 'g-ute-k23', name: 'Sinh viên K23 · Điện – Điện tử', desc: 'Sinh viên ngành Kỹ thuật Điện tử – Viễn thông khóa 2023.' },
    { id: 'g-ute-k25', name: 'Tân sinh viên K25 · CNTT', desc: 'Sinh viên năm nhất ngành Công nghệ Thông tin khóa 2025.' },
  ];
  D.members = [
    ['u-ute-phuong', 'Trần Thị Mai Phương', 'phuongttm@ute.edu.vn', 'r-admin', ['g-ute-pdt'], 4 * MIN, 150],
    ['u-ute-hung', 'Lê Văn Hùng', 'hunglv@ute.edu.vn', 'r-gv', ['g-ute-cntt', 'g-ute-httt'], 20 * MIN, 140],
    ['u-ute-thao', 'Đỗ Phương Thảo', 'thaodp@ute.edu.vn', 'r-gv', ['g-ute-cntt'], 2 * HOUR, 135],
    ['u-ute-tuan', 'Ngô Minh Tuấn', 'tuannm@ute.edu.vn', 'r-gv', ['g-ute-ddt'], 5 * HOUR, 130],
    ['u-ute-son', 'Phạm Thanh Sơn', 'sonpt@ute.edu.vn', 'r-gv', ['g-ute-ck'], 1 * DAY, 128],
    ['u-ute-quan', 'Huỳnh Minh Quân', 'quanhm@ute.edu.vn', 'r-cb', ['g-ute-pdt'], 30 * MIN, 145],
    ['u-ute-ngoc', 'Lâm Bảo Ngọc', 'ngoclb@ute.edu.vn', 'r-cb', ['g-ute-ctsv'], 3 * HOUR, 145],
    ['u-ute-hien', 'Đặng Thu Hiền', 'hiendt@ute.edu.vn', 'r-cb', ['g-ute-tccb'], 6 * HOUR, 120],
    ['u-ute-anh', 'Nguyễn Minh Anh', '22110101@student.ute.edu.vn', 'r-member', ['g-ute-k22'], 6 * MIN, 100],
    ['u-ute-huy', 'Đặng Quốc Huy', '22110145@student.ute.edu.vn', 'r-member', ['g-ute-k22'], 50 * MIN, 100],
    ['u-ute-vy', 'Trần Thảo Vy', '22110187@student.ute.edu.vn', 'r-member', ['g-ute-k22'], 2 * HOUR, 100],
    ['u-ute-khoa', 'Phan Đăng Khoa', '22110033@student.ute.edu.vn', 'r-member', ['g-ute-k22'], 9 * HOUR, 100],
    ['u-ute-linh', 'Bùi Gia Linh', '23142060@student.ute.edu.vn', 'r-member', ['g-ute-k23'], 1 * DAY, 90],
    ['u-ute-bao', 'Trương Gia Bảo', '25110072@student.ute.edu.vn', 'r-member', ['g-ute-k25'], 10 * MIN, 2],
    ['u-ute-tam', 'Võ Thanh Tâm', '21110412@student.ute.edu.vn', 'r-member', [], 26 * DAY, 140, 'suspended'],
  ].map(([id, name, email, roleId, groups, last, joinedDays, status = 'active']) => ({ id, name, email, roleId, groups, status, lastActive: ago(last), joined: ago(joinedDays * DAY) }));
  /* Applicants and parents with personal email who joined through the public link: ordinary members (Member role). */
  D.members.push(...[
    ['u-ute-khanh', 'Phạm Gia Khánh', 'giakhanh.pham2008@gmail.com', 15 * MIN, 3],
    ['u-ute-v-ha', 'Lê Thị Thu Hà', 'thuha.le1979@gmail.com', 2 * HOUR, 6],
    ['u-ute-v-manh', 'Ngô Đức Mạnh', 'manhngo.2008@gmail.com', 5 * HOUR, 9],
    ['u-ute-v-ngoc', 'Trần Bảo Ngọc', 'baongoc.tran08@yahoo.com', 1 * DAY, 12],
    ['u-ute-v-phuc', 'Nguyễn Hoàng Phúc', 'hoangphuc.nguyen@outlook.com', 3 * DAY, 20],
    ['u-ute-v-thu', 'Võ Minh Thư', 'minhthu.vo2008@gmail.com', 6 * DAY, 31],
  ].map(([id, name, email, last, joinedDays]) => ({ id, name, email, roleId: 'r-member', groups: [], status: 'active', lastActive: ago(last), joined: ago(joinedDays * DAY) })));
  D.knownAccounts = ['22110402@student.ute.edu.vn', 'minhtd@ute.edu.vn', 'hoanglt@ute.edu.vn'];

  /* ═══════════════ Knowledge: root collections ═══════════════
     access = role each demo persona holds: owner|editor|viewer|none (visible, locked)|null (hidden). The admin owns everything.
     level = the root's place in the workspace's level vocabulary (mapLevels): Faculty or Administrative office. */
  const ALL = { student: 'viewer', lecturer: 'viewer' };
  D.kbs = [
    { id: 'kb-ute-mine', name: 'Tệp của tôi', personal: true, desc: 'Chỉ bạn xem được. Dùng trong các cuộc trò chuyện và công việc của bạn.', color: '#4F5865', general: 'private', shares: [], updated: P(1) },
    { id: 'kb-ute-cntt', name: 'Khoa Công nghệ Thông tin', level: 'Faculty', desc: 'Chương trình đào tạo, đề cương, bài giảng, đề thi và khóa luận của các bộ môn Khoa CNTT.', color: '#2F6FB5', general: 'workspace', access: { student: 'viewer', lecturer: 'owner' }, shares: [{ kind: 'user', id: 'u-ute-hung', role: 'owner' }, { kind: 'group', id: 'g-ute-cntt', role: 'editor' }], updated: P(0, 4) },
    { id: 'kb-ute-ddt', name: 'Khoa Điện – Điện tử', level: 'Faculty', desc: 'Học liệu Điện tử – Viễn thông, Hệ thống nhúng & IoT và Điện công nghiệp.', color: '#C2620F', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'group', id: 'g-ute-ddt', role: 'owner' }], updated: P(2, 3) },
    { id: 'kb-ute-ck', name: 'Khoa Cơ khí Chế tạo máy', level: 'Faculty', desc: 'Học liệu Chế tạo máy, Cơ điện tử, Robot & Tự động hóa và nội quy xưởng.', color: '#4E6B2E', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'group', id: 'g-ute-ck', role: 'owner' }], updated: P(5) },
    { id: 'kb-ute-pdt', name: 'Phòng Đào tạo', level: 'Administrative office', desc: 'Tuyển sinh, quy chế đào tạo, lịch học, lịch thi, học phí và mẫu đơn học vụ.', color: '#1F5FAD', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'group', id: 'g-ute-pdt', role: 'owner' }], updated: P(0, 6) },
    { id: 'kb-ute-ctsv', name: 'Phòng Công tác Sinh viên', level: 'Administrative office', desc: 'Học bổng, điểm rèn luyện, ký túc xá, miễn giảm học phí và giấy xác nhận.', color: '#B4467A', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'group', id: 'g-ute-ctsv', role: 'owner' }], updated: P(1, 2) },
    { id: 'kb-ute-cntt-gt', name: 'Giới thiệu ngành Khoa CNTT', level: 'Faculty', desc: 'Chương trình đào tạo, chuẩn đầu ra, cơ hội nghề nghiệp và câu hỏi thường gặp của các ngành Khoa CNTT, dành cho thí sinh.', color: '#0E7C66', general: 'workspace', access: { student: 'viewer', lecturer: 'owner' }, shares: [{ kind: 'user', id: 'u-ute-hung', role: 'owner' }, { kind: 'group', id: 'g-ute-cntt', role: 'editor' }], updated: P(2, 1) },
    { id: 'kb-ute-nhansu', name: 'Hồ sơ nhân sự', level: 'Administrative office', desc: 'Tuyển dụng, hợp đồng và đánh giá viên chức. Chỉ Phòng Tổ chức Cán bộ và Ban Giám hiệu.', color: '#A23B3B', general: 'restricted', access: { student: 'none', lecturer: 'none' }, shares: [{ kind: 'group', id: 'g-ute-tccb', role: 'owner' }], updated: P(4) },
    { id: 'kb-ute-bgh', name: 'Ban Giám hiệu', level: 'Administrative office', desc: 'Kế hoạch chiến lược, ngân sách và biên bản họp Ban Giám hiệu.', color: '#4F5865', general: 'restricted', access: { student: null, lecturer: null }, shares: [{ kind: 'user', id: 'u-ute-phuong', role: 'owner' }], updated: P(9) },
    // The rest of the university, so every concept of every scheme holds documents in the demo.
    { id: 'kb-ute-kt', name: 'Khoa Kinh tế', level: 'Faculty', desc: 'Kinh tế, kế toán – kiểm toán, thương mại điện tử và logistics.', color: '#A8790E', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'user', id: 'u-ute-phuong', role: 'owner' }], updated: P(3) },
    { id: 'kb-ute-nn', name: 'Khoa Ngoại ngữ', level: 'Faculty', desc: 'Tiếng Anh, tiếng Nhật, chuẩn đầu ra và chứng chỉ ngoại ngữ.', color: '#9C3FA8', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'user', id: 'u-ute-phuong', role: 'owner' }], updated: P(4) },
    { id: 'kb-ute-xd', name: 'Khoa Xây dựng', level: 'Faculty', desc: 'Kết cấu công trình, kiến trúc và vật liệu xây dựng.', color: '#8A5A3C', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'user', id: 'u-ute-phuong', role: 'owner' }], updated: P(6) },
    { id: 'kb-ute-tv', name: 'Thư viện', level: 'Administrative office', desc: 'Mượn trả, thư viện số, cơ sở dữ liệu khoa học và tin tức thư viện.', color: '#4E6B2E', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'user', id: 'u-ute-phuong', role: 'owner' }], updated: P(2) },
    { id: 'kb-ute-htqt', name: 'Phòng Quan hệ Doanh nghiệp & Quốc tế', level: 'Administrative office', desc: 'Việc làm, thực tập doanh nghiệp, trao đổi sinh viên và đối tác quốc tế.', color: '#C2620F', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'user', id: 'u-ute-phuong', role: 'owner' }], updated: P(1) },
    { id: 'kb-ute-dbcl', name: 'Phòng Đảm bảo Chất lượng', level: 'Administrative office', desc: 'Kiểm định chương trình, tự đánh giá và khảo sát các bên liên quan.', color: '#4F5865', general: 'workspace', access: { ...ALL }, shares: [{ kind: 'user', id: 'u-ute-phuong', role: 'owner' }], updated: P(8) },
  ];
  const UNIT = { 'kb-ute-cntt': 'Khoa Công nghệ Thông tin', 'kb-ute-cntt-gt': 'Khoa Công nghệ Thông tin', 'kb-ute-ddt': 'Khoa Điện – Điện tử', 'kb-ute-ck': 'Khoa Cơ khí Chế tạo máy', 'kb-ute-pdt': 'Phòng Đào tạo', 'kb-ute-ctsv': 'Phòng Công tác Sinh viên', 'kb-ute-nhansu': 'Phòng Tổ chức Cán bộ', 'kb-ute-bgh': 'Ban Giám hiệu',
    'kb-ute-kt': 'Khoa Kinh tế', 'kb-ute-nn': 'Khoa Ngoại ngữ', 'kb-ute-xd': 'Khoa Xây dựng', 'kb-ute-tv': 'Thư viện', 'kb-ute-htqt': 'Phòng Quan hệ Doanh nghiệp & Quốc tế', 'kb-ute-dbcl': 'Phòng Đảm bảo Chất lượng' };
  // A first-year student and an applicant who joined read what every student reads.
  D.kbs.forEach(k => {
    if (UNIT[k.id]) k.unit = UNIT[k.id];
    if (k.access && 'student' in k.access) Object.assign(k.access, { newstudent: k.access.student, applicant: k.access.student });
  });

  /* ═══════════════ Knowledge map: folders (Khoa › Bộ môn › Nhóm ngành › Chuyên ngành; offices › folders; Biểu mẫu) ═══════════════
     Depth defaults name the level (root = Faculty, then Academic department, Program group, Major); `level` overrides it. */
  const F = (id, kb, parent, name, desc, o = {}) => ({ id, kb, parent, name, ...(desc ? { desc } : {}), ...o });
  D.folders = [
    // Khoa Công nghệ Thông tin
    F('f-ute-cntt-httt', 'kb-ute-cntt', null, 'Bộ môn Hệ thống Thông tin', 'Cơ sở dữ liệu, phân tích thiết kế hệ thống và khoa học dữ liệu.', { order: 1 }),
    F('f-ute-cntt-nganh', 'kb-ute-cntt', 'f-ute-cntt-httt', 'Nhóm ngành Máy tính và Công nghệ Thông tin', 'Các chuyên ngành do Bộ môn phụ trách.'),
    F('f-ute-cntt-ht', 'kb-ute-cntt', 'f-ute-cntt-nganh', 'Chuyên ngành Hệ thống Thông tin', 'Đề cương, bài giảng, lab, đề thi và khóa luận.', { order: 1 }),
    F('f-ute-cntt-khdl', 'kb-ute-cntt', 'f-ute-cntt-nganh', 'Chuyên ngành Khoa học Dữ liệu', 'Học máy, bài tập lớn, đề thi và khóa luận.', { order: 2 }),
    F('f-ute-cntt-ktpm', 'kb-ute-cntt', null, 'Bộ môn Kỹ thuật Phần mềm', 'Quy trình phát triển, kiểm thử và đồ án phần mềm.', { order: 2 }),
    F('f-ute-cntt-cnpm', 'kb-ute-cntt', 'f-ute-cntt-ktpm', 'Chuyên ngành Công nghệ Phần mềm', null, { level: 'Major' }),
    F('f-ute-cntt-mmt', 'kb-ute-cntt', null, 'Bộ môn Mạng máy tính & An toàn Thông tin', 'Mạng máy tính, định tuyến và bảo mật.', { order: 3 }),
    F('f-ute-cntt-bieumau', 'kb-ute-cntt', null, 'Biểu mẫu Khoa CNTT', 'Mẫu đơn khóa luận, thực tập và bảo vệ.', { level: 'Forms', order: 9 }),
    // Khoa Điện – Điện tử
    F('f-ute-ddt-dtvt', 'kb-ute-ddt', null, 'Bộ môn Điện tử – Viễn thông', 'Điện tử, hệ thống nhúng và viễn thông.', { order: 1 }),
    F('f-ute-ddt-nganh', 'kb-ute-ddt', 'f-ute-ddt-dtvt', 'Nhóm ngành Kỹ thuật Điện, Điện tử và Viễn thông'),
    F('f-ute-ddt-nhung', 'kb-ute-ddt', 'f-ute-ddt-nganh', 'Chuyên ngành Hệ thống Nhúng & IoT', 'Vi điều khiển, cảm biến và IoT.', { order: 1 }),
    F('f-ute-ddt-vt', 'kb-ute-ddt', 'f-ute-ddt-nganh', 'Chuyên ngành Kỹ thuật Viễn thông', 'Thông tin số và mạng di động.', { order: 2 }),
    F('f-ute-ddt-dcn', 'kb-ute-ddt', null, 'Bộ môn Điện công nghiệp', 'Máy điện, PLC và an toàn điện.', { order: 2 }),
    F('f-ute-ddt-bieumau', 'kb-ute-ddt', null, 'Biểu mẫu Khoa Điện – Điện tử', 'Đăng ký phòng thí nghiệm và mượn thiết bị.', { level: 'Forms', order: 9 }),
    // Khoa Cơ khí Chế tạo máy
    F('f-ute-ck-ctm', 'kb-ute-ck', null, 'Bộ môn Chế tạo máy', 'Công nghệ chế tạo, CNC và an toàn xưởng.', { order: 1 }),
    F('f-ute-ck-cdt', 'kb-ute-ck', null, 'Bộ môn Cơ điện tử', 'Cơ điện tử, robot và tự động hóa.', { order: 2 }),
    F('f-ute-ck-robot', 'kb-ute-ck', 'f-ute-ck-cdt', 'Chuyên ngành Robot & Tự động hóa', null, { level: 'Major' }),
    F('f-ute-ck-bieumau', 'kb-ute-ck', null, 'Biểu mẫu Khoa Cơ khí', 'Đăng ký xưởng và đề xuất vật tư.', { level: 'Forms', order: 9 }),
    // Phòng Đào tạo
    F('f-ute-pdt-tuyensinh', 'kb-ute-pdt', null, 'Tuyển sinh', 'Thông báo tuyển sinh, điểm chuẩn và hồ sơ nhập học.', { level: 'Folder', order: 0 }),
    F('f-ute-pdt-quyche', 'kb-ute-pdt', null, 'Quy chế & quy định', 'Quy chế đào tạo, đăng ký học phần, học vụ và tốt nghiệp.', { level: 'Folder', order: 1 }),
    F('f-ute-pdt-lich', 'kb-ute-pdt', null, 'Lịch học & lịch thi', 'Lịch năm học, thời khóa biểu và lịch thi.', { level: 'Folder', order: 2 }),
    F('f-ute-pdt-hocphi', 'kb-ute-pdt', null, 'Học phí', 'Biểu học phí và cách nộp.', { level: 'Folder', order: 3 }),
    F('f-ute-pdt-bieumau', 'kb-ute-pdt', null, 'Biểu mẫu Phòng Đào tạo', 'Mẫu đơn học vụ: nghỉ học, phúc khảo, rút học phần, bảng điểm…', { level: 'Forms', order: 9 }),
    F('f-ute-pdt-sohoa', 'kb-ute-pdt', null, 'Văn bản số hóa 2015–2024', 'Văn bản cũ được quét và tải lên hàng loạt; xử lý dần theo đợt.', { level: 'Folder', order: 10 }),
    // Phòng Công tác Sinh viên
    F('f-ute-ctsv-hocbong', 'kb-ute-ctsv', null, 'Học bổng', 'Quy định, hồ sơ và kết quả xét học bổng.', { level: 'Folder', order: 1 }),
    F('f-ute-ctsv-renluyen', 'kb-ute-ctsv', null, 'Rèn luyện & nơi ở', 'Điểm rèn luyện, ngoại trú và ký túc xá.', { level: 'Folder', order: 2 }),
    F('f-ute-ctsv-hotro', 'kb-ute-ctsv', null, 'Miễn giảm & hỗ trợ', 'Miễn, giảm học phí và vay vốn.', { level: 'Folder', order: 3 }),
    F('f-ute-ctsv-bieumau', 'kb-ute-ctsv', null, 'Biểu mẫu Phòng CTSV', 'Giấy xác nhận, đơn miễn giảm, trợ cấp và ký túc xá.', { level: 'Forms', order: 9 }),
    // Hồ sơ nhân sự (restricted)
    F('f-ute-ns-hd', 'kb-ute-nhansu', null, 'Hợp đồng & quyết định', null, { level: 'Folder', order: 1 }),
    F('f-ute-ns-danhgia', 'kb-ute-nhansu', null, 'Đánh giá viên chức', null, { level: 'Folder', order: 2 }),
    // Ban Giám hiệu (hidden)
    F('f-ute-bgh-hop', 'kb-ute-bgh', null, 'Biên bản họp 2026', null, { level: 'Folder' }),
  ];

  /* ═══════════════ Knowledge: documents ═══════════════
     row = [id, name, tags, summary?, opts?]; tags = space-separated keys of TAGS (what the assistant read the document
     to be about); opts: upd (days ago), due (verification due in days; null = no expiry), verify:false, upload (not
     synced), by (who added it), status, error, contexts, pages. Concepts come from TAGS (Lĩnh vực, Nghiệp vụ, Đối tượng,
     source llm) and from the title (Loại tài liệu, source rule); the first Lĩnh vực is primary. */
  const SRC = { 'kb-ute-pdt': ['src-ute-pdt', 'Drive Phòng Đào tạo'], 'kb-ute-cntt': ['src-ute-cntt', 'Drive Khoa CNTT'] };
  const PAGES = { xlsx: [1, 1], md: [2, 6], pdf: [3, 28], pptx: [14, 42], docx: [1, 2], png: [1, 1] };
  const TAGS = {
    tuyensinh: ['nv-ts-dh', 'dt-ts'], quyche: ['nv-dt-hocvu', 'dt-sv'], dangky: ['nv-dt-hocvu', 'dt-sv'], thi: ['nv-dt-hocvu', 'dt-sv'], totnghiep: ['nv-dt-tn', 'dt-sv'],
    hocphi: ['nv-tc-hp', 'dt-sv'], ctdt: ['nv-dt-ctdt'], decuong: ['nv-dt-ctdt', 'dt-sv'], baigiang: ['nv-dt-hoclieu', 'dt-sv'], thuchanh: ['nv-dt-hoclieu', 'dt-sv'],
    dethi: ['nv-dt-hoclieu', 'dt-sv'], khoaluan: ['nv-dt-tn', 'dt-sv'], nckh: ['nv-khcn'], db: ['lv-it-db'], ml: ['lv-it-ai'], data: ['lv-it-data'], cv: ['lv-it-cv'],
    se: ['lv-it-se'], net: ['lv-it-net'], iot: ['lv-ee-iot'], elec: ['lv-ee'], mech: ['lv-me'], robot: ['lv-me-mt'], hocbong: ['nv-sv-hb', 'dt-sv'], renluyen: ['nv-sv-rl', 'dt-sv'],
    ktx: ['nv-sv-ktx', 'dt-sv'], hotro: ['nv-sv-hb', 'dt-sv'], miengiam: ['nv-tc-mg', 'dt-sv'], bieumau: [], nhansu: ['nv-tcns', 'dt-cb'], quantri: ['nv-hc', 'dt-cb'],
    // The rest of the university: every remaining concept of every scheme.
    tssdh: ['nv-ts-sdh', 'dt-hvsdh'], sdh: ['dt-hvsdh'], kcq: ['nv-dt-kcq', 'dt-sv'], kiemdinh: ['nv-dbcl-kd', 'dt-gv', 'dt-cb'], khaosat: ['nv-dbcl-ks'],
    csv: ['dt-csv'], gv: ['dt-gv'], tsv: ['dt-tsv'], dn: ['dt-dn'], hts: ['nv-hc-hts', 'dt-sv'], thuvien: ['nv-tv', 'dt-sv'], vieclam: ['nv-dn-vl', 'dt-sv'],
    ttdn: ['nv-dn-tt', 'dt-dn'], tdsv: ['nv-htqt-tdsv', 'dt-sv'], qt: ['nv-htqt-dt'], ec: ['lv-ec'], acc: ['lv-ec-acc'], ecom: ['lv-ec-ecom'], log: ['lv-ec-log'],
    en: ['lv-fl-en'], ja: ['lv-fl-ja'], career: ['lv-sk-career'], soft: ['lv-sk-soft'], xd: ['lv-xd'], kc: ['lv-xd-kc'], arch: ['lv-xd-arch'], ce: ['lv-ce'],
  };
  /** Loại tài liệu from the title (rule): the first pattern that matches. */
  const TYPE_RULES = [
    [/^Tin tức —/, 'lt-tintuc'], [/^(Khóa luận|Đồ án) —/, 'lt-khoaluan'], [/^(Đơn |Phiếu |Giấy xác nhận)/, 'lt-bieumau'], [/^Quy chế/, 'lt-quyche'], [/^(Quy định|Nội quy)/, 'lt-quydinh'],
    [/^Quyết định/, 'lt-quyetdinh'], [/^Thông báo/, 'lt-thongbao'], [/^(Kế hoạch|Lịch|Thời khóa biểu)/, 'lt-kehoach'], [/^Đề cương/, 'lt-decuong'],
    [/^(Chương \d|Tuần \d|Bài giảng)/, 'lt-baigiang'], [/^Đề thi/, 'lt-dethi'], [/^(Chương trình đào tạo|Chuẩn đầu ra)/, 'lt-ctdt'],
    [/^(Kết quả|Biên bản|Danh sách|Danh mục|Dự toán|Báo cáo|Điểm chuẩn)/, 'lt-baocao'], [/^(Giới thiệu|Ngành |Câu hỏi thường gặp)/, 'lt-gioithieu'],
  ];
  const docType = (name, folder) => TYPE_RULES.find(([re]) => re.test(name))?.[1] || (/bieumau/.test(folder || '') && /\.docx$/.test(name) ? 'lt-bieumau' : 'lt-huongdan');
  const confOf = (id, c, lo = 0.82) => Math.round((lo + (hashOf(id + c) % 15) / 100) * 100) / 100;
  /** A document's assignments: accepted, Loại tài liệu by rule, the rest by the model; the first Lĩnh vực primary. */
  const assign = (id, name, folder, tags) => {
    const ids = [...new Set(tags.split(' ').flatMap(t => TAGS[t] || []))];
    const domain = ids.filter(c => c.startsWith('lv-')), rest = ids.filter(c => !c.startsWith('lv-'));
    return [
      ...domain.map((c, i) => ({ id: c, state: 'accepted', primary: i === 0, source: 'llm', conf: confOf(id, c) })),
      { id: docType(name, folder), state: 'accepted', source: 'rule', conf: 1 },
      ...rest.map(c => ({ id: c, state: 'accepted', source: 'llm', conf: confOf(id, c) })),
    ];
  };
  const put = (kb, folder, rows) => rows.forEach(([id, name, tags, summary = '', o = {}]) => {
    const h = hashOf(id), ext = name.split('.').pop().toLowerCase(), [lo, hi] = PAGES[ext] || [2, 10];
    const upd = o.upd ?? 6 + (h % 240), src = !o.upload && SRC[kb];
    const d = mkDoc(kb, id, name, { source: src ? src[0] : 'upload', addedBy: src ? src[1] : o.by || UNIT[kb], pages: o.pages || lo + (h % (hi - lo + 1)), size: Math.round(36e3 + (h % 2600) * 870), updated: P(upd, h % 9), passages: 12 + (h % 280), status: o.status, error: o.error });
    const due = o.due !== undefined ? o.due : h % 11 === 4 ? -(3 + (h % 30)) : 60 + (h % 300);
    Object.assign(d, {
      concepts: assign(id, name, folder, tags), lang: 'vi', views: 5 + (h % 420),
      ...(summary ? { summary } : {}), ...(folder ? { folder } : {}), ...(o.contexts ? { contexts: o.contexts } : {}),
      ...(o.verify !== false ? { verify: V(UNIT[kb], upd, due) } : {}),
    });
    D.docs.push(d);
  });
  D.docs = [
    mkDoc('kb-ute-mine', 'ute-me-1', 'Ghi chú ôn tập Chương 5 — Chuẩn hóa.md', { addedBy: 'You', updated: P(3), pages: 2, size: 9e3, passages: 8 }),
    mkDoc('kb-ute-mine', 'ute-me-2', 'CV — Nguyễn Minh Anh.pdf', { addedBy: 'You', updated: P(20), pages: 2, size: 180e3, passages: 10 }),
    mkDoc('kb-ute-mine', 'ute-me-3', 'Ảnh chụp bảng — Lab 3.png', { addedBy: 'You', updated: P(6), pages: 1, size: 2.1e6, passages: 1, status: 'unsupported' }),
  ];

  /* ── Khoa Công nghệ Thông tin ── */
  put('kb-ute-cntt', null, [
    ['ute-cntt-intro', 'Giới thiệu Khoa Công nghệ Thông tin.pdf', 'ctdt', 'Lịch sử, các bộ môn, ngành đào tạo, phòng thí nghiệm và cách liên hệ Văn phòng Khoa.', { due: null }],
    ['ute-cntt-ctdt', 'Chương trình đào tạo ngành Công nghệ Thông tin — K2022.pdf', 'ctdt totnghiep', '150 tín chỉ, chuẩn đầu ra và kế hoạch học tập 8 học kỳ của ngành Công nghệ Thông tin khóa 2022.'],
    ['ute-cntt-thuctap', 'Quy định thực tập tốt nghiệp — Khoa CNTT.pdf', 'totnghiep', 'Điều kiện đi thực tập, thời gian 8 tuần, nhật ký thực tập và cách chấm điểm.'],
    ['ute-cntt-qd-kl', 'Quy định thực hiện khóa luận tốt nghiệp — Khoa CNTT.pdf', 'totnghiep', 'Điều kiện nhận khóa luận, đăng ký đề tài, hướng dẫn, phản biện và bảo vệ trước hội đồng cho sinh viên Khoa CNTT.', { upd: 20 }],
    ['ute-cntt-qd-kl-2023', 'Quy định thực hiện khóa luận tốt nghiệp — Khoa CNTT (2023).pdf', 'totnghiep', 'Bản 2023, đã được thay thế bằng quy định năm 2026.', { upd: 1090, verify: false }],
    ['ute-cntt-tb-kl', 'Thông báo hạn nộp khóa luận tốt nghiệp HK1 2026–2027.pdf', 'khoaluan', 'Hạn nộp quyển khóa luận và đăng ký bảo vệ học kỳ 1: 17 giờ ngày 15/12/2026, nộp tại Văn phòng Khoa.', { upd: 3 }],
    ['ute-cntt-lichtiep', 'Lịch tiếp sinh viên của Văn phòng Khoa HK1 2026–2027.pdf', 'dangky', 'Giờ tiếp sinh viên của Văn phòng Khoa và cố vấn học tập trong học kỳ 1.', { upd: 40, upload: true }],
  ]);
  put('kb-ute-cntt', 'f-ute-cntt-httt', [
    ['ute-httt-intro', 'Giới thiệu Bộ môn Hệ thống Thông tin.pdf', 'db ctdt', 'Giảng viên, học phần phụ trách, hướng nghiên cứu và phòng lab của Bộ môn Hệ thống Thông tin.', { due: null }],
    ['ute-httt-detai', 'Danh mục đề tài khóa luận 2026–2027 — Bộ môn HTTT.xlsx', 'khoaluan db', 'Đề tài khóa luận được duyệt, giảng viên hướng dẫn và số sinh viên tối đa cho mỗi đề tài.', { upd: 12 }],
    ['ute-httt-kehoach', 'Kế hoạch giảng dạy HK1 2026–2027 — Bộ môn HTTT.xlsx', 'dangky', 'Phân công giảng dạy, phòng học và lịch thi giữa kỳ của các học phần trong Bộ môn.', { upd: 70 }],
  ]);
  put('kb-ute-cntt', 'f-ute-cntt-nganh', [
    ['ute-nganh-cdr', 'Chuẩn đầu ra nhóm ngành Máy tính và Công nghệ Thông tin 2026.pdf', 'ctdt', 'Kiến thức, kỹ năng và mức tự chủ sinh viên nhóm ngành Máy tính và CNTT đạt được khi tốt nghiệp.'],
  ]);
  put('kb-ute-cntt', 'f-ute-cntt-ht', [
    ['ute-csdl-syl', 'Đề cương học phần IT3090 — Cơ sở dữ liệu.pdf', 'decuong db', 'Mục tiêu, nội dung 15 tuần, đánh giá (quá trình 30%, giữa kỳ 20%, cuối kỳ 50%) và tài liệu học phần Cơ sở dữ liệu.', { contexts: ['sp-ute-csdl'] }],
    ['ute-csdl-c3', 'Chương 3 — Đại số quan hệ.pdf', 'baigiang db', 'Phép chọn, chiếu, kết nối, hợp, hiệu và phép chia, với ví dụ trên cơ sở dữ liệu quản lý sinh viên.', { contexts: ['sp-ute-csdl'], upd: 42 }],
    ['ute-csdl-c5', 'Chương 5 — Chuẩn hóa lược đồ quan hệ (1NF–BCNF).pdf', 'baigiang db', 'Phụ thuộc hàm, các dạng chuẩn 1NF, 2NF, 3NF, BCNF và phép tách lược đồ.', { contexts: ['sp-ute-csdl'], upd: 14, pages: 24 }],
    ['ute-csdl-lab3', 'Lab 3 — Truy vấn SQL nâng cao.md', 'thuchanh db', 'Truy vấn lồng, GROUP BY … HAVING, CTE và hàm cửa sổ trên cơ sở dữ liệu đăng ký học phần.', { contexts: ['sp-ute-csdl'], upd: 6 }],
    ['ute-csdl-de2025', 'Đề thi giữa kỳ Cơ sở dữ liệu 2025 (có đáp án).pdf', 'dethi db', 'Đề thi giữa kỳ năm 2025 gồm 5 câu về đại số quan hệ, SQL và chuẩn hóa, kèm đáp án.', { contexts: ['sp-ute-csdl'], due: null, pages: 5 }],
    ['ute-pttk-syl', 'Đề cương học phần IT3170 — Phân tích thiết kế hệ thống thông tin.pdf', 'decuong db', 'Mục tiêu, nội dung và cách đánh giá học phần Phân tích thiết kế hệ thống thông tin.'],
    ['ute-pttk-c2', 'Chương 2 — Mô hình hóa nghiệp vụ với UML.pptx', 'baigiang db', 'Biểu đồ use case, hoạt động và lớp cho một hệ thống quản lý thư viện.'],
    ['ute-kl-ktx', 'Khóa luận — Hệ thống quản lý ký túc xá trên nền tảng web (2025).pdf', 'khoaluan db', 'Khóa luận tốt nghiệp 2025: phân tích, thiết kế và xây dựng hệ thống quản lý ký túc xá.', { upload: true, by: 'Lê Văn Hùng', due: null }],
    ['ute-kl-dw', 'Khóa luận — Kho dữ liệu phân tích kết quả học tập sinh viên (2025).pdf', 'khoaluan data db', 'Khóa luận tốt nghiệp 2025: kho dữ liệu và báo cáo phân tích kết quả học tập theo khóa, ngành.', { upload: true, by: 'Lê Văn Hùng', due: null }],
  ]);
  put('kb-ute-cntt', 'f-ute-cntt-khdl', [
    ['ute-ml-syl', 'Đề cương học phần IT4071 — Học máy.pdf', 'decuong ml', 'Học máy có giám sát, đánh giá mô hình và mạng nơ-ron; đánh giá gồm bài tập lớn 30%, giữa kỳ 20%, cuối kỳ 50%.', { contexts: ['sp-ute-ml'] }],
    ['ute-ml-w02', 'Tuần 2 — Hồi quy tuyến tính và gradient descent.pdf', 'baigiang ml', 'Mô hình hồi quy tuyến tính, hàm mất mát MSE, phương trình chuẩn và gradient descent.', { contexts: ['sp-ute-ml'], upd: 49, pages: 32 }],
    ['ute-ml-w04', 'Tuần 4 — Chính quy hóa và đánh đổi bias–variance.pdf', 'baigiang ml', 'Quá khớp, chính quy hóa L1/L2, chọn λ bằng kiểm định chéo và đánh đổi bias–variance.', { contexts: ['sp-ute-ml'], upd: 35, pages: 26 }],
    ['ute-ml-w06', 'Tuần 6 — Mạng nơ-ron.pptx', 'baigiang ml', 'Perceptron nhiều lớp, hàm kích hoạt và lan truyền ngược.', { contexts: ['sp-ute-ml'], upd: 21 }],
    ['ute-ml-lab2', 'Lab 2 — Cài đặt gradient descent từ đầu.md', 'thuchanh ml', 'Cài đặt gradient descent bằng NumPy, chuẩn hóa đặc trưng và vẽ đường cong mất mát.', { contexts: ['sp-ute-ml'], upd: 45 }],
    ['ute-ml-a1', 'Bài tập lớn 1 — Dự đoán giá nhà.pdf', 'thuchanh data', 'Xây dựng mô hình hồi quy dự đoán giá nhà tại TP.HCM, báo cáo và mã nguồn nộp theo nhóm.', { contexts: ['sp-ute-ml'], upd: 12 }],
    ['ute-kl-face', 'Khóa luận — Điểm danh sinh viên bằng nhận diện khuôn mặt (2026).pdf', 'khoaluan cv ml', 'Khóa luận tốt nghiệp 2026: điểm danh tự động bằng camera lớp học, phát hiện và nhận diện khuôn mặt với độ chính xác 97,4%.', { upload: true, by: 'Đỗ Phương Thảo', due: null }],
    ['ute-ml-de2025', 'Đề thi cuối kỳ Học máy 2025.pdf', 'dethi ml', 'Đề thi cuối kỳ năm 2025, 90 phút, gồm 4 câu tự luận.', { contexts: ['sp-ute-ml'], due: null }],
    ['ute-kl-lua', 'Khóa luận — Nhận diện bệnh lá lúa bằng học chuyển giao (2025).pdf', 'khoaluan ml nckh', 'Khóa luận tốt nghiệp 2025: tinh chỉnh MobileNetV3 trên 4.800 ảnh lá lúa thu thập ở Đồng bằng sông Cửu Long.', { upload: true, by: 'Đỗ Phương Thảo', due: null, contexts: ['sp-ute-nckh'] }],
  ]);
  put('kb-ute-cntt', 'f-ute-cntt-ktpm', [
    ['ute-ktpm-intro', 'Giới thiệu Bộ môn Kỹ thuật Phần mềm.pdf', 'se ctdt', 'Giảng viên, học phần và hướng nghiên cứu của Bộ môn Kỹ thuật Phần mềm.', { due: null }],
    ['ute-ktpm-doan', 'Hướng dẫn thực hiện đồ án phần mềm.pdf', 'khoaluan se', 'Lập nhóm, chọn đề tài, các mốc nộp báo cáo và tiêu chí chấm đồ án phần mềm.'],
  ]);
  put('kb-ute-cntt', 'f-ute-cntt-cnpm', [
    ['ute-cnpm-syl', 'Đề cương học phần IT3120 — Công nghệ phần mềm.pdf', 'decuong se', 'Quy trình phát triển phần mềm, yêu cầu, thiết kế, kiểm thử và quản lý dự án.'],
    ['ute-cnpm-c4', 'Chương 4 — Kiểm thử phần mềm.pptx', 'baigiang se', 'Kiểm thử đơn vị, tích hợp, hệ thống và kỹ thuật thiết kế ca kiểm thử.'],
    ['ute-cnpm-lab5', 'Lab 5 — Kiểm thử tự động với Selenium.md', 'thuchanh se', 'Viết kịch bản kiểm thử giao diện web với Selenium và chạy trên GitHub Actions.'],
    ['ute-cnpm-de2025', 'Đề thi cuối kỳ Công nghệ phần mềm 2025.pdf', 'dethi se', 'Đề thi cuối kỳ năm 2025 với tình huống phân tích yêu cầu và thiết kế ca kiểm thử.', { due: null }],
    ['ute-kl-app', 'Đồ án — Ứng dụng di động đặt lịch phòng lab (2026).pdf', 'khoaluan se', 'Đồ án 2026: ứng dụng Flutter đặt lịch phòng lab, có thông báo và thống kê sử dụng.', { upload: true, by: 'Đỗ Phương Thảo', due: null }],
  ]);
  put('kb-ute-cntt', 'f-ute-cntt-mmt', [
    ['ute-mmt-intro', 'Giới thiệu Bộ môn Mạng máy tính & An toàn Thông tin.pdf', 'net ctdt', 'Giảng viên, học phần, phòng lab mạng và các chứng chỉ sinh viên có thể thi.', { due: null }],
    ['ute-mmt-syl', 'Đề cương học phần IT3150 — Mạng máy tính.pdf', 'decuong net', 'Mô hình OSI/TCP-IP, địa chỉ IP, định tuyến, chuyển mạch và cách đánh giá học phần.'],
    ['ute-mmt-c6', 'Chương 6 — Định tuyến và giao thức OSPF.pdf', 'baigiang net', 'Định tuyến tĩnh, định tuyến động và cấu hình OSPF một vùng.'],
    ['ute-mmt-lab4', 'Lab 4 — Cấu hình VLAN trên Packet Tracer.md', 'thuchanh net', 'Tạo VLAN, trunking và định tuyến giữa các VLAN trên Cisco Packet Tracer.'],
    ['ute-mmt-de2025', 'Đề thi giữa kỳ Mạng máy tính 2025.pdf', 'dethi net', 'Đề thi giữa kỳ năm 2025 về chia mạng con và định tuyến.', { due: null }],
  ]);
  put('kb-ute-cntt', 'f-ute-cntt-bieumau', [
    ['ute-cntt-f-detai', 'Đơn đăng ký đề tài khóa luận tốt nghiệp.docx', 'bieumau khoaluan', 'Nộp cho Bộ môn trước tuần thứ 3 của học kỳ cuối, có chữ ký của giảng viên hướng dẫn.'],
    ['ute-cntt-f-cham', 'Phiếu chấm khóa luận tốt nghiệp.docx', 'bieumau khoaluan', 'Phiếu chấm dùng cho giảng viên hướng dẫn, phản biện và hội đồng.'],
    ['ute-cntt-f-thuctap', 'Đơn xin giới thiệu thực tập doanh nghiệp.docx', 'bieumau totnghiep', 'Đề nghị Khoa cấp giấy giới thiệu đến doanh nghiệp nhận thực tập.'],
    ['ute-cntt-f-baove', 'Đơn đề nghị bảo vệ khóa luận.docx', 'bieumau khoaluan', 'Đăng ký bảo vệ khóa luận trước hội đồng, kèm xác nhận của giảng viên hướng dẫn.'],
  ]);

  /* ── Giới thiệu ngành Khoa CNTT (Public: what the faculty publishes for applicants) ── */
  put('kb-ute-cntt-gt', null, [
    ['ute-gt-cntt', 'Ngành Công nghệ Thông tin — chương trình và cơ hội nghề nghiệp.pdf', 'ctdt tuyensinh', 'Bốn năm học gì, các chuyên ngành, phòng lab, thực tập doanh nghiệp và việc làm sau tốt nghiệp.', { due: null, upd: 30 }],
    ['ute-gt-khdl', 'Ngành Khoa học Dữ liệu — giới thiệu cho thí sinh.pdf', 'data ctdt tuyensinh', 'Ngành Khoa học Dữ liệu học gì, tổ hợp xét tuyển và các vị trí việc làm.', { due: null, upd: 30 }],
    ['ute-gt-ktpm', 'Ngành Kỹ thuật Phần mềm — giới thiệu cho thí sinh.pptx', 'ctdt tuyensinh', 'Chương trình, dự án thực tế và doanh nghiệp đối tác của ngành Kỹ thuật Phần mềm.', { due: null, upd: 45 }],
    ['ute-gt-faq', 'Câu hỏi thường gặp của thí sinh — Khoa CNTT.md', 'tuyensinh', 'Tổ hợp môn, chọn chuyên ngành, chương trình chất lượng cao và học bổng đầu vào.', { upd: 8 }],
  ]);

  /* ── Khoa Điện – Điện tử ── */
  put('kb-ute-ddt', null, [
    ['ute-ddt-intro', 'Giới thiệu Khoa Điện – Điện tử.pdf', 'ctdt elec', 'Các bộ môn, ngành đào tạo, phòng thí nghiệm và hợp tác doanh nghiệp của Khoa Điện – Điện tử.', { due: null }],
    ['ute-ddt-ctdt', 'Chương trình đào tạo ngành Kỹ thuật Điện tử – Viễn thông — K2023.pdf', 'ctdt', '150 tín chỉ, chuẩn đầu ra và kế hoạch học tập của ngành Kỹ thuật Điện tử – Viễn thông khóa 2023.'],
  ]);
  put('kb-ute-ddt', 'f-ute-ddt-dtvt', [
    ['ute-dtvt-intro', 'Giới thiệu Bộ môn Điện tử – Viễn thông.pdf', 'iot ctdt', 'Giảng viên, học phần và phòng thí nghiệm nhúng, viễn thông của Bộ môn.', { due: null }],
  ]);
  put('kb-ute-ddt', 'f-ute-ddt-nganh', [
    ['ute-ddt-cdr', 'Chuẩn đầu ra nhóm ngành Kỹ thuật Điện, Điện tử và Viễn thông 2026.pdf', 'ctdt', 'Chuẩn đầu ra chung của các chuyên ngành thuộc nhóm ngành Kỹ thuật Điện, Điện tử và Viễn thông.'],
  ]);
  put('kb-ute-ddt', 'f-ute-ddt-nhung', [
    ['ute-nhung-syl', 'Đề cương học phần EE3410 — Vi điều khiển.pdf', 'decuong iot', 'Kiến trúc ARM Cortex-M, GPIO, ngắt, timer và giao tiếp UART/I2C/SPI.'],
    ['ute-nhung-c3', 'Chương 3 — Lập trình ngắt và timer trên ARM Cortex-M.pdf', 'baigiang iot', 'Bảng vector ngắt, ưu tiên ngắt và cấu hình timer tạo PWM.'],
    ['ute-nhung-lab2', 'Lab 2 — Đọc cảm biến độ ẩm đất với ESP32.md', 'thuchanh iot', 'Đọc cảm biến điện dung qua ADC, hiệu chuẩn và gửi dữ liệu lên MQTT.'],
    ['ute-nhung-de2025', 'Đề thi cuối kỳ Vi điều khiển 2025.pdf', 'dethi iot', 'Đề thi cuối kỳ năm 2025 gồm phần lý thuyết và bài lập trình ngắt.', { due: null }],
    ['ute-kl-tuoi', 'Khóa luận — Hệ thống tưới tiêu thông minh dùng LoRaWAN (2025).pdf', 'khoaluan iot nckh', 'Khóa luận tốt nghiệp 2025: mạng cảm biến LoRaWAN điều khiển tưới cho ruộng lúa, tiết kiệm 23% lượng nước.', { upload: true, by: 'Ngô Minh Tuấn', due: null }],
  ]);
  put('kb-ute-ddt', 'f-ute-ddt-vt', [
    ['ute-vt-syl', 'Đề cương học phần EE3520 — Thông tin số.pdf', 'decuong elec', 'Lấy mẫu, mã hóa, điều chế số và đánh giá chất lượng kênh truyền.'],
    ['ute-vt-c5', 'Chương 5 — Mạng di động 5G.pptx', 'baigiang elec', 'Kiến trúc mạng 5G, phổ tần và các kịch bản sử dụng.'],
    ['ute-vt-lab3', 'Lab 3 — Điều chế QPSK với GNU Radio.md', 'thuchanh elec', 'Dựng bộ điều chế và giải điều chế QPSK, đo tỉ lệ lỗi bit theo SNR.'],
    ['ute-vt-de2025', 'Đề thi giữa kỳ Thông tin số 2025.pdf', 'dethi elec', 'Đề thi giữa kỳ năm 2025 về lấy mẫu và điều chế số.', { due: null }],
  ]);
  put('kb-ute-ddt', 'f-ute-ddt-dcn', [
    ['ute-dcn-syl', 'Đề cương học phần EE3210 — Máy điện.pdf', 'decuong elec', 'Máy biến áp, động cơ không đồng bộ và máy điện đồng bộ.'],
    ['ute-dcn-plc', 'Bài giảng Lập trình PLC S7-1200.pdf', 'baigiang elec', 'Lập trình LAD/FBD trên TIA Portal, timer, counter và giám sát HMI.'],
    ['ute-dcn-lab1', 'Lab 1 — Điều khiển động cơ bằng PLC.md', 'thuchanh elec', 'Đấu nối và lập trình khởi động sao – tam giác cho động cơ ba pha.'],
    ['ute-dcn-noiquy', 'Nội quy phòng thí nghiệm Điện.pdf', 'thuchanh elec', 'Quy định an toàn điện, trang phục và trách nhiệm khi sử dụng phòng thí nghiệm.', { due: -8 }],
  ]);
  put('kb-ute-ddt', 'f-ute-ddt-bieumau', [
    ['ute-ddt-f-ptn', 'Phiếu đăng ký sử dụng phòng thí nghiệm.docx', 'bieumau thuchanh', 'Đăng ký phòng thí nghiệm ngoài giờ cho đồ án và khóa luận.'],
    ['ute-ddt-f-muon', 'Đơn xin mượn thiết bị thí nghiệm.docx', 'bieumau thuchanh', 'Mượn thiết bị mang ra ngoài phòng thí nghiệm, có cam kết hoàn trả.'],
  ]);

  /* ── Khoa Cơ khí Chế tạo máy ── */
  put('kb-ute-ck', null, [
    ['ute-ck-qd-doan', 'Quy định thực hiện đồ án tốt nghiệp — Khoa Cơ khí.pdf', 'totnghiep mech', 'Đăng ký đề tài, vật tư, tiến độ và tiêu chí chấm đồ án tốt nghiệp của sinh viên Khoa Cơ khí.', { upd: 60 }],
    ['ute-ck-intro', 'Giới thiệu Khoa Cơ khí Chế tạo máy.pdf', 'ctdt mech', 'Các bộ môn, xưởng thực hành, ngành đào tạo và doanh nghiệp đối tác của Khoa Cơ khí.', { due: null }],
  ]);
  put('kb-ute-ck', 'f-ute-ck-ctm', [
    ['ute-ctm-syl', 'Đề cương học phần ME3110 — Công nghệ chế tạo máy.pdf', 'decuong mech', 'Quy trình công nghệ, chuẩn gá đặt, chế độ cắt và thiết kế đồ gá.'],
    ['ute-ctm-cnc', 'Bài giảng Lập trình gia công CNC.pdf', 'baigiang mech', 'Mã G/M, bù dao và lập trình phay, tiện CNC trên hệ điều khiển Fanuc.'],
    ['ute-ctm-de2025', 'Đề thi cuối kỳ Công nghệ chế tạo máy 2025.pdf', 'dethi mech', 'Đề thi cuối kỳ năm 2025 về lập quy trình công nghệ cho chi tiết trục.', { due: null }],
    ['ute-ctm-noiquy', 'Nội quy xưởng thực hành cơ khí.pdf', 'thuchanh mech', 'Giờ làm việc, trang bị bảo hộ, quy tắc vận hành máy và xử lý sự cố trong xưởng.'],
    ['ute-ctm-antoan', 'Hướng dẫn an toàn lao động trong xưởng.pdf', 'thuchanh mech', 'Nhận diện nguy hiểm, sơ cứu và báo cáo tai nạn trong xưởng thực hành.'],
  ]);
  put('kb-ute-ck', 'f-ute-ck-cdt', [
    ['ute-cdt-intro', 'Giới thiệu Bộ môn Cơ điện tử.pdf', 'robot ctdt', 'Giảng viên, học phần và phòng thí nghiệm robot của Bộ môn Cơ điện tử.', { due: null }],
  ]);
  put('kb-ute-ck', 'f-ute-ck-robot', [
    ['ute-robot-syl', 'Đề cương học phần ME4210 — Robot công nghiệp.pdf', 'decuong robot', 'Động học, động lực học, quy hoạch quỹ đạo và lập trình robot công nghiệp.'],
    ['ute-robot-c2', 'Chương 2 — Động học thuận và nghịch.pdf', 'baigiang robot', 'Tham số Denavit–Hartenberg, động học thuận và nghịch cho tay máy 6 bậc tự do.'],
    ['ute-robot-lab3', 'Lab 3 — Điều khiển cánh tay robot với ROS 2.md', 'thuchanh robot', 'Mô phỏng và điều khiển cánh tay robot với ROS 2 và MoveIt.'],
    ['ute-kl-robot', 'Khóa luận — Robot gắp phân loại sản phẩm dùng thị giác máy tính (2025).pdf', 'khoaluan robot nckh', 'Khóa luận tốt nghiệp 2025: robot gắp phân loại sản phẩm trên băng tải bằng camera và YOLO.', { upload: true, by: 'Phạm Thanh Sơn', due: null }],
  ]);
  put('kb-ute-ck', 'f-ute-ck-bieumau', [
    ['ute-ck-f-xuong', 'Phiếu đăng ký thực tập xưởng.docx', 'bieumau thuchanh', 'Đăng ký ca thực tập xưởng và máy cần sử dụng.'],
    ['ute-ck-f-vattu', 'Phiếu đề xuất vật tư đồ án.docx', 'bieumau khoaluan', 'Đề xuất vật tư, phôi và dụng cụ cho đồ án, có xác nhận của giảng viên hướng dẫn.'],
  ]);

  /* ── Phòng Đào tạo ── */
  put('kb-ute-pdt', null, [
    ['ute-pdt-sotay', 'Sổ tay sinh viên 2026–2027.pdf', 'quyche dangky', 'Mọi điều sinh viên cần biết trong năm học: quy chế, đăng ký học phần, thi, học phí, học bổng và các phòng ban.', { pages: 64, upd: 75 }],
    ['ute-pdt-intro', 'Giới thiệu Phòng Đào tạo và các thủ tục học vụ.pdf', 'quyche thi', 'Phòng Đào tạo phụ trách gì, giờ làm việc và các thủ tục học vụ thường gặp.', { due: null }],
  ]);
  put('kb-ute-pdt', 'f-ute-pdt-tuyensinh', [
    ['ute-ts-thongbao', 'Thông báo tuyển sinh đại học chính quy 2026.pdf', 'tuyensinh', 'Phương thức xét tuyển, chỉ tiêu từng ngành, tổ hợp môn và lịch đăng ký nguyện vọng năm 2026.', { upd: 20, pages: 18 }],
    ['ute-ts-diemchuan', 'Điểm chuẩn trúng tuyển 2025.pdf', 'tuyensinh', 'Điểm chuẩn từng ngành theo từng phương thức xét tuyển năm 2025.', { upd: 110, due: null, pages: 6 }],
    ['ute-ts-nhaphoc', 'Hướng dẫn hồ sơ nhập học 2026.pdf', 'tuyensinh hocphi', 'Giấy tờ cần nộp, lịch nhập học và học phí học kỳ đầu của tân sinh viên.', { upd: 15 }],
  ]);
  put('kb-ute-pdt', 'f-ute-pdt-quyche', [
    ['ute-pdt-quyche', 'Quy chế đào tạo trình độ đại học 2024.pdf', 'quyche dangky', 'Quy chế đào tạo theo tín chỉ: đăng ký, rút học phần, đánh giá, cảnh báo học vụ, nghỉ học tạm thời và tốt nghiệp.', { pages: 46, upd: 40, due: 320 }],
    ['ute-pdt-dangky', 'Quy định đăng ký học phần.pdf', 'dangky', 'Khối lượng tối thiểu, tối đa, thời gian đăng ký và điều chỉnh học phần mỗi học kỳ.'],
    ['ute-pdt-ngoaingu', 'Quy định chuẩn đầu ra ngoại ngữ.pdf', 'totnghiep', 'Chứng chỉ ngoại ngữ được công nhận và mức tối thiểu để xét tốt nghiệp.', { upd: 300, due: -20 }],
    ['ute-pdt-hocvu', 'Quy định cảnh báo học vụ và buộc thôi học.pdf', 'quyche', 'Điều kiện bị cảnh báo học vụ, buộc thôi học và cách đề nghị xét lại.'],
    ['ute-pdt-totnghiep', 'Quy định xét và công nhận tốt nghiệp.pdf', 'totnghiep', 'Điều kiện xét tốt nghiệp, các đợt xét trong năm và hồ sơ cần nộp.'],
    ['ute-pdt-caithien', 'Quy định học lại và học cải thiện điểm.pdf', 'quyche dangky', 'Học lại học phần bị điểm F và học cải thiện điểm, cách tính điểm cao nhất.'],
    // Revised today, after the admin's conversation about it (ute-c4) was answered: that answer is marked for update.
    ['ute-pdt-phuckhao', 'Quy định phúc khảo bài thi.pdf', 'thi', 'Thời hạn 7 ngày, lệ phí 30.000 đồng/học phần và quy trình chấm phúc khảo.', { upd: 0 }],
  ]);
  put('kb-ute-pdt', 'f-ute-pdt-lich', [
    ['ute-pdt-lichnam', 'Lịch năm học 2026–2027.pdf', 'dangky thi', 'Thời gian bắt đầu, kết thúc từng học kỳ, tuần thi, nghỉ Tết và hạn rút học phần.', { upd: 60 }],
    ['ute-pdt-tkb', 'Thời khóa biểu HK1 2026–2027.xlsx', 'dangky', 'Lịch học từng lớp học phần: thứ, tiết, phòng và giảng viên.', { upd: 18 }],
    ['ute-pdt-lichthi', 'Lịch thi cuối kỳ HK1 2026–2027.xlsx', 'thi', 'Ngày thi, ca thi và phòng thi cuối kỳ học kỳ 1.', { upd: 2, status: 'processing', verify: false }],
    ['ute-pdt-hddk', 'Hướng dẫn đăng ký học phần HK2 2026–2027.pdf', 'dangky', 'Các bước đăng ký học phần học kỳ 2 trên cổng đào tạo và lịch mở đăng ký theo khóa.', { upd: 5 }],
  ]);
  put('kb-ute-pdt', 'f-ute-pdt-hocphi', [
    ['ute-pdt-hocphi', 'Biểu học phí năm học 2026–2027.pdf', 'hocphi', 'Học phí theo tín chỉ của từng ngành, hạn nộp và chính sách hoàn học phí.', { upd: 55 }],
    ['ute-pdt-nophp', 'Hướng dẫn nộp học phí trực tuyến.pdf', 'hocphi', 'Nộp học phí qua ngân hàng và ví điện tử, xem biên lai trên cổng sinh viên.'],
  ]);
  put('kb-ute-pdt', 'f-ute-pdt-bieumau', [
    ['ute-pdt-f-nghi', 'Đơn xin nghỉ học tạm thời.docx', 'bieumau quyche', 'Đơn nghỉ học tạm thời một hoặc hai học kỳ, kèm minh chứng.'],
    ['ute-pdt-f-phuckhao', 'Đơn phúc khảo bài thi.docx', 'bieumau thi', 'Đơn đề nghị chấm phúc khảo, nộp trong vòng 7 ngày kể từ ngày công bố điểm.'],
    ['ute-pdt-f-rut', 'Đơn xin rút học phần.docx', 'bieumau dangky', 'Đơn rút học phần trước cuối tuần thứ 10 của học kỳ.'],
    ['ute-pdt-f-bangdiem', 'Đơn xin cấp bảng điểm.docx', 'bieumau', 'Đơn xin cấp bảng điểm chính thức bằng tiếng Việt hoặc tiếng Anh.'],
    ['ute-pdt-f-chuyennganh', 'Đơn xin chuyển ngành.docx', 'bieumau quyche', 'Đơn chuyển sang ngành khác trong trường, có ý kiến của hai khoa.'],
    ['ute-pdt-f-hocvuot', 'Đơn xin học vượt.docx', 'bieumau dangky', 'Đơn đăng ký vượt khối lượng tối đa dành cho sinh viên có điểm trung bình từ 3,2.'],
  ]);

  /* ── Phòng Công tác Sinh viên ── */
  put('kb-ute-ctsv', null, [
    ['ute-ctsv-intro', 'Giới thiệu Phòng Công tác Sinh viên.pdf', 'hotro hocbong', 'Phòng CTSV hỗ trợ gì, giờ làm việc ở A1-108 và cách gửi yêu cầu.', { due: null }],
  ]);
  put('kb-ute-ctsv', 'f-ute-ctsv-hocbong', [
    // A new version came out yesterday, after Minh Anh asked about it (ute-c5, four days ago): her answer needs updating.
    ['ute-ctsv-hbkk', 'Quy định học bổng khuyến khích học tập 2026.pdf', 'hocbong', 'Điều kiện, mức học bổng theo xếp loại và thời gian xét mỗi học kỳ.', { upd: 1 }],
    ['ute-ctsv-hbdn', 'Danh sách học bổng doanh nghiệp HK1 2026–2027.xlsx', 'hocbong', 'Học bổng do doanh nghiệp tài trợ: giá trị, số suất, điều kiện và hạn nộp.', { upd: 9 }],
    ['ute-ctsv-hdhb', 'Hướng dẫn nộp hồ sơ học bổng.pdf', 'hocbong', 'Hồ sơ cần chuẩn bị, cách nộp trực tuyến và lịch phỏng vấn học bổng.'],
    ['ute-ctsv-kqhb', 'Kết quả xét học bổng HK2 2025–2026.pdf', 'hocbong', 'Danh sách sinh viên nhận học bổng khuyến khích học tập học kỳ 2 năm học 2025–2026.', { upd: 120, due: null }],
  ]);
  put('kb-ute-ctsv', 'f-ute-ctsv-renluyen', [
    ['ute-ctsv-drl', 'Quy chế đánh giá điểm rèn luyện.pdf', 'renluyen', 'Năm tiêu chí, thang điểm 100 và cách tự đánh giá điểm rèn luyện mỗi học kỳ.'],
    ['ute-ctsv-ngoaitru', 'Hướng dẫn khai báo ngoại trú.pdf', 'ktx', 'Khai báo nơi ở ngoại trú trên cổng sinh viên trong 15 ngày đầu học kỳ.'],
    ['ute-ctsv-ktx', 'Sổ tay ký túc xá 2026.pdf', 'ktx', 'Đăng ký phòng, nội quy, phí ký túc xá và liên hệ ban quản lý.', { upd: 70 }],
  ]);
  put('kb-ute-ctsv', 'f-ute-ctsv-hotro', [
    ['ute-ctsv-miengiam', 'Quy định miễn, giảm học phí.pdf', 'miengiam hotro', 'Đối tượng được miễn, giảm học phí, mức giảm và hồ sơ cần nộp.'],
    ['ute-ctsv-vayvon', 'Hướng dẫn vay vốn tín dụng sinh viên.pdf', 'hotro', 'Điều kiện vay vốn Ngân hàng Chính sách xã hội và giấy xác nhận của trường.'],
  ]);
  put('kb-ute-ctsv', 'f-ute-ctsv-bieumau', [
    ['ute-ctsv-f-xacnhan', 'Giấy xác nhận sinh viên.docx', 'bieumau hotro', 'Mẫu đề nghị xác nhận đang là sinh viên: hoãn nghĩa vụ quân sự, vay vốn, xin visa.'],
    ['ute-ctsv-f-miengiam', 'Đơn xin miễn, giảm học phí.docx', 'bieumau miengiam', 'Đơn đề nghị miễn, giảm học phí kèm giấy tờ chứng minh đối tượng.'],
    ['ute-ctsv-f-trocap', 'Đơn xin trợ cấp xã hội.docx', 'bieumau hotro', 'Đơn xin trợ cấp xã hội cho sinh viên có hoàn cảnh khó khăn.'],
    ['ute-ctsv-f-vayvon', 'Giấy xác nhận vay vốn tín dụng sinh viên.docx', 'bieumau hotro', 'Mẫu xác nhận của trường gửi Ngân hàng Chính sách xã hội.'],
    ['ute-ctsv-f-ktx', 'Phiếu đăng ký ở ký túc xá.docx', 'bieumau ktx', 'Đăng ký chỗ ở ký túc xá cho học kỳ tới.'],
  ]);

  /* ── Hồ sơ nhân sự (restricted: visible but locked to students and lecturers) ── */
  put('kb-ute-nhansu', null, [
    ['ute-ns-tuyendung', 'Quy trình tuyển dụng viên chức 2026.pdf', 'nhansu', 'Các bước tuyển dụng giảng viên và viên chức, hội đồng tuyển dụng và thời hạn.'],
  ]);
  put('kb-ute-nhansu', 'f-ute-ns-hd', [
    ['ute-ns-thinhgiang', 'Danh sách hợp đồng giảng viên thỉnh giảng HK1.xlsx', 'nhansu', 'Giảng viên thỉnh giảng, học phần, số tiết và thời hạn hợp đồng.', { verify: false }],
    ['ute-ns-bonhiem', 'Quyết định bổ nhiệm trưởng bộ môn 2026.pdf', 'nhansu', 'Quyết định bổ nhiệm trưởng bộ môn nhiệm kỳ 2026–2031.'],
  ]);
  put('kb-ute-nhansu', 'f-ute-ns-danhgia', [
    ['ute-ns-ketqua', 'Kết quả đánh giá viên chức năm học 2025–2026.xlsx', 'nhansu', 'Xếp loại viên chức từng đơn vị năm học 2025–2026.', { verify: false }],
    ['ute-ns-tieuchi', 'Tiêu chí đánh giá, xếp loại viên chức.pdf', 'nhansu', 'Tiêu chí và quy trình đánh giá, xếp loại viên chức hằng năm.'],
  ]);

  /* ── Ban Giám hiệu (hidden from students and lecturers) ── */
  put('kb-ute-bgh', null, [
    ['ute-bgh-chienluoc', 'Kế hoạch chiến lược phát triển trường 2026–2030.pdf', 'quantri', 'Mục tiêu, chỉ tiêu và lộ trình phát triển trường giai đoạn 2026–2030.', { verify: false }],
    ['ute-bgh-ngansach', 'Dự toán ngân sách năm 2027.xlsx', 'quantri', 'Dự toán thu, chi năm 2027 theo đơn vị.', { verify: false }],
  ]);
  put('kb-ute-bgh', 'f-ute-bgh-hop', [
    ['ute-bgh-bb09', 'Biên bản họp Ban Giám hiệu — tháng 9-2026.docx', 'quantri', 'Kết luận về tuyển sinh 2026 và kế hoạch năm học mới.', { verify: false, upd: 50 }],
    ['ute-bgh-bb10', 'Biên bản họp Ban Giám hiệu — tháng 10-2026.docx', 'quantri', 'Kết luận về kiểm định chương trình và đầu tư phòng thí nghiệm.', { verify: false, upd: 20 }],
  ]);

  /* ── The rest of the university: every concept of every scheme holds documents, so Browse shows the whole taxonomy ── */
  put('kb-ute-pdt', null, [
    ['ute-pdt-tsv', 'Hướng dẫn tân sinh viên K26 — Tuần sinh hoạt công dân.pdf', 'tsv quyche', 'Lịch tuần sinh hoạt công dân, các buổi giới thiệu phòng ban và những việc tân sinh viên cần làm trong tháng đầu.', { upd: 11 }],
    ['ute-pdt-email', 'Hướng dẫn kích hoạt tài khoản email và Wi-Fi sinh viên.pdf', 'hts tsv', 'Kích hoạt email @student.ute.edu.vn, đổi mật khẩu, đăng nhập Wi-Fi UTE và cổng sinh viên.', { upd: 16 }],
    ['ute-pdt-gv-diem', 'Hướng dẫn giảng viên nhập điểm trên cổng đào tạo.pdf', 'gv thi', 'Các bước nhập, khóa và điều chỉnh điểm học phần; thời hạn nộp điểm sau mỗi kỳ thi.', { upd: 25 }],
    ['ute-pdt-tintuc', 'Tin tức — Lễ tốt nghiệp đợt 1 năm 2026.md', 'totnghiep csv', '1.850 tân kỹ sư, cử nhân nhận bằng tốt nghiệp; lịch chụp ảnh kỷ yếu và nhận bằng theo khoa.', { upd: 4, due: null }],
    ['ute-sdh-kehoach', 'Kế hoạch học tập khóa cao học 2026 — ngành Khoa học máy tính.pdf', 'sdh ctdt ml', 'Các học phần bắt buộc, tự chọn và mốc bảo vệ đề cương luận văn của khóa cao học 2026.', { upd: 33 }],
  ]);
  put('kb-ute-pdt', 'f-ute-pdt-tuyensinh', [
    ['ute-ts-sdh', 'Thông báo tuyển sinh thạc sĩ đợt 2 năm 2026.pdf', 'tssdh', 'Ngành tuyển, điều kiện dự tuyển, hồ sơ và lịch thi tuyển trình độ thạc sĩ đợt 2.', { upd: 9 }],
  ]);
  put('kb-ute-pdt', 'f-ute-pdt-quyche', [
    ['ute-pdt-vlvh', 'Quy định đào tạo vừa làm vừa học trình độ đại học.pdf', 'kcq', 'Thời gian học, hình thức tổ chức lớp, học phí và điều kiện tốt nghiệp của hệ vừa làm vừa học.', { upd: 140 }],
    ['ute-pdt-qd-tn', 'Quyết định công nhận tốt nghiệp đợt 1 năm 2026.pdf', 'totnghiep csv', 'Danh sách 1.850 sinh viên được công nhận tốt nghiệp đợt 1 năm 2026, theo ngành và xếp loại.', { upd: 12 }],
  ]);
  put('kb-ute-ddt', 'f-ute-ddt-dtvt', [
    ['ute-ce-syl', 'Đề cương học phần EE3020 — Kiến trúc máy tính.pdf', 'decuong ce', 'Kiến trúc tập lệnh, đường ống, bộ nhớ đệm và giao tiếp vào ra; học chung cho sinh viên Điện tử và CNTT.'],
    ['ute-ce-c2', 'Chương 2 — Tập lệnh và đường ống MIPS.pdf', 'baigiang ce', 'Định dạng lệnh MIPS, đường ống 5 tầng và các xung đột dữ liệu, điều khiển.', { upd: 28 }],
  ]);
  put('kb-ute-kt', null, [
    ['ute-kt-intro', 'Giới thiệu Khoa Kinh tế.pdf', 'ec ctdt', 'Các ngành Kế toán, Thương mại điện tử, Logistics, đội ngũ giảng viên và doanh nghiệp đối tác của Khoa.', { due: null }],
    ['ute-kt-vimo', 'Đề cương học phần EC2010 — Kinh tế vi mô.pdf', 'decuong ec', 'Cung cầu, hành vi người tiêu dùng, chi phí sản xuất và cấu trúc thị trường.'],
    ['ute-kt-acc-c1', 'Chương 1 — Nguyên lý kế toán và phương trình kế toán.pdf', 'baigiang acc', 'Đối tượng kế toán, phương trình tài sản = nguồn vốn và ghi sổ kép.', { upd: 19 }],
    ['ute-kt-acc-de', 'Đề thi cuối kỳ Nguyên lý kế toán 2025 (có đáp án).pdf', 'dethi acc', 'Đề thi cuối kỳ 2025 gồm định khoản, lập bảng cân đối và bài tập tính giá thành.', { due: null }],
    ['ute-kt-ecom', 'Đề cương học phần EC3150 — Thương mại điện tử.pdf', 'decuong ecom', 'Mô hình kinh doanh trực tuyến, thanh toán điện tử, marketing số và pháp lý thương mại điện tử.'],
    ['ute-kl-ecom', 'Khóa luận — Sàn thương mại điện tử cho hợp tác xã nông sản (2026).pdf', 'khoaluan ecom se', 'Khóa luận 2026: xây dựng sàn bán nông sản cho hợp tác xã, tích hợp thanh toán và vận chuyển.', { upload: true, by: 'Khoa Kinh tế', due: null }],
    ['ute-kt-log', 'Chương 3 — Quản trị kho và tồn kho trong chuỗi cung ứng.pptx', 'baigiang log', 'Mô hình EOQ, phân loại ABC và bố trí kho trong chuỗi cung ứng.', { upd: 37 }],
  ]);
  put('kb-ute-nn', null, [
    ['ute-nn-thi', 'Thông báo kỳ thi đánh giá năng lực tiếng Anh đầu ra tháng 12/2026.pdf', 'en thi', 'Lịch thi, lệ phí, cách đăng ký và mức điểm tương đương chuẩn đầu ra B1.', { upd: 6 }],
    ['ute-nn-qd', 'Quy định công nhận chứng chỉ ngoại ngữ quốc tế.pdf', 'en totnghiep', 'TOEIC, IELTS, JLPT được công nhận, mức điểm quy đổi và thời hạn hiệu lực khi xét tốt nghiệp.', { upd: 85 }],
    ['ute-nn-en2', 'Đề cương học phần ENG1020 — Tiếng Anh 2.pdf', 'decuong en', 'Kỹ năng nghe, nói, đọc, viết trình độ A2–B1 và cách đánh giá học phần.'],
    ['ute-nn-toeic', 'Hướng dẫn ôn thi TOEIC cho sinh viên năm cuối.pdf', 'en career', 'Lộ trình 8 tuần, tài liệu ôn tập và mẹo làm bài nghe, đọc TOEIC.', { upd: 22 }],
    ['ute-nn-ja', 'Chương 1 — Bảng chữ cái Hiragana và chào hỏi cơ bản.pdf', 'baigiang ja', 'Bảng chữ Hiragana, cách phát âm và các mẫu câu chào hỏi trong tiếng Nhật.', { upd: 48 }],
  ]);
  put('kb-ute-xd', null, [
    ['ute-xd-intro', 'Giới thiệu Khoa Xây dựng.pdf', 'xd ctdt', 'Các ngành Kỹ thuật xây dựng, Kiến trúc, phòng thí nghiệm vật liệu và công trình thực tập.', { due: null }],
    ['ute-xd-kc-syl', 'Đề cương học phần CE3010 — Kết cấu bê tông cốt thép.pdf', 'decuong kc', 'Tính toán cấu kiện chịu uốn, chịu nén và thiết kế sàn, dầm, cột bê tông cốt thép.'],
    ['ute-xd-kc-c4', 'Chương 4 — Tính toán dầm chịu uốn.pdf', 'baigiang kc', 'Tính cốt thép dọc, cốt đai và kiểm tra độ võng của dầm theo TCVN 5574.', { upd: 31 }],
    ['ute-xd-doan', 'Đồ án — Thiết kế nhà ở xã hội 9 tầng tại Thủ Đức (2025).pdf', 'khoaluan arch kc', 'Đồ án tốt nghiệp 2025: phương án kiến trúc, kết cấu khung bê tông và dự toán nhà ở xã hội.', { upload: true, by: 'Khoa Xây dựng', due: null }],
    ['ute-xd-noiquy', 'Nội quy phòng thí nghiệm vật liệu xây dựng.pdf', 'thuchanh xd', 'An toàn khi thí nghiệm nén mẫu bê tông, sử dụng máy kéo thép và xử lý mẫu sau thí nghiệm.'],
  ]);
  put('kb-ute-tv', null, [
    ['ute-tv-hd', 'Hướng dẫn mượn trả tài liệu và sử dụng thư viện số.pdf', 'thuvien gv', 'Số tài liệu được mượn, thời hạn, gia hạn trực tuyến và cách đọc giáo trình số.', { upd: 45 }],
    ['ute-tv-csdl', 'Hướng dẫn truy cập cơ sở dữ liệu IEEE và ScienceDirect từ xa.pdf', 'thuvien gv nckh', 'Đăng nhập bằng tài khoản trường để đọc bài báo IEEE, ScienceDirect và Springer ngoài khuôn viên.', { upd: 60 }],
    ['ute-tv-noiquy', 'Nội quy thư viện.pdf', 'thuvien', 'Giờ mở cửa, khu vực tự học, quy định giữ yên lặng và bồi thường tài liệu hư hỏng.'],
    ['ute-tv-tintuc', 'Tin tức — Thư viện mở cửa 24/7 trong mùa thi HK1.md', 'thuvien', 'Từ 01/12 đến 15/01, khu tự học tầng 2 mở cửa 24/7 cho sinh viên có thẻ.', { upd: 2, due: null }],
  ]);
  put('kb-ute-htqt', null, [
    ['ute-qt-tdsv', 'Quy định chương trình trao đổi sinh viên quốc tế.pdf', 'tdsv en', 'Điều kiện tham gia, công nhận tín chỉ, học bổng đi lại và trách nhiệm của sinh viên trao đổi.', { upd: 70 }],
    ['ute-qt-f-tdsv', 'Đơn đăng ký chương trình trao đổi sinh viên 2027.docx', 'bieumau tdsv', 'Đơn đăng ký kèm bảng điểm, chứng chỉ ngoại ngữ và thư giới thiệu của khoa.'],
    ['ute-qt-doitac', 'Danh sách đại học đối tác quốc tế 2026.xlsx', 'qt gv', 'Trường đối tác ở Nhật Bản, Hàn Quốc, Đài Loan, Đức; chương trình hợp tác và đầu mối liên hệ.', { upd: 50 }],
    ['ute-dn-jobfair', 'Thông báo Ngày hội việc làm UTE Job Fair 2026.pdf', 'vieclam csv dn', 'Hơn 120 doanh nghiệp, 3.000 vị trí thực tập và việc làm; lịch phỏng vấn tại chỗ cho sinh viên và cựu sinh viên.', { upd: 7 }],
    ['ute-dn-cv', 'Hướng dẫn viết CV và phỏng vấn xin việc.pdf', 'vieclam career soft', 'Cấu trúc CV, cách viết thành tích, trả lời phỏng vấn hành vi và làm việc nhóm trong vòng thử thách.', { upd: 26 }],
    ['ute-dn-moi', 'Thông báo mời doanh nghiệp nhận sinh viên thực tập 2027.pdf', 'ttdn', 'Số sinh viên thực tập theo ngành, thời gian thực tập và cách đăng ký nhận sinh viên.', { upd: 14 }],
    ['ute-dn-quytrinh', 'Hướng dẫn phối hợp thực tập doanh nghiệp.pdf', 'ttdn totnghiep', 'Trách nhiệm của khoa, doanh nghiệp và sinh viên; phiếu đánh giá thực tập do doanh nghiệp chấm.', { upd: 58 }],
    ['ute-dn-tintuc', 'Tin tức — Ký kết hợp tác với 12 doanh nghiệp công nghệ.md', 'dn qt', 'Thỏa thuận học bổng, thực tập và đồng phát triển chương trình đào tạo với 12 doanh nghiệp.', { upd: 10, due: null }],
  ]);
  put('kb-ute-dbcl', null, [
    ['ute-dbcl-kh', 'Kế hoạch tự đánh giá chương trình đào tạo theo AUN-QA 2026.pdf', 'kiemdinh', 'Các chương trình tự đánh giá năm 2026, hội đồng, mốc nộp báo cáo và minh chứng theo 8 tiêu chuẩn AUN-QA.', { upd: 21 }],
    ['ute-dbcl-csv', 'Báo cáo khảo sát việc làm của cựu sinh viên năm 2025.pdf', 'khaosat csv', '94,6% cựu sinh viên có việc làm sau 12 tháng; mức lương và mức độ phù hợp chuyên môn theo ngành.', { upd: 95 }],
    ['ute-dbcl-dn', 'Báo cáo khảo sát doanh nghiệp tuyển dụng năm 2025.pdf', 'khaosat dn', 'Đánh giá của doanh nghiệp về kiến thức, kỹ năng và thái độ của sinh viên tốt nghiệp.', { upd: 100 }],
    ['ute-dbcl-f-gv', 'Phiếu khảo sát ý kiến người học về giảng viên.docx', 'bieumau khaosat gv', 'Phiếu người học đánh giá học phần và giảng viên vào cuối mỗi học kỳ.'],
  ]);

  /* Versions of the documents people rely on most. */
  Object.assign(D.docs.find(d => d.id === 'ute-pdt-quyche'), { version: 3, versions: [
    { v: 3, at: P(40), by: 'Trần Thị Mai Phương', note: 'Hạn rút học phần chuyển sang cuối tuần thứ 10' },
    { v: 2, at: P(420), by: 'Phòng Đào tạo', note: 'Khối lượng tối thiểu 14 tín chỉ mỗi học kỳ chính' },
    { v: 1, at: P(800), by: 'Phòng Đào tạo', note: 'Ban hành theo hệ thống tín chỉ' },
  ] });
  Object.assign(D.docs.find(d => d.id === 'ute-ctsv-hbkk'), { version: 2, versions: [
    { v: 2, at: P(30), by: 'Lâm Bảo Ngọc', note: 'Điểm trung bình tối thiểu nâng lên 3,2' },
    { v: 1, at: P(395), by: 'Phòng Công tác Sinh viên', note: 'Quy định năm 2025' },
  ] });

  /* What the classifier left for people (Classification › Suggestions): suggested concepts below the auto threshold and
     documents it left in a scheme's pool. */
  const doc = id => D.docs.find(d => d.id === id);
  [
    ['ute-kl-robot', 'lv-it-cv', 0.72, 'robot gắp phân loại sản phẩm dùng thị giác máy tính'], ['ute-kl-lua', 'lv-it-cv', 0.78, 'nhận diện bệnh lá lúa'],
    ['ute-kl-tuoi', 'lv-it-data', 0.61, 'mạng cảm biến'], ['ute-robot-lab3', 'lv-it-ai', 0.64, 'điều khiển cánh tay robot'], ['ute-nhung-c3', 'lv-ce', 0.7, 'ARM Cortex-M'],
    ['ute-cntt-lichtiep', 'nv-dt-hocvu', 0.66, 'cố vấn học tập'], ['ute-gt-faq', 'nv-sv-hb', 0.62, 'học bổng đầu vào'], ['ute-ts-nhaphoc', 'dt-tsv', 0.74, 'tân sinh viên'],
  ].forEach(([id, c, conf, quote]) => doc(id).concepts.push({ id: c, state: 'suggested', source: 'llm', conf, quote }));
  // Introductions of a faculty or department: no Nghiệp vụ above the review threshold, left in the pool.
  ['ute-cntt-intro', 'ute-ddt-intro', 'ute-ck-intro', 'ute-mmt-intro'].forEach(id => {
    const d = doc(id); d.concepts = d.concepts.filter(a => !a.id.startsWith('nv-')); d.uncertain = ['function'];
  });

  /* Issued documents (Thông tin văn bản): number, dates, issuing unit, what they replace, who they apply to. */
  const ISSUED = {
    'ute-pdt-quyche': [{ number: '1234/QĐ-ĐHUTE-ĐT', issued: P(45), effective: P(40), issuer: 'dv-bgh', supersedes: [] }, { level: 'institution' }],
    'ute-pdt-dangky': [{ number: '512/QĐ-ĐHUTE-ĐT', issued: P(210), effective: P(200), issuer: 'dv-pdt', supersedes: [] }, { level: 'institution' }],
    'ute-pdt-ngoaingu': [{ number: '2088/QĐ-ĐHUTE', issued: P(400), effective: P(380), issuer: 'dv-bgh', supersedes: [] }, { level: 'cohort', programs: ['ng-7480201'], cohorts: [2022] }],
    'ute-ts-thongbao': [{ number: '96/TB-ĐHUTE-TS', issued: P(20), effective: P(20), issuer: 'dv-pdt', supersedes: [] }, { level: 'institution' }],
    'ute-ctsv-hbkk': [{ number: '845/QĐ-ĐHUTE-CTSV', issued: P(31), effective: P(30), issuer: 'dv-ctsv', supersedes: [] }, { level: 'institution' }],
    'ute-ctsv-miengiam': [{ number: '377/QĐ-ĐHUTE-CTSV', issued: P(160), effective: P(150), issuer: 'dv-ctsv', supersedes: [] }, { level: 'institution' }],
    'ute-cntt-qd-kl': [{ number: '58/QĐ-CNTT', issued: P(25), effective: P(20), issuer: 'dv-cntt', supersedes: ['ute-cntt-qd-kl-2023'] }, { level: 'unit', units: ['dv-cntt'] }],
    'ute-cntt-qd-kl-2023': [{ number: '19/QĐ-CNTT', issued: P(1100), effective: P(1090), issuer: 'dv-cntt', supersedes: [] }, { level: 'unit', units: ['dv-cntt'] }],
    'ute-ck-qd-doan': [{ number: '41/QĐ-CKM', issued: P(70), effective: P(60), issuer: 'dv-ck', supersedes: [] }, { level: 'unit', units: ['dv-ck'] }],
    'ute-cntt-tb-kl': [{ number: '112/TB-CNTT', issued: P(3), effective: P(3), issuer: 'dv-cntt', supersedes: [] }, { level: 'program', programs: ['ng-7480201', 'ng-7480109', 'ng-7480103'] }],
    'ute-ns-bonhiem': [{ number: '1502/QĐ-ĐHUTE-TCCB', issued: P(90), effective: P(85), issuer: 'dv-tccb', supersedes: [] }, { level: 'institution' }],
  };
  Object.entries(ISSUED).forEach(([id, [issuance, a]]) => Object.assign(doc(id), { issuance, applicability: { units: [], programs: [], cohorts: [], ...a } }));

  /* ═══════════════ Taxonomy (Knowledge Studio → Classification) ═══════════════
     Faceted SKOS-style concept schemes (item_model.md §4.13; backend/script/seed_fixtures/hcmute/): four classification schemes — Lĩnh vực
     (domain), Nghiệp vụ (function), Loại tài liệu (document type), Đối tượng (audience) — plus two authority lists, Đơn vị
     (org units) and Ngành (programs, broader = their faculty). Ids carry a scheme prefix: lv- domain, nv- function,
     lt- document type, dt- audience, dv- org unit, ng- program. Nghiệp vụ keeps two levels: “Miễn giảm học phí” sits under
     both “Tài chính” and “Công tác sinh viên” (poly-hierarchy) instead of under “Học phí”. */
  const SCHEME = (id, name, desc, o) => ({ id, name, desc, purpose: 'classification', sections: false, changes: [], ...o });
  const AUTH = { purpose: 'authority', minLabels: 0, maxLabels: null, hasPrimary: false, maxDepth: 2, assignTop: true, llm: 'never', auto: null, review: null };
  D.schemes = [
    SCHEME('domain', 'Lĩnh vực', 'Văn bản nói về lĩnh vực chuyên môn nào: công nghệ thông tin, điện – điện tử, cơ khí, kinh tế…', {
      position: 1, minLabels: 0, maxLabels: 3, hasPrimary: true, maxDepth: 3, assignTop: false, llm: 'always', auto: 0.85, review: 0.5, version: 3,
      versions: [
        { v: 3, at: P(30, 2), by: 'u-ute-phuong', note: 'Nhập danh mục 2026: thêm Kiến trúc & kỹ thuật máy tính, tách AI & học máy', changes: 16 },
        { v: 2, at: P(150), by: 'u-ute-phuong', note: 'Thêm các lĩnh vực Kinh tế, Ngoại ngữ, Xây dựng', changes: 9 },
        { v: 1, at: P(300), by: 'u-ute-phuong', note: 'Phiên bản đầu tiên theo danh mục ngành của Bộ GD&ĐT', changes: 22 },
      ],
      changes: [
        { kind: 'added', concept: 'lv-it-nlp', text: 'Thêm “Xử lý ngôn ngữ tự nhiên” dưới AI & học máy', at: P(2, 3), by: 'u-ute-hung' },
        { kind: 'relabeled', concept: 'lv-it-data', text: '“Khoa học dữ liệu” → “Khoa học & kỹ thuật dữ liệu”', at: P(1, 5), by: 'u-ute-phuong' },
      ] }),
    SCHEME('function', 'Nghiệp vụ', 'Văn bản phục vụ công việc nào của nhà trường: đào tạo, tuyển sinh, công tác sinh viên, tài chính…', {
      position: 2, minLabels: 1, maxLabels: 2, hasPrimary: false, maxDepth: 2, assignTop: false, sections: true, llm: 'always', auto: 0.85, review: 0.55, version: 2,
      versions: [
        { v: 2, at: P(60), by: 'u-ute-phuong', note: 'Thêm Miễn giảm học phí dưới cả Tài chính và Công tác sinh viên', changes: 4 },
        { v: 1, at: P(300), by: 'u-ute-phuong', note: 'Phiên bản đầu tiên theo cơ cấu nghiệp vụ của trường', changes: 30 },
      ] }),
    SCHEME('document-type', 'Loại tài liệu', 'Văn bản thuộc loại gì: quy chế, quyết định, thông báo, biểu mẫu, đề cương, đề thi…', {
      position: 3, minLabels: 1, maxLabels: 1, hasPrimary: false, maxDepth: 1, assignTop: true, llm: 'fallback', auto: 0.9, review: 0.6, version: 2,
      versions: [
        { v: 2, at: P(90), by: 'u-ute-phuong', note: 'Thêm mẫu nhận diện số hiệu (/QĐ-, /TB-, /KH-)', changes: 3 },
        { v: 1, at: P(300), by: 'u-ute-phuong', note: 'Phiên bản đầu tiên', changes: 15 },
      ] }),
    SCHEME('audience', 'Đối tượng', 'Văn bản dành cho ai: sinh viên, thí sinh, giảng viên, cán bộ, doanh nghiệp…', {
      position: 4, minLabels: 0, maxLabels: null, hasPrimary: false, maxDepth: 1, assignTop: true, llm: 'fallback', auto: 0.85, review: 0.6, version: 1,
      versions: [{ v: 1, at: P(300), by: 'u-ute-phuong', note: 'Phiên bản đầu tiên', changes: 8 }] }),
    SCHEME('org-unit', 'Đơn vị', 'Danh mục đơn vị của trường: khoa, phòng ban — dùng cho đơn vị ban hành và phạm vi áp dụng.', {
      position: 5, ...AUTH, version: 1, versions: [{ v: 1, at: P(300), by: 'u-ute-phuong', note: 'Nhập từ danh mục đơn vị', changes: 9 }] }),
    SCHEME('program', 'Ngành', 'Danh mục ngành đào tạo theo mã ngành của Bộ GD&ĐT, mỗi ngành thuộc một khoa.', {
      position: 6, ...AUTH, maxDepth: 1, version: 1, versions: [{ v: 1, at: P(300), by: 'u-ute-phuong', note: 'Nhập từ danh mục ngành của Bộ GD&ĐT', changes: 5 }] }),
  ];
  /** A concept: id, scheme, notation, Vietnamese preferred label and the rest by option
      (en, alt/hidden [[lang, text]], def, scope, color+icon for tops, patterns, ts = time-sensitive, state, broader…). */
  const CPT = (id, scheme, notation, vi, o = {}) => ({
    id, scheme, notation, pref: { vi, ...(o.en ? { en: o.en } : {}) }, alt: o.alt || [], hidden: o.hidden || [], definition: o.def || '', scope: o.scope || '',
    examples: o.examples || [], ...(o.color ? { color: o.color, icon: o.icon } : {}), patterns: o.patterns || [], timeSensitive: !!o.ts, state: o.state || 'published',
    replacedBy: o.replacedBy || [], broader: o.broader || [], related: o.related || [], mappings: o.mappings || [], ...(o.hint ? { hint: o.hint } : {}),
  });
  const LV = (id, n, vi, o) => CPT(id, 'domain', n, vi, o), NV = (id, n, vi, o) => CPT(id, 'function', n, vi, o), LT = (id, n, vi, o) => CPT(id, 'document-type', n, vi, o);
  const DT = (id, n, vi, o) => CPT(id, 'audience', n, vi, o), DV = (id, n, vi, o) => CPT(id, 'org-unit', n, vi, o);
  const NG = (code, n, vi, faculty, match, o = {}) => CPT('ng-' + code, 'program', n, vi, { broader: [faculty], mappings: [['moet-program', code, vi, 'exact'], ...match.map(id => ['concept', id, '', 'close'])], ...o });
  D.concepts = [
    /* Lĩnh vực */
    LV('lv-it', 'it', 'Công nghệ thông tin', { en: 'Information technology', color: '#1E4FD8', icon: 'cpu', alt: [['vi', 'CNTT'], ['en', 'IT']],
      def: 'Khoa học và kỹ thuật về máy tính, phần mềm, dữ liệu và mạng.', scope: 'Bao gồm phần mềm, dữ liệu, AI, mạng và hệ thống thông tin.\nKhông bao gồm phần cứng điện tử và vi mạch (Điện – điện tử).',
      mappings: [['moet-field', '748', 'Máy tính và công nghệ thông tin', 'close']] }),
    LV('lv-it-ai', 'ai', 'AI & học máy', { en: 'AI & machine learning', broader: ['lv-it'], alt: [['vi', 'trí tuệ nhân tạo'], ['vi', 'học máy'], ['en', 'machine learning']],
      def: 'Các phương pháp cho máy tính học từ dữ liệu và ra quyết định: học máy, học sâu, mạng nơ-ron.', scope: 'Bao gồm học máy, học sâu, mạng nơ-ron và các ứng dụng AI.\nKhông bao gồm thống kê mô tả và báo cáo dữ liệu (Khoa học & kỹ thuật dữ liệu).', related: ['lv-it-data'] }),
    LV('lv-it-cv', 'computer-vision', 'Thị giác máy tính', { en: 'Computer vision', broader: ['lv-it-ai'], alt: [['vi', 'nhận diện khuôn mặt'], ['en', 'computer vision'], ['vi', 'xử lý ảnh']],
      def: 'Cho máy tính hiểu ảnh và video: nhận diện, phát hiện đối tượng, phân đoạn ảnh.', scope: 'Bao gồm nhận diện ảnh, khuôn mặt, phát hiện đối tượng (YOLO…).\nKhông bao gồm xử lý tín hiệu số nói chung (Điện – điện tử).',
      examples: ['ute-kl-face', 'ute-kl-robot'] }),
    LV('lv-it-nlp', 'nlp', 'Xử lý ngôn ngữ tự nhiên', { en: 'Natural language processing', broader: ['lv-it-ai'], state: 'draft' }),
    LV('lv-it-data', 'data-science', 'Khoa học & kỹ thuật dữ liệu', { en: 'Data science & engineering', broader: ['lv-it'], alt: [['vi', 'khoa học dữ liệu'], ['vi', 'dữ liệu lớn'], ['en', 'data engineering']],
      def: 'Thu thập, lưu trữ, xử lý và phân tích dữ liệu: kho dữ liệu, pipeline, phân tích và trực quan hóa.', scope: 'Bao gồm kho dữ liệu, ETL, phân tích và trực quan hóa dữ liệu.\nKhông bao gồm thiết kế CSDL quan hệ cho ứng dụng (Cơ sở dữ liệu & hệ thống thông tin).',
      related: ['lv-it-ai'], examples: ['ute-kl-dw', 'ute-gt-khdl'] }),
    LV('lv-it-bigdata', 'big-data', 'Dữ liệu lớn', { broader: ['lv-it'], state: 'deprecated', replacedBy: ['lv-it-data'], def: 'Đã gộp vào Khoa học & kỹ thuật dữ liệu (2026).' }),
    LV('lv-it-db', 'databases', 'Cơ sở dữ liệu & hệ thống thông tin', { en: 'Databases & information systems', broader: ['lv-it'], alt: [['vi', 'CSDL'], ['vi', 'hệ thống thông tin'], ['vi', 'dữ liệu lớn'], ['en', 'SQL']],
      def: 'Thiết kế, xây dựng và quản trị cơ sở dữ liệu và hệ thống thông tin.', scope: 'Bao gồm mô hình quan hệ, SQL, chuẩn hóa, phân tích thiết kế hệ thống thông tin.\nKhông bao gồm phân tích dữ liệu (Khoa học & kỹ thuật dữ liệu).' }),
    LV('lv-it-se', 'software-engineering', 'Kỹ thuật phần mềm', { en: 'Software engineering', broader: ['lv-it'], alt: [['vi', 'công nghệ phần mềm'], ['en', 'software testing']],
      def: 'Quy trình phát triển phần mềm: yêu cầu, thiết kế, lập trình, kiểm thử và quản lý dự án.' }),
    LV('lv-it-net', 'networking', 'Mạng & quản trị hệ thống', { en: 'Networking & systems administration', broader: ['lv-it'], alt: [['vi', 'mạng máy tính'], ['vi', 'an ninh mạng']],
      def: 'Mạng máy tính, định tuyến, chuyển mạch, quản trị máy chủ và bảo mật hệ thống.' }),
    LV('lv-ee', 'ee', 'Điện – điện tử', { en: 'Electrical & electronic engineering', color: '#B54708', icon: 'lightbulb', alt: [['vi', 'điện tử viễn thông'], ['vi', 'điện công nghiệp']],
      def: 'Kỹ thuật điện, điện tử, viễn thông và điều khiển.', scope: 'Bao gồm điện tử, viễn thông, máy điện, PLC.\nKhông bao gồm phần mềm ứng dụng (Công nghệ thông tin).', mappings: [['moet-field', '752', 'Kỹ thuật', 'broad']] }),
    LV('lv-ee-iot', 'iot', 'Hệ thống nhúng & IoT', { en: 'Embedded systems & IoT', broader: ['lv-ee'], related: ['lv-it'], alt: [['vi', 'vi điều khiển'], ['en', 'IoT'], ['en', 'embedded']],
      def: 'Vi điều khiển, cảm biến, hệ thống nhúng và Internet vạn vật.' }),
    LV('lv-ce', 'computer-engineering', 'Kiến trúc & kỹ thuật máy tính', { en: 'Computer engineering', broader: ['lv-ee', 'lv-it'], alt: [['vi', 'kiến trúc máy tính']],
      def: 'Phần cứng máy tính, kiến trúc vi xử lý và giao tiếp phần cứng – phần mềm.', scope: 'Bao gồm kiến trúc vi xử lý, bộ nhớ, thiết kế số.\nKhông bao gồm lập trình ứng dụng (Kỹ thuật phần mềm).' }),
    LV('lv-me', 'me', 'Cơ khí', { en: 'Mechanical engineering', color: '#067647', icon: 'settings', alt: [['vi', 'chế tạo máy'], ['vi', 'CNC']],
      def: 'Thiết kế, chế tạo và vận hành máy móc, gia công cơ khí.' }),
    LV('lv-me-mt', 'mechatronics', 'Cơ điện tử & robot', { en: 'Mechatronics & robotics', broader: ['lv-me', 'lv-ee'], related: ['lv-it-ai'], alt: [['vi', 'robot'], ['vi', 'tự động hóa'], ['en', 'robotics']],
      def: 'Kết hợp cơ khí, điện tử và điều khiển: robot, tự động hóa.' }),
    LV('lv-ec', 'economics', 'Kinh tế', { en: 'Economics', color: '#8A5A1F', icon: 'briefcase', alt: [['vi', 'quản trị kinh doanh'], ['vi', 'kinh doanh']],
      def: 'Kinh tế, quản trị, kế toán và thương mại.' }),
    LV('lv-ec-acc', 'accounting', 'Kế toán – kiểm toán', { en: 'Accounting & auditing', broader: ['lv-ec'], alt: [['vi', 'kế toán'], ['vi', 'kiểm toán'], ['en', 'accounting']], hidden: [['vi', 'ke toan']],
      def: 'Ghi chép, lập báo cáo tài chính và kiểm toán.', scope: 'Bao gồm kế toán tài chính, kế toán quản trị, kiểm toán.\nKhông bao gồm tài chính ngân hàng và đầu tư.' }),
    LV('lv-ec-ecom', 'e-commerce', 'Thương mại điện tử', { en: 'E-commerce', broader: ['lv-ec', 'lv-it'], related: ['lv-it-se', 'lv-ec-log'], alt: [['vi', 'TMĐT'], ['vi', 'bán hàng trực tuyến'], ['en', 'e-commerce']],
      def: 'Kinh doanh trực tuyến và các hệ thống phục vụ nó: sàn, thanh toán điện tử, marketing số.', scope: 'Bao gồm mô hình kinh doanh, thanh toán và hệ thống thương mại điện tử.\nKhông bao gồm phát triển phần mềm nói chung (Kỹ thuật phần mềm).' }),
    LV('lv-ec-log', 'logistics', 'Logistics & chuỗi cung ứng', { en: 'Logistics & supply chain', broader: ['lv-ec'], related: ['lv-ec-ecom'], alt: [['vi', 'chuỗi cung ứng'], ['vi', 'quản trị kho'], ['en', 'logistics']],
      def: 'Vận chuyển, kho bãi và quản trị chuỗi cung ứng.' }),
    LV('lv-fl', 'languages', 'Ngoại ngữ', { en: 'Foreign languages', color: '#6E3FC8', icon: 'globe', alt: [['vi', 'ngôn ngữ'], ['en', 'foreign languages']],
      def: 'Ngôn ngữ, chứng chỉ ngoại ngữ và giảng dạy ngoại ngữ.' }),
    LV('lv-fl-en', 'english', 'Tiếng Anh', { en: 'English', broader: ['lv-fl'], related: ['lv-fl-ja'], alt: [['vi', 'anh văn'], ['en', 'English'], ['en', 'TOEIC'], ['en', 'IELTS']], hidden: [['en', 'Englsh'], ['vi', 'tieng anh']],
      def: 'Tiếng Anh học thuật, tiếng Anh chuyên ngành và chứng chỉ TOEIC, IELTS.' }),
    LV('lv-fl-ja', 'japanese', 'Tiếng Nhật', { en: 'Japanese', broader: ['lv-fl'], related: ['lv-fl-en'], alt: [['vi', 'Nhật ngữ'], ['en', 'JLPT'], ['en', 'Japanese']],
      def: 'Tiếng Nhật cơ bản đến trung cấp và chứng chỉ JLPT.' }),
    LV('lv-sk', 'soft-skills', 'Kỹ năng', { en: 'Skills', color: '#0B6AA2', icon: 'users', alt: [['vi', 'phát triển bản thân']],
      def: 'Kỹ năng mềm, kỹ năng nghề nghiệp và phát triển bản thân.' }),
    LV('lv-sk-career', 'career', 'Kỹ năng nghề nghiệp', { en: 'Career skills', broader: ['lv-sk'], related: ['lv-sk-soft'], alt: [['vi', 'viết CV'], ['vi', 'phỏng vấn'], ['en', 'resume']],
      def: 'Chuẩn bị đi làm: viết CV, phỏng vấn, chứng chỉ nghề nghiệp.' }),
    LV('lv-sk-soft', 'soft', 'Kỹ năng mềm', { en: 'Soft skills', broader: ['lv-sk'], related: ['lv-sk-career'], alt: [['vi', 'làm việc nhóm'], ['vi', 'thuyết trình'], ['en', 'teamwork']],
      def: 'Làm việc nhóm, giao tiếp, thuyết trình và quản lý thời gian.' }),
    LV('lv-xd', 'civil', 'Xây dựng', { en: 'Civil engineering', color: '#475467', icon: 'building', alt: [['vi', 'kỹ thuật xây dựng']],
      def: 'Kỹ thuật xây dựng công trình, kết cấu và vật liệu xây dựng.' }),
    LV('lv-xd-kc', 'structures', 'Kết cấu công trình', { en: 'Structural engineering', broader: ['lv-xd'], related: ['lv-xd-arch'], alt: [['vi', 'bê tông cốt thép'], ['vi', 'kết cấu thép']], hidden: [['vi', 'BTCT']],
      def: 'Tính toán và thiết kế kết cấu bê tông, thép và nền móng.' }),
    LV('lv-xd-arch', 'architecture', 'Kiến trúc', { en: 'Architecture', broader: ['lv-xd'], related: ['lv-xd-kc'], alt: [['vi', 'thiết kế kiến trúc'], ['en', 'architecture']],
      def: 'Thiết kế kiến trúc công trình, quy hoạch và nội thất.' }),
    /* Nghiệp vụ */
    NV('nv-dt', 'dt', 'Đào tạo', { color: '#2f6fb5', icon: 'graduation', def: 'Tổ chức đào tạo: học vụ, chương trình, học liệu, thực tập và tốt nghiệp.', scope: 'Bao gồm học vụ, chương trình đào tạo, học liệu, thực tập, đồ án, khóa luận.\nKhông bao gồm tuyển sinh (Tuyển sinh) và học phí (Tài chính).' }),
    NV('nv-dt-hocvu', 'hoc-vu', 'Học vụ', { broader: ['nv-dt'], alt: [['vi', 'đăng ký học phần'], ['vi', 'phúc khảo'], ['vi', 'cảnh báo học vụ']],
      def: 'Đăng ký học phần, lịch học, thi, phúc khảo, cảnh báo học vụ và xét tốt nghiệp.', scope: 'Bao gồm đăng ký, rút học phần, thi, phúc khảo, tốt nghiệp.\nKhông bao gồm nội dung học phần (Học liệu).' }),
    NV('nv-dt-ctdt', 'ctdt', 'Chương trình đào tạo & chuẩn đầu ra', { broader: ['nv-dt'], alt: [['vi', 'CTĐT'], ['vi', 'chuẩn đầu ra']], def: 'Chương trình đào tạo của các ngành, chuẩn đầu ra và kế hoạch học tập.' }),
    NV('nv-dt-tn', 'thuc-tap-khoa-luan', 'Thực tập, đồ án & khóa luận', { broader: ['nv-dt'], alt: [['vi', 'khóa luận'], ['vi', 'đồ án'], ['vi', 'thực tập tốt nghiệp'], ['en', 'thesis'], ['en', 'internship']], hint: 'Quy định & biểu mẫu',
      def: 'Tổ chức thực tập, đồ án và khóa luận tốt nghiệp: đăng ký đề tài, hướng dẫn, chấm và bảo vệ.', scope: 'Bao gồm quy định, biểu mẫu và lịch thực tập, đồ án, khóa luận.\nKhông bao gồm nội dung các khóa luận (Loại tài liệu “Đồ án – khóa luận”).',
      examples: ['ute-cntt-qd-kl', 'ute-cntt-f-detai'] }),
    NV('nv-dt-hoclieu', 'hoc-lieu', 'Học liệu', { broader: ['nv-dt'], alt: [['vi', 'tài liệu học tập'], ['vi', 'thí nghiệm']], def: 'Tài liệu giảng dạy và học tập: bài giảng, thực hành, thí nghiệm.' }),
    NV('nv-dt-kcq', 'khong-chinh-quy', 'Không chính quy', { broader: ['nv-dt'], alt: [['vi', 'vừa làm vừa học'], ['vi', 'văn bằng 2']], def: 'Đào tạo vừa làm vừa học, văn bằng hai và liên thông.' }),
    NV('nv-ts', 'ts', 'Tuyển sinh', { color: '#0e7c66', icon: 'target', def: 'Tuyển sinh các bậc đào tạo: phương thức, chỉ tiêu, điểm chuẩn và nhập học.' }),
    NV('nv-ts-dh', 'ts-dai-hoc', 'Đại học', { broader: ['nv-ts'], alt: [['vi', 'xét tuyển'], ['vi', 'điểm chuẩn'], ['vi', 'nhập học']], def: 'Tuyển sinh đại học chính quy: phương thức xét tuyển, điểm chuẩn và nhập học.' }),
    NV('nv-ts-sdh', 'ts-sau-dai-hoc', 'Sau đại học', { broader: ['nv-ts'], alt: [['vi', 'cao học'], ['vi', 'nghiên cứu sinh']], def: 'Tuyển sinh thạc sĩ và tiến sĩ.' }),
    NV('nv-sv', 'sv', 'Công tác sinh viên', { color: '#b4467a', icon: 'users', alt: [['vi', 'CTSV']], def: 'Hỗ trợ và quản lý sinh viên: học bổng, rèn luyện, ký túc xá, chính sách.' }),
    NV('nv-sv-hb', 'hoc-bong', 'Học bổng & hỗ trợ', { broader: ['nv-sv'], alt: [['vi', 'học bổng'], ['vi', 'trợ cấp'], ['vi', 'vay vốn'], ['en', 'scholarship']],
      def: 'Học bổng khuyến khích, học bổng doanh nghiệp, trợ cấp và vay vốn sinh viên.', examples: ['ute-ctsv-hbkk', 'ute-ctsv-hbdn'] }),
    NV('nv-sv-rl', 'ren-luyen', 'Rèn luyện & khen thưởng', { broader: ['nv-sv'], alt: [['vi', 'điểm rèn luyện']], def: 'Đánh giá điểm rèn luyện, khen thưởng và kỷ luật sinh viên.' }),
    NV('nv-sv-ktx', 'ky-tuc-xa', 'Ký túc xá', { broader: ['nv-sv'], alt: [['vi', 'ngoại trú'], ['vi', 'KTX']], def: 'Ký túc xá, nơi ở nội trú và khai báo ngoại trú.' }),
    NV('nv-tc', 'tc', 'Tài chính', { color: '#a8790e', icon: 'banknote', def: 'Thu chi, ngân sách và các khoản sinh viên nộp.' }),
    NV('nv-tc-hp', 'hoc-phi', 'Học phí', { broader: ['nv-tc'], alt: [['vi', 'biên lai'], ['vi', 'nộp học phí']], def: 'Mức học phí, hạn nộp, cách nộp và hoàn học phí.' }),
    NV('nv-tc-mg', 'mien-giam-hoc-phi', 'Miễn giảm học phí', { broader: ['nv-tc', 'nv-sv'], related: ['nv-tc-hp', 'nv-sv-hb'], alt: [['vi', 'miễn giảm']],
      def: 'Đối tượng, mức và hồ sơ miễn, giảm học phí.', scope: 'Bao gồm chính sách và hồ sơ miễn, giảm học phí.\nKhông bao gồm học bổng (Học bổng & hỗ trợ).', examples: ['ute-ctsv-miengiam', 'ute-ctsv-f-miengiam'] }),
    NV('nv-khcn', 'khcn', 'Khoa học & công nghệ', { color: '#4c51bf', icon: 'flask', alt: [['vi', 'nghiên cứu khoa học'], ['vi', 'NCKH']], def: 'Đề tài nghiên cứu, công bố khoa học và chuyển giao công nghệ.' }),
    NV('nv-htqt', 'htqt', 'Hợp tác quốc tế', { color: '#1f7a8c', icon: 'globe', alt: [['vi', 'quốc tế']], def: 'Trao đổi sinh viên, giảng viên và hợp tác với đối tác nước ngoài.' }),
    NV('nv-htqt-tdsv', 'trao-doi-sinh-vien', 'Trao đổi sinh viên', { broader: ['nv-htqt'], alt: [['vi', 'du học ngắn hạn'], ['en', 'exchange']], def: 'Chương trình học một hoặc hai học kỳ tại trường đối tác, công nhận tín chỉ.' }),
    NV('nv-htqt-dt', 'doi-tac-quoc-te', 'Đối tác & dự án quốc tế', { broader: ['nv-htqt'], alt: [['vi', 'đối tác nước ngoài']], def: 'Thỏa thuận hợp tác, dự án và chương trình liên kết với trường nước ngoài.' }),
    NV('nv-dbcl', 'dbcl', 'Đảm bảo chất lượng', { color: '#4f5865', icon: 'shield', alt: [['vi', 'chất lượng giáo dục']], def: 'Kiểm định chương trình, tự đánh giá và khảo sát chất lượng.' }),
    NV('nv-dbcl-kd', 'kiem-dinh', 'Kiểm định chương trình', { broader: ['nv-dbcl'], related: ['nv-dt-ctdt'], alt: [['vi', 'kiểm định'], ['vi', 'tự đánh giá'], ['en', 'AUN-QA']], def: 'Tự đánh giá và kiểm định chương trình đào tạo theo bộ tiêu chuẩn trong nước và quốc tế.' }),
    NV('nv-dbcl-ks', 'khao-sat', 'Khảo sát các bên liên quan', { broader: ['nv-dbcl'], alt: [['vi', 'khảo sát'], ['vi', 'lấy ý kiến']], def: 'Khảo sát người học, cựu sinh viên và doanh nghiệp về chất lượng đào tạo.' }),
    NV('nv-tcns', 'tcns', 'Tổ chức – nhân sự', { color: '#9c3fa8', icon: 'building', alt: [['vi', 'viên chức'], ['vi', 'tuyển dụng']], def: 'Tuyển dụng, hợp đồng, bổ nhiệm và đánh giá viên chức.' }),
    NV('nv-hc', 'hc', 'Hành chính', { color: '#8a5a3c', icon: 'landmark', def: 'Công tác hành chính, quản trị nhà trường và cơ sở vật chất.' }),
    NV('nv-hc-hts', 'ha-tang-so', 'Hạ tầng số & tài khoản', { broader: ['nv-hc'], alt: [['vi', 'tài khoản email'], ['vi', 'wifi']], def: 'Tài khoản, email, mạng và các hệ thống số của trường.' }),
    NV('nv-tv', 'thu-vien', 'Thư viện', { color: '#4e6b2e', icon: 'book', def: 'Mượn trả tài liệu, tài nguyên số và dịch vụ thư viện.' }),
    NV('nv-dn', 'doanh-nghiep', 'Doanh nghiệp & việc làm', { color: '#c2620f', icon: 'briefcase', alt: [['vi', 'quan hệ doanh nghiệp']], def: 'Quan hệ doanh nghiệp, tuyển dụng và hỗ trợ việc làm cho sinh viên.' }),
    NV('nv-dn-vl', 'viec-lam', 'Việc làm & tuyển dụng', { broader: ['nv-dn'], alt: [['vi', 'việc làm'], ['vi', 'ngày hội việc làm'], ['en', 'job fair']], def: 'Thông tin tuyển dụng, ngày hội việc làm và hỗ trợ sinh viên tìm việc.' }),
    NV('nv-dn-tt', 'thuc-tap-doanh-nghiep', 'Thực tập doanh nghiệp', { broader: ['nv-dn'], related: ['nv-dt-tn'], alt: [['vi', 'nhận sinh viên thực tập']], def: 'Phối hợp với doanh nghiệp nhận, hướng dẫn và đánh giá sinh viên thực tập.',
      scope: 'Bao gồm phối hợp và thỏa thuận với doanh nghiệp về thực tập.\nKhông bao gồm quy định thực tập tốt nghiệp của khoa (Thực tập, đồ án & khóa luận).' }),
    /* Loại tài liệu */
    LT('lt-quyche', 'quy-che', 'Quy chế', { related: ['lt-quydinh'], def: 'Văn bản quy phạm nội bộ quy định toàn diện một lĩnh vực hoạt động.' }),
    LT('lt-quydinh', 'quy-dinh', 'Quy định', { related: ['lt-quyche'], alt: [['vi', 'nội quy']], def: 'Văn bản quy định cụ thể một thủ tục hay một nội dung của quy chế.' }),
    LT('lt-huongdan', 'huong-dan', 'Hướng dẫn', { alt: [['vi', 'sổ tay'], ['vi', 'quy trình'], ['en', 'guide']], def: 'Văn bản hướng dẫn cách thực hiện một thủ tục hay công việc.' }),
    LT('lt-quyetdinh', 'quyet-dinh', 'Quyết định', { patterns: ['/QĐ-'], def: 'Văn bản ban hành, bổ nhiệm, công nhận có số hiệu QĐ.' }),
    LT('lt-thongbao', 'thong-bao', 'Thông báo', { ts: true, related: ['lt-tintuc', 'lt-kehoach'], hidden: [['vi', 'hạn nộp']], patterns: ['/TB-'], def: 'Văn bản thông tin về một sự việc, lịch hay hạn nộp; có thời hạn.' }),
    LT('lt-kehoach', 'ke-hoach', 'Kế hoạch', { ts: true, patterns: ['/KH-'], alt: [['vi', 'lịch năm học'], ['vi', 'thời khóa biểu']], def: 'Văn bản về kế hoạch, lịch và tiến độ thực hiện.' }),
    LT('lt-bieumau', 'bieu-mau', 'Biểu mẫu – đơn', { alt: [['vi', 'mẫu'], ['vi', 'mẫu đơn'], ['vi', 'đơn']], def: 'Mẫu đơn, phiếu, giấy xác nhận cần điền rồi nộp.',
      scope: 'Bao gồm mẫu đơn, phiếu và giấy xác nhận để điền.\nKhông bao gồm quy định giải thích thủ tục (Quy định).', examples: ['ute-pdt-f-phuckhao', 'ute-ctsv-f-xacnhan', 'ute-cntt-f-detai'] }),
    LT('lt-khoaluan', 'do-an-khoa-luan', 'Đồ án – khóa luận', { alt: [['vi', 'khóa luận'], ['vi', 'đồ án'], ['vi', 'luận văn']], hint: 'Khóa luận tham khảo',
      def: 'Báo cáo đồ án, khóa luận và luận văn của người học.', examples: ['ute-kl-face', 'ute-kl-dw'] }),
    LT('lt-decuong', 'de-cuong', 'Đề cương học phần', { alt: [['vi', 'đề cương'], ['en', 'syllabus']], def: 'Mục tiêu, nội dung, đánh giá và tài liệu của một học phần.' }),
    LT('lt-baigiang', 'bai-giang', 'Bài giảng', { alt: [['vi', 'slide'], ['vi', 'giáo trình']], def: 'Tài liệu giảng dạy của giảng viên: chương, tuần, slide, bài thực hành.' }),
    LT('lt-dethi', 'de-thi', 'Đề thi', { alt: [['vi', 'đáp án'], ['vi', 'đề kiểm tra']], def: 'Đề thi, đề kiểm tra các năm, có hoặc không có đáp án.' }),
    LT('lt-ctdt', 'chuong-trinh-dao-tao', 'Chương trình đào tạo', { alt: [['vi', 'chuẩn đầu ra']], def: 'Văn bản chương trình đào tạo và chuẩn đầu ra của một ngành.' }),
    LT('lt-baocao', 'bao-cao', 'Báo cáo', { alt: [['vi', 'biên bản'], ['vi', 'kết quả'], ['vi', 'danh sách']], def: 'Báo cáo, biên bản, danh sách và kết quả.' }),
    LT('lt-gioithieu', 'gioi-thieu', 'Giới thiệu', { alt: [['vi', 'câu hỏi thường gặp']], def: 'Tài liệu giới thiệu đơn vị, ngành học và câu hỏi thường gặp.' }),
    LT('lt-tintuc', 'tin-tuc', 'Tin tức', { ts: true, related: ['lt-thongbao'], alt: [['vi', 'sự kiện'], ['en', 'news']], def: 'Tin tức, sự kiện của trường.' }),
    /* Đối tượng */
    DT('dt-sv', 'sinh-vien', 'Sinh viên', { related: ['dt-tsv', 'dt-csv'], alt: [['en', 'students']], def: 'Người đang học bậc đại học tại trường.' }),
    DT('dt-tsv', 'tan-sinh-vien', 'Tân sinh viên', { related: ['dt-sv', 'dt-ts'], alt: [['vi', 'sinh viên năm nhất'], ['vi', 'K26']], def: 'Sinh viên năm nhất, mới nhập học.' }),
    DT('dt-ts', 'thi-sinh', 'Thí sinh', { related: ['dt-tsv'], alt: [['vi', 'phụ huynh']], def: 'Người dự tuyển vào trường và phụ huynh.' }),
    DT('dt-gv', 'giang-vien', 'Giảng viên', { related: ['dt-cb'], alt: [['vi', 'cố vấn học tập'], ['en', 'lecturers']], def: 'Giảng viên cơ hữu và thỉnh giảng.' }),
    DT('dt-cb', 'can-bo', 'Cán bộ – viên chức', { related: ['dt-gv'], alt: [['vi', 'viên chức'], ['vi', 'CBVC'], ['en', 'staff']], def: 'Cán bộ, viên chức và người lao động của trường.' }),
    DT('dt-hvsdh', 'hoc-vien-sdh', 'Học viên sau đại học', { alt: [['vi', 'học viên cao học'], ['vi', 'nghiên cứu sinh']], def: 'Học viên cao học và nghiên cứu sinh.' }),
    DT('dt-dn', 'doanh-nghiep', 'Doanh nghiệp', { related: ['dt-csv'], alt: [['vi', 'nhà tuyển dụng']], def: 'Doanh nghiệp đối tác, nhận thực tập và tuyển dụng.' }),
    DT('dt-csv', 'cuu-sinh-vien', 'Cựu sinh viên', { related: ['dt-sv', 'dt-dn'], alt: [['en', 'alumni']], def: 'Người đã tốt nghiệp từ trường.' }),
    /* Đơn vị (authority) */
    DV('dv-bgh', 'bgh', 'Ban Giám hiệu', { alt: [['vi', 'BGH']], def: 'Hiệu trưởng và các phó hiệu trưởng.' }),
    DV('dv-pdt', 'pdt', 'Phòng Đào tạo', { alt: [['vi', 'PĐT']], def: 'Đơn vị quản lý đào tạo, học vụ và tuyển sinh.' }),
    DV('dv-ctsv', 'ctsv', 'Phòng Công tác Sinh viên', { alt: [['vi', 'Phòng CTSV']], def: 'Đơn vị phụ trách học bổng, rèn luyện, ký túc xá và hỗ trợ sinh viên.' }),
    DV('dv-tccb', 'tccb', 'Phòng Tổ chức Cán bộ', { alt: [['vi', 'Phòng TCCB']], def: 'Đơn vị phụ trách nhân sự và viên chức.' }),
    DV('dv-khtc', 'khtc', 'Phòng Kế hoạch – Tài chính', { alt: [['vi', 'Phòng KHTC']], def: 'Đơn vị phụ trách ngân sách, thu chi và học phí.' }),
    DV('dv-cntt', 'cntt', 'Khoa Công nghệ Thông tin', { alt: [['vi', 'Khoa CNTT']], def: 'Khoa đào tạo các ngành máy tính và công nghệ thông tin.' }),
    DV('dv-ddt', 'ddt', 'Khoa Điện – Điện tử', { alt: [['vi', 'Khoa ĐĐT']], def: 'Khoa đào tạo các ngành điện, điện tử và viễn thông.' }),
    DV('dv-ck', 'ck', 'Khoa Cơ khí Chế tạo máy', { alt: [['vi', 'Khoa Cơ khí'], ['vi', 'Khoa CKM']], def: 'Khoa đào tạo các ngành cơ khí, cơ điện tử và robot.' }),
    DV('dv-tv', 'tv', 'Thư viện', { def: 'Thư viện trường.' }),
    /* Ngành (authority, broader = khoa) */
    NG('7480201', 'cntt', 'Công nghệ thông tin', 'dv-cntt', ['lv-it'], { def: 'Ngành Công nghệ thông tin, mã 7480201.' }),
    NG('7480103', 'ktpm', 'Kỹ thuật phần mềm', 'dv-cntt', ['lv-it-se'], { def: 'Ngành Kỹ thuật phần mềm, mã 7480103.' }),
    NG('7480109', 'khdl', 'Khoa học dữ liệu', 'dv-cntt', ['lv-it-data'], { def: 'Ngành Khoa học dữ liệu, mã 7480109.' }),
    NG('7520207', 'dtvt', 'Kỹ thuật điện tử – viễn thông', 'dv-ddt', ['lv-ee'], { def: 'Ngành Kỹ thuật điện tử – viễn thông, mã 7520207.' }),
    NG('7520103', 'ktck', 'Kỹ thuật cơ khí', 'dv-ck', ['lv-me'], { def: 'Ngành Kỹ thuật cơ khí, mã 7520103.' }),
  ];
  D.conceptGroups = [{ id: 'cg-ute-vbqd', scheme: 'document-type', name: 'Văn bản quy định', expansion: true, members: ['lt-quyche', 'lt-quydinh', 'lt-huongdan'] }];
  D.conceptRules = [
    { id: 'cr-ute-kl', when: { concept: 'lt-khoaluan' }, then: 'nv-dt-tn', effect: 'implies', weight: 1 },
    { id: 'cr-ute-dc-sv', when: { concept: 'lt-decuong' }, then: 'dt-sv', effect: 'implies', weight: 1 },
    { id: 'cr-ute-dc-ctdt', when: { concept: 'lt-decuong' }, then: 'nv-dt-ctdt', effect: 'implies', weight: 1 },
    { id: 'cr-ute-dt-sv', when: { concept: 'lt-dethi' }, then: 'dt-sv', effect: 'implies', weight: 1 },
    // A collection's usual concepts (priors): the issuing unit's usual function or field.
    ...[['kb-ute-ctsv', 'nv-sv'], ['kb-ute-pdt', 'nv-dt'], ['kb-ute-cntt', 'lv-it'], ['kb-ute-cntt-gt', 'nv-ts-dh'], ['kb-ute-ddt', 'lv-ee'], ['kb-ute-ck', 'lv-me'], ['kb-ute-nhansu', 'nv-tcns'], ['kb-ute-bgh', 'nv-hc']]
      .map(([kb, then]) => ({ id: `cr-${kb}`, when: { kb }, then, effect: 'prior', weight: 0.3 })),
  ];
  // The weekly clustering of the Lĩnh vực pool, reviewers' repeated corrections, and library
  // subject headings no concept matched in the academic batch import.
  D.conceptProposals = [
    { id: 'cp-ute-attt', scheme: 'domain', kind: 'concept', name: 'An toàn thông tin', definition: 'Bảo mật hệ thống, mật mã và an ninh mạng.', broader: 'lv-it', origin: 'cluster', state: 'open', docs: ['ute-mmt-intro', 'ute-mmt-c6', 'ute-mmt-de2025'], n: 3, at: P(1, 4) },
    { id: 'cp-ute-cds', scheme: 'function', kind: 'concept', name: 'Chuyển đổi số', definition: 'Số hóa văn bản, hồ sơ và quy trình của trường.', broader: 'nv-hc', origin: 'correction', state: 'open', docs: ['ute-bgh-chienluoc', 'ute-pdt-hddk'], at: P(3, 2) },
    { id: 'cp-ute-lvtn', scheme: 'document-type', kind: 'label', name: 'luận văn tốt nghiệp', target: 'lt-khoaluan', labelKind: 'alt', origin: 'correction', state: 'open', docs: ['ute-kl-ktx', 'ute-kl-dw'], at: P(2, 1) },
    { id: 'cp-ute-lichthi', scheme: 'function', kind: 'label', name: 'lịch thi', target: 'nv-dt-hocvu', labelKind: 'hidden', origin: 'correction', state: 'open', docs: ['ute-pdt-lichthi', 'ute-pdt-lichnam'], at: P(4) },
    { id: 'cp-ute-vimach', scheme: 'domain', kind: 'concept', name: 'Thiết kế vi mạch', definition: 'Chủ đề nguồn libol:subject/thiet-ke-vi-mach (Thư viện › Đề mục chủ đề › Thiết kế vi mạch) của 14 tài liệu đã nhập; chưa khớp khái niệm nào.', origin: 'source', state: 'open', docs: [], n: 14, at: P(0, 3) },
  ];
  D.assignmentBatches = [];
  D.masterImports = [{ id: 'mdi-ute-1', file: 'danh-muc-khai-niem-ute-2026.xlsx', by: 'u-ute-phuong', at: P(30, 2), mode: 'merge', counts: { added: 12, updated: 4, archived: 0 } }];
  D.reviewBatches = [];
  D.dupDismissed = [];

  /* ═══════════════ Contributions (in review / sent back) ═══════════════ */
  const ev = (at, by, kind, text = '') => ({ at, by, kind, text });
  const sub = (kb, folder, id, name, by, at, o) => {
    const d = mkDoc(kb, id, name, { addedBy: D.members.find(m => m.id === by)?.name || 'Sync', updated: o.events?.at(-1)?.at || at, status: o.status || 'pending', pages: o.pages, size: o.size, passages: 30 });
    Object.assign(d, { folder, lang: 'vi', stage: o.stage, ...(o.classTitle ? { classTitle: o.classTitle } : {}), submission: { by, at, note: o.note, kbBy: 'contributor', events: [ev(at, by, 'submitted', o.note), ...(o.events || [])] } });
    D.docs.push(d);
  };
  sub('kb-ute-cntt', 'f-ute-cntt-ht', 'ute-sub-1', 'Tổng hợp câu hỏi ôn tập Chương 5 — Chuẩn hóa.docx', 'u-ute-anh', P(0, 6), { stage: 'review', pages: 4, size: 64e3, note: 'Em tổng hợp 20 câu hỏi ôn tập kèm lời giải từ bài giảng Chương 5 cho lớp.' });
  sub('kb-ute-cntt', 'f-ute-cntt-khdl', 'ute-sub-2', 'Ghi chú Tuần 4 — Chính quy hóa.md', 'u-ute-vy', P(4), { stage: 'changes', pages: 3, size: 12e3, note: 'Ghi chú bài giảng Tuần 4 có ví dụ bằng scikit-learn.',
    events: [ev(P(2, 3), 'u-ute-thao', 'changes', 'Cảm ơn Vy. Em bỏ phần lời giải Bài tập lớn 1 ra khỏi ghi chú rồi gửi lại nhé.')] });
  // Processed submissions: the CLASSIFYING step wrote a clean name for each messy file name (classTitle → aiOf's title).
  sub('kb-ute-pdt', 'f-ute-pdt-quyche', 'ute-sub-3', 'QD.BanhanhCTDT.Kythuatdulieu.2026 - Signed (5).pdf', 'u-ute-quan', P(0, 3), { stage: 'review', status: 'analyzed', pages: 6, size: 412e3, note: 'Quyết định đã ký, cần đăng cho sinh viên khóa 2026.\nNguồn: https://aao.hcmute.edu.vn/Resources/Docs/SubDomain/aao/Quy%E1%BA%BFt%20%C4%91%E1%BB%8Bnh%20CTDT%20K%E1%BB%B9%20thu%E1%BA%ADt%20d%E1%BB%AF%20li%E1%BB%87u%20(2026).pdf\nTrang liên kết: https://aao.hcmute.edu.vn/?ArticleId=7f3c2a10-5b1e-4c2d-9a8e-1d2f3a4b5c6d',
    classTitle: 'Quyết định ban hành chương trình đào tạo ngành Kỹ thuật dữ liệu năm 2026' });

  /* A bulk upload of 1,000 digitised records (Phòng Đào tạo): unpublished and not processed yet, so admins pick which to
     process — by year — from Knowledge Studio → Documents → All → Not processed. */
  const YR = k => 2015 + (k % 10);
  seedBulkUpload({ kb: 'kb-ute-pdt', folder: 'f-ute-pdt-sohoa', prefix: 'ute-scan', n: 1000, by: 'Trần Thị Mai Phương', daysAgo: 1, templates: [
    k => `Quyết định ${100 + k}/QĐ-ĐHUTE — công nhận tốt nghiệp đợt ${(k % 4) + 1} năm ${YR(k)}.pdf`,
    k => `Thông báo lịch thi học kỳ ${(k % 3) + 1} năm học ${YR(k)}–${YR(k) + 1}.pdf`,
    k => `Biên bản họp Hội đồng đào tạo số ${k}-${YR(k)}.docx`,
    k => `Danh sách sinh viên cảnh báo học vụ học kỳ ${(k % 2) + 1} năm ${YR(k)}.xlsx`,
    k => `Kế hoạch đào tạo năm học ${YR(k)}–${YR(k) + 1} — bản ${k}.pdf`,
  ] });
  /* The first 25 records were analyzed (read, classified and checked for value; not indexed: they're unpublished), so
     Documents → All shows their assessment — student lists flagged for personal data, the rest fine — plus a test upload
     the assistant says isn't worth publishing. Their assessments are computed on first use (core/lifecycle.js assessDoc). */
  D.docs.filter(d => /^ute-scan-00(0\d|1\d|2[0-5])$/.test(d.id)).forEach((d, i) => Object.assign(d, { status: 'analyzed', processedAt: P(0, 20) + i * 6e4, passages: 0 }));
  // Scanned twice: the second copy is a duplicate of the first.
  D.docs.find(d => d.id === 'ute-scan-0011').name = D.docs.find(d => d.id === 'ute-scan-0001').name;
  D.docs.push(Object.assign(mkDoc('kb-ute-pdt', 'ute-scan-test', 'zztest — tải thử lần 2.docx', { status: 'analyzed', addedBy: 'Trần Thị Mai Phương', size: 9e3, pages: 1, updated: P(0, 21), passages: 0 }), { stage: 'unpublished', folder: 'f-ute-pdt-sohoa', processedAt: P(0, 20) }));
  // Published, but flagged when it was processed: held (not indexed) until a reviewer confirms it.
  D.docs.push(Object.assign(mkDoc('kb-ute-cntt', 'ute-held-1', 'Danh sách liên hệ giảng viên Khoa CNTT — HK2.xlsx', { status: 'held', source: 'src-ute-cntt', size: 48e3, pages: 1, updated: P(1, 3), passages: 0 }), { folder: 'f-ute-cntt-ht', processedAt: P(1, 3) }));
  // Flagged, then confirmed by a reviewer with a note: published and indexed.
  Object.assign(D.docs.find(d => d.id === 'ute-scan-0006'), { stage: 'published', status: 'ready', processedAt: P(0, 19),
    assessment: { verdict: 'review', value: 'medium', flags: ['personal_data'], reasons: ['Names people with their personal details'], duplicates: [], revision: 1,
      ack: { by: 'u-ute-phuong', at: P(0, 18), note: 'Quyết định công nhận tốt nghiệp được công khai theo quy chế; danh sách chỉ có họ tên và mã số sinh viên.' } } });

  /* ═══════════════ Sources ═══════════════ */
  D.accounts = [{ id: 'acc-ute-gd', app: 'gdrive', label: 'drive@ute.edu.vn', user: 'drive@ute.edu.vn', status: 'connected', connected: P(140), checked: ago(9 * MIN) }];
  const sched = (freq, time = '02:00') => ({ freq, time, day: 'Mon', tz: 'Asia/Ho_Chi_Minh', on: true });
  D.sources = [
    { id: 'src-ute-pdt', name: 'Drive Phòng Đào tạo — Văn bản đã ban hành', app: 'gdrive', account: 'acc-ute-gd', kb: 'kb-ute-pdt', status: 'healthy', scope: ['Shared drives / Phòng Đào tạo / Đã ban hành'], schedule: sched('daily'), last: { at: P(0, 5), result: 'completed', added: 1, updated: 2, removed: 0, failed: 0 }, next: T(0, 19), created: P(140), owner: 'Trần Thị Mai Phương', publish: 'auto' },
    { id: 'src-ute-cntt', name: 'Drive Khoa CNTT — Học liệu', app: 'gdrive', account: 'acc-ute-gd', kb: 'kb-ute-cntt', status: 'healthy', scope: ['Shared drives / Khoa CNTT / Học liệu'], schedule: sched('weekly', '06:00'), last: { at: P(1, 3), result: 'completed', added: 2, updated: 3, removed: 0, failed: 0 }, next: T(4, 6), created: P(120), owner: 'Lê Văn Hùng', publish: 'review' },
  ];
  D.runs = [
    { id: 'run-ute-33', source: 'src-ute-pdt', kb: 'kb-ute-pdt', trigger: 'Scheduled', status: 'completed', started: P(0, 5), dur: 41e3, counts: { total: 3, ok: 3, failed: 0, skipped: 0 }, by: 'Schedule' },
    { id: 'run-ute-32', source: 'src-ute-cntt', kb: 'kb-ute-cntt', trigger: 'Scheduled', status: 'completed', started: P(1, 3), dur: 186e3, counts: { total: 5, ok: 5, failed: 0, skipped: 0 }, by: 'Schedule' },
    { id: 'run-ute-31', source: 'src-ute-pdt', kb: 'kb-ute-pdt', trigger: 'Manual', status: 'completed', started: P(2, 1), dur: 22e3, counts: { total: 1, ok: 1, failed: 0, skipped: 0 }, by: 'Trần Thị Mai Phương' },
  ];

  /* Access requests (to collections) */
  D.requests = [
    { id: 'req-ute-1', user: 'u-ute-son', kb: 'kb-ute-cntt', role: 'editor', note: 'Tôi dạy liên khoa học phần Thị giác máy tính cho sinh viên CNTT, cần đăng bài giảng vào Chuyên ngành Khoa học Dữ liệu.', at: P(0, 4), status: 'pending' },
    { id: 'req-ute-2', user: 'u-ute-tuan', kb: 'kb-ute-nhansu', role: 'viewer', note: 'Cần xem hợp đồng thỉnh giảng của Bộ môn Điện tử – Viễn thông để lập kế hoạch HK2.', at: P(1, 2), status: 'pending' },
  ];

  /* ═══════════════ Activity ═══════════════ */
  D.audit = [
    [1 * HOUR, 'system', 'Sync finished', 'Sources', 'Drive Phòng Đào tạo — Văn bản đã ban hành', 'success'],
    [3 * HOUR, 'u-ute-quan', 'Approved a request', 'Requests', 'Cấp bảng điểm — Trần Thảo Vy', 'success'],
    [5 * HOUR, 'u-ute-hung', 'Published quiz', 'Work', 'Kiểm tra Chương 5 — Chuẩn hóa lược đồ → Cơ sở dữ liệu', 'success'],
    [26 * HOUR, 'u-ute-phuong', 'Verified a document', 'Knowledge', 'Quy chế đào tạo trình độ đại học 2024.pdf', 'success'],
    [2 * DAY, 'u-ute-ngoc', 'Published a document', 'Knowledge', 'Danh sách học bổng doanh nghiệp HK1 2026–2027.xlsx', 'success'],
    [4 * DAY, 'u-ute-phuong', 'Created space', 'Spaces', 'Nhóm nghiên cứu Hệ thống Thông minh', 'success'],
    [6 * DAY, 'u-ute-phuong', 'Suspended member', 'People', 'Võ Thanh Tâm', 'success'],
    [9 * DAY, 'u-ute-phuong', 'Updated assistant instructions', 'Settings', 'Assistant', 'success'],
  ].map(([t, actor, action, type, target, outcome], i) => ({ id: 'ev-ute-' + (300 - i), at: ago(t), actor, action, type, target, outcome, ip: '10.20.' + (3 + i) + '.' + (11 + i * 4), device: i % 3 ? 'Chrome on Windows' : 'Safari on iPhone' }));
  D.signins = [
    [4 * MIN, 'u-ute-phuong', 'Microsoft', 'active', 'Chrome on Windows'], [6 * MIN, 'u-ute-anh', 'Google', 'active', 'Safari on iPhone'],
    [20 * MIN, 'u-ute-hung', 'Microsoft', 'active', 'Chrome on macOS'], [30 * MIN, 'u-ute-quan', 'Microsoft', 'active', 'Edge on Windows'],
    [26 * DAY, 'u-ute-tam', 'Password', 'blocked', 'Chrome on Android'],
  ].map(([t, user, method, st, device], i) => ({ id: 'si-ute-' + i, at: ago(t), user, method, status: st, device }));
  D.usage = { questions: Array.from({ length: 30 }, (_, i) => Math.round(1300 + 420 * Math.sin(i / 2.6) + i * 22 + (i % 7 > 4 ? -700 : 0))), active: 6120, activePrev: 5480, questions7: 11480, questions7Prev: 9930 };
  D.gaps = [
    { id: 'gute1', q: 'Học kỳ hè được đăng ký tối đa bao nhiêu tín chỉ?', n: 64, kb: 'kb-ute-pdt', why: 'Quy định đăng ký học phần chưa có phần học kỳ hè' },
    { id: 'gute2', q: 'Sinh viên chuyển trường có được miễn chuẩn đầu ra ngoại ngữ không?', n: 41, kb: 'kb-ute-pdt', why: 'Quy định chuẩn đầu ra ngoại ngữ đã quá hạn rà soát và không nhắc đến sinh viên chuyển trường' },
    { id: 'gute3', q: 'Bài tập lớn 1 có được dùng scikit-learn không?', n: 19, kb: 'kb-ute-cntt', why: 'Đề bài không nói rõ' },
    { id: 'gute4', q: 'Đăng ký phòng lab A5 sau 18 giờ thế nào?', n: 12, kb: null, why: 'Chưa có tài liệu nào' },
  ];
  D.artifacts = {};

  /* ═══════════════ Assistant ═══════════════ */
  D.assistant = {
    instructions: 'Bạn là trợ lý của Trường Đại học UTE. Trả lời dựa trên quy chế, quy định, học liệu và biểu mẫu mà người hỏi được xem, và trích dẫn nguồn cho mọi thông tin. Với hạn chót, học phí và điều kiện, trích đúng quy định. Việc cần khoa hoặc phòng ban quyết định thì nói rõ ai xử lý và đề nghị gửi yêu cầu. Trả lời bằng ngôn ngữ người hỏi dùng.',
    style: 'balanced', citations: true, caps: { search: true, analyze: true, files: true },
    welcome: 'Hôm nay bạn cần tìm gì cho việc học, giảng dạy hay thủ tục?',
    starters: [
      { title: 'Tra quy chế', prompt: 'Hạn rút học phần học kỳ này là khi nào, có được hoàn học phí không?' },
      { title: 'Tìm mẫu đơn', prompt: 'Mẫu đơn phúc khảo bài thi ở đâu, nộp trong bao lâu?' },
      { title: 'Học bổng', prompt: 'Điều kiện xét học bổng khuyến khích học tập là gì?' },
    ],
    /* Starters for one role (keyed by its id); everyone else sees `starters`. */
    audienceStarters: {
      'r-member': [
        { title: 'Tra quy chế', prompt: 'Hạn rút học phần học kỳ này là khi nào, có được hoàn học phí không?' },
        { title: 'Ôn tập', prompt: 'Giải thích sự khác nhau giữa 3NF và BCNF kèm ví dụ trong Chương 5.' },
        { title: 'Tìm mẫu đơn', prompt: 'Mẫu đơn phúc khảo bài thi ở đâu, nộp trong bao lâu?' },
      ],
      // First-year students: their group's own starters (a group's list wins over its role's).
      'g-ute-k25': [
        { title: 'Năm học mới', prompt: 'Năm học 2026–2027 bắt đầu khi nào và tuần đầu tân sinh viên cần làm gì?' },
        { title: 'Học phí', prompt: 'Học phí năm nhất là bao nhiêu và nộp trực tuyến thế nào?' },
        { title: 'Ký túc xá', prompt: 'Muốn ở ký túc xá thì đăng ký thế nào, cần giấy tờ gì?' },
      ],
      'r-gv': [
        { title: 'Chuẩn bị bài', prompt: 'Tóm tắt điều kiện của 2NF, 3NF và BCNF để ôn tập đầu giờ.' },
        { title: 'Câu hỏi của lớp', prompt: 'Tuần này sinh viên hỏi gì nhiều nhất về Lab 3?' },
        { title: 'Quy định', prompt: 'Sau khi thi bao nhiêu ngày giảng viên phải nộp điểm?' },
      ],
      'r-admin': [
        { title: 'Trả lời thống nhất', prompt: 'Sinh viên được phúc khảo trong bao lâu và lệ phí bao nhiêu?' },
        { title: 'Tìm khoảng trống', prompt: 'Tuần này sinh viên hỏi gì về học kỳ hè mà chưa có câu trả lời?' },
        { title: 'Soạn thông báo', prompt: 'Soạn thông báo nhắc hạn rút học phần học kỳ 1.' },
      ],
    },
  };

  /* ═══════════════ Spaces ═══════════════ */
  D.spaces = [
    {
      id: 'sp-ute-csdl', type: 'course', name: 'Cơ sở dữ liệu', code: 'IT3090', term: 'Học kỳ 1 · 2026–2027', color: '#0E7C66',
      desc: 'Mô hình quan hệ, SQL, chuẩn hóa và giao tác.', schedule: 'Thứ Hai 09:30–12:00 · A4-105', memberCount: 96, visibility: 'members', kbs: [],
      members: [{ user: 'u-ute-hung', role: 'lecturer' }, { user: 'u-ute-anh', role: 'student' }, { user: 'u-ute-vy', role: 'student' }, { user: 'u-ute-huy', role: 'student' }, { user: 'u-ute-khoa', role: 'student' }],
      announcements: [
        { id: 'an-ute-csdl-1', by: 'u-ute-hung', at: P(0, 5), title: 'Bài kiểm tra Chương 5 đã mở', text: 'Bài kiểm tra gồm 5 câu về chuẩn hóa lược đồ, đóng tối thứ Năm. Mỗi bạn làm một lần.', pinned: true },
        { id: 'an-ute-csdl-2', by: 'u-ute-hung', at: P(3), title: 'Lab 3 được dùng CTE', text: 'Các em được dùng mệnh đề WITH (CTE) trong Lab 3. Hạn nộp vẫn là tối mai.' },
      ],
      joinRequests: [], created: P(70),
    },
    {
      id: 'sp-ute-ml', type: 'course', name: 'Học máy', code: 'IT4071', term: 'Học kỳ 1 · 2026–2027', color: '#2F6FB5',
      desc: 'Học máy có giám sát, đánh giá mô hình và mạng nơ-ron.', schedule: 'Thứ Ba 07:00–09:30 · Thứ Năm 13:00–15:30 · A5-302', memberCount: 118, visibility: 'members', kbs: [],
      members: [{ user: 'u-ute-thao', role: 'lecturer' }, { user: 'u-ute-anh', role: 'student' }, { user: 'u-ute-vy', role: 'student' }, { user: 'u-ute-khoa', role: 'student' }],
      announcements: [{ id: 'an-ute-ml-1', by: 'u-ute-thao', at: P(1), title: 'Bài tập lớn 1 nộp theo nhóm', text: 'Mỗi nhóm 3 bạn nộp một báo cáo và mã nguồn trên hệ thống trước 23:59 thứ Bảy.', pinned: true }],
      joinRequests: [], created: P(68),
    },
    {
      id: 'sp-ute-nckh', type: 'research', name: 'Nhóm nghiên cứu Hệ thống Thông minh', code: 'ISLab', term: '', color: '#4E6B2E',
      desc: 'Học máy ứng dụng cho nông nghiệp và giáo dục.', schedule: 'Họp nhóm thứ Năm 16:00 · B2-410', memberCount: 9, visibility: 'discoverable', kbs: [],
      members: [{ user: 'u-ute-hung', role: 'pi' }, { user: 'u-ute-thao', role: 'researcher' }, { user: 'u-ute-khoa', role: 'member' }],
      announcements: [{ id: 'an-ute-nc-1', by: 'u-ute-hung', at: P(2), title: 'Cập nhật tiến độ khóa luận', text: 'Mỗi bạn chuẩn bị 3 slide về kết quả mới nhất cho buổi họp thứ Năm.' }],
      joinRequests: [], created: P(4),
    },
    {
      id: 'sp-ute-pdt', type: 'office', name: 'Phòng Đào tạo', code: 'PĐT', term: '', color: '#1F5FAD',
      desc: 'Đăng ký học phần, thi, bảng điểm và học vụ.', schedule: 'Thứ Hai – Thứ Sáu 07:30–16:30 · A1-102', memberCount: 8, visibility: 'open', kbs: ['kb-ute-pdt'],
      members: [{ user: 'u-ute-phuong', role: 'head' }, { user: 'u-ute-quan', role: 'staff' }],
      announcements: [{ id: 'an-ute-pdt-1', by: 'u-ute-phuong', at: P(1), title: 'Hạn rút học phần HK1', text: 'Sinh viên rút học phần trước cuối tuần thứ 10. Gửi yêu cầu tại Yêu cầu → Rút học phần.', pinned: true }],
      joinRequests: [], created: P(150),
    },
    {
      id: 'sp-ute-ctsv', type: 'office', name: 'Phòng Công tác Sinh viên', code: 'CTSV', term: '', color: '#B4467A',
      desc: 'Học bổng, giấy xác nhận, miễn giảm học phí và ký túc xá.', schedule: 'Thứ Hai – Thứ Sáu 07:30–16:30 · A1-108', memberCount: 5, visibility: 'open', kbs: ['kb-ute-ctsv'],
      members: [{ user: 'u-ute-ngoc', role: 'head' }],
      announcements: [{ id: 'an-ute-ctsv-1', by: 'u-ute-ngoc', at: P(2), title: 'Mở nhận hồ sơ học bổng doanh nghiệp', text: 'Danh sách học bổng doanh nghiệp HK1 đã có trong mục Học bổng. Hạn nộp hồ sơ trong hai tuần.' }],
      joinRequests: [], created: P(150),
    },
  ];

  /* ═══════════════ Events (what's due / coming up) — audience: all | members | staff ═══════════════ */
  D.events = [
    { id: 'evt-ute-1', space: 'sp-ute-csdl', kind: 'deadline', title: 'Nộp Lab 3 — Truy vấn SQL nâng cao', at: T(1, -3), audience: 'members', doc: 'ute-csdl-lab3' },
    { id: 'evt-ute-2', space: 'sp-ute-ml', kind: 'deadline', title: 'Nộp Bài tập lớn 1 — Dự đoán giá nhà', at: T(3, 5), audience: 'members', doc: 'ute-ml-a1' },
    { id: 'evt-ute-3', space: 'sp-ute-csdl', kind: 'quiz', title: 'Bài kiểm tra Chương 5 đóng', at: T(4, 14), audience: 'members', work: 'w-ute-quiz-c5' },
    { id: 'evt-ute-4', space: 'sp-ute-pdt', kind: 'deadline', title: 'Hạn rút học phần HK1', at: EOD(9), audience: 'all', requestType: 'rt-ute-rut' },
    { id: 'evt-ute-5', space: 'sp-ute-ctsv', kind: 'deadline', title: 'Hạn nộp hồ sơ học bổng doanh nghiệp', at: EOD(14), audience: 'all', doc: 'ute-ctsv-hbdn' },
    { id: 'evt-ute-6', space: 'sp-ute-csdl', kind: 'exam', title: 'Thi giữa kỳ Cơ sở dữ liệu · A4-105', at: T(11, -6), audience: 'members' },
    { id: 'evt-ute-7', space: 'sp-ute-nckh', kind: 'meeting', title: 'Họp nhóm — cập nhật tiến độ khóa luận', at: T(2, 3), audience: 'members' },
    { id: 'evt-ute-8', space: 'sp-ute-pdt', kind: 'deadline', title: 'Công bố kết quả phúc khảo giữa kỳ', at: T(5, 3), audience: 'staff' },
  ];

  /* ═══════════════ Work (made with AI workflows) ═══════════════ */
  const cite = (item, pageNumber, quote) => ({ item, highlights: [{ pageNumber }], quote });
  const C5 = 'ute-csdl-c5';
  D.works = [
    {
      id: 'w-ute-quiz-c5', kind: 'quiz', workflow: 'quiz', title: 'Kiểm tra Chương 5 — Chuẩn hóa lược đồ', space: 'sp-ute-csdl', owner: 'u-ute-hung', status: 'published', visibility: 'space',
      created: P(2, 6), updated: P(0, 5), published: P(0, 5), due: T(4, 14), sources: [C5, 'ute-csdl-c3'],
      data: {
        attemptsAllowed: 1,
        questions: [
          { id: 'q1', q: 'Dạng chuẩn 1NF yêu cầu điều gì?', options: ['Mọi thuộc tính chỉ chứa giá trị nguyên tố', 'Không có phụ thuộc bắc cầu', 'Mọi định thức là siêu khóa', 'Không có phụ thuộc đa trị'], answer: 0, difficulty: 'easy', explain: '1NF chỉ đòi hỏi giá trị nguyên tố; các dạng chuẩn cao hơn mới xét phụ thuộc hàm.', cite: cite(C5, 3, Q.nf1) },
          { id: 'q2', q: 'Khóa chính là (MaSV, MaHP) và TenSV chỉ phụ thuộc vào MaSV. Lược đồ vi phạm dạng chuẩn nào?', options: ['1NF', '2NF', 'Chỉ BCNF', 'Không vi phạm'], answer: 1, difficulty: 'medium', explain: 'TenSV phụ thuộc vào một phần của khóa chính nên không phụ thuộc đầy đủ — vi phạm 2NF.', cite: cite(C5, 6, Q.nf2) },
          { id: 'q3', q: 'Khi nào một lược đồ ở 3NF nhưng chưa ở BCNF?', options: ['Khi có thuộc tính đa trị', 'Khi có phụ thuộc hàm X → Y với X không phải siêu khóa và Y là thuộc tính khóa', 'Khi khóa chính chỉ có một thuộc tính', 'Không bao giờ xảy ra'], answer: 1, difficulty: 'hard', explain: 'BCNF đòi hỏi mọi định thức là siêu khóa; 3NF vẫn cho phép X → Y khi Y là thuộc tính khóa.', cite: cite(C5, 14, Q.bcnf) },
          { id: 'q4', q: 'Phép tách về BCNF luôn đảm bảo điều gì?', options: ['Bảo toàn phụ thuộc hàm', 'Kết nối không mất mát', 'Giảm số bảng', 'Tăng tốc truy vấn'], answer: 1, difficulty: 'medium', explain: 'Tách về BCNF luôn không mất mát thông tin nhưng có thể làm mất phụ thuộc hàm.', cite: cite(C5, 18, Q.tach) },
          { id: 'q5', q: 'Dạng chuẩn 3NF không cho phép điều gì?', options: ['Thuộc tính không khóa phụ thuộc bắc cầu vào khóa chính', 'Khóa chính gồm nhiều thuộc tính', 'Giá trị NULL', 'Khóa ngoại'], answer: 0, difficulty: 'easy', explain: '3NF loại bỏ phụ thuộc bắc cầu của thuộc tính không khóa vào khóa chính.', cite: cite(C5, 9, Q.nf3) },
        ],
        stats: { attempts: 41, avg: 3.6, byQuestion: [0.93, 0.71, 0.48, 0.66, 0.85] },
        attempts: [],
      },
    },
    {
      id: 'w-ute-guide-ml', kind: 'guide', workflow: 'study-guide', title: 'Hồi quy tuyến tính — đề cương ôn tập', space: 'sp-ute-ml', owner: 'u-ute-anh', status: 'ready', visibility: 'private',
      created: P(9), updated: P(9), sources: ['ute-ml-w02', 'ute-ml-lab2'],
      data: {
        depth: 'full', check: true,
        sections: [
          { id: 's1', key: 'summary', title: 'In one paragraph', html: '<p>Hồi quy tuyến tính dự đoán một giá trị số bằng tổng có trọng số của các đặc trưng, <b>ŷ = wᵀx</b>. Trọng số được chọn để cực tiểu sai số bình phương trung bình, bằng phương trình chuẩn hoặc từng bước với gradient descent [1].</p>', cites: [cite('ute-ml-w02', 6, Q.gd)] },
          { id: 's2', key: 'terms', title: 'Key terms', html: '<ul><li><b>Tốc độ học α</b> — bước cập nhật của gradient descent; quá lớn thì phân kỳ, quá nhỏ thì hội tụ chậm [1].</li><li><b>Chuẩn hóa đặc trưng</b> — đưa đặc trưng về trung bình 0, độ lệch chuẩn 1 để hội tụ nhanh hơn [2].</li></ul>', cites: [cite('ute-ml-w02', 18, Q.alpha), cite('ute-ml-lab2', 3, Q.scale)] },
          { id: 's3', key: 'check', title: 'Check yourself', html: '<ol><li>Vì sao dữ liệu chưa chuẩn hóa làm gradient descent chậm?</li><li>Khi nào nên dùng gradient descent thay cho phương trình chuẩn?</li><li>Đường cong mất mát trông thế nào khi α quá lớn?</li></ol>', cites: [] },
        ],
      },
    },
    {
      id: 'w-ute-draft-rut', kind: 'draft', workflow: 'draft', title: 'Thông báo hạn rút học phần HK1 2026–2027', space: 'sp-ute-pdt', owner: 'u-ute-phuong', status: 'draft', visibility: 'space',
      created: P(1, 4), updated: P(0, 20), sources: ['ute-pdt-quyche', 'ute-pdt-hocphi'],
      data: {
        type: 'announcement',
        html: '<h2>Thông báo về hạn rút học phần học kỳ 1 năm học 2026–2027</h2><p>Phòng Đào tạo thông báo: sinh viên được rút học phần đã đăng ký chậm nhất vào <b>cuối tuần thứ 10</b> của học kỳ. Học phần đã rút được ghi W trên bảng điểm và không tính vào điểm trung bình [1].</p><p>Sau khi rút, khối lượng đăng ký phải còn ít nhất <b>14 tín chỉ</b>; trường hợp thấp hơn cần Khoa chấp thuận [2]. Học phí của học phần đã rút <b>không được hoàn trả</b>, trừ khi lớp học phần bị Nhà trường hủy [3].</p><p>Sinh viên gửi yêu cầu tại mục Yêu cầu → Rút học phần.</p>',
        cites: [cite('ute-pdt-quyche', 18, Q.rut), cite('ute-pdt-quyche', 17, Q.tinchi), cite('ute-pdt-hocphi', 5, Q.hoanphi)],
      },
    },
  ];

  /* ═══════════════ Requests: what students and staff can ask offices and teaching teams ═══════════════
     checks: rules the assistant verifies before submitting (with the regulation it relies on). */
  const COURSES = ['IT3090 — Cơ sở dữ liệu', 'IT4071 — Học máy', 'IT3120 — Công nghệ phần mềm', 'IT3150 — Mạng máy tính', 'MA2010 — Xác suất thống kê', 'EN2030 — Tiếng Anh 3'];
  D.requestTypes = [
    {
      id: 'rt-ute-rut', space: 'sp-ute-pdt', name: 'Rút học phần', icon: 'arrow-left', sla: 3, fee: 'Không hoàn học phí',
      desc: 'Rút một học phần đã đăng ký trước cuối tuần thứ 10. Học phần ghi W và không tính vào điểm trung bình.',
      fields: [{ id: 'course', label: 'Học phần', type: 'select', options: COURSES, required: true }, { id: 'reason', label: 'Lý do', type: 'textarea', required: true, placeholder: 'Một câu là đủ.' }],
      checks: [
        { id: 'deadline', rule: 'before', at: EOD(9), label: 'Trước hạn rút học phần (cuối tuần thứ 10)', cite: cite('ute-pdt-quyche', 18, Q.rut) },
        { id: 'load', rule: 'info', label: 'Còn ít nhất 14 tín chỉ sau khi rút', cite: cite('ute-pdt-quyche', 17, Q.tinchi) },
        { id: 'refund', rule: 'info', label: 'Học phí học phần đã rút không được hoàn trả', cite: cite('ute-pdt-hocphi', 5, Q.hoanphi) },
      ],
    },
    {
      id: 'rt-ute-phuckhao', space: 'sp-ute-pdt', name: 'Phúc khảo bài thi', icon: 'retry', sla: 5, fee: '30.000 đồng/học phần, hoàn lại nếu điểm thay đổi',
      desc: 'Đề nghị chấm lại bài thi giữa kỳ hoặc cuối kỳ trong vòng 7 ngày kể từ ngày công bố điểm.',
      fields: [{ id: 'course', label: 'Học phần', type: 'select', options: COURSES, required: true }, { id: 'exam', label: 'Bài thi', type: 'select', options: ['Giữa kỳ', 'Cuối kỳ'], required: true }, { id: 'reason', label: 'Cần xem lại phần nào?', type: 'textarea', required: true }],
      checks: [
        { id: 'window', rule: 'info', label: 'Trong vòng 7 ngày kể từ ngày công bố điểm', cite: cite('ute-pdt-phuckhao', 1, Q.phuckhao) },
        { id: 'fee', rule: 'info', label: 'Lệ phí 30.000 đồng, hoàn lại nếu điểm thay đổi', cite: cite('ute-pdt-phuckhao', 2, Q.phuckhaoPhi) },
      ],
    },
    {
      id: 'rt-ute-nghi', space: 'sp-ute-pdt', name: 'Nghỉ học tạm thời', icon: 'pause', sla: 5, fee: null,
      desc: 'Tạm dừng việc học một hoặc hai học kỳ và được giữ kết quả học tập.',
      fields: [{ id: 'semesters', label: 'Thời gian', type: 'select', options: ['1 học kỳ', '2 học kỳ'], required: true }, { id: 'reason', label: 'Lý do', type: 'textarea', required: true }],
      checks: [{ id: 'max', rule: 'info', label: 'Đã học ít nhất một học kỳ; tối đa hai học kỳ trong toàn khóa', cite: cite('ute-pdt-quyche', 21, Q.nghi) }],
    },
    {
      id: 'rt-ute-bangdiem', space: 'sp-ute-pdt', name: 'Cấp bảng điểm', icon: 'file-text', sla: 2, fee: '20.000 đồng/bản',
      desc: 'Bảng điểm chính thức có chữ ký và dấu, bằng tiếng Việt hoặc tiếng Anh.',
      fields: [{ id: 'copies', label: 'Số bản', type: 'number', required: true, min: 1, max: 10 }, { id: 'language', label: 'Ngôn ngữ', type: 'select', options: ['Tiếng Việt', 'Tiếng Anh', 'Cả hai'], required: true }],
      checks: [{ id: 'fee', rule: 'info', label: '20.000 đồng/bản, nhận sau 2 ngày làm việc', cite: cite('ute-pdt-intro', 3, Q.bangdiem) }],
    },
    {
      id: 'rt-ute-xacnhan', space: 'sp-ute-ctsv', name: 'Giấy xác nhận sinh viên', icon: 'mail', sla: 1, fee: null,
      desc: 'Giấy xác nhận đang là sinh viên để hoãn nghĩa vụ quân sự, vay vốn, xin visa hoặc học bổng.',
      fields: [{ id: 'purpose', label: 'Mục đích', type: 'select', options: ['Hoãn nghĩa vụ quân sự', 'Vay vốn ngân hàng', 'Xin visa', 'Học bổng', 'Khác'], required: true }, { id: 'copies', label: 'Số bản', type: 'number', required: true, min: 1, max: 5 }],
      checks: [{ id: 'free', rule: 'info', label: 'Miễn phí, nhận vào ngày làm việc tiếp theo', cite: cite('ute-ctsv-intro', 2, Q.xacnhan) }],
    },
    {
      id: 'rt-ute-miengiam', space: 'sp-ute-ctsv', name: 'Miễn, giảm học phí', icon: 'sparkles', sla: 10, fee: null,
      desc: 'Đề nghị miễn hoặc giảm học phí cho sinh viên thuộc đối tượng chính sách.',
      fields: [{ id: 'doituong', label: 'Đối tượng', type: 'select', options: ['Hộ nghèo', 'Hộ cận nghèo', 'Con của người có công', 'Khác'], required: true }, { id: 'note', label: 'Giấy tờ kèm theo', type: 'textarea', required: true }],
      checks: [{ id: 'who', rule: 'info', label: 'Miễn hoặc giảm 50–100% theo đối tượng', cite: cite('ute-ctsv-miengiam', 2, Q.miengiam) }],
    },
    { id: 'rt-q-ute-csdl', space: 'sp-ute-csdl', name: 'Question for the teaching team', icon: 'message', sla: 2, fee: null, question: true, desc: 'When the assistant can’t answer from the course materials, ask the lecturer.', fields: [{ id: 'question', label: 'Question', type: 'textarea', required: true }], checks: [] },
    { id: 'rt-q-ute-ml', space: 'sp-ute-ml', name: 'Question for the teaching team', icon: 'message', sla: 2, fee: null, question: true, desc: 'When the assistant can’t answer from the course materials, ask the lecturer.', fields: [{ id: 'question', label: 'Question', type: 'textarea', required: true }], checks: [] },
  ];

  /* Request lifecycle: submitted → in_review → (needs_info ↔ in_review) → approved | declined → completed; or withdrawn. */
  const msg = (by, at, text, kind = 'message') => ({ id: uid('m'), by, at, text, kind });
  const typeOf = id => D.requestTypes.find(t => t.id === id);
  const sr = (id, type, requester, status, created, fields, thread, o = {}) => ({ id, type, space: typeOf(type).space, requester, status, created, updated: thread.length ? thread[thread.length - 1].at : created, fields, thread, assignee: o.assignee || null, due: created + typeOf(type).sla * DAY, ...o });
  D.svcRequests = [
    sr('SR-5101', 'rt-ute-phuckhao', 'u-ute-anh', 'in_review', P(2, 3), { course: 'IT3090 — Cơ sở dữ liệu', exam: 'Giữa kỳ', reason: 'Câu 4 (chuẩn hóa) bị chấm 0/2 nhưng bài làm đã đưa lược đồ về 3NF — đề nghị xem lại phần phân tích phụ thuộc hàm.' },
      [msg('u-ute-anh', P(2, 3), 'Submitted.', 'status'), msg('u-ute-quan', P(1, 6), 'Đã nhận. Bài thi đã được chuyển về Khoa CNTT để chấm lại.', 'status')], { assignee: 'u-ute-quan', fee: '30.000 đồng · đã nộp' }),
    sr('SR-5096', 'rt-ute-xacnhan', 'u-ute-anh', 'completed', P(6), { purpose: 'Vay vốn ngân hàng', copies: 2 },
      [msg('u-ute-anh', P(6), 'Submitted.', 'status'), msg('u-ute-ngoc', P(5, 2), 'Hai giấy xác nhận đã sẵn sàng tại phòng A1-108.', 'status')], { assignee: 'u-ute-ngoc' }),
    sr('SR-5104', 'rt-ute-rut', 'u-ute-huy', 'submitted', P(0, 3), { course: 'MA2010 — Xác suất thống kê', reason: 'Trùng lịch thực tập tại doanh nghiệp từ tuần sau.' }, [msg('u-ute-huy', P(0, 3), 'Submitted.', 'status')]),
    sr('SR-5103', 'rt-ute-bangdiem', 'u-ute-vy', 'approved', P(0, 9), { copies: 3, language: 'Tiếng Anh' },
      [msg('u-ute-vy', P(0, 9), 'Submitted.', 'status'), msg('u-ute-quan', P(0, 3), 'Đã duyệt. Bạn nhận bảng điểm tại A1-102 vào thứ Tư.', 'status')], { assignee: 'u-ute-quan' }),
    sr('SR-5099', 'rt-ute-nghi', 'u-ute-tam', 'needs_info', P(2), { semesters: '1 học kỳ', reason: 'Lý do sức khỏe của gia đình.' },
      [msg('u-ute-tam', P(2), 'Submitted.', 'status'), msg('u-ute-phuong', P(1, 4), 'Bạn bổ sung giấy xác nhận của bệnh viện hoặc của địa phương để Phòng Đào tạo xử lý nhé.', 'needs_info')], { assignee: 'u-ute-phuong' }),
    sr('SR-5106', 'rt-ute-miengiam', 'u-ute-linh', 'submitted', P(0, 1), { doituong: 'Hộ cận nghèo', note: 'Gia đình em thuộc hộ cận nghèo năm 2026, có giấy xác nhận của UBND xã.' }, [msg('u-ute-linh', P(0, 1), 'Submitted.', 'status')]),
    sr('SR-5105', 'rt-q-ute-csdl', 'u-ute-khoa', 'submitted', P(0, 5), { question: 'Bài kiểm tra Chương 5 có tính vào điểm quá trình không ạ?' },
      [msg('u-ute-khoa', P(0, 5), 'Submitted.', 'status')], { aiTried: 'Đề cương nêu điểm quá trình gồm các bài kiểm tra trên lớp nhưng không nói rõ bài kiểm tra trực tuyến.' }),
    sr('SR-5092', 'rt-q-ute-csdl', 'u-ute-anh', 'completed', P(8), { question: 'Lab 3 có được dùng CTE (mệnh đề WITH) không ạ?' },
      [msg('u-ute-anh', P(8), 'Submitted.', 'status'), msg('u-ute-hung', P(7, 20), 'Được, các em dùng CTE thoải mái. Thầy đã thêm vào thông báo của lớp.', 'answer')], { assignee: 'u-ute-hung' }),
  ];

  /* ═══════════════ Conversations ═══════════════ */
  const search = (label, detail) => [{ kind: 'search', label, detail }];
  D.convs = [
    { id: 'ute-c1', owner: 'u-ute-anh', title: 'Hạn rút học phần và học phí', at: P(0, 1), scope: [], messages: [
      { id: 'ute-m1', role: 'user', text: 'Hạn rút học phần học kỳ này là khi nào, có được hoàn học phí không?' },
      { id: 'ute-m2', role: 'assistant', activity: search('Searched Phòng Đào tạo', '2 searches · 3 relevant passages'),
        text: 'Bạn được rút học phần đến **cuối tuần thứ 10** của học kỳ. Học phần đã rút được ghi **W** trên bảng điểm và không tính vào điểm trung bình [1].\n\nSau khi rút, bạn phải còn **ít nhất 14 tín chỉ**; thấp hơn thì cần Khoa chấp thuận [2].\n\nHọc phí của học phần đã rút **không được hoàn trả**, trừ khi lớp học phần bị Nhà trường hủy [3].\n\nMình có thể tạo yêu cầu rút học phần giúp bạn.',
        citations: [
          { n: 1, item: 'ute-pdt-quyche', highlights: [{ pageNumber: 18 }], quote: Q.rut },
          { n: 2, item: 'ute-pdt-quyche', highlights: [{ pageNumber: 17 }], quote: Q.tinchi },
          { n: 3, item: 'ute-pdt-hocphi', highlights: [{ pageNumber: 5 }], quote: Q.hoanphi },
        ],
        next: [{ label: 'Tạo yêu cầu rút học phần', act: 'rq-new', data: { type: 'rt-ute-rut' } }] },
    ] },
    { id: 'ute-c2', owner: 'u-ute-anh', title: 'Khác nhau giữa 3NF và BCNF', at: P(1, 2), scope: [], space: 'sp-ute-csdl', messages: [
      { id: 'ute-m3', role: 'user', text: 'Giải thích sự khác nhau giữa 3NF và BCNF kèm ví dụ trong Chương 5.' },
      { id: 'ute-m4', role: 'assistant', activity: search('Searched Khoa Công nghệ Thông tin', '1 search · 3 relevant passages'),
        text: '- **3NF**: không thuộc tính không khóa nào phụ thuộc bắc cầu vào khóa chính [1].\n- **BCNF** chặt hơn: với mọi phụ thuộc hàm X → Y không tầm thường, **X phải là siêu khóa** [2].\n\nVì vậy một lược đồ có thể ở 3NF mà chưa ở BCNF khi có X → Y với X không phải siêu khóa nhưng Y là thuộc tính khóa.\n\nLưu ý: tách về BCNF luôn **không mất mát thông tin** nhưng có thể **không bảo toàn phụ thuộc hàm** [3].',
        citations: [
          { n: 1, item: C5, highlights: [{ pageNumber: 9 }], quote: Q.nf3 },
          { n: 2, item: C5, highlights: [{ pageNumber: 14 }], quote: Q.bcnf },
          { n: 3, item: C5, highlights: [{ pageNumber: 18 }], quote: Q.tach },
        ],
        next: [{ label: 'Tạo bộ câu hỏi luyện tập', act: 'work-start', data: { workflow: 'practice-quiz', space: 'sp-ute-csdl', docs: C5 } }] },
    ] },
    { id: 'ute-c3', owner: 'u-ute-hung', title: 'Ôn tập dạng chuẩn đầu giờ', at: P(0, 7), scope: [], space: 'sp-ute-csdl', messages: [
      { id: 'ute-m5', role: 'user', text: 'Tóm tắt điều kiện của 2NF, 3NF và BCNF để ôn tập đầu giờ.' },
      { id: 'ute-m6', role: 'assistant', activity: search('Searched Khoa Công nghệ Thông tin', '1 search · 3 relevant passages'),
        text: '1. **2NF**: ở 1NF và mọi thuộc tính không khóa phụ thuộc đầy đủ vào khóa chính [1].\n2. **3NF**: thêm điều kiện không có phụ thuộc bắc cầu vào khóa chính [2].\n3. **BCNF**: mọi định thức của phụ thuộc hàm không tầm thường là siêu khóa [3].\n\nTheo kết quả bài kiểm tra Chương 5, câu về 3NF và BCNF có tỉ lệ đúng thấp nhất, nên nên dành thêm thời gian cho phần này.',
        citations: [
          { n: 1, item: C5, highlights: [{ pageNumber: 6 }], quote: Q.nf2 },
          { n: 2, item: C5, highlights: [{ pageNumber: 9 }], quote: Q.nf3 },
          { n: 3, item: C5, highlights: [{ pageNumber: 14 }], quote: Q.bcnf },
        ] },
    ] },
    { id: 'ute-c4', owner: 'u-ute-phuong', title: 'Thời hạn và lệ phí phúc khảo', at: P(1, 5), scope: ['kb-ute-pdt'], space: 'sp-ute-pdt', messages: [
      { id: 'ute-m7', role: 'user', text: 'Sinh viên được phúc khảo trong bao lâu và lệ phí bao nhiêu?' },
      { id: 'ute-m8', role: 'assistant', activity: search('Searched Phòng Đào tạo', '1 search · 2 relevant passages'),
        text: 'Sinh viên nộp đơn phúc khảo **trong vòng 7 ngày** kể từ ngày công bố điểm [1]. Lệ phí là **30.000 đồng/học phần** và được **hoàn lại nếu điểm thay đổi** [2].',
        citations: [
          { n: 1, item: 'ute-pdt-phuckhao', highlights: [{ pageNumber: 1 }], quote: Q.phuckhao },
          { n: 2, item: 'ute-pdt-phuckhao', highlights: [{ pageNumber: 2 }], quote: Q.phuckhaoPhi },
        ],
        next: [{ label: 'Mở mẫu đơn phúc khảo', act: 'res-open', data: { id: 'ute-pdt-f-phuckhao' } }] },
    ] },
    { id: 'ute-c5', owner: 'u-ute-anh', title: 'Điều kiện học bổng khuyến khích', at: P(4), scope: [], messages: [
      { id: 'ute-m9', role: 'user', text: 'Điều kiện xét học bổng khuyến khích học tập là gì?' },
      { id: 'ute-m10', role: 'assistant', activity: search('Searched Phòng Công tác Sinh viên', '1 search · 1 relevant passage'),
        text: 'Bạn cần cả ba điều kiện trong học kỳ xét: **điểm trung bình từ 3,2**, **điểm rèn luyện từ loại Tốt** và **không có học phần bị điểm F** [1].',
        citations: [{ n: 1, item: 'ute-ctsv-hbkk', highlights: [{ pageNumber: 3 }], quote: Q.hbkk }] },
    ] },
  ];
  D.projects = [
    { id: 'ute-pj-thi', owner: 'u-ute-anh', name: 'Ôn thi giữa kỳ HK1', created: P(10), docs: [C5, 'ute-csdl-de2025', 'ute-ml-w04'] },
    { id: 'ute-pj-thutuc', owner: 'u-ute-anh', name: 'Thủ tục học vụ', created: P(6), docs: ['ute-pdt-quyche', 'ute-ctsv-hbkk'] },
  ];
  [['ute-c2', 'ute-pj-thi'], ['ute-c1', 'ute-pj-thutuc'], ['ute-c5', 'ute-pj-thutuc']].forEach(([c, p]) => { D.convs.find(x => x.id === c).project = p; });

  /* ═══════════════ Saved, recent, views ═══════════════ */
  D.saved = {
    'u-ute-anh': [C5, 'ute-pdt-quyche', 'ute-ctsv-hbkk', 'ute-pdt-f-phuckhao'],
    'u-ute-hung': ['ute-csdl-syl', 'ute-httt-detai'],
    'u-ute-phuong': ['ute-pdt-quyche', 'ute-pdt-ngoaingu'],
  };
  D.recent = {
    // Minh Anh is revising for the Databases midterm: last night's exam paper is the first thing she read.
    'u-ute-anh': [{ doc: 'ute-csdl-de2025', at: P(0, 0.5) }, { doc: C5, at: P(0, 1) }, { doc: 'ute-pdt-quyche', at: P(0, 3) }, { doc: 'ute-ml-w04', at: P(1) }, { doc: 'ute-ctsv-hbkk', at: P(4) }],
    'u-ute-hung': [{ doc: 'ute-csdl-de2025', at: P(0, 2) }, { doc: C5, at: P(0, 6) }, { doc: 'ute-httt-detai', at: P(2) }],
    'u-ute-phuong': [{ doc: 'ute-pdt-quyche', at: P(0, 2) }, { doc: 'ute-pdt-lichthi', at: P(0, 4) }, { doc: 'ute-ns-ketqua', at: P(1) }],
  };
  D.views = {
    'u-ute-anh': [{ id: 'vw-ute-1', name: 'Mẫu đơn', query: 'document-type=lt-bieumau', created: P(12) }],
    'u-ute-phuong': [{ id: 'vw-ute-2', name: 'Quy chế cần rà soát', query: 'document-type=lt-quyche&trust=review', created: P(25) }],
  };
});

/* Admissions answers (features/chat.js puts them first in its answer table; UTE only). Quotes are on the cited pages. */
const CAMPUS_ANSWERS = [
  { k: /tuyển sinh|xét tuyển|điểm chuẩn|trúng tuyển|nguyện vọng|admission|cut-?off score/i, when: () => S.ws === 'ws-campus',
    text: 'Năm 2026, UTE xét tuyển theo **ba phương thức**: điểm thi tốt nghiệp THPT, học bạ THPT và điểm thi đánh giá năng lực của ĐHQG TP.HCM [1].\n\n- **Điểm chuẩn 2025** của ngành Công nghệ Thông tin theo điểm thi tốt nghiệp THPT (tổ hợp A00, A01) là **26,15** [2].\n- Thí sinh **đăng ký nguyện vọng** trên hệ thống của Bộ Giáo dục và Đào tạo **từ ngày 16/7 đến 17 giờ ngày 28/7/2026** [3].\n\nĐiểm chuẩn 2026 được công bố sau khi có kết quả thi; chỉ tiêu từng ngành có trong thông báo tuyển sinh.',
    cites: [
      { item: 'ute-ts-thongbao', highlights: [{ pageNumber: 2 }], quote: 'Năm 2026, Trường xét tuyển theo ba phương thức: điểm thi tốt nghiệp THPT, học bạ THPT và điểm thi đánh giá năng lực của ĐHQG TP.HCM.' },
      { item: 'ute-ts-diemchuan', highlights: [{ pageNumber: 1 }], quote: 'Ngành Công nghệ Thông tin: 26,15 điểm theo phương thức điểm thi tốt nghiệp THPT, tổ hợp A00, A01.' },
      { item: 'ute-ts-thongbao', highlights: [{ pageNumber: 9 }], quote: 'Thí sinh đăng ký nguyện vọng trên Hệ thống của Bộ Giáo dục và Đào tạo từ ngày 16/7 đến 17 giờ ngày 28/7/2026.' },
    ] },
];

/* What the assistant writes from UTE's sample documents in New chat's jobs (features/chat-modes.js) and Work: quiz
   questions, study guides, comparison findings and draft sentences. Every item cites the exact passage it comes from;
   work-learning.js and work-research.js register those passages as part of the documents' text (X.quotedSources), so a
   citation opens on the page it names. Documents outside this bank fall back to what the engines can say from the
   document itself — fewer questions, never invented ones. Demo data: fictional, like the rest of the UTE workspace. */
const STUDY_BANK = (() => {
  const C = (item, pageNumber, quote) => ({ item, highlights: [{ pageNumber }], quote });
  const DE = 'ute-csdl-de2025', C5 = 'ute-csdl-c5', SYL = 'ute-csdl-syl';
  const de = {
    head: C(DE, 1, 'Đề thi gồm 5 câu, mỗi câu 2 điểm, thời gian làm bài 60 phút; nội dung gồm đại số quan hệ, SQL và chuẩn hóa lược đồ.'),
    c1: C(DE, 1, 'Đáp án Câu 1: π HoTen (σ MaHP = \'IT3090\' (SinhVien ⋈ DangKy)); phép chọn lọc các bộ đăng ký IT3090, phép chiếu giữ lại cột HoTen.'),
    c2: C(DE, 2, 'Đáp án Câu 2: DangKy[MaSV, MaHP] ÷ HocPhan[MaHP] trả về những MaSV xuất hiện cùng mọi MaHP của khoa.'),
    c3: C(DE, 3, 'Đáp án Câu 3: SELECT MaHP, COUNT(MaSV) FROM DangKy GROUP BY MaHP HAVING COUNT(MaSV) >= 40; điều kiện trên nhóm phải đặt trong HAVING, không đặt trong WHERE.'),
    join: C(DE, 3, 'Lưu ý: LEFT JOIN giữ lại mọi sinh viên kể cả khi không có bộ tương ứng trong DangKy; các cột của DangKy khi đó nhận giá trị NULL.'),
    c4: C(DE, 4, 'Đáp án Câu 4: R đạt 1NF nhưng không đạt 2NF vì TenSV phụ thuộc vào một phần của khóa chính; tách thành SinhVien(MaSV, TenSV) và Diem(MaSV, MaHP, Diem).'),
    c5: C(DE, 5, 'Đáp án Câu 5: A⁺ = {A, B, C} nên A là khóa; R vi phạm 3NF do phụ thuộc bắc cầu A → B → C.'),
  };
  const nf = {
    nf1: C(C5, 3, 'Lược đồ ở dạng chuẩn 1NF khi mọi thuộc tính chỉ chứa giá trị nguyên tố.'),
    nf2: C(C5, 6, 'Lược đồ ở dạng chuẩn 2NF khi ở 1NF và mọi thuộc tính không khóa phụ thuộc đầy đủ vào khóa chính.'),
    nf3: C(C5, 9, 'Lược đồ ở dạng chuẩn 3NF khi không có thuộc tính không khóa nào phụ thuộc bắc cầu vào khóa chính.'),
    bcnf: C(C5, 14, 'Lược đồ ở dạng chuẩn BCNF khi với mọi phụ thuộc hàm X → Y không tầm thường, X là siêu khóa.'),
    tach: C(C5, 18, 'Phép tách về BCNF luôn bảo toàn thông tin (kết nối không mất mát) nhưng có thể không bảo toàn phụ thuộc hàm.'),
  };
  const syl = C(SYL, 2, 'Điểm học phần gồm điểm quá trình 30%, điểm thi giữa kỳ 20% và điểm thi cuối kỳ 50%.');
  const AQ = 'Đại số quan hệ', SQL = 'SQL', NF = 'Chuẩn hóa';
  /* Every question is single choice: four options, the right one's index, a topic (the paper's parts) and its source. */
  const q = (topic, difficulty, text, options, answer, explain, cite) => ({ q: text, options, answer, difficulty, topic, explain, cite });
  return {
    /* In the order a balanced quiz takes them (topics interleaved). */
    quiz: {
      [DE]: [
        q(AQ, 'easy', 'Trong đáp án Câu 1, phép toán nào giữ lại cột HoTen?', ['Phép chiếu π', 'Phép chọn σ', 'Phép kết nối ⋈', 'Phép hợp ∪'], 0, 'Phép chiếu giữ lại các cột cần lấy; phép chọn chỉ lọc các bộ thỏa điều kiện.', de.c1),
        q(SQL, 'medium', 'Muốn lấy các học phần có từ 40 sinh viên đăng ký trở lên, điều kiện COUNT(MaSV) >= 40 phải đặt ở đâu?', ['Trong WHERE', 'Trong HAVING', 'Trong ORDER BY', 'Trong FROM'], 1, 'WHERE lọc từng bộ trước khi gom nhóm; điều kiện trên nhóm chỉ kiểm tra được trong HAVING, sau GROUP BY.', de.c3),
        q(NF, 'easy', 'Theo đáp án Câu 4, lược đồ R(MaSV, MaHP, TenSV, Diem) đạt dạng chuẩn cao nhất nào?', ['1NF', '2NF', '3NF', 'BCNF'], 0, 'R đạt 1NF nhưng chưa đạt 2NF, vì TenSV chỉ phụ thuộc vào MaSV — một phần của khóa chính.', de.c4),
        q(AQ, 'medium', 'Trong đáp án Câu 1, phép chọn σ làm gì?', ['Giữ lại cột HoTen', 'Lọc các bộ có MaHP = \'IT3090\'', 'Kết nối SinhVien với DangKy', 'Sắp xếp kết quả theo HoTen'], 1, 'Phép chọn σ chỉ lọc các bộ có MaHP = \'IT3090\'; cột HoTen được giữ lại nhờ phép chiếu π.', de.c1),
        q(SQL, 'easy', 'Trong đáp án Câu 3, mệnh đề nào gom các bộ của DangKy theo từng học phần?', ['GROUP BY MaHP', 'ORDER BY MaHP', 'SELECT DISTINCT MaHP', 'PARTITION BY MaHP'], 0, 'GROUP BY MaHP tạo một nhóm cho mỗi học phần để COUNT(MaSV) đếm số sinh viên của nhóm đó.', de.c3),
        q(NF, 'medium', 'Vì sao lược đồ R(MaSV, MaHP, TenSV, Diem) trong Câu 4 chưa đạt 2NF?', ['Diem chứa giá trị không nguyên tố', 'R không có khóa chính', 'MaHP phụ thuộc bắc cầu vào MaSV', 'TenSV chỉ phụ thuộc vào MaSV, một phần của khóa'], 3, 'R có khóa (MaSV, MaHP) nhưng TenSV chỉ phụ thuộc vào MaSV, nên R chưa đạt 2NF và được tách thành hai bảng.', de.c4),
        q(AQ, 'hard', 'Để tìm các sinh viên đã đăng ký tất cả học phần của khoa, Câu 2 dùng phép toán nào?', ['Phép kết nối tự nhiên ⋈', 'Phép chia ÷', 'Phép hiệu −', 'Phép hợp ∪'], 1, 'Phép chia trả về các MaSV xuất hiện cùng mọi MaHP của quan hệ chia — đúng nghĩa “tất cả”.', de.c2),
        q(NF, 'medium', 'Cho F = {A → B, B → C}. Bao đóng A⁺ là gì?', ['{A}', '{A, B}', '{A, B, C}', '{B, C}'], 2, 'Từ A suy ra B, từ B suy ra C, nên A⁺ = {A, B, C}.', de.c5),
        q(SQL, 'hard', 'Khi LEFT JOIN SinhVien với DangKy, sinh viên chưa đăng ký học phần nào sẽ thế nào?', ['Bị loại khỏi kết quả', 'Vẫn có trong kết quả, các cột của DangKy là NULL', 'Xuất hiện hai lần trong kết quả', 'Làm truy vấn báo lỗi'], 1, 'LEFT JOIN giữ mọi bộ của bảng bên trái; khi không có bộ tương ứng, các cột của DangKy nhận NULL.', de.join),
        q(NF, 'hard', 'Theo đáp án Câu 5, R(A, B, C) với F = {A → B, B → C} vi phạm dạng chuẩn nào?', ['1NF', '2NF', '3NF', 'Không vi phạm'], 2, 'A là khóa, nhưng C phụ thuộc bắc cầu vào A qua B — 3NF không cho phép điều này.', de.c5),
      ],
      [C5]: [
        q(NF, 'easy', 'Dạng chuẩn 1NF yêu cầu điều gì?', ['Mọi thuộc tính chỉ chứa giá trị nguyên tố', 'Không có phụ thuộc bắc cầu', 'Mọi định thức là siêu khóa', 'Không có phụ thuộc đa trị'], 0, '1NF chỉ đòi hỏi giá trị nguyên tố; các dạng chuẩn cao hơn mới xét phụ thuộc hàm.', nf.nf1),
        q(NF, 'medium', 'Khóa chính là (MaSV, MaHP) và TenSV chỉ phụ thuộc vào MaSV. Lược đồ vi phạm dạng chuẩn nào?', ['1NF', '2NF', 'Chỉ BCNF', 'Không vi phạm'], 1, 'TenSV phụ thuộc vào một phần của khóa chính nên không phụ thuộc đầy đủ — vi phạm 2NF.', nf.nf2),
        q(NF, 'easy', 'Dạng chuẩn 3NF không cho phép điều gì?', ['Thuộc tính không khóa phụ thuộc bắc cầu vào khóa chính', 'Khóa chính gồm nhiều thuộc tính', 'Giá trị NULL', 'Khóa ngoại'], 0, '3NF loại bỏ phụ thuộc bắc cầu của thuộc tính không khóa vào khóa chính.', nf.nf3),
        q(NF, 'hard', 'Khi nào một lược đồ ở 3NF nhưng chưa ở BCNF?', ['Khi có thuộc tính đa trị', 'Khi có phụ thuộc hàm X → Y với X không phải siêu khóa và Y là thuộc tính khóa', 'Khi khóa chính chỉ có một thuộc tính', 'Không bao giờ xảy ra'], 1, 'BCNF đòi hỏi mọi định thức là siêu khóa; 3NF vẫn cho phép X → Y khi Y là thuộc tính khóa.', nf.bcnf),
        q(NF, 'medium', 'Phép tách về BCNF luôn đảm bảo điều gì?', ['Bảo toàn phụ thuộc hàm', 'Kết nối không mất mát', 'Giảm số bảng', 'Tăng tốc truy vấn'], 1, 'Tách về BCNF luôn không mất mát thông tin nhưng có thể làm mất phụ thuộc hàm.', nf.tach),
      ],
    },
    /* Study guides: summary paragraphs ([n] = cites), key terms [term, definition, cite], a worked example and self-check
       questions [question, answer, cite]. */
    guide: {
      [DE]: {
        summary: ['<p>Đề thi giữa kỳ 2025 có 5 câu, mỗi câu 2 điểm, làm trong 60 phút: đại số quan hệ, SQL và chuẩn hóa lược đồ [1]. Phần dễ mất điểm nhất là phép chia — “đăng ký <i>tất cả</i> học phần” — và điều kiện trên nhóm trong SQL, phải đặt trong HAVING [2][3].</p>',
          '<p>Đề kiểm tra ba khối kiến thức với trọng số bằng nhau [1]: viết biểu thức đại số quan hệ (kể cả phép chia [2]), viết truy vấn gom nhóm [3] và xác định dạng chuẩn từ phụ thuộc hàm.</p>'],
        simple: '<p>Đề có 5 câu về đại số quan hệ, SQL và chuẩn hóa, mỗi câu 2 điểm [1].</p>',
        cites: [de.head, de.c2, de.c3],
        terms: [['Phép chiếu π', 'giữ lại các cột cần lấy', de.c1], ['Phép chọn σ', 'lọc các bộ thỏa một điều kiện', de.c1], ['Phép chia ÷', 'trả về các bộ đi cùng mọi giá trị của quan hệ chia — dùng cho câu hỏi “tất cả”', de.c2], ['HAVING', 'điều kiện trên nhóm, kiểm tra sau GROUP BY', de.c3], ['2NF', 'mọi thuộc tính không khóa phụ thuộc đầy đủ vào khóa chính', de.c4], ['Bao đóng X⁺', 'tập thuộc tính suy ra được từ X theo các phụ thuộc hàm', de.c5]],
        example: { html: '<p><b>Câu 3.</b> Liệt kê các học phần có từ 40 sinh viên đăng ký: gom DangKy theo MaHP rồi lọc nhóm — <code>SELECT MaHP, COUNT(MaSV) FROM DangKy GROUP BY MaHP HAVING COUNT(MaSV) &gt;= 40</code> [1].</p>', cite: de.c3 },
        check: [['Vì sao điều kiện COUNT(MaSV) >= 40 phải đặt trong HAVING?', 'WHERE lọc từng bộ trước khi gom nhóm; điều kiện trên nhóm chỉ kiểm tra được sau GROUP BY, trong HAVING.', de.c3],
          ['R(MaSV, MaHP, TenSV, Diem) vi phạm dạng chuẩn nào, và tách thế nào?', 'Vi phạm 2NF; tách thành SinhVien(MaSV, TenSV) và Diem(MaSV, MaHP, Diem).', de.c4],
          ['Khi nào A là khóa của R?', 'Khi bao đóng A⁺ chứa mọi thuộc tính của R.', de.c5]],
      },
      [C5]: {
        summary: ['<p>Chương 5 đi từ dạng chuẩn thấp đến cao. 1NF chỉ cần giá trị nguyên tố [1]; 2NF thêm điều kiện phụ thuộc đầy đủ vào khóa chính [2]; 3NF bỏ phụ thuộc bắc cầu [3]; BCNF đòi mọi định thức là siêu khóa [4].</p>',
          '<p>Mỗi dạng chuẩn loại bỏ một kiểu dư thừa: phụ thuộc bộ phận (2NF) [2], phụ thuộc bắc cầu (3NF) [3] và định thức không phải siêu khóa (BCNF) [4]. Tách về BCNF không mất thông tin nhưng có thể mất phụ thuộc hàm [5].</p>'],
        simple: '<p>Chương này dạy cách chia bảng để không lặp dữ liệu, qua các dạng chuẩn 1NF đến BCNF [1].</p>',
        cites: [nf.nf1, nf.nf2, nf.nf3, nf.bcnf, nf.tach],
        terms: [['1NF', 'mọi thuộc tính chỉ chứa giá trị nguyên tố', nf.nf1], ['2NF', 'ở 1NF và mọi thuộc tính không khóa phụ thuộc đầy đủ vào khóa chính', nf.nf2], ['3NF', 'không có thuộc tính không khóa phụ thuộc bắc cầu vào khóa chính', nf.nf3], ['BCNF', 'với mọi phụ thuộc hàm X → Y không tầm thường, X là siêu khóa', nf.bcnf], ['Tách không mất mát', 'kết nối các bảng đã tách cho lại đúng bảng ban đầu', nf.tach]],
        example: null,
        check: [['Lược đồ có khóa (MaSV, MaHP) và MaSV → TenSV vi phạm dạng chuẩn nào?', '2NF, vì TenSV phụ thuộc vào một phần của khóa chính.', nf.nf2],
          ['3NF và BCNF khác nhau ở đâu?', '3NF vẫn cho phép X → Y khi Y là thuộc tính khóa; BCNF thì không, X luôn phải là siêu khóa.', nf.bcnf],
          ['Tách về BCNF có thể làm mất gì?', 'Có thể mất phụ thuộc hàm, dù thông tin luôn được bảo toàn.', nf.tach]],
      },
    },
    /* Comparison findings per criterion key (features/work-research.js critKey): [finding, page, quote]. */
    compare: {
      'ute-ctsv-hbkk': {
        elig: ['ĐTB học kỳ từ 3,2, rèn luyện từ loại Tốt, không có điểm F.', 3, 'Học bổng khuyến khích học tập xét cho sinh viên có điểm trung bình học kỳ từ 3,2 trở lên, điểm rèn luyện từ loại Tốt và không có học phần bị điểm F.'],
        amount: ['100% đến 150% học phí học kỳ, theo xếp loại.', 4, 'Mức học bổng loại Khá bằng 100% học phí của học kỳ; loại Giỏi bằng 120% và loại Xuất sắc bằng 150% học phí.'],
        deadline: ['Xét tự động vào tuần thứ 4 của mỗi học kỳ.', 5, 'Học bổng được xét vào tuần thứ 4 của mỗi học kỳ dựa trên kết quả học kỳ liền trước; sinh viên không cần nộp đơn.'],
        apply: ['Không cần nộp hồ sơ; xem danh sách dự kiến trên cổng thông tin.', 5, 'Danh sách dự kiến được công bố trên cổng thông tin sinh viên trong 5 ngày để sinh viên phản hồi.'],
      },
      'ute-ctsv-miengiam': {
        elig: ['Hộ nghèo, hộ cận nghèo hoặc con của người có công.', 2, 'Sinh viên thuộc hộ nghèo, hộ cận nghèo hoặc con của người có công được miễn hoặc giảm từ 50% đến 100% học phí.'],
        amount: ['Miễn hoặc giảm 50% đến 100% học phí.', 2, 'Sinh viên thuộc hộ nghèo, hộ cận nghèo hoặc con của người có công được miễn hoặc giảm từ 50% đến 100% học phí.'],
        deadline: ['Trong 30 ngày đầu của học kỳ; nộp muộn xét vào học kỳ sau.', 3, 'Hồ sơ miễn, giảm học phí nộp trong 30 ngày đầu của học kỳ; hồ sơ nộp muộn được xét vào học kỳ sau.'],
        apply: ['Đơn theo mẫu và giấy xác nhận của địa phương, nộp tại Phòng CTSV hoặc qua mục Yêu cầu.', 3, 'Hồ sơ gồm đơn đề nghị theo mẫu và giấy xác nhận của địa phương, nộp tại Phòng Công tác Sinh viên hoặc qua mục Yêu cầu.'],
      },
    },
    /* One cited sentence per document for drafts (features/work-research.js paperSentence): text parts and citations. */
    draft: {
      [DE]: ['Đề thi giữa kỳ năm 2025 có 5 câu, mỗi câu 2 điểm, về đại số quan hệ, SQL và chuẩn hóa lược đồ', de.head, '.'],
      [SYL]: ['Theo đề cương, điểm thi giữa kỳ chiếm 20% điểm học phần', syl, '.'],
      [C5]: ['Chương 5 trình bày các dạng chuẩn từ 1NF đến BCNF, trong đó 2NF đòi mọi thuộc tính không khóa phụ thuộc đầy đủ vào khóa chính', nf.nf2, '.'],
      'ute-ctsv-hbkk': ['Học bổng khuyến khích xét cho sinh viên có điểm trung bình học kỳ từ 3,2, rèn luyện từ loại Tốt và không có điểm F', C('ute-ctsv-hbkk', 3, 'Học bổng khuyến khích học tập xét cho sinh viên có điểm trung bình học kỳ từ 3,2 trở lên, điểm rèn luyện từ loại Tốt và không có học phần bị điểm F.'), '.'],
      'ute-ctsv-miengiam': ['Sinh viên hộ nghèo, hộ cận nghèo hoặc con của người có công được miễn hoặc giảm 50% đến 100% học phí', C('ute-ctsv-miengiam', 2, 'Sinh viên thuộc hộ nghèo, hộ cận nghèo hoặc con của người có công được miễn hoặc giảm từ 50% đến 100% học phí.'), '.'],
    },
  };
})();

/* Minh Anh's own practice, made in New chat › Practice (after STUDY_BANK: its questions are the bank's), so Work and New
   chat have her results to read: a mock exam taken twice (5/10, then 7/10), a practice round on Chapter 5 (3/5) and a mock
   exam she made but hasn't taken. Her misses fall mostly on Chuẩn hóa. */
seedWorkspace('ws-campus', () => {
  const P = (d, h = 0) => NOW - d * DAY - h * HOUR;
  const DE = 'ute-csdl-de2025', C5 = 'ute-csdl-c5', bank = STUDY_BANK.quiz;
  const qs = list => list.map((q, i) => ({ id: 'q' + (i + 1), ...clone(q) }));
  /** A finished attempt: every answer right except the questions at `wrong` (those chose the next option). */
  const attempt = (questions, at, wrong, format) => {
    const answers = questions.map((q, i) => (wrong.includes(i) ? (q.answer + 1) % 4 : q.answer));
    return { id: uid('at'), user: 'u-ute-anh', at, answers, qids: questions.map(q => q.id), score: questions.length - wrong.length, total: questions.length, format };
  };
  const quiz = (id, title, sources, options, questions, created, attempts) => ({
    id, kind: 'quiz', workflow: 'practice-quiz', title, space: null, owner: 'u-ute-anh', status: 'ready', visibility: 'private',
    created, updated: attempts.length ? attempts.at(-1).at : created, sources, options,
    data: { timeLimit: options.format === 'exam' ? options.minutes : null, attemptsAllowed: 0, requested: Number.isInteger(options.count) ? options.count : null, questions, solved: true, stats: { attempts: 0, avg: 0, byQuestion: [] }, attempts },
  });
  const exam = qs(bank[DE]), c5 = qs(bank[C5]), mixed = qs([...bank[C5], ...bank[DE].slice(0, 7)]);
  D.works.push(
    quiz('w-ute-pr-exam', 'Thi thử — Đề thi giữa kỳ Cơ sở dữ liệu 2025', [DE], { count: 10, mix: 'balanced', format: 'exam', minutes: 30 }, exam, P(4, 2),
      [attempt(exam, P(4, 1), [1, 4, 6, 7, 9], 'exam'), attempt(exam, P(1, 3), [6, 7, 9], 'exam')]),
    quiz('w-ute-pr-c5', 'Luyện tập — Chương 5 — Chuẩn hóa lược đồ', [C5], { count: 'auto', mix: 'balanced', format: 'practice' }, c5, P(2, 5),
      [attempt(c5, P(2, 4), [3, 4], 'practice')]),
    quiz('w-ute-pr-mix', 'Thi thử — Chuẩn hóa và đề giữa kỳ', [C5, DE], { count: 'auto', mix: 'hard', format: 'exam', minutes: 15 }, mixed, P(0, 3), []),
  );
});

/* Minh Anh's course report, written in New chat › Report from Chapter 5 and the midterm paper (features/work-report.js
   holds the model): what the assistant wrote cites those two documents and restates only what they say; the opening,
   the requirements and the table of relations are her own words; results, the supervisor, the class and the references'
   authors are gaps — nothing is made up. One figure has no picture yet, so Check has something of every kind to show. */
seedWorkspace('ws-campus', () => {
  const C5 = 'ute-csdl-c5', DE = 'ute-csdl-de2025', at = NOW - 2 * DAY - 3 * HOUR, title = 'Thiết kế cơ sở dữ liệu quản lý đăng ký học phần';
  let n = 0;
  const block = (kind, o) => ({ id: 'rb-' + (++n), kind, ...o }), p = text => block('p', { text });
  const sec = (id, level, name, blocks = [], numbered = true) => ({ id, level, title: name, numbered, blocks });
  const gap = what => `[CẦN BỔ SUNG: ${what}]`;
  const sections = [
    sec('rs-intro', 1, 'Mở đầu', [
      p('Đăng ký học phần là nghiệp vụ lặp lại mỗi học kỳ và liên quan tới sinh viên, giảng viên và phòng đào tạo. Khi dữ liệu được lưu trong một bảng tính chung, cùng một thông tin về học phần hoặc giảng viên bị ghi lại nhiều lần và dễ lệch nhau sau mỗi lần sửa.'),
      p('Báo cáo này thiết kế một cơ sở dữ liệu quan hệ cho nghiệp vụ đăng ký học phần, dùng phụ thuộc hàm và các dạng chuẩn để loại bỏ dư thừa. Phạm vi gồm phân tích yêu cầu, thiết kế lược đồ và cài đặt truy vấn chính.'),
    ], false),
    sec('rs-c1', 1, 'Cơ sở lý thuyết'),
    sec('rs-c11', 2, 'Các dạng chuẩn', [
      p(`Chương 5 trình bày các dạng chuẩn từ 1NF đến BCNF, trong đó 2NF đòi mọi thuộc tính không khóa phụ thuộc đầy đủ vào khóa chính [@${C5}]. [#dang-chuan] tóm tắt điều kiện của từng dạng chuẩn dùng trong báo cáo.`),
      block('table', { caption: 'Điều kiện của các dạng chuẩn', name: 'dang-chuan', rows: [['Dạng chuẩn', 'Điều kiện'], ['1NF', 'Mọi thuộc tính chỉ chứa giá trị nguyên tố'], ['2NF', 'Ở 1NF và mọi thuộc tính không khóa phụ thuộc đầy đủ vào khóa chính'], ['3NF', 'Không có thuộc tính không khóa nào phụ thuộc bắc cầu vào khóa chính'], ['BCNF', 'Với mọi phụ thuộc hàm X → Y không tầm thường, X là siêu khóa']] }),
    ]),
    sec('rs-c12', 2, 'Phép tách lược đồ', [p(`Phép tách về BCNF luôn bảo toàn thông tin (kết nối không mất mát) nhưng có thể không bảo toàn phụ thuộc hàm [@${C5}].`)]),
    sec('rs-c2', 1, 'Phân tích và thiết kế'),
    sec('rs-c21', 2, 'Yêu cầu nghiệp vụ', [block('list', { ordered: false, text: 'Sinh viên đăng ký, hủy và xem các học phần đã đăng ký trong học kỳ.\nPhòng đào tạo mở lớp học phần và đặt sĩ số tối đa.\nGiảng viên xem danh sách sinh viên của lớp mình dạy.' })]),
    sec('rs-c22', 2, 'Lược đồ quan hệ', [
      p(`Đề thi giữa kỳ dùng lược đồ R(MaSV, MaHP, TenSV, Diem): R đạt 1NF nhưng không đạt 2NF vì TenSV phụ thuộc vào một phần của khóa chính; R được tách thành SinhVien(MaSV, TenSV) và Diem(MaSV, MaHP, Diem) [@${DE}].`),
      block('figure', { caption: 'Sơ đồ thực thể – kết hợp của hệ thống đăng ký học phần', name: 'erd', file: '' }),
    ]),
    sec('rs-c3', 1, 'Cài đặt và đánh giá'),
    sec('rs-c31', 2, 'Truy vấn kiểm tra sĩ số', [
      p(`Điều kiện trên nhóm phải đặt trong HAVING, không đặt trong WHERE [@${DE}]. Truy vấn sau liệt kê các học phần có từ 40 sinh viên đăng ký trở lên:`),
      block('code', { text: 'SELECT MaHP, COUNT(MaSV)\nFROM DangKy\nGROUP BY MaHP\nHAVING COUNT(MaSV) >= 40;' }),
    ]),
    sec('rs-c32', 2, 'Kết quả thử nghiệm', [p(gap('số bản ghi thử nghiệm, thời gian chạy và ảnh kết quả do nhóm thực hiện'))]),
    sec('rs-end', 1, 'Kết luận', [p('Báo cáo đã trình bày các nội dung: Cơ sở lý thuyết; Phân tích và thiết kế; Cài đặt và đánh giá.'), p(gap('kết quả đạt được, hạn chế và hướng phát triển'))], false),
  ];
  const ref = (id, name) => ({ key: id, text: `${gap('tác giả')}. “${name}”. ${gap('năm, nơi công bố')}.`, source: id });
  const report = {
    type: 'course', lang: 'vi',
    cover: { school: 'TRƯỜNG ĐẠI HỌC UTE', faculty: 'KHOA CÔNG NGHỆ THÔNG TIN', kind_label: 'Báo cáo môn học', course: 'Cơ sở dữ liệu', title, supervisor: '', class_code: '', students: [{ name: 'Nguyễn Minh Anh', student_id: '22110101', work: '', share: '' }, { name: 'Trần Quốc Bảo', student_id: '22110102', work: '', share: '' }], place_date: 'TP. Hồ Chí Minh, tháng 12 năm 2026' },
    layout: { font: 'Times New Roman', size: 13, line: 1.5, top: 2.5, bottom: 2.5, left: 3, right: 2, page_number: 'bottom-center', header: 'chapter' },
    front: ['assignments', 'contents', 'figures', 'tables', 'abbreviations'], text: { declaration: '', acknowledgements: '', summary: '' }, abbr: 'CSDL: Cơ sở dữ liệu\nBCNF: Dạng chuẩn Boyce–Codd',
    sections, refs: [ref(C5, 'Chương 5 — Chuẩn hóa lược đồ quan hệ (1NF–BCNF)'), ref(DE, 'Đề thi giữa kỳ Cơ sở dữ liệu 2025 (có đáp án)')], evidence: [C5, DE], used: [], ai: { on: false, text: '' }, versions: [],
  };
  D.works.push({ id: 'w-ute-report', kind: 'draft', workflow: 'draft', title, autoTitle: false, space: null, owner: 'u-ute-anh', status: 'draft', visibility: 'private', created: at, updated: at, sources: [C5, DE], options: { focus: title, report: { type: 'auto', layout: null, draft: null } }, data: { report } });
});
