---
key: project
order: 2
icon: layers
tone: orange
label: {vi: "Đồ án, tiểu luận chuyên ngành", en: Project report or essay}
description:
  vi: Đồ án môn học, đồ án chuyên ngành hoặc tiểu luận 25–50 trang, ba đến năm chương, xây dựng một sản phẩm hoặc lập luận một vấn đề.
  en: A 25–50 page subject project or essay, three to five chapters, that builds something or argues a question.
examples:
  - vi: Đồ án xây dựng ứng dụng đặt lịch khám bệnh trực tuyến bằng React và Node.js
    en: Project building an online medical appointment app with React and Node.js
  - vi: Đồ án thiết kế hệ thống điều khiển nhà thông minh với ESP32 và MQTT
    en: Project designing a smart home control system with ESP32 and MQTT
  - vi: Tiểu luận về tác động của thương mại điện tử đến hành vi mua sắm của sinh viên
    en: Essay on the effect of e-commerce on students' shopping behaviour
cover: [school, faculty, course, title, supervisor, class_code, students, place_date]
front: [contents, figures, tables, abbreviations]
chapters: [3, 5]
assists:
  - scope: SECTION
    label: {vi: "Viết thành bảng yêu cầu", en: "Make a requirements table"}
    instruction:
      vi: "Chuyển các yêu cầu nêu trong mục này thành bảng: mã, yêu cầu, loại (chức năng hoặc phi chức năng), mức ưu tiên. Không thêm yêu cầu mới; mức ưu tiên chưa nêu thì để chỗ cần bổ sung."
      en: "Turn the requirements of this section into a table: id, requirement, kind (functional or non-functional), priority. Add no requirement; leave a gap for a priority that is not stated."
  - scope: PASSAGE
    label: {vi: "Nêu lý do lựa chọn", en: "Justify the choice"}
    instruction:
      vi: "Bổ sung lý do chọn giải pháp hoặc công nghệ nêu trong đoạn này: đáp ứng yêu cầu nào, hơn phương án khác ở điểm nào."
      en: "Add why the solution or technology of this passage was chosen: which requirement it meets and where it beats the alternatives."
  - scope: PASSAGE
    label: {vi: "So sánh các phương án", en: "Compare the options"}
    instruction:
      vi: "Lập bảng so sánh các phương án nêu trong đoạn này theo những tiêu chí quan trọng với đề tài, kèm một câu nhận xét sau bảng."
      en: "Make a table comparing the options of this passage on the criteria that matter to the project, with one sentence of comment after it."
  - scope: PASSAGE
    label: {vi: "Thêm phản biện", en: "Add a counterargument"}
    instruction:
      vi: "Thêm một ý kiến trái chiều hợp lý với lập luận của đoạn này và trả lời ngắn gọn ý kiến đó."
      en: "Add one reasonable objection to the argument of this passage and answer it briefly."
  - scope: SECTION
    label: {vi: "Nêu hạn chế", en: "State the limits"}
    instruction:
      vi: "Thêm một đoạn ngắn nêu các hạn chế của giải pháp hoặc lập luận trong mục này và hướng khắc phục, chỉ dựa trên nội dung đã có."
      en: "Add a short paragraph on the limits of the solution or argument of this section and how to overcome them, only from what is already there."
---

# Specialised project or essay

A project of one subject area (đồ án môn học, đồ án chuyên ngành) or an essay
(tiểu luận), 25 to 50 pages. A project builds something; an essay argues a
position from the literature — read the request to tell which.

Structure of a project:

- Introduction (unnumbered): the problem, why it matters, aim, scope, method,
  structure.
- Chapter 1 — background: the domain, the theory and the technologies used.
- Chapter 2 — requirements and analysis of the problem.
- Chapter 3 — design: architecture, data, main algorithms or processes.
- Chapter 4 — implementation and results: what was built, tested and
  measured. The student's own: gaps with what to add.
- Conclusion (unnumbered): results against the aim, limits, further work.

Structure of an essay: introduction; a chapter on the concepts and the state
of the question; one or two chapters of analysis, each a clear step of the
argument; a chapter of discussion or recommendations; conclusion.

Three to five numbered chapters, two to four sections each. Add
`assignments` to the front parts for a team.
