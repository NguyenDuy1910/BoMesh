import { defineMessages } from "@/i18n/messages";
import { fmtNum } from "@/lib/format";

/** Samples (`modules/samples`): on New chat before a person has work of their own, in empty screens, `/samples` and a sample's page. */
const vi = {
  tag: "Mẫu",
  title: "Mẫu",
  /** The real documents under New chat's composer once a quick start is pressed. */
  documents: { back: "Quay lại các dạng bài", finished: "Xem mẫu làm sẵn" },
  /** Ask, before the person has anything of their own. */
  questions: { title: "Hỏi thử trên tài liệu thật", finished: "Xem câu trả lời mẫu" },
  see: "Xem mẫu",
  myFile: "Dùng tài liệu của tôi",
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
    take: "Làm thử",
    formats: "Word, PDF",
    report: ({ pages }: { pages: number }) => `${fmtNum(pages)} trang, Word và PDF`,
    /** An accessible name: what opens. */
    named: ({ action, title }: { action: string; title: string }) => `${action}: ${title}`,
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
  documents: { back: "Back to quick starts", finished: "See a finished one" },
  questions: { title: "Try a question on a real document", finished: "See the finished answer" },
  see: "See samples",
  myFile: "Use my own document",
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
    take: "Take it",
    formats: "Word, PDF",
    report: ({ pages }) => `${fmtNum(pages)} pages, Word and PDF`,
    named: ({ action, title }) => `${action}: ${title}`,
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
