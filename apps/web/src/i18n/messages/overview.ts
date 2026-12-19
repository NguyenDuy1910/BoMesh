import { defineMessages } from "@/i18n/messages";
import { fmtNum, plural } from "@/lib/format";

/**
 * Overview (`/overview`): what needs you, Knowledge health, knowledge gaps, this week's numbers and the setup
 * checklist. Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  /** The page header's line: how many things wait on the reader. */
  needYou: (n: number) => (n === 1 ? "1 việc cần bạn xử lý" : `${fmtNum(n)} việc cần bạn xử lý`),
  nothingNeedsYou: "Hiện không có việc nào cần bạn",
  loadFailed: "Không tải được tổng quan",
  addPeople: "Thêm người",
  sections: {
    attention: "Cần chú ý",
    health: "Tình trạng tài liệu",
    thisWeek: "Tuần này",
  },

  /** This week's cards. */
  kpi: {
    vsLastWeek: "so với tuần trước",
    requestsOnTime: "Yêu cầu đúng hạn",
    onTime: ({ onTime, done, open }: { onTime: number; done: number; open: number }) =>
      `${fmtNum(onTime)}/${fmtNum(done)} xử lý đúng hạn · ${fmtNum(open)} đang mở`,
    noneResolved: (open: number) => `Chưa xử lý yêu cầu nào · ${fmtNum(open)} đang mở`,
    sourcesHealthy: "Nguồn dữ liệu hoạt động tốt",
    sourcesNeedAttention: (n: number) => `${plural(n, "source")} cần chú ý`,
    allSyncing: "Tất cả đang đồng bộ",
    questions: "Câu hỏi tuần này",
    activeMembers: "Thành viên hoạt động",
    searchable: "Tài liệu tra cứu được",
    searchableMeta: ({ ready, published }: { ready: number; published: number }) => `${fmtNum(ready)}/${fmtNum(published)} tài liệu đã công bố`,
  },

  /** Needs attention rows. */
  attention: {
    /** Names in a row's sentence: "A", "A và B", "A, B và 3 mục khác". */
    list: (list: readonly string[]) =>
      list.length <= 2 ? list.join(" và ") : `${list.slice(0, 2).join(", ")} và ${plural(list.length - 2, "other")}`,
    someone: "Ai đó",
    late: (n: number) => `${plural(n, "office request")} quá thời gian phản hồi`,
    dueSoon: (n: number) => `${plural(n, "office request")} đến hạn trong một ngày`,
    /** The late or due requests named, and how many more are due within a day when both kinds exist. */
    slaDesc: ({ requests, more }: { requests: string; more: number }) =>
      `${requests}${more ? ` · thêm ${more} yêu cầu đến hạn trong một ngày` : ""}`,
    request: "Yêu cầu",
    openQueue: "Mở hàng đợi",
    app: "Ứng dụng",
    aSource: "Một nguồn dữ liệu",
    syncFailed: (name: string) => `${name} không đồng bộ được`,
    lastSyncFailed: "Lần đồng bộ gần nhất bị lỗi.",
    openSource: "Mở bản gốc",
    stoppedSyncing: (names: string) => `${names} đã ngừng đồng bộ`,
    /** An expired account, and the collections its sources no longer update (`count` of them). */
    accessExpired: ({ app, collections, count }: { app: string; collections: string; count: number }) =>
      `Quyền truy cập ${app} đã hết hạn${count ? ` · ${collections} không còn được cập nhật` : ""}`,
    reconnect: "Kết nối lại",
    sourcesStopped: (n: number) => `${plural(n, "source")} đã ngừng đồng bộ`,
    adminCanReconnect: "Quản trị viên nguồn dữ liệu có thể kết nối lại.",
    openAccessRequests: "Mở các yêu cầu truy cập",
    askedFor: ({ who, role }: { who: string; role: string }) => `${who} đã yêu cầu quyền ${role}`,
    peopleWaiting: (n: number) => `${plural(n, "person")} đang chờ quyền truy cập`,
    requestsWaiting: (n: number) => `${plural(n, "access request")} đang chờ`,
    toCollections: (names: string) => `Đến ${names}`,
    allClear: "Mọi thứ đang hoạt động",
    allClearRequests: "Hàng đợi đúng hạn, nguồn đang đồng bộ và không ai đang chờ quyền truy cập.",
    allClearSources: "Nguồn dữ liệu đang đồng bộ và không ai đang chờ quyền truy cập.",
  },

  /** Knowledge health metrics and their tooltips. */
  health: {
    suggestions: "Gợi ý phân loại",
    suggestionsTip: "Khái niệm chờ duyệt, tài liệu chưa trục nào xếp được, và các khái niệm, nhãn được đề xuất",
    processingTip:
      "Chưa xử lý, không xử lý được hoặc nguồn đã thay đổi: tìm kiếm và trợ lý chưa dùng được, và tài liệu chờ duyệt đang chờ được phân loại",
    reviewTip: "Tài liệu chờ duyệt đã xử lý và phiên bản mới, đang chờ quyết định",
    qualityTip: "Cần xác minh lại, thiếu phân loại, người phụ trách hoặc tóm tắt, có thể trùng lặp",
    verifiedTip: ({ verified, published }: { verified: number; published: number }) =>
      `${fmtNum(verified)}/${fmtNum(published)} tài liệu đã công bố được xác minh`,
  },

  /** Knowledge gaps and the Answer dialog. */
  gaps: {
    title: "Khoảng trống tài liệu",
    /** Why a question counts as a gap (the API's reason code). */
    why: {
      NOT_COVERED: "Không có tài liệu nào đề cập",
      OUTDATED: "Chỉ có tài liệu đã lỗi thời đề cập",
      RATED_UNHELPFUL: "Câu trả lời bị đánh giá là không hữu ích",
    },
    dismissed: "Đã bỏ qua khoảng trống",
    /** Where the answer is saved when the gap suggests no collection the reader can name. */
    someCollection: "kho tài liệu",
    timesAsked: "Số lần hỏi",
    answer: "Trả lời",
    contribute: "Gửi tài liệu",
    dismiss: "Bỏ qua",
    answerRequired: "Viết câu trả lời mà mọi người sẽ nhận được.",
    saved: (base: string) => `Đã lưu vào ${base}. Mọi người sẽ nhận câu trả lời này từ bây giờ.`,
    dialogTitle: "Trả lời câu hỏi thường gặp",
    dialogDescription: "Câu trả lời của bạn trở thành một FAQ ngắn mà trợ lý sẽ trích dẫn từ nay.",
    cancel: "Hủy",
    save: "Lưu câu trả lời",
    answerLabel: "Câu trả lời",
    answerPlaceholder: "Câu trả lời ngắn gọn, trực tiếp. Nêu rõ quy định hoặc văn phòng ban hành.",
    savedAs: (base: string) => `Đã lưu vào ${base} dưới dạng tài liệu FAQ.`,
  },

  /** The first-time setup checklist. */
  setup: {
    heading: "Thiết lập tài liệu",
    collections: {
      title: "Tạo kho tài liệu",
      desc: "Tài liệu nằm ở đâu và ai được đọc. Mỗi ranh giới truy cập một kho tài liệu — một nhóm, một bộ phận, hay toàn công ty.",
      cta: "Tạo kho tài liệu",
    },
    taxonomy: {
      title: "Công bố các trục phân loại",
      desc: "Các trục dùng để xếp tài liệu — lĩnh vực, nghiệp vụ, loại tài liệu, đối tượng — với định nghĩa cho mọi khái niệm. Hãy công bố trước lần đồng bộ đầu tiên để mọi tài liệu được phân loại khi xử lý.",
      cta: "Mở Phân loại",
      /** The Needs attention row while concepts lack a definition. */
      bare: (n: number) => `${plural(n, "concept")} chưa có định nghĩa`,
      bareDesc: "Trợ lý phân biệt các khái niệm theo ý nghĩa của chúng. Hãy định nghĩa từng khái niệm, rồi công bố trục phân loại của nó.",
      bareCta: "Thêm định nghĩa",
    },
    sources: {
      title: "Thêm nguồn dữ liệu",
      desc: "Chọn thư mục, kho tài liệu đích, tần suất đồng bộ và cách công bố tài liệu.",
    },
    sync: {
      title: "Kiểm tra lần đồng bộ đầu tiên",
      desc: "Theo dõi quá trình đọc, phân loại, lập chỉ mục và công bố. Quyết định những gì bị giữ lại, xác nhận khái niệm, rồi để lịch tự chạy.",
      cta: "Mở Nguồn dữ liệu",
    },
  },
};

export const overviewText = defineMessages(vi, {
  needYou: (n) => (n === 1 ? "1 thing needs you" : `${fmtNum(n)} things need you`),
  nothingNeedsYou: "Nothing needs you right now",
  loadFailed: "Couldn’t load the overview",
  addPeople: "Add people",
  sections: {
    attention: "Needs attention",
    health: "Knowledge health",
    thisWeek: "This week",
  },

  kpi: {
    vsLastWeek: "vs last week",
    requestsOnTime: "Requests on time",
    onTime: ({ onTime, done, open }) => `${fmtNum(onTime)} of ${fmtNum(done)} resolved by the due date · ${fmtNum(open)} open`,
    noneResolved: (open) => `No requests resolved yet · ${fmtNum(open)} open`,
    sourcesHealthy: "Sources healthy",
    sourcesNeedAttention: (n) => `${plural(n, "source")} ${n === 1 ? "needs" : "need"} attention`,
    allSyncing: "All syncing",
    questions: "Questions this week",
    activeMembers: "Active members",
    searchable: "Documents searchable",
    searchableMeta: ({ ready, published }) => `${fmtNum(ready)} of ${fmtNum(published)} published documents`,
  },

  attention: {
    list: (list) => (list.length <= 2 ? list.join(" and ") : `${list.slice(0, 2).join(", ")} and ${plural(list.length - 2, "other")}`),
    someone: "Someone",
    late: (n) => `${plural(n, "office request")} past the response time`,
    dueSoon: (n) => `${plural(n, "office request")} due within a day`,
    slaDesc: ({ requests, more }) => `${requests}${more ? ` · ${more} more due within a day` : ""}`,
    request: "Request",
    openQueue: "Open queue",
    app: "App",
    aSource: "A source",
    syncFailed: (name) => `${name} couldn’t sync`,
    lastSyncFailed: "The last sync failed.",
    openSource: "Open the source",
    stoppedSyncing: (names) => `${names} stopped syncing`,
    accessExpired: ({ app, collections, count }) =>
      `${app} access expired${count ? ` · ${collections} ${count === 1 ? "isn’t" : "aren’t"} getting updates` : ""}`,
    reconnect: "Reconnect",
    sourcesStopped: (n) => `${plural(n, "source")} stopped syncing`,
    adminCanReconnect: "A source administrator can reconnect them.",
    openAccessRequests: "Open access requests",
    askedFor: ({ who, role }) => `${who} asked for ${role} access`,
    peopleWaiting: (n) => `${plural(n, "person")} waiting for access`,
    requestsWaiting: (n) => `${plural(n, "access request")} waiting`,
    toCollections: (names) => `To ${names}`,
    allClear: "Everything is running",
    allClearRequests: "Queues are on time, sources are syncing and no one is waiting for access.",
    allClearSources: "Sources are syncing and no one is waiting for access.",
  },

  health: {
    suggestions: "Classification suggestions",
    suggestionsTip: "Concepts awaiting review, documents no scheme could file and proposed concepts and labels",
    processingTip:
      "Not processed, failed or changed at the source: search and the assistant can’t use them yet, and submissions wait to be classified",
    reviewTip: "Processed submissions and new versions, waiting for a decision",
    qualityTip: "Re-verification due, missing classification, owner or summary, possible duplicates",
    verifiedTip: ({ verified, published }) => `${fmtNum(verified)} of ${fmtNum(published)} published documents are verified`,
  },

  gaps: {
    title: "Knowledge gaps",
    why: {
      NOT_COVERED: "No document covers it",
      OUTDATED: "Only outdated documents cover it",
      RATED_UNHELPFUL: "Answers were rated unhelpful",
    },
    dismissed: "Gap dismissed",
    someCollection: "the collection",
    timesAsked: "Times asked",
    answer: "Answer it",
    contribute: "Contribute",
    dismiss: "Dismiss",
    answerRequired: "Write the answer people should get.",
    saved: (base) => `Saved to ${base}. People get this answer from now on.`,
    dialogTitle: "Answer a frequent question",
    dialogDescription: "Your answer becomes a short FAQ the assistant cites from now on.",
    cancel: "Cancel",
    save: "Save answer",
    answerLabel: "Answer",
    answerPlaceholder: "A short, direct answer. Name the rule or office it comes from.",
    savedAs: (base) => `Saved to ${base} as an FAQ document.`,
  },

  setup: {
    heading: "Set up knowledge",
    collections: {
      title: "Create collections",
      desc: "Where documents live and who can read them. Make one per access boundary — a team, a function, the whole company.",
      cta: "Create collection",
    },
    taxonomy: {
      title: "Publish your classification schemes",
      desc: "The schemes documents are filed under — domain, function, document type, audience — with a definition for every concept. Publish them before the first sync, so every document is classified when it’s processed.",
      cta: "Open Classification",
      bare: (n) => `${plural(n, "concept")} without a definition`,
      bareDesc: "The assistant tells concepts apart by what they mean. Define each one, then publish its scheme.",
      bareCta: "Add definitions",
    },
    sources: {
      title: "Add sources",
      desc: "Pick the folders, the collection they land in, how often they sync and how documents are published.",
    },
    sync: {
      title: "Check the first sync",
      desc: "Watch it read, classify, index and publish. Decide what it held back, confirm its concepts, then let the schedule take over.",
      cta: "Open Sources",
    },
  },
});
