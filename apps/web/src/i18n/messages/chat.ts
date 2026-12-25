import { defineMessages } from "@/i18n/messages"; // never `from "."`: the test resolver needs the alias
import { fmtNum } from "@/lib/format";

/**
 * Chat (New chat, a conversation's thread, the answer and its flow, sharing a conversation, feedback, downloads).
 * Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  common: {
    cancel: "Hủy",
    send: "Gửi",
    copy: "Sao chép",
    copied: "Đã sao chép",
    retry: "Thử lại",
    someone: "Ai đó",
    /** A workspace without a display name, inside a sentence. */
    workspace: "không gian làm việc",
    /** A document without a title. */
    document: "Tài liệu",
  },

  /** The steps and limits on an answer's rail (`turn.ts`): what runs now, then what it did. */
  steps: {
    search: { live: "Đang tìm trong tài liệu", done: "Đã tìm trong tài liệu" },
    read: { live: "Đang đọc tài liệu", done: "Đã đọc tài liệu" },
    /** A step the flow doesn't show, while it runs. */
    working: "Đang xử lý",
    timedOut: "Hết thời gian chờ",
    failed: "Lỗi",
    /** Keyed by the runtime limit the turn ran into. */
    limits: {
      steps: "Đã dừng vì đạt giới hạn số bước",
      tool_calls: "Đã dừng vì đạt giới hạn số thao tác",
      deadline: "Đã dừng vì hết thời gian cho phép",
      command_timeout: "Một bước xử lý chạy quá lâu nên đã dừng",
      resources: "Một bước xử lý bị dừng vì vượt quá mức cho phép",
    },
  },

  /** How an answer ended: the turn's error, and what is announced to assistive technology. */
  ended: {
    failed: "Câu trả lời đã dừng trước khi hoàn tất.",
    cutShort: "Kết nối bị đóng trước khi câu trả lời hoàn tất.",
    announceCompleted: "Đã trả lời xong",
    announceInterrupted: "Đã dừng",
    announceFailed: "Câu trả lời đã dừng trước khi hoàn tất",
  },

  /** The answer's flow (`AnswerFlow`): the live row, the folded summary, what a search found. */
  flow: {
    thinking: "Đang suy nghĩ",
    filesCreated: "Đã tạo tệp",
    quizCreated: "Đã tạo bài kiểm tra",
    howFound: "Cách tìm ra câu trả lời này",
    untitled: "Tài liệu chưa đặt tên",
    found: "Tài liệu tìm thấy",
    /** A found document's source numbers once the answer cites it. */
    sourceNumbers: (ns: readonly number[]) => `Nguồn ${ns.join(", ")}`,
    showMore: "Xem thêm",
    showLess: "Thu gọn",
    showOthers: "Xem các tài liệu khác đã tìm thấy",
    hideOthers: "Ẩn các tài liệu khác",
    showFound: "Xem tài liệu đã tìm thấy",
    hideFound: "Ẩn tài liệu đã tìm thấy",
  },

  /** Inside an answer's Markdown: citation markers, code blocks, callouts, a block being written. */
  markdown: {
    writing: "Đang viết…",
    /** A citation marker's accessible name; `title` already holds where in the document. */
    citation: ({ n, title }: { n: number; title: string }) => `Nguồn ${n}: ${title}`,
    code: "Mã",
    /** GitHub alerts (`> [!WARNING]`). */
    callout: {
      note: "Ghi chú",
      tip: "Mẹo",
      important: "Quan trọng",
      warning: "Cảnh báo",
      caution: "Thận trọng",
    },
  },

  /** The composer and its "Search in" scope. */
  composer: {
    stop: "Dừng trả lời",
    yourWorkspace: "không gian làm việc của bạn",
    all: ({ name }: { name: string }) => `Toàn bộ ${name}`,
    askAnythingIn: ({ name }: { name: string }) => `Hỏi bất cứ điều gì trong ${name}`,
    askAnything: "Hỏi bất cứ điều gì về tài liệu của tổ chức",
    askAbout: ({ name }: { name: string }) => `Hỏi về ${name}`,
    askAboutMore: ({ name, more }: { name: string; more: number }) => `Hỏi về ${name} và ${fmtNum(more)} kho tài liệu khác`,
    searchIn: "Tìm kiếm trong",
    searchInLabel: ({ label }: { label: string }) => `Tìm trong: ${label}`,
    specific: "Chọn kho tài liệu cụ thể",
    selected: (n: number) => `Đã chọn ${fmtNum(n)}`,
    chooseCollections: "Chọn một hoặc nhiều kho tài liệu",
    collections: "Kho tài liệu",
    onlyYou: "Chỉ bạn",
    /** A space option's meta; `collections` is already counted ("3 kho tài liệu"). */
    spaceMeta: ({ collections }: { collections: string }) => `Cộng đồng · ${collections}`,
  },

  /** New chat (`/chat`). */
  home: {
    welcome: ({ name }: { name: string }) => `Chào mừng ${name}`,
    ask: "Tôi có thể giúp bạn tìm gì?",
    lead: ({ name }: { name: string }) => `Đây là nơi ${name} lưu giữ tài liệu. Hãy đặt một câu hỏi bất kỳ để bắt đầu.`,
    justRead: "Hỏi về tài liệu bạn vừa đọc",
    toReview: (n: number) =>
      n === 1 ? "1 cuộc trò chuyện dựa trên tài liệu đã thay đổi" : `${fmtNum(n)} cuộc trò chuyện dựa trên tài liệu đã thay đổi`,
    /** `when` is " · 3 giờ trước", or empty. */
    sourcesChanged: ({ count, when }: { count: number; when: string }) => `${fmtNum(count)} nguồn đã thay đổi${when}`,
    /** After the document's name. */
    changed: ({ when }: { when: string }) => ` đã thay đổi${when}`,
    startWork: ({ name }: { name: string }) => `Bắt đầu công việc trong ${name}`,
    suggested: "Gợi ý",
    /** What a question can ask for (preview `INTENTS`): `open` is finished by the person, `attached` reads the attached documents. */
    intents: {
      summary: { label: "Tóm tắt", open: "Tóm tắt những điểm chính về ", attached: "Tóm tắt những điểm chính của các tài liệu đính kèm." },
      compare: {
        label: "So sánh",
        open: "So sánh điểm giống và khác nhau giữa ",
        attached: "So sánh điểm giống và khác nhau giữa các tài liệu đính kèm.",
      },
      quiz: {
        label: "Tạo câu hỏi",
        open: "Soạn 10 câu hỏi trắc nghiệm để tôi tự kiểm tra về ",
        attached: "Soạn 10 câu hỏi trắc nghiệm từ các tài liệu đính kèm để tôi tự kiểm tra.",
      },
      file: { label: "Soạn tệp", open: "Soạn một tệp Word về ", attached: "Soạn một tệp Word từ các tài liệu đính kèm về " },
    },
  },

  /** New chat's modes (preview `chat-modes.js`): Ask, or Practice — a quiz made from the documents chosen here. */
  modes: {
    label: "Việc cần làm",
    ask: "Hỏi",
    practice: "Luyện tập",
  },

  /** New chat in Practice: the documents, the quiz's options, the focus line and Create. */
  practice: {
    title: "Luyện tập từ tài liệu của bạn",
    lead: "Chọn một đề thi hoặc bài giảng. Mỗi đáp án đều chỉ ra trang tài liệu chứa nó.",
    placeholder: "Muốn tập trung vào phần nào? Ví dụ: chuẩn hóa (không bắt buộc)",
    /** Named by how it's taken, never by a count (Auto leaves the count to the assistant). */
    create: (format: "practice" | "exam") => (format === "exam" ? "Tạo đề thi thử" : "Tạo bài luyện tập"),
    documents: "Tài liệu sẽ dùng",
    dropTitle: "Thêm tài liệu bạn muốn luyện tập",
    dropNote: "Thả tệp vào đây · PDF, Office và văn bản, tối đa 100 MB",
    upload: "Tải lên",
    library: "Chọn từ mục Tài liệu",
    /** The Add menu once documents are chosen. */
    addMenu: "Thêm",
    uploadMenu: "Tải lên…",
    libraryMenu: "Từ mục Tài liệu…",
    justRead: "Dùng tài liệu bạn vừa đọc",
    questions: "Câu hỏi",
    /** No number asked: as many as the documents support. */
    auto: "Tự động",
    difficulty: "Độ khó",
    easy: "Dễ",
    balanced: "Cân bằng",
    hard: "Khó",
    /** "Format" alone is a file's format (Định dạng): how the quiz is taken has its own word. */
    format: "Hình thức",
    practiceFormat: "Luyện tập",
    exam: "Thi thử",
    minutes: "Số phút",
    practiceNote: "Mỗi câu được chấm ngay, kèm nguồn.",
    examNote: "Tính giờ. Đáp án và nguồn hiện sau khi nộp bài.",
    /** The library dialog's primary. */
    add: (n: number) => (n ? `Thêm ${fmtNum(n)} tài liệu` : "Thêm tài liệu"),
    /** What stops Create, said under the box. */
    needDoc: "Chọn ít nhất một tài liệu.",
    uploading: ({ name }: { name: string }) => `Chờ ${name} tải lên xong.`,
    preparing: ({ name }: { name: string }) => `${name} đang được chuẩn bị, chờ một chút.`,
    remove: ({ name, why }: { name: string; why: string }) => `Gỡ ${name} để tiếp tục (${why}).`,
    /** Why a chosen document can't be used (inside `remove`). */
    noText: "Không có văn bản đọc được",
    notProcessed: "Không xử lý được",
    tooMany: (n: number) => `Tối đa ${fmtNum(n)} tài liệu. Gỡ bớt một tài liệu để thêm tài liệu khác.`,
    /** Documents an address asked for that the person can no longer open; never named. */
    leftOut: (n: number) => (n === 1 ? "Đã bỏ qua một tài liệu bạn không còn mở được." : `Đã bỏ qua ${fmtNum(n)} tài liệu bạn không còn mở được.`),
  },

  /** A conversation's thread (`/chat/[id]`). */
  thread: {
    /** Suggested changes for the open file, sent as the person's instructions. */
    quickSheet: {
      sortByAmount: "Sắp xếp theo số tiền lớn nhất",
      totalRow: "Thêm hàng tổng",
      statusColumn: "Thêm cột trạng thái",
    },
    quickDoc: {
      shorter: "Rút gọn",
      formal: "Giọng trang trọng hơn",
      summaryTable: "Thêm bảng tóm tắt nhanh",
    },
    /** What Continue sends after a stopped answer. */
    continueMessage: "Tiếp tục",
    waitForVersion: ({ version, file }: { version: number; file: string }) => `Hãy chờ phiên bản ${version} của ${file} hoàn tất.`,
    waitForThis: "Hãy chờ câu trả lời này hoàn tất hoặc dừng nó.",
    waitForOther: "Một câu trả lời khác vẫn đang được viết. Hãy chờ hoặc dừng câu trả lời đó.",
    editTitle: "Sửa và gửi lại?",
    editDescription: (later: number) =>
      `${later === 1 ? "tin nhắn sau" : `${fmtNum(later)} tin nhắn sau`} trong cuộc trò chuyện này sẽ bị gỡ. Các tệp do trợ lý tạo vẫn được giữ lại.`,
    editConfirm: "Sửa và gửi lại",
    feedbackThanks: "Cảm ơn — phản hồi của bạn sẽ được gửi đến quản trị viên không gian làm việc",
    editingTip: "Tin nhắn của bạn yêu cầu chỉnh sửa tệp này",
    editing: "Đang chỉnh sửa",
    stopEditing: ({ name }: { name: string }) => `Ngừng chỉnh sửa ${name}`,
    askOther: "Hỏi về nội dung khác",
    unavailableTitle: "Cuộc trò chuyện này không khả dụng",
    unavailableDescription: "Có thể nó đã bị xóa hoặc thuộc về người khác.",
    shared: "Đã chia sẻ",
    share: "Chia sẻ",
    unanswered: "Câu hỏi này chưa được trả lời.",
    answerNow: "Trả lời ngay",
    quickLabel: ({ name }: { name: string }) => `Gợi ý chỉnh sửa ${name}`,
    askForChanges: ({ name }: { name: string }) => `Yêu cầu chỉnh sửa ${name}`,
    followUp: "Hỏi tiếp",
  },

  /** A question and an answer in the thread (`ThreadMessages`). */
  message: {
    editLabel: "Sửa tin nhắn của bạn",
    editNote: "Câu trả lời bên dưới sẽ bị thay thế.",
    edit: "Chỉnh sửa",
    /** Bad answer reasons; the one picked is sent with the feedback. */
    reasons: {
      inaccurate: "Không chính xác",
      missing: "Thiếu thông tin",
      wrongSource: "Sai nguồn",
      offTopic: "Không trả lời câu hỏi của tôi",
    },
    askAll: ({ name }: { name?: string }) => `Hỏi lại trong toàn bộ ${name ?? "không gian làm việc"}`,
    noAccessTitle: "Câu trả lời này dùng tài liệu bạn không có quyền truy cập",
    noAccessDescription: "Hãy hỏi quản trị viên không gian làm việc nếu bạn cần, hoặc hỏi lại để chỉ tìm trong phần bạn được truy cập.",
    askWithAccess: "Hỏi lại trong phạm vi tôi được truy cập",
    badAnswer: "Câu trả lời chưa tốt",
    whatsWrong: "Có vấn đề gì?",
    otherReason: "Lý do khác…",
    removeFeedback: "Gỡ phản hồi",
    more: "Thêm",
    rewrite: "Viết lại",
    moreDetail: "Chi tiết hơn",
    shorter: "Ngắn hơn",
    download: "Tải xuống",
    wordDocument: "Tài liệu Word",
    stopped: "Đã dừng",
    continue: "Tiếp tục",
    fileStopped: "Việc xử lý tệp đã dừng trước khi hoàn tất",
    answerStopped: "Câu trả lời đã dừng trước khi hoàn tất",
    fileStoppedHint: "Chưa có gì được lưu. Hãy thử lại để chạy lại.",
    answerStoppedHint: "Hãy thử lại để nhận câu trả lời đầy đủ.",
    moreWithAccess: "Tài liệu bạn không có quyền truy cập có thể có thêm thông tin.",
    sources: "Nguồn",
    previous: "Câu trả lời trước",
    next: "Câu trả lời tiếp",
    goodAnswer: "Câu trả lời tốt",
    /** A source chip's accessible name; `title` already holds where in the document. */
    sourceChip: ({ ns, title }: { ns: readonly number[]; title: string }) => `Nguồn ${ns.join(", ")}: ${title}`,
    earlier: "Câu trả lời trước, được viết trước khi nguồn thay đổi.",
    latest: "Câu trả lời mới nhất",
    /** Before the document's name. */
    updatedFrom: "Đã cập nhật theo phiên bản mới nhất của",
    changedMany: (n: number) => `${fmtNum(n)} nguồn đã thay đổi sau câu trả lời này`,
    /** After the document's name. */
    changedOne: "đã thay đổi sau câu trả lời này",
    updateAnswer: "Cập nhật câu trả lời",
  },

  /** A conversation someone shared with you, read-only (`SharedThread`). */
  shared: {
    sharedBy: ({ name }: { name: string }) => `Do ${name} chia sẻ`,
    noAccessHint: "Hãy hỏi quản trị viên không gian làm việc nếu bạn cần.",
    readOnly: ({ name }: { name: string }) => `Chỉ đọc. Chỉ ${name} mới tiếp tục được cuộc trò chuyện này.`,
  },

  /** Share a conversation (dialog, the toasts after it, the thread's share summary). */
  share: {
    /** Up to two names, then how many more. */
    names: (names: readonly string[]) =>
      names.length <= 2 ? names.join(" và ") : `${names[0]}, ${names[1]} và ${fmtNum(names.length - 2)} người khác`,
    needPerson: "Thêm ít nhất một người.",
    linkCopied: "Đã sao chép liên kết",
    updated: "Đã cập nhật chia sẻ. Đã sao chép liên kết mới; liên kết cũ không còn mở được.",
    sharedWithPeople: ({ names }: { names: string }) => `Đã chia sẻ với ${names}. Đã sao chép liên kết.`,
    sharedWithAll: ({ name }: { name: string }) => `Đã chia sẻ với mọi người trong ${name}. Đã sao chép liên kết.`,
    stopped: "Đã ngừng chia sẻ. Liên kết không còn mở được.",
    title: "Chia sẻ cuộc trò chuyện",
    description: "Họ đọc được cuộc trò chuyện khi nó tiếp diễn, nhưng không trả lời được. Câu trả lời và nguồn họ không có quyền mở sẽ được ẩn.",
    stopSharing: "Ngừng chia sẻ",
    share: "Chia sẻ",
    updateSharing: "Cập nhật chia sẻ",
    copyLink: "Sao chép liên kết",
    updatedAt: ({ when }: { when: string }) => `Cập nhật ${when}`,
    whoCanOpen: "Ai có thể mở",
    allMembers: ({ name }: { name: string }) => `Mọi thành viên trong ${name}`,
    allMembersDescription: "Mọi người có thể đăng nhập vào không gian làm việc này.",
    chosen: "Chỉ những người bạn chọn",
    chosenDescription: "Chỉ những người bạn thêm bên dưới.",
    addPeople: "Thêm người",
    remove: ({ name }: { name: string }) => `Gỡ ${name}`,
    addAnother: "Thêm người khác",
    searchPeople: "Tìm người theo tên hoặc email",
    noMatch: ({ name, q }: { name: string; q: string }) => `Không có ai trong ${name} khớp với “${q}”.`,
    link: "Liên kết",
    newLinkNote: "Lưu sẽ tạo liên kết mới. Liên kết này sẽ không mở được nữa.",
    summaryAll: ({ name }: { name: string }) => `Mọi thành viên trong ${name} đều mở được`,
    summaryPeople: ({ names }: { names: string }) => `Đã chia sẻ với ${names}`,
  },

  /** "Something else…" under Bad answer. */
  feedback: {
    noteRequired: "Thêm một ghi chú ngắn để quản trị viên biết cần sửa gì.",
    title: "Gửi phản hồi",
    description: "Quản trị viên không gian làm việc sẽ xem phản hồi cùng câu trả lời này và dùng nó để sửa tài liệu.",
    question: "Câu hỏi bạn đã hỏi",
    placeholder: "VD: Câu trả lời trích dẫn phiên bản chính sách của năm ngoái",
  },

  /** Downloads and the clipboard (`download.ts`). */
  download: {
    downloaded: ({ name }: { name: string }) => `Đã tải xuống ${name}`,
    /** File name of an answer without a title. */
    answerFile: "Câu trả lời",
    /** The PDF's sources heading: plain ASCII, the PDF font has no Vietnamese letters. */
    pdfSources: "Nguon",
    copyFailed: "Không sao chép được. Hãy chọn văn bản và sao chép thủ công.",
  },
};

export const chatText = defineMessages(vi, {
  common: {
    cancel: "Cancel",
    send: "Send",
    copy: "Copy",
    copied: "Copied",
    retry: "Retry",
    someone: "Someone",
    workspace: "the workspace",
    document: "Document",
  },

  steps: {
    search: { live: "Searching documents", done: "Searched documents" },
    read: { live: "Reading a document", done: "Read a document" },
    working: "Working",
    timedOut: "Timed out",
    failed: "Error",
    limits: {
      steps: "Stopped: reached the step limit",
      tool_calls: "Stopped: reached the action limit",
      deadline: "Stopped: the time allowed ran out",
      command_timeout: "One step took too long and was stopped",
      resources: "One step was stopped: it needed more than allowed",
    },
  },

  ended: {
    failed: "The answer stopped before it finished.",
    cutShort: "The connection closed before the answer finished.",
    announceCompleted: "Answer complete",
    announceInterrupted: "Stopped",
    announceFailed: "The answer stopped before it finished",
  },

  flow: {
    thinking: "Thinking",
    filesCreated: "Created a file",
    quizCreated: "Created a quiz",
    howFound: "How this answer was found",
    untitled: "Untitled document",
    found: "Documents found",
    sourceNumbers: (ns) => `${ns.length === 1 ? "Source" : "Sources"} ${ns.join(", ")}`,
    showMore: "Show more",
    showLess: "Show less",
    showOthers: "Show the other documents found",
    hideOthers: "Hide the other documents",
    showFound: "Show the documents found",
    hideFound: "Hide the documents found",
  },

  markdown: {
    writing: "Writing…",
    citation: ({ n, title }) => `Source ${n}: ${title}`,
    code: "Code",
    callout: {
      note: "Note",
      tip: "Tip",
      important: "Important",
      warning: "Warning",
      caution: "Caution",
    },
  },

  composer: {
    stop: "Stop answering",
    yourWorkspace: "your workspace",
    all: ({ name }) => `All of ${name}`,
    askAnythingIn: ({ name }) => `Ask anything in ${name}`,
    askAnything: "Ask anything about your organization’s documents",
    askAbout: ({ name }) => `Ask about ${name}`,
    askAboutMore: ({ name, more }) => `Ask about ${name} and ${fmtNum(more)} more`,
    searchIn: "Search in",
    searchInLabel: ({ label }) => `Search in: ${label}`,
    specific: "Specific collections",
    selected: (n) => `${fmtNum(n)} selected`,
    chooseCollections: "Choose one or more collections",
    collections: "Collections",
    onlyYou: "Only you",
    spaceMeta: ({ collections }) => `Space · ${collections}`,
  },

  home: {
    welcome: ({ name }) => `Welcome, ${name}`,
    ask: "What can I help you find?",
    lead: ({ name }) => `This is where ${name} keeps its documents. Ask anything to get started.`,
    justRead: "Ask about what you just read",
    toReview: (n) =>
      n === 1 ? "1 conversation relies on a document that changed" : `${fmtNum(n)} conversations rely on documents that changed`,
    sourcesChanged: ({ count, when }) => `${fmtNum(count)} sources changed${when}`,
    changed: ({ when }) => ` changed${when}`,
    startWork: ({ name }) => `Start work in ${name}`,
    suggested: "Suggestions",
    intents: {
      summary: { label: "Summarize", open: "Summarize the key points about ", attached: "Summarize the key points of the attached documents." },
      compare: {
        label: "Compare",
        open: "Compare the similarities and differences between ",
        attached: "Compare the similarities and differences between the attached documents.",
      },
      quiz: {
        label: "Quiz me",
        open: "Write 10 multiple-choice questions to test me on ",
        attached: "Write 10 multiple-choice questions from the attached documents to test me.",
      },
      file: { label: "Create a file", open: "Draft a Word document about ", attached: "Draft a Word document from the attached documents about " },
    },
  },

  modes: {
    label: "What to do",
    ask: "Ask",
    practice: "Practice",
  },

  practice: {
    title: "Practise from your documents",
    lead: "Pick an exam paper or a lecture. Every answer shows the page it comes from.",
    placeholder: "Anything to focus on? For example, normalization (optional)",
    create: (format) => (format === "exam" ? "Create mock exam" : "Create practice"),
    documents: "Documents to use",
    dropTitle: "Add the documents to practise from",
    dropNote: "Drop files here · PDF, Office and text, up to 100 MB",
    upload: "Upload",
    library: "Choose from library",
    addMenu: "Add",
    uploadMenu: "Upload…",
    libraryMenu: "From the library…",
    justRead: "Use what you just read",
    questions: "Questions",
    auto: "Auto",
    difficulty: "Difficulty",
    easy: "Easy",
    balanced: "Balanced",
    hard: "Hard",
    format: "Format",
    practiceFormat: "Practice",
    exam: "Mock exam",
    minutes: "Minutes",
    practiceNote: "Each answer is checked right away, with its source.",
    examNote: "Timed. Answers and sources show after you submit.",
    add: (n) => (!n ? "Add documents" : n === 1 ? "Add 1 document" : `Add ${fmtNum(n)} documents`),
    needDoc: "Choose at least one document.",
    uploading: ({ name }) => `Wait for ${name} to finish uploading.`,
    preparing: ({ name }) => `${name} is still being prepared. It takes a moment.`,
    remove: ({ name, why }) => `Remove ${name} to continue (${why}).`,
    noText: "No readable text",
    notProcessed: "Couldn’t be processed",
    tooMany: (n) => `Up to ${fmtNum(n)} documents. Remove one to add another.`,
    leftOut: (n) => (n === 1 ? "A document you can no longer open was left out." : `${fmtNum(n)} documents you can no longer open were left out.`),
  },

  thread: {
    quickSheet: {
      sortByAmount: "Sort by largest amount",
      totalRow: "Add a total row",
      statusColumn: "Add a status column",
    },
    quickDoc: {
      shorter: "Make it shorter",
      formal: "More formal tone",
      summaryTable: "Add an at-a-glance table",
    },
    continueMessage: "Continue",
    waitForVersion: ({ version, file }) => `Wait for version ${version} of ${file} to finish.`,
    waitForThis: "Wait for this answer to finish, or stop it.",
    waitForOther: "Another answer is still being written. Wait for it or stop it.",
    editTitle: "Edit and resend?",
    editDescription: (later) =>
      `${later === 1 ? "The message after it" : `The ${fmtNum(later)} messages after it`} in this conversation will be removed. Files the assistant made are kept.`,
    editConfirm: "Edit and resend",
    feedbackThanks: "Thanks — your feedback goes to the workspace admins",
    editingTip: "Your message asks for changes to this file",
    editing: "Editing",
    stopEditing: ({ name }) => `Stop editing ${name}`,
    askOther: "Ask about something else",
    unavailableTitle: "This conversation isn’t available",
    unavailableDescription: "It may have been deleted, or it belongs to someone else.",
    shared: "Shared",
    share: "Share",
    unanswered: "This question wasn’t answered.",
    answerNow: "Answer now",
    quickLabel: ({ name }) => `Suggested changes to ${name}`,
    askForChanges: ({ name }) => `Ask for changes to ${name}`,
    followUp: "Ask a follow-up",
  },

  message: {
    editLabel: "Edit your message",
    editNote: "The answer below will be replaced.",
    edit: "Edit",
    reasons: {
      inaccurate: "Not accurate",
      missing: "Missing information",
      wrongSource: "Wrong source",
      offTopic: "Didn’t answer my question",
    },
    askAll: ({ name }) => (name ? `Ask again in all of ${name}` : "Ask again in the whole workspace"),
    noAccessTitle: "This answer uses documents you can’t access",
    noAccessDescription: "Ask a workspace admin if you need it, or ask again to search only what you can access.",
    askWithAccess: "Ask again with what I can access",
    badAnswer: "Bad answer",
    whatsWrong: "What was wrong?",
    otherReason: "Something else…",
    removeFeedback: "Remove feedback",
    more: "More",
    rewrite: "Rewrite",
    moreDetail: "More detail",
    shorter: "Shorter",
    download: "Download",
    wordDocument: "Word document",
    stopped: "Stopped",
    continue: "Continue",
    fileStopped: "The file work stopped before it finished",
    answerStopped: "The answer stopped before it finished",
    fileStoppedHint: "Nothing was saved. Retry to run it again.",
    answerStoppedHint: "Retry to get the full answer.",
    moreWithAccess: "Documents you can’t access may have more on this.",
    sources: "Sources",
    previous: "Previous answer",
    next: "Next answer",
    goodAnswer: "Good answer",
    sourceChip: ({ ns, title }) => `${ns.length === 1 ? "Source" : "Sources"} ${ns.join(", ")}: ${title}`,
    earlier: "An earlier answer, written before its sources changed.",
    latest: "Latest answer",
    updatedFrom: "Updated from the latest version of",
    changedMany: (n) => `${fmtNum(n)} sources changed after this answer`,
    changedOne: "changed after this answer",
    updateAnswer: "Update answer",
  },

  shared: {
    sharedBy: ({ name }) => `Shared by ${name}`,
    noAccessHint: "Ask a workspace admin if you need it.",
    readOnly: ({ name }) => `Read-only. Only ${name} can continue this conversation.`,
  },

  share: {
    names: (names) => {
      if (names.length <= 2) return names.join(" and ");
      const more = names.length - 2;
      return `${names[0]}, ${names[1]} and ${more === 1 ? "1 other" : `${fmtNum(more)} others`}`;
    },
    needPerson: "Add at least one person.",
    linkCopied: "Link copied",
    updated: "Sharing updated. The new link is copied; the old one no longer opens.",
    sharedWithPeople: ({ names }) => `Shared with ${names}. Link copied.`,
    sharedWithAll: ({ name }) => `Shared with everyone in ${name}. Link copied.`,
    stopped: "Stopped sharing. The link no longer opens.",
    title: "Share conversation",
    description: "They can read the conversation as it continues, but can’t reply. Answers and sources they can’t open stay hidden.",
    stopSharing: "Stop sharing",
    share: "Share",
    updateSharing: "Update sharing",
    copyLink: "Copy link",
    updatedAt: ({ when }) => `Updated ${when}`,
    whoCanOpen: "Who can open it",
    allMembers: ({ name }) => `All members of ${name}`,
    allMembersDescription: "Everyone who can sign in to this workspace.",
    chosen: "Only people you choose",
    chosenDescription: "Only the people you add below.",
    addPeople: "Add people",
    remove: ({ name }) => `Remove ${name}`,
    addAnother: "Add another person",
    searchPeople: "Search people by name or email",
    noMatch: ({ name, q }) => `No one in ${name} matches “${q}”.`,
    link: "Link",
    newLinkNote: "Saving makes a new link. This one will stop opening.",
    summaryAll: ({ name }) => `All members of ${name} can open it`,
    summaryPeople: ({ names }) => `Shared with ${names}`,
  },

  feedback: {
    noteRequired: "Add a short note so the admins know what to fix.",
    title: "Send feedback",
    description: "Workspace admins see your feedback with this answer and use it to fix the documents.",
    question: "The question you asked",
    placeholder: "e.g. The answer cites last year’s version of the policy",
  },

  download: {
    downloaded: ({ name }) => `Downloaded ${name}`,
    answerFile: "Answer",
    pdfSources: "Sources",
    copyFailed: "Couldn’t copy. Select the text and copy it manually.",
  },
});

/** The chat catalog in one language. */
export type ChatText = (typeof chatText)["vi"];
