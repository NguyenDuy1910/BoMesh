'use strict';
/* Artifact templates (D.templates): what ListArtifactTemplates returns (api_design.md › Library › ArtifactTemplate),
   read by the server at startup from the skills' profile files — student-report/reference/types/*.md (kind DRAFT) and
   quiz-writing/reference/templates/*.md (kind QUIZ). Same keys and texts as those files, so the New chat tabs show the
   same cards the web will. Static for the deployment: never persisted, never edited in the prototype. A title,
   description or example is a map of language → text, shown in the interface language (never translated by vi.js).
   `icon` (a name from the client's icon set) and `tone` (blue · orange · green · purple · red · pink · teal · amber,
   tokens.css `--tone-<name>-bg/-fg`) are the profile's own look; a template without them gets the kind's icon and a
   tone by its position. */
D.templates = [
  {
    name: 'artifactTemplates/draft-course', kind: 'DRAFT', key: 'course',
    title: { vi: 'Báo cáo môn học', en: 'Course report' },
    description: { vi: 'Bài báo cáo 15–30 trang cho một môn học, hai đến bốn chương, từ lý thuyết của môn đến bài làm.', en: 'A 15–30 page report for one course, two to four chapters, from the course theory to the work itself.' },
    instructions: 'Report: course', icon: 'book-open', tone: 'blue',
    examples: [
      { vi: 'Báo cáo môn Cơ sở dữ liệu về thiết kế cơ sở dữ liệu quản lý điểm sinh viên', en: 'Database course report on designing a student grade database' },
      { vi: 'Báo cáo môn Mạng máy tính về mô phỏng mạng LAN cho văn phòng nhỏ bằng Packet Tracer', en: 'Computer Networks course report on simulating a small office LAN in Packet Tracer' },
      { vi: 'Báo cáo môn Kinh tế vi mô về phân tích cung cầu thị trường cà phê Việt Nam', en: 'Microeconomics course report analysing supply and demand in the Vietnamese coffee market' },
    ],
    outline: { cover: ['school', 'faculty', 'course', 'title', 'supervisor', 'class_code', 'students', 'place_date'], front: ['contents', 'figures', 'tables', 'abbreviations'], chapters: { min: 2, max: 4 } },
  },
  {
    name: 'artifactTemplates/draft-project', kind: 'DRAFT', key: 'project',
    title: { vi: 'Đồ án, tiểu luận chuyên ngành', en: 'Project report or essay' },
    description: { vi: 'Đồ án môn học, đồ án chuyên ngành hoặc tiểu luận 25–50 trang, ba đến năm chương, xây dựng một sản phẩm hoặc lập luận một vấn đề.', en: 'A 25–50 page subject project or essay, three to five chapters, that builds something or argues a question.' },
    instructions: 'Report: project', icon: 'layers', tone: 'orange',
    examples: [
      { vi: 'Đồ án xây dựng ứng dụng đặt lịch khám bệnh trực tuyến bằng React và Node.js', en: 'Project building an online medical appointment app with React and Node.js' },
      { vi: 'Đồ án thiết kế hệ thống điều khiển nhà thông minh với ESP32 và MQTT', en: 'Project designing a smart home control system with ESP32 and MQTT' },
      { vi: 'Tiểu luận về tác động của thương mại điện tử đến hành vi mua sắm của sinh viên', en: 'Essay on the effect of e-commerce on students’ shopping behaviour' },
    ],
    outline: { cover: ['school', 'faculty', 'course', 'title', 'supervisor', 'class_code', 'students', 'place_date'], front: ['contents', 'figures', 'tables', 'abbreviations'], chapters: { min: 3, max: 5 } },
  },
  {
    name: 'artifactTemplates/draft-thesis', kind: 'DRAFT', key: 'thesis',
    title: { vi: 'Khóa luận tốt nghiệp', en: 'Graduation thesis' },
    description: { vi: 'Công trình cuối khóa 50–100 trang, bốn đến sáu chương từ tổng quan đến thực nghiệm, có lời cam đoan và tóm tắt.', en: 'The final 50–100 page work of a degree, four to six chapters from overview to experiment, with a declaration and summary.' },
    instructions: 'Report: thesis', icon: 'graduation-cap', tone: 'purple',
    examples: [
      { vi: 'Xây dựng hệ thống quản lý thư viện trên nền tảng web cho Trường Đại học Sư phạm Kỹ thuật TP.HCM', en: 'Building a web-based library management system for HCMC University of Technology and Education' },
      { vi: 'Nghiên cứu và ứng dụng học sâu trong nhận dạng biển số xe tại bãi giữ xe thông minh', en: 'Deep learning for licence plate recognition in a smart parking facility' },
      { vi: 'Thiết kế và thi công hệ thống giám sát chất lượng không khí sử dụng IoT và điện toán đám mây', en: 'Design and construction of an air quality monitoring system using IoT and cloud computing' },
    ],
    outline: { cover: ['school', 'faculty', 'title', 'supervisor', 'students', 'place_date'], front: ['declaration', 'acknowledgements', 'summary', 'contents', 'figures', 'tables', 'abbreviations'], chapters: { min: 4, max: 6 } },
  },
  {
    name: 'artifactTemplates/draft-internship', kind: 'DRAFT', key: 'internship',
    title: { vi: 'Báo cáo thực tập', en: 'Internship report' },
    description: { vi: 'Báo cáo 20–40 trang về kỳ thực tập tại doanh nghiệp, ba đến bốn chương, từ đơn vị thực tập đến công việc và bài học.', en: 'A 20–40 page report on an internship at an organisation, three to four chapters, from the host to the work and the lessons.' },
    instructions: 'Report: internship', icon: 'briefcase', tone: 'teal',
    examples: [
      { vi: 'Báo cáo thực tập tốt nghiệp tại Công ty TNHH FPT Software, vị trí lập trình viên phần mềm', en: 'Graduation internship report at FPT Software, software developer position' },
      { vi: 'Báo cáo thực tập tại Ngân hàng TMCP Vietcombank chi nhánh Thủ Đức, bộ phận kế toán', en: 'Internship report at Vietcombank, Thu Duc branch, accounting department' },
      { vi: 'Báo cáo thực tập kỹ thuật tại Nhà máy Samsung Electronics Việt Nam, bộ phận bảo trì thiết bị', en: 'Engineering internship report at Samsung Electronics Vietnam, equipment maintenance department' },
    ],
    outline: { cover: ['school', 'faculty', 'title', 'supervisor', 'students', 'place_date'], front: ['acknowledgements', 'supervisor_comments', 'contents', 'figures', 'tables', 'abbreviations'], chapters: { min: 3, max: 4 } },
  },
  {
    name: 'artifactTemplates/quiz-exam', kind: 'QUIZ', key: 'exam',
    title: { vi: 'Thi thử', en: 'Mock exam' },
    description: { vi: 'Mười lăm câu ở mức cân bằng, làm trong 30 phút như một bài kiểm tra thật.', en: 'Fifteen balanced questions in 30 minutes, the way a real test runs.' },
    instructions: 'Questions: 15\nDifficulty: balanced', icon: 'clock', tone: 'red',
    options: { questions: '15', difficulty: 'balanced', minutes: '30' },
    examples: [
      { vi: 'Ôn thi cuối kỳ môn Cơ sở dữ liệu, chương 3 đến chương 5', en: 'Database end-of-term revision, chapters 3 to 5' },
      { vi: 'Kiểm tra giữa kỳ môn Kinh tế vi mô theo giáo trình đã tải lên', en: 'Microeconomics mid-term from the uploaded textbook' },
      { vi: 'Thi thử Giải tích 1 phần giới hạn và đạo hàm', en: 'Calculus 1 mock exam on limits and derivatives' },
    ],
  },
  {
    name: 'artifactTemplates/quiz-quick', kind: 'QUIZ', key: 'quick',
    title: { vi: 'Kiểm tra nhanh', en: 'Quick check' },
    description: { vi: 'Năm câu dễ để xem đã nhớ những ý chính chưa, làm trong vài phút.', en: 'Five easy questions to see whether the main points stuck, done in minutes.' },
    instructions: 'Questions: 5\nDifficulty: easy', icon: 'zap', tone: 'amber',
    options: { questions: '5', difficulty: 'easy' },
    examples: [
      { vi: 'Kiểm tra nhanh các khái niệm trong chương 1 Mạng máy tính', en: 'Quick check of the concepts in Computer Networks chapter 1' },
      { vi: 'Năm câu về định nghĩa và ký hiệu trong bài giảng Xác suất thống kê tuần này', en: 'Five questions on the definitions and notation in this week’s Probability and Statistics lecture' },
      { vi: 'Ôn nhanh các mốc thời gian trong Lịch sử Đảng chương 2', en: 'Quick revision of the dates in Party History chapter 2' },
    ],
  },
  {
    name: 'artifactTemplates/quiz-deep', kind: 'QUIZ', key: 'deep',
    title: { vi: 'Đào sâu', en: 'Go deeper' },
    description: { vi: 'Mười câu khó về vận dụng và tình huống, dành cho phần đã nắm vững.', en: 'Ten hard questions on application and scenarios, for material already understood.' },
    instructions: 'Questions: 10\nDifficulty: hard', icon: 'trending-up', tone: 'green',
    options: { questions: '10', difficulty: 'hard' },
    examples: [
      { vi: 'Bài tập tình huống về chuẩn hóa cơ sở dữ liệu và phụ thuộc hàm', en: 'Scenario questions on database normalisation and functional dependencies' },
      { vi: 'Mười câu vận dụng định luật Kirchhoff cho mạch điện nhiều vòng', en: 'Ten questions applying Kirchhoff’s laws to multi-loop circuits' },
      { vi: 'Câu hỏi so sánh các thuật toán lập lịch CPU trong Hệ điều hành', en: 'Questions comparing CPU scheduling algorithms in Operating Systems' },
    ],
  },
];
