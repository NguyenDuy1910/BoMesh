import { defineMessages } from "@/i18n/messages"; // never `from "."`: the test resolver needs the alias
import { fmtNum, plural } from "@/lib/format";
import type { LayoutField, PageNumber, ReportHeader, ReportLayout, SampleError } from "@/modules/work/docx-layout";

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

  /** The answer's flow (`AnswerFlow`): the live row, the folded summary; the step rail has its own catalog (`flow.ts`). */
  flow: {
    thinking: "Đang suy nghĩ",
    filesCreated: "Đã tạo tệp",
    quizCreated: "Đã tạo bài kiểm tra",
    reportCreated: "Đã bắt đầu viết báo cáo",
    howFound: "Cách tìm ra câu trả lời này",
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

  /** New chat's jobs (preview `chat-modes.js`): Ask, Practice — a quiz — or Report, from a topic or the documents chosen here. */
  modes: {
    label: "Việc cần làm",
    ask: "Hỏi",
    practice: "Luyện tập",
    report: "Báo cáo",
  },

  /** What Practice's and Report's composers share: adding documents, a chosen file's state, what stops the start. */
  compose: {
    /** The Add button: named while nothing is chosen (the next step), short after. */
    addDocuments: "Thêm tài liệu",
    add: "Thêm",
    recent: "Vừa đọc",
    library: "Chọn từ mục Tài liệu…",
    upload: "Tải lên từ máy tính…",
    libraryTitle: "Chọn từ mục Tài liệu",
    chooseFiles: "Chọn tệp để tải lên",
    /** The library dialog's primary. */
    addN: (n: number) => (n ? `Thêm ${fmtNum(n)} tài liệu` : "Thêm tài liệu"),
    /** A pick chip's accessible name: the choice and its current value. */
    pickLabel: ({ name, value }: { name: string; value: string }) => `${name}: ${value}`,
    /** The chosen template's example sentences under the text; each chip starts with the quiet word. */
    examples: "Ví dụ",
    tryPrefix: "Thử:",
    /** A chosen file's state, on its chip. */
    preparingState: "Đang chuẩn bị…",
    noText: "Không có văn bản đọc được",
    notProcessed: "Không xử lý được",
    /** What stops the start, said under the box. */
    uploading: ({ name }: { name: string }) => `Chờ ${name} tải lên xong.`,
    preparing: ({ name }: { name: string }) => `${name} đang được chuẩn bị, chờ một chút.`,
    remove: ({ name, why }: { name: string; why: string }) => `Gỡ ${name} để tiếp tục (${why}).`,
    tooMany: (n: number) => `Tối đa ${fmtNum(n)} tài liệu. Gỡ bớt một tài liệu để thêm tài liệu khác.`,
    /** Documents an address asked for that the person can no longer open; never named. */
    leftOut: (n: number) => (n === 1 ? "Đã bỏ qua một tài liệu bạn không còn mở được." : `Đã bỏ qua ${fmtNum(n)} tài liệu bạn không còn mở được.`),
  },

  /** New chat in Practice: a topic or documents, the quiz's options and Create. */
  practice: {
    title: "Luyện tập theo chủ đề hoặc tài liệu",
    lead: "Nhập một chủ đề hoặc thêm tài liệu. Đề có đáp án và lời giải, sửa được và tải về được.",
    placeholder: "Chủ đề hoặc phần muốn luyện tập, ví dụ: chuẩn hóa cơ sở dữ liệu",
    /** Named by how it's taken, never by a count (Auto leaves the count to the assistant). */
    create: (format: "practice" | "exam") => (format === "exam" ? "Tạo đề thi thử" : "Tạo bài luyện tập"),
    documents: "Tài liệu sẽ dùng",
    needInput: "Nhập chủ đề hoặc thêm một tài liệu.",
    questions: "Câu hỏi",
    /** No number asked: as many as the material supports. */
    auto: "Tự động",
    autoNote: "Số câu tùy theo nội dung, tối đa 15.",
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
    /** The chips in the bar: what will be made, in words. */
    summaryAuto: "Số câu tự động",
    summaryCount: (n: number) => plural(n, "question"),
    minutesChip: (n: number) => `${fmtNum(n)} phút`,
    /** Ready-made starts under the box: the server's quiz templates, and the client's own *weak spots*. */
    starts: {
      title: "Bắt đầu nhanh",
      weak: { title: "Phần bạn còn yếu", desc: ({ topics }: { topics: string }) => (topics ? `${topics} — từ những câu bạn làm sai` : "Từ những câu bạn làm sai") },
    },
  },

  /** The report types' strip: what the caption under the chip says beside the server's title and description. */
  templates: {
    /** A report type's outline in one line: how many chapters, then the front parts by name. */
    outline: ({ min, max, parts }: { min: number; max: number; parts: string }) => `${min === max ? fmtNum(min) : `${fmtNum(min)}–${fmtNum(max)}`} chương${parts ? ` · ${parts}` : ""}`,
    /** The front parts a profile may list, as the caption names them (`outline.front`); an unknown one is left out. */
    parts: {
      declaration: "lời cam đoan",
      acknowledgements: "lời cảm ơn",
      summary: "tóm tắt",
      contents: "mục lục",
      figures: "danh mục hình",
      tables: "danh mục bảng",
      abbreviations: "chữ viết tắt",
      supervisor_comments: "nhận xét của giảng viên",
    } as Readonly<Record<string, string>>,
  },

  /** New chat in Report: a topic or the author's unfinished file, the report's type and page layout, and Write. */
  report: {
    title: "Viết báo cáo, tiểu luận, khóa luận",
    lead: "Một câu hoặc một tệp là đủ. Nhận tệp Word đúng chuẩn.",
    placeholder: "Đề tài hoặc nội dung báo cáo của bạn",
    create: "Viết báo cáo",
    documents: "Tài liệu và tệp sẽ dùng",
    needInput: "Nhập đề tài hoặc thêm một tệp.",
    /** The Add menu's last entry: one file, the author's own text to go on from. */
    continueFile: "Viết tiếp từ tệp đang viết dở…",
    chooseDraft: "Chọn tệp đang viết dở",
    /** On the chip of that file. */
    draftTag: "Bài đang viết",
    /** The strip's caption. */
    pick: "Chọn kiểu báo cáo",
    /** The type when no tile is chosen: the assistant picks from the request. */
    autoType: "Tự chọn loại",
    removeType: "Bỏ chọn loại báo cáo",
    /** The Add menu's entry that reads a department sample's layout; the chip it leaves. */
    fromSample: "Theo tệp mẫu của khoa…",
    layoutChip: "Bố cục:",
    removeLayout: "Bỏ bố cục theo tệp mẫu",
    /** The chip's name for a layout that came back with a report's setup: only its values were kept, not the file. */
    standardSummary: "Bố cục chuẩn",
    sampleSummary: "Bố cục theo tệp mẫu",
    /** A layout in words: body text, margins, page number, running header. */
    textLine: (l: ReportLayout) => `${l.font}, cỡ ${fmtNum(l.size)}, giãn dòng ${fmtNum(l.line)}`,
    marginsLine: (l: ReportLayout) => `Lề trên ${fmtNum(l.top)} · dưới ${fmtNum(l.bottom)} · trái ${fmtNum(l.left)} · phải ${fmtNum(l.right)} cm`,
    /** Where the page number sits, as a value ("using bottom centre") and inside its line. */
    pagePosition: {
      "bottom-center": "giữa cuối trang",
      "bottom-right": "bên phải cuối trang",
      "top-center": "giữa đầu trang",
      "top-right": "bên phải đầu trang",
    } satisfies Record<PageNumber, string>,
    pageNumberLine: ({ position }: { position: string }) => `Số trang ở ${position}`,
    header: {
      chapter: "Đầu trang ghi tên chương",
      title: "Đầu trang ghi tên báo cáo",
      none: "Không có đầu trang",
    } satisfies Record<ReportHeader, string>,
    chooseSample: "Chọn tệp mẫu (.docx)",
    readingSample: "Đang đọc tệp mẫu…",
    samplePrivacy: "Tệp mẫu chỉ được đọc trên máy của bạn, không tải lên.",
    /** What a sample's value is called in the notes below. */
    fields: {
      font: "phông chữ",
      size: "cỡ chữ",
      line: "giãn dòng",
      top: "lề trên",
      bottom: "lề dưới",
      left: "lề trái",
      right: "lề phải",
      page_number: "vị trí số trang",
    } satisfies Record<LayoutField, string>,
    /** A value the sample doesn't give, or gives outside what a report offers; `used` is what the report takes. */
    noteUnread: ({ field, used }: { field: string; used: string }) => `Không đọc được ${field}: dùng ${used}.`,
    noteAdjusted: ({ field, read, used }: { field: string; read: string; used: string }) => `Tệp mẫu có ${field} ${read}: báo cáo dùng ${used}.`,
    sampleHeader: ({ text }: { text: string }) => `Đầu trang của tệp mẫu là dòng chữ “${text}”. Báo cáo ghi tên chương; đổi được trong phần Bố cục của báo cáo.`,
    /** Why a sample can't be read, each with its next step (`SampleError`). */
    sampleErrors: {
      legacy: "Không đọc được tệp .doc hoặc tệp đặt mật khẩu. Hãy lưu thành tệp .docx không có mật khẩu rồi chọn lại.",
      "not-docx": "Đây không phải tệp Word (.docx) đọc được. Hãy chọn tệp khác.",
      "too-large": "Tệp mẫu lớn hơn 20 MB. Hãy chọn tệp nhỏ hơn.",
      "no-text": "Tệp mẫu không có đoạn văn nào để đọc bố cục. Hãy chọn tệp mẫu có nội dung.",
    } satisfies Record<SampleError, string>,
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
    reportCreated: "Started a report",
    howFound: "How this answer was found",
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
    report: "Report",
  },

  compose: {
    addDocuments: "Add documents",
    add: "Add",
    recent: "Recently read",
    library: "Choose from library…",
    upload: "Upload from your computer…",
    libraryTitle: "Choose from library",
    chooseFiles: "Choose files to upload",
    addN: (n) => (!n ? "Add documents" : n === 1 ? "Add 1 document" : `Add ${fmtNum(n)} documents`),
    pickLabel: ({ name, value }) => `${name}: ${value}`,
    examples: "Examples",
    tryPrefix: "Try:",
    preparingState: "Preparing…",
    noText: "No readable text",
    notProcessed: "Couldn’t be processed",
    uploading: ({ name }) => `Wait for ${name} to finish uploading.`,
    preparing: ({ name }) => `${name} is still being prepared. It takes a moment.`,
    remove: ({ name, why }) => `Remove ${name} to continue (${why}).`,
    tooMany: (n) => `Up to ${fmtNum(n)} documents. Remove one to add another.`,
    leftOut: (n) => (n === 1 ? "A document you can no longer open was left out." : `${fmtNum(n)} documents you can no longer open were left out.`),
  },

  practice: {
    title: "Practise a topic or your documents",
    lead: "Type a topic or add documents. You get the paper with answers and explanations, to edit and download.",
    placeholder: "Topic or what to practise, for example database normalization",
    create: (format) => (format === "exam" ? "Create mock exam" : "Create practice"),
    documents: "Documents to use",
    needInput: "Type a topic or add a document.",
    questions: "Questions",
    auto: "Auto",
    autoNote: "As many as the material supports, up to 15.",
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
    summaryAuto: "Auto count",
    summaryCount: (n) => plural(n, "question"),
    minutesChip: (n) => `${fmtNum(n)} min`,
    starts: {
      title: "Quick starts",
      weak: { title: "Your weak spots", desc: ({ topics }) => (topics ? `${topics} — from the questions you missed` : "From the questions you missed") },
    },
  },

  templates: {
    outline: ({ min, max, parts }) => `${min === max ? fmtNum(min) : `${fmtNum(min)}–${fmtNum(max)}`} chapters${parts ? ` · ${parts}` : ""}`,
    parts: {
      declaration: "declaration",
      acknowledgements: "acknowledgements",
      summary: "summary",
      contents: "contents",
      figures: "list of figures",
      tables: "list of tables",
      abbreviations: "abbreviations",
      supervisor_comments: "supervisor’s comments",
    },
  },

  report: {
    title: "Write a report, essay or thesis",
    lead: "One sentence or one file is enough. You get a Word file laid out to standard.",
    placeholder: "Your topic or what the report is about",
    create: "Write the report",
    documents: "Documents and files to use",
    needInput: "Type a topic or add a file.",
    continueFile: "Continue from my unfinished file…",
    chooseDraft: "Choose your unfinished file",
    draftTag: "Your draft",
    pick: "Choose a report type",
    autoType: "Auto type",
    removeType: "Clear the report type",
    fromSample: "Use my department’s sample layout…",
    layoutChip: "Layout:",
    removeLayout: "Clear the sample layout",
    standardSummary: "Standard layout",
    sampleSummary: "Sample layout",
    textLine: (l) => `${l.font}, ${fmtNum(l.size)} pt, line spacing ${fmtNum(l.line)}`,
    marginsLine: (l) => `Margins top ${fmtNum(l.top)} · bottom ${fmtNum(l.bottom)} · left ${fmtNum(l.left)} · right ${fmtNum(l.right)} cm`,
    pagePosition: {
      "bottom-center": "bottom centre",
      "bottom-right": "bottom right",
      "top-center": "top centre",
      "top-right": "top right",
    },
    pageNumberLine: ({ position }) => `Page number ${position}`,
    header: {
      chapter: "Running header: the chapter’s name",
      title: "Running header: the report’s title",
      none: "No running header",
    },
    chooseSample: "Choose a sample (.docx)",
    readingSample: "Reading the sample…",
    samplePrivacy: "The sample is read on your device and never uploaded.",
    fields: {
      font: "font",
      size: "font size",
      line: "line spacing",
      top: "top margin",
      bottom: "bottom margin",
      left: "left margin",
      right: "right margin",
      page_number: "page number position",
    },
    noteUnread: ({ field, used }) => `Couldn’t read the ${field}: using ${used}.`,
    noteAdjusted: ({ field, read, used }) => `The sample’s ${field} is ${read}: the report uses ${used}.`,
    sampleHeader: ({ text }) => `The sample’s header is the line “${text}”. The report shows the chapter’s name; change it in the report’s Layout.`,
    sampleErrors: {
      legacy: "A .doc or password-protected file can’t be read. Save it as a .docx without a password and choose it again.",
      "not-docx": "This isn’t a Word (.docx) file that can be read. Choose another file.",
      "too-large": "The sample is larger than 20 MB. Choose a smaller file.",
      "no-text": "The sample has no paragraphs to read a layout from. Choose a sample with text in it.",
    },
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
