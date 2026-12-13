import { defineMessages } from "@/i18n/messages";
import { fmtNum } from "@/lib/format";

/**
 * Knowledge › Browse (`modules/knowledge/browse`): the top row's Search and Ask AI, Explore by, a concept's page, what the
 * search understood, filters, saved views, results and locked collections. Vietnamese is the source; English says the
 * same for English readers.
 */
const vi = {
  showLess: "Thu gọn",
  showAll: (n: number) => `Hiện tất cả ${fmtNum(n)}`,
  close: "Đóng",

  /** Explore by: one lens per classification scheme, its top concepts as a topic index. */
  explore: {
    label: "Khám phá theo",
    /** After a topic's first narrower concepts: how many more it has. */
    moreKids: (n: number) => `+${n} nhóm`,
    nothingFiled: "Chưa có tài liệu nào được xếp vào đây.",
  },

  /** A concept's page. */
  concept: {
    crumbs: "Vị trí trong phân loại",
    narrower: "Các khái niệm con",
    narrowerOf: ({ name }: { name: string }) => `Các khái niệm con của ${name}`,
    related: "Liên quan",
  },

  /** What the search understood, right above the results. */
  interpretation: {
    label: "Cách hệ thống hiểu nội dung bạn tìm",
    understoodAs: "Hiểu là",
    canMean: ({ text }: { text: string }) => `“${text}” có thể là:`,
    /** A reading's chip: pressing it searches without the words that named it. */
    searchWithout: ({ scheme, names }: { scheme: string; names: string }) => `Tìm không theo ${scheme}: ${names}`,
  },

  /** Empty Browse: nothing readable yet. */
  empty: {
    title: "Chưa có tài liệu",
    canUpload: "Tài liệu sẽ hiện ở đây sau khi được duyệt và xử lý. Hãy gửi tệp để duyệt hoặc kết nối một nguồn dữ liệu.",
    nothingShared: "Chưa có gì được chia sẻ với bạn.",
    newCollection: "Tạo kho tài liệu",
  },

  /** The top row's Search and Ask AI. */
  tools: {
    search: "Tìm kiếm tài liệu",
    placeholder: "Tìm quy định, biểu mẫu, hướng dẫn…",
    clearSearch: "Xóa tìm kiếm",
    askAi: "Hỏi AI",
    askTipQuery: "Nhận câu trả lời có nguồn từ các tài liệu này",
    askTipFiltered: "Nhận tổng quan có nguồn từ các tài liệu này",
    askTipAll: "Hỏi AI — trả lời có nguồn từ các tài liệu bạn được xem",
  },

  /**
   * What Ask AI asks on the person's behalf. `scope` is the filters in brackets (“ (PDF, Quy chế)”) or "", already
   * formatted.
   */
  ask: {
    about: ({ q, scope }: { q: string; scope: string }) => `Các tài liệu này nói gì về “${q}”?${scope}`,
    overview: ({ scope }: { scope: string }) => `Cho tôi tổng quan về các tài liệu này${scope}: các ý chính, điểm khác nhau và thông tin nào mới nhất.`,
  },

  results: {
    /** The heading over the results: the landing, a search, filters. */
    recent: "Mới cập nhật",
    results: "Kết quả",
    documents: "Tài liệu",
    /** The suggested name of a saved view with no filter or words. */
    myView: "Chế độ xem của tôi",
    removeFilter: ({ facet, value }: { facet: string; value: string }) => `Gỡ bộ lọc ${facet}: ${value}`,
    clearAll: "Xóa tất cả",
    seeAll: "Xem tất cả",
    seeAllCount: (n: number) => `Xem tất cả ${fmtNum(n)}`,
    otherMatches: "Kết quả khác",
    loadFailed: "Không tải được nội dung này",
    searchFailed: "Vừa rồi không tìm kiếm được. Hãy thử lại, hoặc xóa từ khóa để xem theo bộ lọc.",
    retry: "Thử lại",
    clearSearch: "Xóa tìm kiếm",
    noMatchQuery: ({ q }: { q: string }) => `Không có tài liệu nào khớp với “${q}”`,
    noMatchFilters: "Không có tài liệu nào khớp với các bộ lọc này",
    noMatchQueryHint: "Thử từ khác, hoặc hỏi trợ lý — trợ lý có thể trả lời từ những đoạn mà tìm kiếm theo tiêu đề bỏ sót.",
    noMatchFiltersHint: "Thử bớt bộ lọc.",
    clearFilters: "Xóa bộ lọc",
    askAi: "Hỏi AI",
    sortedBy: ({ sort }: { sort: string }) => `Sắp xếp: ${sort}`,
    sortBy: "Sắp xếp theo",
    layout: "Bố cục",
    grid: "Lưới",
    list: "Danh sách",
  },

  filters: {
    /** The Updated facet's first choice. */
    anyTime: "Mọi lúc",
    nothingToFilter: "Chưa có gì để lọc ở đây.",
    clear: "Xóa",
    label: "Lọc",
    more: "Bộ lọc khác",
    moreCount: (n: number) => `Bộ lọc khác · ${n}`,
    all: "Bộ lọc",
    allCount: (n: number) => `Bộ lọc · ${n}`,
    done: "Xong",
  },

  /** Saved views: the menu and the Save and Rename dialogs. */
  views: {
    button: "Chế độ xem",
    saved: "Chế độ xem đã lưu",
    savedNamed: ({ name }: { name: string }) => `Chế độ xem đã lưu: ${name}`,
    saveThis: "Lưu chế độ xem này…",
    renameMenu: "Đổi tên…",
    delete: "Xóa chế độ xem",
    deleted: ({ name }: { name: string }) => `Đã xóa “${name}”`,
    nameRequired: "Nhập tên.",
    cancel: "Hủy",
    name: "Tên",
    saveTitle: "Lưu chế độ xem",
    saveDescription: "Quay lại tìm kiếm này và các bộ lọc của nó từ Chế độ xem.",
    /** The set in words; `lost` names the filters a saved view can't keep. */
    saves: ({ summary }: { summary: string }) => `Lưu ${summary}`,
    savesLosing: ({ summary, lost }: { summary: string; lost: string }) => `Lưu ${summary} (không giữ ${lost})`,
    save: "Lưu chế độ xem",
    savedToast: ({ name }: { name: string }) => `Đã lưu chế độ xem “${name}”`,
    renameTitle: "Đổi tên chế độ xem",
    rename: "Đổi tên",
    renamed: ({ name }: { name: string }) => `Đã đổi tên thành “${name}”`,
  },

  /** Collections the caller can see but not open. */
  locked: {
    requestSent: "Yêu cầu của bạn đã được gửi đến chủ sở hữu",
    notShared: ({ name }: { name: string }) => `${name} chưa được chia sẻ với bạn`,
    requested: ({ when }: { when: string }) => `Bạn đã gửi yêu cầu ${when}. Tài liệu sẽ xuất hiện ở đây ngay khi được duyệt.`,
    askAccess: "Hãy yêu cầu quyền truy cập để tìm và đọc tài liệu trong đó.",
    /** `owners` names who owns it (“Chủ sở hữu: Lan”). */
    askAccessOwners: ({ owners }: { owners: string }) => `${owners}. Hãy yêu cầu quyền truy cập để tìm và đọc tài liệu trong đó.`,
    note: "Một số kho tài liệu chưa được chia sẻ với bạn",
    title: "Kho tài liệu bị hạn chế",
    description: "Tài liệu trong các kho tài liệu này bị ẩn cho đến khi chủ sở hữu chia sẻ với bạn.",
  },
};

export const browseText = defineMessages(vi, {
  showLess: "Show less",
  showAll: (n) => `Show all ${fmtNum(n)}`,
  close: "Close",

  explore: {
    label: "Explore by",
    moreKids: (n) => `+${n} more`,
    nothingFiled: "Nothing is filed here yet.",
  },

  concept: {
    crumbs: "Where it sits in the classification",
    narrower: "Narrower concepts",
    narrowerOf: ({ name }) => `Narrower concepts of ${name}`,
    related: "Related",
  },

  interpretation: {
    label: "How your search was understood",
    understoodAs: "Understood as",
    canMean: ({ text }) => `“${text}” can mean:`,
    searchWithout: ({ scheme, names }) => `Search without ${scheme}: ${names}`,
  },

  empty: {
    title: "No documents yet",
    canUpload: "Documents appear here once they’re approved and processed. Contribute a file for review, or connect a source.",
    nothingShared: "Nothing has been shared with you yet.",
    newCollection: "New collection",
  },

  tools: {
    search: "Search documents",
    placeholder: "Search rules, forms, guides…",
    clearSearch: "Clear search",
    askAi: "Ask AI",
    askTipQuery: "Get an answer with sources from these documents",
    askTipFiltered: "Get an overview with sources from these documents",
    askTipAll: "Ask AI — answers with sources from the documents you can read",
  },

  ask: {
    about: ({ q, scope }) => `What do these documents say about “${q}”?${scope}`,
    overview: ({ scope }) => `Give me an overview of these documents${scope}: the main points, how they differ and what is most current.`,
  },

  results: {
    recent: "Recently updated",
    results: "Results",
    documents: "Documents",
    myView: "My view",
    removeFilter: ({ facet, value }) => `Remove filter ${facet}: ${value}`,
    clearAll: "Clear all",
    seeAll: "See all",
    seeAllCount: (n) => `See all ${fmtNum(n)}`,
    otherMatches: "Other matches",
    loadFailed: "Couldn’t load this",
    searchFailed: "Searching didn’t work just now. Try again, or clear the search to browse with filters.",
    retry: "Try again",
    clearSearch: "Clear search",
    noMatchQuery: ({ q }) => `No documents match “${q}”`,
    noMatchFilters: "No documents match these filters",
    noMatchQueryHint: "Try other words, or ask the assistant — it can answer from passages a title search misses.",
    noMatchFiltersHint: "Try fewer filters.",
    clearFilters: "Clear filters",
    askAi: "Ask AI",
    sortedBy: ({ sort }) => `Sort: ${sort}`,
    sortBy: "Sort by",
    layout: "Layout",
    grid: "Grid",
    list: "List",
  },

  filters: {
    anyTime: "Any time",
    nothingToFilter: "Nothing to filter by here yet.",
    clear: "Clear",
    label: "Filter",
    more: "More filters",
    moreCount: (n) => `More filters · ${n}`,
    all: "Filters",
    allCount: (n) => `Filters · ${n}`,
    done: "Done",
  },

  views: {
    button: "Views",
    saved: "Saved views",
    savedNamed: ({ name }) => `Saved view: ${name}`,
    saveThis: "Save this view…",
    renameMenu: "Rename…",
    delete: "Delete view",
    deleted: ({ name }) => `Deleted “${name}”`,
    nameRequired: "Enter a name.",
    cancel: "Cancel",
    name: "Name",
    saveTitle: "Save view",
    saveDescription: "Come back to this search and its filters from Views.",
    saves: ({ summary }) => `Saves ${summary}`,
    savesLosing: ({ summary, lost }) => `Saves ${summary} (${lost} won’t be kept)`,
    save: "Save view",
    savedToast: ({ name }) => `Saved view “${name}”`,
    renameTitle: "Rename view",
    rename: "Rename",
    renamed: ({ name }) => `Renamed to “${name}”`,
  },

  locked: {
    requestSent: "Your request is with the owners",
    notShared: ({ name }) => `${name} isn’t shared with you`,
    requested: ({ when }) => `You asked ${when}. Its documents appear here as soon as your request is approved.`,
    askAccess: "Ask for access to search and read its documents.",
    askAccessOwners: ({ owners }) => `${owners}. Ask for access to search and read its documents.`,
    note: "Some collections aren’t shared with you",
    title: "Restricted collections",
    description: "Their documents stay hidden until the owners share them with you.",
  },
});
