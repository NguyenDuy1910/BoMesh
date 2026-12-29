---
key: course
order: 1
icon: book-open
tone: blue
label: {vi: Báo cáo môn học, en: Course report}
description:
  vi: Bài báo cáo 15–30 trang cho một môn học, hai đến bốn chương, từ lý thuyết của môn đến bài làm.
  en: A 15–30 page report for one course, two to four chapters, from the course theory to the work itself.
examples:
  - vi: Báo cáo môn Cơ sở dữ liệu về thiết kế cơ sở dữ liệu quản lý điểm sinh viên
    en: Database course report on designing a student grade database
  - vi: Báo cáo môn Mạng máy tính về mô phỏng mạng LAN cho văn phòng nhỏ bằng Packet Tracer
    en: Computer Networks course report on simulating a small office LAN in Packet Tracer
  - vi: Báo cáo môn Kinh tế vi mô về phân tích cung cầu thị trường cà phê Việt Nam
    en: Microeconomics course report analysing supply and demand in the Vietnamese coffee market
cover: [school, faculty, course, title, supervisor, class_code, students, place_date]
front: [contents, figures, tables, abbreviations]
chapters: [2, 4]
assists:
  - scope: SECTION
    label: {vi: "Thêm ví dụ minh họa", en: "Add a worked example"}
    instruction:
      vi: "Thêm một ví dụ cụ thể, ngắn, minh họa cho khái niệm hoặc phương pháp chính của mục này; giữ nguyên phần đã viết."
      en: "Add one short, concrete example of the main concept or method of this section; keep what is already written."
  - scope: PASSAGE
    label: {vi: "Giải thích dễ hiểu hơn", en: "Explain more simply"}
    instruction:
      vi: "Giải thích lại đoạn này dễ hiểu hơn cho người mới học môn, giữ đúng thuật ngữ và không bỏ ý nào."
      en: "Explain this passage more simply for someone new to the course, keeping the terms exact and every point."
  - scope: PASSAGE
    label: {vi: "Nối lý thuyết với bài làm", en: "Link theory to the work"}
    instruction:
      vi: "Thêm một đến hai câu nối phần lý thuyết này với bài toán của báo cáo: nó được dùng để làm gì trong bài làm."
      en: "Add one or two sentences that link this theory to the report's problem: what it is used for in the work."
  - scope: PASSAGE
    label: {vi: "Thành các bước", en: "Turn into steps"}
    instruction:
      vi: "Trình bày lại quy trình hoặc cách làm trong đoạn này thành danh sách các bước theo thứ tự, mỗi bước một câu."
      en: "Present the procedure in this passage as an ordered list of steps, one sentence each."
---

# Course report

A report for one course, by one student or a small team, usually 15 to 30
pages. When the request names a team, add `assignments` (the table of who did
what) to the front parts.

Structure:

- Introduction (unnumbered): the assignment, the aim, the scope, how the
  report is organised.
- Chapter 1 — the theory the assignment rests on: only the concepts the later
  chapters use, from the course material.
- Chapter 2 — the work itself: analysis, design or solution of the assigned
  problem, with its tables and diagrams.
- Chapter 3 (when the assignment has one) — implementation, experiment or
  evaluation. What was run and measured is the student's: gaps.
- Conclusion (unnumbered): what was done, limits, what could follow.

Two to four numbered chapters, two to four sections each.
