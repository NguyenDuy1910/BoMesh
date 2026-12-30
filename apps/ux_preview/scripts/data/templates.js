'use strict';
/* Artifact templates (D.templates): what ListArtifactTemplates returns (api_design.md › Library › ArtifactTemplate),
   read by the server at startup from the skills' profile files — student-report/reference/types/*.md (kind DRAFT) and
   quiz-writing/reference/templates/*.md (kind QUIZ). Same keys and texts as those files, so the New chat tabs show the
   same cards the web will. Static for the deployment: never persisted, never edited in the prototype. A title,
   description or example is a map of language → text, shown in the interface language (never translated by vi.js).
   `assists`: the quick requests this type of document adds to the editor's assistant box (scope SECTION or PASSAGE).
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
    assists: [
      { scope: 'SECTION', label: { vi: 'Thêm ví dụ minh họa', en: 'Add a worked example' }, instruction: { vi: 'Thêm một ví dụ cụ thể, ngắn, minh họa cho khái niệm hoặc phương pháp chính của mục này; giữ nguyên phần đã viết.', en: 'Add one short, concrete example of the main concept or method of this section; keep what is already written.' } },
      { scope: 'PASSAGE', label: { vi: 'Giải thích dễ hiểu hơn', en: 'Explain more simply' }, instruction: { vi: 'Giải thích lại đoạn này dễ hiểu hơn cho người mới học môn, giữ đúng thuật ngữ và không bỏ ý nào.', en: 'Explain this passage more simply for someone new to the course, keeping the terms exact and every point.' } },
      { scope: 'PASSAGE', label: { vi: 'Nối lý thuyết với bài làm', en: 'Link theory to the work' }, instruction: { vi: 'Thêm một đến hai câu nối phần lý thuyết này với bài toán của báo cáo: nó được dùng để làm gì trong bài làm.', en: 'Add one or two sentences that link this theory to the report’s problem: what it is used for in the work.' } },
      { scope: 'PASSAGE', label: { vi: 'Thành các bước', en: 'Turn into steps' }, instruction: { vi: 'Trình bày lại quy trình hoặc cách làm trong đoạn này thành danh sách các bước theo thứ tự, mỗi bước một câu.', en: 'Present the procedure in this passage as an ordered list of steps, one sentence each.' } },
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
    assists: [
      { scope: 'SECTION', label: { vi: 'Viết thành bảng yêu cầu', en: 'Make a requirements table' }, instruction: { vi: 'Chuyển các yêu cầu nêu trong mục này thành bảng: mã, yêu cầu, loại (chức năng hoặc phi chức năng), mức ưu tiên. Không thêm yêu cầu mới; mức ưu tiên chưa nêu thì để chỗ cần bổ sung.', en: 'Turn the requirements of this section into a table: id, requirement, kind (functional or non-functional), priority. Add no requirement; leave a gap for a priority that is not stated.' } },
      { scope: 'PASSAGE', label: { vi: 'Nêu lý do lựa chọn', en: 'Justify the choice' }, instruction: { vi: 'Bổ sung lý do chọn giải pháp hoặc công nghệ nêu trong đoạn này: đáp ứng yêu cầu nào, hơn phương án khác ở điểm nào.', en: 'Add why the solution or technology of this passage was chosen: which requirement it meets and where it beats the alternatives.' } },
      { scope: 'PASSAGE', label: { vi: 'So sánh các phương án', en: 'Compare the options' }, instruction: { vi: 'Lập bảng so sánh các phương án nêu trong đoạn này theo những tiêu chí quan trọng với đề tài, kèm một câu nhận xét sau bảng.', en: 'Make a table comparing the options of this passage on the criteria that matter to the project, with one sentence of comment after it.' } },
      { scope: 'PASSAGE', label: { vi: 'Thêm phản biện', en: 'Add a counterargument' }, instruction: { vi: 'Thêm một ý kiến trái chiều hợp lý với lập luận của đoạn này và trả lời ngắn gọn ý kiến đó.', en: 'Add one reasonable objection to the argument of this passage and answer it briefly.' } },
      { scope: 'SECTION', label: { vi: 'Nêu hạn chế', en: 'State the limits' }, instruction: { vi: 'Thêm một đoạn ngắn nêu các hạn chế của giải pháp hoặc lập luận trong mục này và hướng khắc phục, chỉ dựa trên nội dung đã có.', en: 'Add a short paragraph on the limits of the solution or argument of this section and how to overcome them, only from what is already there.' } },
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
    assists: [
      { scope: 'SECTION', label: { vi: 'Nêu rõ khoảng trống nghiên cứu', en: 'State the research gap' }, instruction: { vi: 'Thêm một đoạn nêu rõ khoảng trống nghiên cứu: các công trình được nhắc trong mục này đã làm được gì, còn thiếu gì, và khóa luận giải quyết phần nào.', en: 'Add a paragraph that states the research gap: what the works named in this section achieved, what is missing, and which part the thesis addresses.' } },
      { scope: 'PASSAGE', label: { vi: 'Chuyển sang văn phong học thuật', en: 'Make the tone academic' }, instruction: { vi: 'Viết lại đoạn này theo văn phong học thuật: khách quan, chính xác, không khẩu ngữ, không cường điệu; giữ nguyên mọi ý và số liệu.', en: 'Rewrite this passage in an academic tone: objective and precise, no colloquial or inflated wording; keep every point and figure.' } },
      { scope: 'PASSAGE', label: { vi: 'Thành bảng so sánh', en: 'Turn into a comparison table' }, instruction: { vi: 'Chuyển các phương pháp hoặc công trình nêu trong đoạn này thành bảng so sánh theo tiêu chí, có câu dẫn trước bảng và một câu nhận xét sau bảng.', en: 'Turn the methods or works of this passage into a comparison table by criteria, with a sentence that introduces it and one of comment after it.' } },
      { scope: 'PASSAGE', label: { vi: 'Làm chặt lập luận', en: 'Tighten the argument' }, instruction: { vi: 'Làm chặt lập luận của đoạn này: nêu luận điểm trước, rồi căn cứ, rồi điều rút ra; bỏ ý lặp, không thêm dữ kiện mới.', en: 'Tighten the argument of this passage: the claim first, then its support, then what follows; drop repetition and add no new fact.' } },
      { scope: 'SECTION', label: { vi: 'Tóm lại và dẫn sang mục sau', en: 'Close and lead on' }, instruction: { vi: 'Viết một đoạn ngắn tóm lại điều mục này đã xác lập và dẫn sang mục kế tiếp trong dàn ý; giữ nguyên phần đã viết.', en: 'Write a short paragraph that sums up what this section established and leads to the next one in the outline; keep what is already written.' } },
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
    assists: [
      { scope: 'SECTION', label: { vi: 'Mô tả công việc theo tuần', en: 'Describe the work by week' }, instruction: { vi: 'Lập bảng công việc thực tập theo tuần: tuần, công việc, công cụ sử dụng, kết quả. Chỉ dùng điều đã có trong báo cáo, ô nào chưa có thông tin thì để chỗ cần bổ sung.', en: 'Make a table of the internship work by week: week, task, tools, result. Use only what the report already says and leave a gap in every cell without information.' } },
      { scope: 'PASSAGE', label: { vi: 'Nêu rõ vai trò của em', en: 'State my own role' }, instruction: { vi: 'Viết lại đoạn này để thấy rõ phần việc sinh viên trực tiếp làm và phần việc của nhóm hoặc đơn vị; điều gì chưa rõ thì để chỗ cần bổ sung.', en: 'Rewrite this passage so that what the student did in person is clear from what the team or the organisation did; leave a gap where it is not clear.' } },
      { scope: 'PASSAGE', label: { vi: 'Rút ra bài học', en: 'Draw the lesson' }, instruction: { vi: 'Thêm hai đến ba câu rút ra bài học và kỹ năng từ công việc vừa mô tả, chỉ dựa trên những gì đoạn này nói.', en: 'Add two or three sentences on the lesson and the skills this work brought, only from what the passage says.' } },
      { scope: 'PASSAGE', label: { vi: 'Liên hệ kiến thức đã học', en: 'Relate to the studies' }, instruction: { vi: 'Thêm một đến hai câu liên hệ công việc trong đoạn này với kiến thức hoặc môn học ở trường có liên quan.', en: 'Add one or two sentences relating the work in this passage to the relevant theory or course from the studies.' } },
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
      { vi: 'Kiểm tra giữa kỳ môn Kinh tế vi mô về cung, cầu và độ co giãn', en: 'Microeconomics mid-term on supply, demand and elasticity' },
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
      { vi: 'Năm câu về định nghĩa và ký hiệu cơ bản của Xác suất thống kê', en: 'Five questions on the basic definitions and notation of Probability and Statistics' },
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
