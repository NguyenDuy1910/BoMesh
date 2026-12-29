'use strict';
/* Assistant modes (D.modes): the built-in mode files the server's ModeRegistry loads
   (backend/bomesh/agent/modes/builtin/<key>.md, frontmatter + instructions). WorkspaceAssistant.modes lists the ones
   available to the caller now, in `order` (features/chat-modes.js `available()` plays that rule: every `requires` module
   on and, for a mode with `templateKind`, that kind's workflow on). New chat renders the list as it is: a tab per mode
   (`title`), the lead line under the heading (`description`), the composer's hint (`placeholder`) and, under it, for a
   mode with `templateKind`, that kind's ListArtifactTemplates entries as its starters, for one without, its `examples`
   (the workspace's own starters replace them). No client code names a mode: adding a
   mode is adding an entry here (a file on the server). The server sends one string per field (the built-ins are
   Vietnamese, shown verbatim); the prototype keeps a language map like data/templates.js — `vi` is the server's text —
   and shows it in the interface language. `skills` and `tools` are the frontmatter the server uses for the mode's turns;
   the prototype's simulated agent (features/chat-agent.js) reads `skills` to know how the mode's turns behave. */
D.modes = [
  {
    key: 'ask', order: 1, requires: [], skills: [],
    title: { vi: 'Hỏi', en: 'Ask' },
    description: { vi: 'Hỏi về tài liệu của tổ chức; câu trả lời dẫn nguồn.', en: 'Ask about your organisation’s documents; every answer cites its sources.' },
    placeholder: { vi: 'Hỏi bất cứ điều gì về tài liệu của tổ chức', en: 'Ask anything about your organisation’s documents' },
    examples: [
      { icon: 'book-open', tone: 'blue', title: { vi: 'Tra cứu quy định', en: 'Look up a rule' }, prompt: { vi: 'Điều kiện để được xét tốt nghiệp là gì?', en: 'What are the conditions for graduation?' } },
      { icon: 'list', tone: 'teal', title: { vi: 'Hỏi thủ tục', en: 'Ask about a procedure' }, prompt: { vi: 'Thủ tục xin nghỉ học tạm thời gồm những bước nào, cần giấy tờ gì?', en: 'What are the steps to take a leave of absence, and which papers are needed?' } },
      { icon: 'file-text', tone: 'green', title: { vi: 'Tóm tắt', en: 'Summarize' }, prompt: { vi: 'Tóm tắt những điểm chính của quy chế đào tạo hiện hành.', en: 'Summarize the main points of the current training regulations.' } },
      { icon: 'table', tone: 'purple', title: { vi: 'So sánh', en: 'Compare' }, prompt: { vi: 'Lập bảng so sánh đào tạo chính quy và đào tạo từ xa về thời gian học, cách học và bằng cấp.', en: 'Make a table comparing full-time and distance programs by duration, way of studying and degree.' } },
      { icon: 'graduation-cap', tone: 'amber', title: { vi: 'Giải thích khái niệm', en: 'Explain a concept' }, prompt: { vi: 'Giải thích các dạng chuẩn 1NF, 2NF, 3NF trong cơ sở dữ liệu, kèm ví dụ.', en: 'Explain the 1NF, 2NF and 3NF normal forms in databases, with examples.' } },
      { icon: 'search', tone: 'orange', title: { vi: 'Tìm tài liệu', en: 'Find documents' }, prompt: { vi: 'Có những tài liệu nào về thực tập và khóa luận tốt nghiệp?', en: 'Which documents cover internships and the graduation thesis?' } },
    ],
  },
  {
    key: 'practice', order: 2, requires: ['work'], skills: ['quiz-writing'], templateKind: 'QUIZ',
    title: { vi: 'Luyện tập', en: 'Practice' },
    description: { vi: 'Tạo bài luyện tập hoặc đề thi thử từ tài liệu, xem giải thích và luyện tiếp phần còn yếu, ngay trong cuộc trò chuyện.', en: 'Make a practice quiz or a mock exam from your documents, see the explanations and keep practising what you missed, all in the conversation.' },
    placeholder: { vi: 'Chủ đề hoặc phần muốn luyện tập, ví dụ: chuẩn hóa cơ sở dữ liệu', en: 'A topic or what to practise, for example database normalization' },
  },
  {
    key: 'report', order: 3, requires: ['work'], skills: ['student-report'], templateKind: 'DRAFT',
    title: { vi: 'Báo cáo', en: 'Report' },
    description: { vi: 'Cùng lên dàn ý rồi viết báo cáo, tiểu luận, khóa luận từ tài liệu; sửa từng chương, từng đoạn khi trò chuyện.', en: 'Outline and write a report, essay or thesis from your documents together; change any chapter or paragraph by saying so.' },
    placeholder: { vi: 'Đề tài hoặc nội dung báo cáo của bạn', en: 'Your topic or what the report is about' },
  },
];

/* What the simulated agent says in a mode's turns (features/chat-agent.js), by the skill the mode loads. The model
   replies in the language the person writes in, so every line has both; `x` holds the turn's own values (titles,
   numbers, the person's words). Each line restates only what the turn did — nothing here claims a change that wasn't
   made, and what the documents don't hold is said, never invented. */
D.agentReplies = {
  'quiz-writing': {
    look: x => ({ vi: `Mình sẽ tìm trong ${x.scope} phần nói về “${x.topic}”.`, en: `I’ll look through ${x.scope} for “${x.topic}”.` }),
    attached: x => ({ vi: `Mình sẽ đọc ${x.n} tài liệu bạn chọn rồi soạn câu hỏi từ đó.`, en: `I’ll read the ${x.n === 1 ? 'document' : `${x.n} documents`} you chose and write the questions from ${x.n === 1 ? 'it' : 'them'}.` }),
    found: x => ({ vi: `“${x.doc}” có đủ nội dung để soạn đề. Mỗi câu sẽ kèm đoạn trích làm nguồn.`, en: `“${x.doc}” holds enough to write from. Each question will quote the passage it comes from.` }),
    general: x => ({ vi: `Chưa có tài liệu nào bạn được đọc nói kỹ về “${x.topic}”, nên câu hỏi sẽ dựa trên kiến thức chung và ghi rõ là không có nguồn.`, en: `None of the documents you can read covers “${x.topic}” closely, so the questions come from general knowledge and say they have no source.` }),
    clarify: () => ({ vi: 'Bạn muốn luyện phần nào? Gõ một chủ đề, gửi đề thi hay bài giảng, hoặc chọn một tài liệu bạn vừa đọc.', en: 'What would you like to practise? Type a topic, send an exam paper or a lecture, or pick a document you just read.' }),
    start: x => ({
      vi: `Mình đang soạn **${x.title}**: ${x.count ? `${x.count} câu` : 'đủ số câu tài liệu cho phép (tối đa 15)'}, mức ${{ easy: 'dễ', balanced: 'cân bằng', hard: 'khó' }[x.mix]}, ${x.minutes ? `thi thử ${x.minutes} phút` : 'luyện tập (xem đáp án ngay sau mỗi câu)'}. Câu nào cũng có đáp án và lời giải thích. Mở thẻ bên dưới khi bài sẵn sàng; muốn đổi gì cứ nói, ví dụ “câu 2 khó hơn” hay “thêm 5 câu”.`,
      en: `I’m writing **${x.title}**: ${x.count ? `${x.count} questions` : 'as many questions as the documents support (up to 15)'}, ${x.mix} difficulty, ${x.minutes ? `a ${x.minutes}-minute mock exam` : 'practice (each answer is shown right after the question)'}. Every question has its answer and an explanation. Open the card below when it’s ready; to change anything, just say so — for example “make question 2 harder” or “add 5 questions”.`,
    }),
    startStaff: x => ({
      vi: `Mình đang soạn **${x.title}** cho sinh viên ${x.space}: ${x.count ? `${x.count} câu` : 'đủ số câu tài liệu cho phép (tối đa 15)'}, mức ${{ easy: 'dễ', balanced: 'cân bằng', hard: 'khó' }[x.mix]}, mỗi câu có đáp án, lời giải thích và nguồn. Bài là bản nháp, chỉ nhóm giảng dạy thấy; khi xong, mở thẻ bên dưới để xem lại rồi bấm **Đăng lên ${x.code}**. Muốn sửa câu nào cứ nói ở đây.`,
      en: `I’m writing **${x.title}** for the students of ${x.space}: ${x.count ? `${x.count} questions` : 'as many questions as the documents support (up to 15)'}, ${x.mix} difficulty, each with its answer, an explanation and its source. It’s a draft only the teaching team sees; once it’s ready, open the card below to review it, then choose **Publish to ${x.code}**. Ask for any change here.`,
    }),
    busy: () => ({ vi: 'Đề vẫn đang được soạn nên chưa sửa được. Đợi thẻ bên dưới báo sẵn sàng rồi nói lại nhé.', en: 'The quiz is still being written, so it can’t be changed yet. Ask again once the card below says it’s ready.' }),
    replaced: x => ({
      vi: `Mình đang thay câu ${x.n} bằng một câu ${{ harder: 'khó hơn', easier: 'dễ hơn' }[x.level] || 'khác'} về ${x.topic}: “${x.q}” Các câu khác giữ nguyên.`,
      en: `I’m replacing question ${x.n} with ${{ harder: 'a harder', easier: 'an easier' }[x.level] || 'another'} question on ${x.topic}: “${x.q}” Every other question stays as it is.`,
    }),
    noReplace: x => ({
      vi: `Tài liệu không còn câu nào ${{ harder: 'khó hơn', easier: 'dễ hơn' }[x.level] || 'khác'} để thay câu ${x.n}, nên mình giữ nguyên. Gửi thêm tài liệu có bài tập rồi nói lại nhé.`,
      en: `The documents hold no ${{ harder: 'harder', easier: 'easier' }[x.level] || 'other'} question to put in place of question ${x.n}, so it stays as it is. Send another document with exercises and ask again.`,
    }),
    added: x => ({
      vi: `Mình đang thêm ${x.k} câu vào cuối đề${x.k < x.asked ? ` — tài liệu chỉ còn đủ cho ${x.k} câu, không phải ${x.asked}, và mình không bịa thêm` : ''}.`,
      en: `I’m adding ${x.k} ${x.k === 1 ? 'question' : 'questions'} at the end${x.k < x.asked ? ` — the documents hold enough for ${x.k}, not ${x.asked}, and none is made up` : ''}.`,
    }),
    noAdd: () => ({ vi: 'Tài liệu đã dùng hết câu hỏi có thể soạn; mình không bịa thêm. Gửi thêm tài liệu để có thêm câu.', en: 'Every question the documents support is already in the quiz, and none is made up. Send another document to get more.' }),
    removed: x => ({ vi: `Mình đang bỏ câu ${x.n}; đề còn ${x.left} câu.`, en: `I’m removing question ${x.n}; ${x.left} questions are left.` }),
    keepOne: () => ({ vi: 'Đề cần ít nhất một câu nên mình không bỏ câu cuối cùng.', en: 'A quiz keeps at least one question, so the last one stays.' }),
    explain: x => ({
      vi: `**Câu ${x.n}.** ${x.q}\n\nĐáp án đúng là **${x.letter}. ${x.option}**. ${x.explain}${x.cited ? ' [1]' : ''}`,
      en: `**Question ${x.n}.** ${x.q}\n\nThe right answer is **${x.letter}. ${x.option}**. ${x.explain}${x.cited ? ' [1]' : ''}`,
    }),
    missing: x => ({ vi: `Đề chỉ có ${x.total} câu, không có câu ${x.n}.`, en: `The quiz has ${x.total} questions; there is no question ${x.n}.` }),
    help: () => ({ vi: 'Mình có thể thay một câu (khó hơn, dễ hơn), thêm câu, bỏ câu hoặc giải thích một câu. Bạn muốn sửa gì?', en: 'I can replace a question (harder or easier), add questions, remove one or explain one. What would you like to change?' }),
  },
  'student-report': {
    look: x => ({ vi: `Mình sẽ tìm trong ${x.scope} tài liệu về “${x.topic}” để làm nguồn.`, en: `I’ll look through ${x.scope} for documents on “${x.topic}” to write from.` }),
    attached: x => ({ vi: `Mình sẽ đọc ${x.n} tài liệu bạn chọn rồi viết từ đó.`, en: `I’ll read the ${x.n === 1 ? 'document' : `${x.n} documents`} you chose and write from ${x.n === 1 ? 'it' : 'them'}.` }),
    found: x => ({ vi: `${x.docs} có nội dung về đề tài này; mình dùng làm nguồn và trích dẫn.`, en: `${x.docs} cover this topic; I’ll write from them and cite them.` }),
    general: () => ({ vi: 'Chưa có tài liệu nào bạn được đọc nói về đề tài này, nên những mục cần nguồn sẽ để trống, đánh dấu [CẦN BỔ SUNG].', en: 'None of the documents you can read covers this topic yet, so the sections that need sources stay empty, marked [TO ADD].' }),
    plan: x => ({
      vi: `Mình dựng dàn ý ${x.type ? `kiểu ${x.type}` : 'theo đúng loại báo cáo'} rồi viết lần lượt từng chương. Phần chỉ bạn mới biết — kết quả, số liệu, lời cảm ơn — để trống, đánh dấu [CẦN BỔ SUNG].`,
      en: `I’ll outline it ${x.type ? `as a ${x.type.toLowerCase()}` : 'to the right report type'}, then write it chapter by chapter. What only you know — results, measurements, acknowledgements — stays empty, marked [TO ADD].`,
    }),
    clarify: () => ({ vi: 'Báo cáo của bạn về đề tài gì, cho môn hay loại báo cáo nào? Nếu đã có bản nháp, gửi kèm để mình viết tiếp phần còn trống.', en: 'What is your report about, and for which course or kind of report? If you have a draft, send it and I’ll write only what is still empty.' }),
    start: x => ({
      vi: `Mình đang viết **${x.title}**. Dàn ý được lưu ngay, rồi từng chương lần lượt; mở thẻ bên dưới để theo dõi. Muốn sửa gì cứ nói, ví dụ “viết lại mục 2.1 ngắn hơn”.`,
      en: `I’m writing **${x.title}**. The outline is saved first, then each chapter in turn; open the card below to follow it. To change anything, just say so — for example “rewrite section 2.1 shorter”.`,
    }),
    continueDraft: x => ({ vi: `Mình giữ nguyên chữ của bạn trong “${x.file}” và chỉ viết những mục còn trống.`, en: `Your text in “${x.file}” stays as you wrote it; only the empty sections are written.` }),
    busy: () => ({ vi: 'Báo cáo vẫn đang được viết nên chưa sửa được. Đợi thẻ bên dưới báo xong rồi nói lại nhé.', en: 'The report is still being written, so it can’t be changed yet. Ask again once the card below says it’s done.' }),
    shortened: x => ({ vi: `Mình đang rút gọn mục **${x.head}**: giữ những đoạn và câu đầu, bỏ phần sau, không thêm ý mới. Các mục khác không đổi.`, en: `I’m making **${x.head}** shorter: its first paragraphs and sentences stay, the rest goes, and nothing new is added. Nothing else changes.` }),
    rewritten: x => ({ vi: `Mình đang viết lại mục **${x.head}** từ các tài liệu nguồn. Các mục khác không đổi.`, en: `I’m writing **${x.head}** again from the sources. Nothing else changes.` }),
    asShort: x => ({ vi: `Mục **${x.head}** đã ngắn nhất có thể mà vẫn đủ ý, nên mình giữ nguyên.`, en: `**${x.head}** is already as short as it can be, so it stays as it is.` }),
    noSection: x => ({ vi: `Báo cáo không có mục ${x.n}. Các mục hiện có: ${x.list}.`, en: `The report has no section ${x.n}. Its sections: ${x.list}.` }),
    continuing: x => ({ vi: `Mình đang viết tiếp ${x.n} mục còn trống; những gì đã có giữ nguyên.`, en: `I’m writing the ${x.n === 1 ? 'section' : `${x.n} sections`} still empty; everything already written stays.` }),
    nothingEmpty: () => ({ vi: 'Mọi mục đều đã có nội dung, không còn mục nào trống để viết tiếp.', en: 'Every section already has text; nothing is left empty to write.' }),
    help: () => ({ vi: 'Mình có thể viết lại một mục, viết một mục ngắn hơn hoặc viết tiếp những mục còn trống. Bạn muốn sửa gì?', en: 'I can write a section again, make a section shorter or write the sections still empty. What would you like to change?' }),
  },
};
