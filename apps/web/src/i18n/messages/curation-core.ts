import { defineMessages } from "@/i18n/messages"; // never `from "."`: the test resolver needs the alias
import { fmtNum } from "@/lib/format";

/**
 * Knowledge Studio's shared model (`modules/curation/*.ts`): submission flags, queue filters, quick replies, processing
 * lines and steps, the value assessment, the Quality lists, Classification's publish checks and the concepts
 * spreadsheet import. Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  /** Submission flags (`model.ts` FLAG_META). */
  flags: {
    duplicate: "Có thể trùng lặp",
    personal: "Dữ liệu cá nhân",
    version: "Phiên bản mới",
    format: "Không tra cứu được",
  },
  /** Review's queue filters. */
  queueFilters: {
    all: "Tất cả",
    flagged: "Đã gắn cờ",
    version: "Phiên bản mới",
    sync: "Từ nguồn dữ liệu",
  },
  /** One-tap reasons in the Request changes and Decline dialogs. */
  quickReplies: {
    changes: [
      "Hãy xóa dữ liệu cá nhân (họ tên, điểm số, số định danh) rồi gửi lại.",
      "Hãy thêm ghi chú ngắn về nội dung và đối tượng của tài liệu.",
      "Hãy tải lên phiên bản cuối dưới dạng PDF.",
    ],
    decline: [
      "Tài liệu này đã được công bố. Hãy dùng tài liệu hiện có.",
      "Không công bố được tài liệu có bản quyền.",
      "Tài liệu chứa dữ liệu cá nhân không được chia sẻ.",
      "Tài liệu không thuộc kho tài liệu này.",
    ],
  },
  untitled: "Tài liệu chưa đặt tên",
  /** A processing state in one line under its chip (`processingLine`). */
  processingLine: {
    pendingSubmission: "Chuyển sang Chờ duyệt sau khi xử lý xong",
    pending: "Tìm kiếm không thấy tài liệu này",
    processing: "Đang đọc, phân loại, cho phép tra cứu…",
    inReview: "Chờ duyệt",
    analyzed: "Được index khi công bố",
    held: "Được index khi bạn xác nhận",
    searchable: (version: number) => `Tra cứu được · v${version}`,
    indexed: "Đã index · tra cứu được khi công bố",
    failed: "Dừng giữa chừng",
    outdated: "Phiên bản trước đang được dùng để trả lời",
    unsupported: "Chỉ tải xuống",
  },
  /** "A", "A và B", "A, B và 3 mục khác" (`others` arrives counted). */
  names: {
    two: (a: string, b: string) => `${a} và ${b}`,
    more: ({ first, others }: { first: string; others: string }) => `${first} và ${others}`,
  },
  /** A document's processing steps (`processingSteps.ts`). */
  procSteps: {
    read: {
      label: "Đọc tệp",
      desc: "Mở tệp và tách thành các đoạn",
      ocrDesc: "Mở tệp, nhận dạng chữ (OCR) và tách thành các đoạn",
    },
    classify: {
      label: "Phân loại",
      desc: "Xếp tài liệu vào khái niệm của từng trục phân loại và đọc thông tin văn bản",
      skipped: "Bỏ qua: chưa có khái niệm đã công bố để chọn",
    },
    context: { label: "Thêm ngữ cảnh", desc: "Gắn ngữ cảnh của tài liệu cho từng đoạn", skipped: "Bỏ qua: đang tắt truy xuất theo ngữ cảnh" },
    embed: { label: "Cho phép tra cứu", desc: "Chuyển các đoạn thành vector để tìm kiếm" },
    index: { label: "Lập chỉ mục", desc: "Lưu lại để tìm kiếm và trợ lý tìm thấy" },
  },
  /** Who a collection's documents reach (`useCollectionAudience`). */
  audience: {
    everyone: (workspace: string) => `Mọi thành viên của ${workspace}`,
    withAccessTo: (name: string) => `Những người có quyền truy cập ${name}`,
    withAccess: "Những người có quyền truy cập",
  },
  decisionSent: "Quyết định đã được gửi nên không thể hoàn tác",
  /** The value assessment (`assessment.ts`). */
  assessment: {
    verdict: {
      OK: { label: "Đạt", desc: "Đáng công bố: trợ lý không thấy điều gì cần cảnh báo." },
      REVIEW: { label: "Cần duyệt", desc: "Hãy kiểm tra trước khi công bố: công bố cần bạn xác nhận kèm ghi chú." },
      REJECT: { label: "Nên loại bỏ", desc: "Nội dung thử nghiệm hoặc nội dung rác không có giá trị. Nên lưu trữ, trừ khi bạn có lý do khác." },
    },
    value: {
      HIGH: "Giá trị cao",
      MEDIUM: "Giá trị trung bình",
      LOW: "Giá trị thấp",
      NONE: "Không có giá trị",
    },
    flags: {
      PERSONAL_DATA: { label: "Dữ liệu cá nhân", desc: "Danh sách hoặc hồ sơ về người: họ tên kèm mã số sinh viên, điểm, số điện thoại, e-mail hoặc ngày sinh." },
      JUNK: { label: "Nội dung rác", desc: "Quá ít chữ đọc được, ký tự lỗi hoặc chỉ có nội dung mẫu." },
      LOW_VALUE: { label: "Giá trị thấp", desc: "Khó giúp ích cho việc học, dạy, nghiên cứu hay làm theo quy trình." },
      DUPLICATE: { label: "Trùng lặp", desc: "Nội dung gần như trùng với một tài liệu khác trong không gian làm việc." },
      TEST_CONTENT: { label: "Nội dung thử nghiệm", desc: "Có vẻ là tệp thử nghiệm hoặc tệp mẫu." },
      UNREADABLE: { label: "Không đọc được", desc: "Không đọc được nội dung." },
    },
    /** All's Assessment filter. */
    filters: {
      needs: "Cần duyệt",
      reject: "Nên loại bỏ",
      confirmed: "Đã được xác nhận",
      ok: "Đạt",
    },
  },
  /** Re-verification due: why a document is listed. */
  reasons: {
    expired: "Xác minh đã hết hạn",
    never: "Chưa từng xác minh",
  },
  /** Missing details: what a document lacks. */
  gaps: {
    concept: "Thiếu phân loại",
    owner: "Chưa có chủ sở hữu",
    summary: "Chưa có tóm tắt",
  },
  /** Classification: a label's kind. */
  labelKind: { PREF: "Nhãn chính", ALT: "Nhãn thay thế", HIDDEN: "Nhãn ẩn" },
  /** What a working-copy change is called (Publish, Version history). */
  changeKind: {
    added: "Đã thêm",
    relabeled: "Đổi nhãn",
    redefined: "Đổi định nghĩa",
    moved: "Đã chuyển",
    merged: "Đã gộp",
    split: "Tách",
    retired: "Ngừng dùng",
    thresholds: "Đổi ngưỡng",
    settings: "Đổi thiết lập",
    group: "Đổi nhóm",
  },
  /** A blocking problem, said of its concept (the concept's name comes first). */
  violation: {
    DEFINITION_REQUIRED: "chưa có định nghĩa hoặc tên tiếng Việt",
    BROADER_CYCLE: "là tổ tiên của chính nó: các khái niệm cha dẫn ngược về nó",
    RELATED_IN_HIERARCHY: "liên quan với một khái niệm nằm trên hoặc dưới nó",
    MAX_DEPTH: "nằm sâu hơn số cấp trục phân loại cho phép",
    DEPRECATION: "đã ngừng dùng nhưng còn khái niệm con, hoặc được thay bằng một khái niệm đã ngừng dùng hoặc không còn",
    DISJOINT_LABELS: "dùng cùng một nhãn cho hai loại nhãn",
  },
  /** The Publish dialog's warnings. */
  warnings: {
    sharedLabels: (n: number) => `${fmtNum(n)} nhãn dùng chung cho hai khái niệm trở lên`,
    noScope: "Chưa có phạm vi:",
    topConcepts: (n: number) => `${fmtNum(n)} khái niệm gốc; 8–20 sẽ dễ duyệt hơn`,
  },
  /** What publishing does to documents. */
  impact: {
    remapped: (n: number) => `${fmtNum(n)} nhãn được ánh xạ lại sang khái niệm thay thế`,
    rerank: ({ concept, among }: { concept: string; among: string }) => `Tài liệu của ${concept} được phân loại lại giữa ${among}`,
    rerunParent: ({ parent, among }: { parent: string; among: string }) => `Tài liệu của ${parent} được xếp lại vào ${among} khi phù hợp`,
    thresholds: "Nhãn do máy gán được xếp lại theo ngưỡng mới, không cần hỏi trợ lý",
    none: "Không tài liệu nào phải phân loại lại: tên, nhãn và định nghĩa được áp dụng ngay.",
  },
  /** The concepts spreadsheet import (`conceptSheet.ts`): file errors and why a row is skipped. */
  sheet: {
    empty: "Tệp trống.",
    noHeader: (columns: string) => `Dòng đầu tiên phải ghi tên các cột: ${columns}.`,
    noRows: "Tệp có tiêu đề nhưng không có hàng nào.",
    tooManyRows: (max: number) => `Tệp có hơn ${max} hàng. Hãy chia thành các tệp nhỏ hơn.`,
    noScheme: "Thiếu trục phân loại.",
    unknownScheme: (scheme: string) => `Không có trục phân loại nào tên “${scheme}”.`,
    badNotation: "Ký hiệu chỉ gồm chữ thường, chữ số và dấu gạch ngang, bắt đầu bằng một chữ cái.",
    retiredNotation: "Ký hiệu này thuộc một khái niệm đã ngừng dùng. Ký hiệu không bao giờ được dùng lại.",
    noName: "Khái niệm mới cần tên ở pref_vi hoặc pref_en.",
    repeated: "Xuất hiện nhiều lần. Chỉ dòng đầu tiên được dùng.",
    noBroader: ({ concepts, scheme }: { concepts: string; scheme: string }) => `Không có khái niệm “${concepts}” để nằm dưới trong ${scheme}.`,
  },
};

export const curationCoreText = defineMessages(vi, {
  flags: {
    duplicate: "Possible duplicate",
    personal: "Personal data",
    version: "New version",
    format: "Can’t be searched",
  },
  queueFilters: {
    all: "All",
    flagged: "Flagged",
    version: "New versions",
    sync: "From sources",
  },
  quickReplies: {
    changes: [
      "Please remove personal data (names, grades, ID numbers) and resubmit.",
      "Please add a short note on what this covers and who it’s for.",
      "Please upload the final version as a PDF.",
    ],
    decline: [
      "This is already published. Use the existing document instead.",
      "We can’t publish copyrighted material.",
      "It contains personal data that can’t be shared.",
      "It doesn’t belong in this collection.",
    ],
  },
  untitled: "Untitled document",
  processingLine: {
    pendingSubmission: "Goes to Review once it’s processed",
    pending: "Search can’t find it",
    processing: "Reading, classifying, indexing…",
    inReview: "In review",
    analyzed: "Indexed once it’s published",
    held: "Indexed once you confirm it",
    searchable: (version) => `Searchable · v${version}`,
    indexed: "Indexed · searchable once published",
    failed: "Stopped partway",
    outdated: "The previous version answers",
    unsupported: "Download only",
  },
  names: {
    two: (a, b) => `${a} and ${b}`,
    more: ({ first, others }) => `${first} and ${others}`,
  },
  procSteps: {
    read: {
      label: "Read the file",
      desc: "Opens the file and splits it into passages",
      ocrDesc: "Opens the file, recognizes its text (OCR) and splits it into passages",
    },
    classify: {
      label: "Classify",
      desc: "Files it under each scheme’s concepts and reads its issuing details",
      skipped: "Skipped: no published concepts to choose among",
    },
    context: { label: "Add context", desc: "Situates each passage in the document", skipped: "Skipped: contextual retrieval is off" },
    embed: { label: "Make searchable", desc: "Turns passages into vectors for search" },
    index: { label: "Index", desc: "Stores them so search and the assistant find them" },
  },
  audience: {
    everyone: (workspace) => `All members of ${workspace}`,
    withAccessTo: (name) => `People with access to ${name}`,
    withAccess: "People with access",
  },
  decisionSent: "It was already sent, so it can’t be undone",
  assessment: {
    verdict: {
      OK: { label: "No issues", desc: "Worth publishing: nothing the assistant should flag." },
      REVIEW: { label: "Needs review", desc: "Check it before publishing: publishing needs your confirmation and a note." },
      REJECT: { label: "Not worth publishing", desc: "Test content, or junk with no value. Archive it unless you know better." },
    },
    value: {
      HIGH: "High value",
      MEDIUM: "Medium value",
      LOW: "Low value",
      NONE: "No value",
    },
    flags: {
      PERSONAL_DATA: { label: "Personal data", desc: "Lists or records about people: names with student IDs, grades, phone numbers, e-mails or birth dates." },
      JUNK: { label: "Junk content", desc: "Too little readable text, garbled characters or only boilerplate." },
      LOW_VALUE: { label: "Low value", desc: "Unlikely to help anyone study, teach, research or follow a procedure." },
      DUPLICATE: { label: "Near-duplicate", desc: "Almost the same text as another document in the workspace." },
      TEST_CONTENT: { label: "Test content", desc: "Looks like a test or sample file." },
      UNREADABLE: { label: "Unreadable", desc: "Its text couldn’t be read." },
    },
    filters: {
      needs: "Needs review",
      reject: "Not worth publishing",
      confirmed: "Confirmed by a reviewer",
      ok: "No issues",
    },
  },
  reasons: {
    expired: "Verification expired",
    never: "Never verified",
  },
  gaps: {
    concept: "Missing classification",
    owner: "No owner",
    summary: "No summary",
  },
  labelKind: { PREF: "Preferred", ALT: "Alternative", HIDDEN: "Hidden" },
  changeKind: {
    added: "Added",
    relabeled: "Labels changed",
    redefined: "Definition changed",
    moved: "Moved",
    merged: "Merged",
    split: "Split",
    retired: "Retired",
    thresholds: "Thresholds changed",
    settings: "Settings changed",
    group: "Group changed",
  },
  violation: {
    DEFINITION_REQUIRED: "has no definition or Vietnamese name",
    BROADER_CYCLE: "is its own ancestor: its broader concepts lead back to it",
    RELATED_IN_HIERARCHY: "is related to a concept above or below it",
    MAX_DEPTH: "sits deeper than the scheme allows",
    DEPRECATION: "is retired but still has narrower concepts, or is replaced by a concept that is retired or missing",
    DISJOINT_LABELS: "uses the same text for two kinds of label",
  },
  warnings: {
    sharedLabels: (n) => `${fmtNum(n)} ${n === 1 ? "label" : "labels"} shared by two or more concepts`,
    noScope: "No scope note:",
    topConcepts: (n) => `${fmtNum(n)} top concepts; 8–20 are easier to browse`,
  },
  impact: {
    remapped: (n) => `${fmtNum(n)} ${n === 1 ? "assignment" : "assignments"} remapped to the replacing concepts`,
    rerank: ({ concept, among }) => `Documents in ${concept} are classified again among ${among}`,
    rerunParent: ({ parent, among }) => `Documents in ${parent} move to ${among} where they fit`,
    thresholds: "Machine-assigned labels are re-sorted by the new thresholds, without asking the assistant",
    none: "No document is classified again: names, labels and definitions apply as they are.",
  },
  sheet: {
    empty: "The file is empty.",
    noHeader: (columns) => `The first row must name the columns: ${columns}.`,
    noRows: "The file has a header but no rows.",
    tooManyRows: (max) => `The file has more than ${fmtNum(max)} rows. Split it into smaller files.`,
    noScheme: "No scheme.",
    unknownScheme: (scheme) => `No scheme is called “${scheme}”.`,
    badNotation: "A notation uses lower-case letters, digits and hyphens, and starts with a letter.",
    retiredNotation: "This notation belongs to a retired concept. Notations are never reused.",
    noName: "A new concept needs a name in pref_vi or pref_en.",
    repeated: "Listed more than once. Only the first row is used.",
    noBroader: ({ concepts, scheme }) => `No concept “${concepts}” to sit under in ${scheme}.`,
  },
});
