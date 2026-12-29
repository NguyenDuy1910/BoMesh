import { defineMessages } from "@/i18n/messages";
import { fmtNum } from "@/lib/format";

/** Samples (`modules/samples`): on New chat before a person has work of their own, in empty screens, `/samples` and a sample's page. */
const vi = {
  tag: "Mẫu",
  title: "Mẫu",
  kinds: { QUIZ: "Luyện tập", ANSWER: "Hỏi", REPORT: "Báo cáo" },
  setup: {
    questions: (n: number) => `${fmtNum(n)} câu`,
    level: { EASY: "mức dễ", BALANCED: "mức vừa", HARD: "mức khó" },
    minutes: (n: number) => `${fmtNum(n)} phút`,
  },
  /** The request that fills the composer for the person's own file. */
  request: {
    quiz: ({ setup }: { setup: string }) => `Tạo đề ${setup}, từ tệp đính kèm.`,
    report: ({ type }: { type: string }) => `Viết ${type} từ tệp đính kèm.`,
    anyReport: "báo cáo",
  },
  card: {
    open: "Mở",
    takeAll: "Làm cả đề",
    take: "Làm thử",
    /** Before the source's name. */
    firstOf: ({ total }: { total: number }) => `Câu 1/${total}, từ`,
    right: "Đúng rồi",
    wrong: ({ letter }: { letter: string }) => `Chưa đúng. Đáp án là ${letter}.`,
    formats: "Word, PDF",
    /** An accessible name: what opens. */
    named: ({ action, title }: { action: string; title: string }) => `${action}: ${title}`,
  },
  home: {
    title: "Xem thử với tài liệu mẫu",
    myFile: "Dùng tài liệu của tôi",
    hide: "Ẩn",
    hidden: "Đã ẩn mẫu",
    others: "Mẫu khác",
    see: "Xem mẫu",
    choose: "Chọn tệp",
    quiz: {
      title: "Tạo đề như vậy từ tài liệu của bạn",
      scored: ({ right, total }: { right: number; total: number }) => `Bạn vừa làm đề mẫu, đúng ${right}/${total} câu.`,
      seen: "Bạn vừa xem đề mẫu.",
      keeps: ({ setup }: { setup: string }) => `Giữ nguyên cấu hình: ${setup}.`,
      again: "Xem lại đề mẫu",
    },
    answer: {
      title: "Hỏi như vậy trên tài liệu của bạn",
      desc: "Bạn vừa xem câu trả lời mẫu. Câu trả lời từ tệp của bạn cũng ghi rõ lấy từ trang nào.",
      again: "Xem lại câu trả lời mẫu",
    },
    report: {
      title: "Viết báo cáo như vậy từ tài liệu của bạn",
      desc: "Bạn vừa xem báo cáo mẫu. Tệp của bạn được viết theo cùng loại báo cáo.",
      again: "Xem lại báo cáo mẫu",
    },
  },
  page: {
    home: "Trang chủ",
    useMyFile: "Làm với tệp của tôi",
    again: "Tạo lại",
    edit: "Chỉnh sửa",
    download: "Tải xuống",
    downloadPdf: "Tải PDF",
    downloadWord: "Tải Word",
    more: "Thêm",
    source: "Tài liệu nguồn",
    pages: (n: number) => `${fmtNum(n)} trang`,
    pageOf: ({ page, total }: { page: number; total: number }) => `Trang ${page}/${total}`,
    hint: "Trả lời xong, đoạn chứa đáp án được đánh dấu tại đây.",
    passages: "Các đoạn được trích",
    previous: "Đoạn trước",
    next: "Đoạn sau",
    openingSource: "Đang mở tài liệu",
    openingReport: "Đang mở báo cáo",
    report: "Báo cáo",
    goneTitle: "Không có mẫu này",
    goneDesc: "Có thể mẫu đã được thay bằng mẫu khác.",
    all: "Xem tất cả mẫu",
  },
  list: {
    emptyTitle: "Chưa có mẫu nào",
    emptyDesc: "Bạn có thể bắt đầu với tài liệu của mình trong Trò chuyện mới.",
    newChat: "Trò chuyện mới",
  },
  /** Empty member screens: what the feature gives, then the two ways on. */
  empty: {
    try: "Thử với mẫu",
    useMyFile: "Dùng tệp của tôi",
    work: {
      title: "Đề luyện tập và báo cáo của bạn nằm ở đây",
      desc: "Đề luyện tập, đề thi thử và báo cáo bạn tạo trong Trò chuyện mới. Mở lại bất cứ lúc nào để làm lại, chỉnh sửa hoặc tải xuống.",
      action: "Tạo từ tệp của tôi",
    },
    browse: {
      title: "Chưa có tài liệu nào ở đây",
      desc: "Tài liệu tổ chức công bố sẽ nằm ở đây để tìm, đọc và hỏi. Trong lúc chờ, bạn xem một câu trả lời có nguồn hoặc dùng tệp của mình.",
    },
    files: {
      title: "Hỏi và luyện tập trên tệp của bạn",
      desc: "Tải lên bài giảng, đề cương hoặc bản nháp để hỏi, tạo đề luyện tập và viết báo cáo. Chỉ bạn xem được.",
      action: "Tải lên",
    },
    saved: {
      title: "Giữ lại tài liệu bạn hay mở",
      desc: "Chọn biểu tượng dấu trang trên một tài liệu để giữ tài liệu đó ở đây.",
      find: "Tìm tài liệu",
    },
    search: {
      title: "Chưa có tài liệu để tìm",
      desc: "Tìm kiếm xem trong tài liệu của tổ chức và các cuộc trò chuyện của bạn. Khi chưa có tài liệu nào, bạn vẫn hỏi được trên tệp của mình.",
    },
    map: {
      title: "Bản đồ vẽ các tài liệu của tổ chức",
      desc: "Mọi tài liệu đã công bố, xếp theo chủ đề, để bạn thấy có những gì và mở ngay từ đó. Hiện chưa có tài liệu nào được công bố.",
    },
  },
};

export const samplesText = defineMessages(vi, {
  tag: "Sample",
  title: "Samples",
  kinds: { QUIZ: "Practice", ANSWER: "Ask", REPORT: "Report" },
  setup: {
    questions: (n) => (n === 1 ? "1 question" : `${fmtNum(n)} questions`),
    level: { EASY: "easy", BALANCED: "balanced", HARD: "hard" },
    minutes: (n) => (n === 1 ? "1 minute" : `${fmtNum(n)} minutes`),
  },
  request: {
    quiz: ({ setup }) => `Make a quiz from the attached file: ${setup}.`,
    report: ({ type }) => `Write a ${type} from the attached file.`,
    anyReport: "report",
  },
  card: {
    open: "Open",
    takeAll: "Take it all",
    take: "Take it",
    firstOf: ({ total }) => `Question 1 of ${total}, from`,
    right: "That’s right",
    wrong: ({ letter }) => `Not quite. The answer is ${letter}.`,
    formats: "Word, PDF",
    named: ({ action, title }) => `${action}: ${title}`,
  },
  home: {
    title: "Try it with a sample document",
    myFile: "Use my own document",
    hide: "Hide",
    hidden: "Samples hidden",
    others: "More samples",
    see: "See samples",
    choose: "Choose a file",
    quiz: {
      title: "Make a quiz like that from your document",
      scored: ({ right, total }) => `You got ${right} of ${total} right on the sample.`,
      seen: "You just looked at the sample quiz.",
      keeps: ({ setup }) => `Same setup: ${setup}.`,
      again: "See the sample quiz again",
    },
    answer: {
      title: "Ask that about your own document",
      desc: "You just read the sample answer. Answers from your file also show the page they come from.",
      again: "See the sample answer again",
    },
    report: {
      title: "Write a report like that from your document",
      desc: "You just read the sample report. Yours follows the same kind of report.",
      again: "See the sample report again",
    },
  },
  page: {
    home: "Home",
    useMyFile: "Use my file",
    again: "Make it again",
    edit: "Edit a copy",
    download: "Download",
    downloadPdf: "Download PDF",
    downloadWord: "Download Word",
    more: "More",
    source: "Source document",
    pages: (n) => (n === 1 ? "1 page" : `${fmtNum(n)} pages`),
    pageOf: ({ page, total }) => `Page ${page} of ${total}`,
    hint: "Answer the question and the passage it comes from is marked here.",
    passages: "Cited passages",
    previous: "Previous passage",
    next: "Next passage",
    openingSource: "Opening the document",
    openingReport: "Opening the report",
    report: "Report",
    goneTitle: "This sample isn’t available",
    goneDesc: "It may have been replaced by another one.",
    all: "See all samples",
  },
  list: {
    emptyTitle: "No samples here",
    emptyDesc: "You can start with your own document in New chat.",
    newChat: "New chat",
  },
  empty: {
    try: "Try a sample",
    useMyFile: "Use my file",
    work: {
      title: "Your quizzes and reports are kept here",
      desc: "Practice quizzes, mock exams and reports you make in New chat. Open them again any time to redo, edit or download.",
      action: "Make one from my file",
    },
    browse: {
      title: "No documents here yet",
      desc: "Documents your organisation publishes are listed here, to search, read and ask about. Until then, see an answer with its source, or use your own file.",
    },
    files: {
      title: "Ask and practise on your own files",
      desc: "Upload lecture notes, outlines or drafts to ask about them, make quizzes and write reports. Only you can see them.",
      action: "Upload",
    },
    saved: {
      title: "Keep the documents you come back to",
      desc: "Select the bookmark on a document and it stays here.",
      find: "Find a document",
    },
    search: {
      title: "Nothing to search yet",
      desc: "Search looks through your organisation’s documents and your conversations. Until documents are published, you can still ask about a file of yours.",
    },
    map: {
      title: "The map draws your organisation’s documents",
      desc: "Every published document by topic, so you see what there is and open it from there. Nothing is published yet.",
    },
  },
});
