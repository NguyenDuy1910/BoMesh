import { defineMessages } from "@/i18n/messages";
import { plural } from "@/lib/format";

/**
 * Knowledge's shared model (`modules/knowledge` root files): document types, languages, verification notes, sort orders,
 * facet fallbacks, file checks, document operations, concept icons and applicability. Used by many knowledge screens.
 * Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  /** A document's file class (“PDF”, “Word”, “Markdown”, “HTML”, “Video” are names and stay as they are). */
  docTypes: {
    pdf: "PDF",
    word: "Word",
    presentation: "Bản trình chiếu",
    spreadsheet: "Bảng tính",
    markdown: "Markdown",
    html: "HTML",
    plain_text: "Văn bản thuần",
    data: "Dữ liệu",
    image: "Hình ảnh",
    audio: "Âm thanh",
    video: "Video",
    archive: "Tệp nén",
    other: "Khác",
  },

  /** A document's content language, named in the interface language. */
  languages: {
    en: "Tiếng Anh",
    vi: "Tiếng Việt",
  },

  /** Why a document has its verification state, when it says more than the state's description. */
  trust: {
    outdated: "Bản gốc đã thay đổi tại nguồn. Câu trả lời dùng phiên bản trước cho đến khi được xử lý lại.",
    expired: ({ date }: { date: string }) => `Xác minh đã hết hạn ${date}.`,
    verifiedBy: ({ who, on }: { who: string; on: string }) => `Đã được ${who} xác minh vào ${on}.`,
    verifiedByUntil: ({ who, on, due }: { who: string; on: string; due: string }) => `Đã được ${who} xác minh vào ${on} · xác minh lại vào ${due}.`,
    /** The verifier isn't known by name. */
    verifiedByOwner: ({ on }: { on: string }) => `Đã được chủ sở hữu xác minh vào ${on}.`,
    verifiedByOwnerUntil: ({ on, due }: { on: string; due: string }) => `Đã được chủ sở hữu xác minh vào ${on} · xác minh lại vào ${due}.`,
  },

  /** Another member's personal collection (admins can read them). */
  personalFiles: "Tệp cá nhân",

  /** Browse's sort orders. */
  sorts: {
    relevance: "Phù hợp nhất",
    updated: "Mới cập nhật",
    title: "Tiêu đề A–Z",
  },

  /** Facet values the search returned without a name. */
  facetValues: {
    untitledConcept: "Khái niệm chưa đặt tên",
    untitled: "Chưa đặt tên",
    owner: "Chủ sở hữu",
    noOwner: "Chưa có chủ sở hữu",
    source: "Nguồn dữ liệu",
    uploaded: "Tệp đã tải lên",
  },

  /** Why a file can't be contributed. */
  fileProblem: {
    unsupported: "Loại tệp này không được hỗ trợ",
    tooLarge: "Lớn hơn 100 MB",
    empty: "Tệp này trống",
  },

  api: {
    searchTimeout: "Tìm kiếm mất quá nhiều thời gian. Hãy thử lại.",
    uploadCancelled: "Đã hủy tải lên",
  },

  /** Toasts and confirmations of the shared document operations. */
  operations: {
    saved: ({ title }: { title: string }) => `Đã lưu “${title}”`,
    unsaved: ({ title }: { title: string }) => `Đã bỏ lưu “${title}”`,
    restoredOne: ({ title }: { title: string }) => `Đã khôi phục “${title}”`,
    restored: (n: number) => `Đã khôi phục ${plural(n, "document")}`,
    archiveOneTitle: ({ title }: { title: string }) => `Lưu trữ “${title}”?`,
    archiveTitle: (n: number) => `Lưu trữ ${plural(n, "document")}?`,
    archiveOneDescription: "Tài liệu sẽ không còn xuất hiện trong câu trả lời và tìm kiếm. Bạn có thể hoàn tác.",
    archiveDescription: "Các tài liệu sẽ không còn xuất hiện trong câu trả lời và tìm kiếm. Bạn có thể hoàn tác.",
    archive: "Lưu trữ",
    archivedOne: ({ title }: { title: string }) => `Đã lưu trữ “${title}”`,
    archived: (n: number) => `Đã lưu trữ ${plural(n, "document")}`,
    published: ({ title }: { title: string }) => `Đã công bố “${title}”`,
    unpublished: ({ title }: { title: string }) => `Đã ngừng công bố “${title}”`,
    verified: ({ title }: { title: string }) => `Đã xác minh “${title}”`,
    verifiedUntil: ({ title, date }: { title: string; date: string }) => `Đã xác minh “${title}” đến ${date}`,
    moved: ({ count, to }: { count: number; to: string }) => `Đã di chuyển ${plural(count, "document")} đến ${to}`,
    movedBack: (n: number) => `Đã chuyển ${plural(n, "document")} về chỗ cũ`,
    downloaded: ({ name }: { name: string }) => `Đã tải xuống ${name}`,
  },

  /** What each concept icon stands for, in the icon picker. */
  conceptIcons: {
    layers: "Chung",
    book: "Sách",
    "file-text": "Tài liệu",
    graduation: "Học tập",
    lightbulb: "Ý tưởng",
    flask: "Khoa học",
    cpu: "Công nghệ",
    code: "Mã",
    network: "Mạng",
    database: "Dữ liệu",
    shield: "Bảo mật",
    scale: "Pháp lý",
    landmark: "Nhà nước",
    briefcase: "Kinh doanh",
    banknote: "Tiền",
    wallet: "Thanh toán",
    chart: "Phân tích",
    target: "Mục tiêu",
    users: "Nhóm",
    heart: "Sức khỏe",
    leaf: "Môi trường",
    globe: "Toàn cầu",
    building: "Tổ chức",
    palette: "Thiết kế",
    megaphone: "Tiếp thị",
    calendar: "Sự kiện",
    settings: "Vận hành",
    compass: "Chiến lược",
    truck: "Hậu cần",
    tag: "Thẻ",
  },

  taxonomy: {
    /** A scheme with no name. */
    scheme: "Trục phân loại",
    untitledConcept: "Khái niệm chưa đặt tên",
  },

  /** Who a document applies to (document information). */
  applicability: {
    INSTITUTION: "Toàn trường",
    UNIT: "Đơn vị",
    PROGRAM: "Ngành",
    COHORT: "Khóa",
    /** The entry years after the units and programs: “khóa 2022, 2023”. */
    cohorts: ({ years }: { years: string }) => `khóa ${years}`,
  },
};

export const knowledgeCoreText = defineMessages(vi, {
  docTypes: {
    pdf: "PDF",
    word: "Word",
    presentation: "Presentation",
    spreadsheet: "Spreadsheet",
    markdown: "Markdown",
    html: "HTML",
    plain_text: "Plain text",
    data: "Data",
    image: "Image",
    audio: "Audio",
    video: "Video",
    archive: "Compressed file",
    other: "Other",
  },

  languages: {
    en: "English",
    vi: "Vietnamese",
  },

  trust: {
    outdated: "The original changed at the source. Answers use the previous version until it’s reprocessed.",
    expired: ({ date }) => `Verification expired ${date}.`,
    verifiedBy: ({ who, on }) => `Verified by ${who} on ${on}.`,
    verifiedByUntil: ({ who, on, due }) => `Verified by ${who} on ${on} · re-verify by ${due}.`,
    verifiedByOwner: ({ on }) => `Verified by the owner on ${on}.`,
    verifiedByOwnerUntil: ({ on, due }) => `Verified by the owner on ${on} · re-verify by ${due}.`,
  },

  personalFiles: "Personal files",

  sorts: {
    relevance: "Best match",
    updated: "Recently updated",
    title: "Title A–Z",
  },

  facetValues: {
    untitledConcept: "Untitled concept",
    untitled: "Untitled",
    owner: "Owner",
    noOwner: "No owner",
    source: "Source",
    uploaded: "Uploaded files",
  },

  fileProblem: {
    unsupported: "This file type isn’t supported",
    tooLarge: "Larger than 100 MB",
    empty: "This file is empty",
  },

  api: {
    searchTimeout: "The search took too long. Try again.",
    uploadCancelled: "Upload cancelled",
  },

  operations: {
    saved: ({ title }) => `Saved “${title}”`,
    unsaved: ({ title }) => `Removed “${title}” from saved`,
    restoredOne: ({ title }) => `Restored “${title}”`,
    restored: (n) => `Restored ${plural(n, "document")}`,
    archiveOneTitle: ({ title }) => `Archive “${title}”?`,
    archiveTitle: (n) => `Archive ${plural(n, "document")}?`,
    archiveOneDescription: "The document will stop appearing in answers and search. You can undo this.",
    archiveDescription: "The documents will stop appearing in answers and search. You can undo this.",
    archive: "Archive",
    archivedOne: ({ title }) => `Archived “${title}”`,
    archived: (n) => `Archived ${plural(n, "document")}`,
    published: ({ title }) => `Published “${title}”`,
    unpublished: ({ title }) => `Unpublished “${title}”`,
    verified: ({ title }) => `Verified “${title}”`,
    verifiedUntil: ({ title, date }) => `Verified “${title}” until ${date}`,
    moved: ({ count, to }) => `Moved ${plural(count, "document")} to ${to}`,
    movedBack: (n) => `Moved ${plural(n, "document")} back`,
    downloaded: ({ name }) => `Downloaded ${name}`,
  },

  conceptIcons: {
    layers: "General",
    book: "Book",
    "file-text": "Documents",
    graduation: "Learning",
    lightbulb: "Ideas",
    flask: "Science",
    cpu: "Technology",
    code: "Code",
    network: "Network",
    database: "Data",
    shield: "Security",
    scale: "Legal",
    landmark: "Government",
    briefcase: "Business",
    banknote: "Money",
    wallet: "Payments",
    chart: "Analytics",
    target: "Goals",
    users: "Teams",
    heart: "Health",
    leaf: "Environment",
    globe: "Global",
    building: "Organization",
    palette: "Design",
    megaphone: "Marketing",
    calendar: "Events",
    settings: "Operations",
    compass: "Strategy",
    truck: "Logistics",
    tag: "Tag",
  },

  taxonomy: {
    scheme: "Scheme",
    untitledConcept: "Untitled concept",
  },

  applicability: {
    INSTITUTION: "Whole institution",
    UNIT: "Units",
    PROGRAM: "Programs",
    COHORT: "Cohorts",
    cohorts: ({ years }) => `cohort ${years}`,
  },
});
