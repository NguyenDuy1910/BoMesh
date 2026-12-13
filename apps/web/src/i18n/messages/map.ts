import { defineMessages } from "@/i18n/messages";
import { fmtNum, plural } from "@/lib/format";

/**
 * Knowledge › Knowledge map (`modules/knowledge/map`): the page header, the atlas (boxes, toolbar, zoom, legend,
 * inspector) and the map background dialog and its Settings row. Vietnamese is the source; English says the same for
 * English readers.
 */
const vi = {
  /** The header's line about what the map holds. */
  page: {
    readable: (n: number) => `${plural(n, "document")} bạn có thể đọc`,
    notClassified: (n: number) => `${fmtNum(n)} chưa phân loại`,
    updatedRecently: (n: number) => `${n} được cập nhật trong 30 ngày qua`,
    background: "Ảnh nền bản đồ",
    editStructure: "Sửa cấu trúc",
  },

  /** The type line of a box, the legend's levels and the Collections lens. */
  kinds: {
    workspace: "Không gian làm việc",
    collection: "Kho tài liệu",
    folder: "Thư mục",
    document: "Tài liệu",
    /** The lens that draws the collections and folders. */
    collections: "Kho tài liệu",
    restricted: "Hạn chế",
    untitledCollection: "Kho tài liệu chưa đặt tên",
    unclassified: "Chưa phân loại",
  },

  /** Boxes on the canvas. */
  nodes: {
    new: "Mới",
    collapse: "Thu gọn",
    expand: "Mở rộng",
    collapseNamed: ({ name }: { name: string }) => `Thu gọn ${name}`,
    expandNamed: ({ name }: { name: string }) => `Mở rộng ${name}`,
    docsFailed: "Không tải được các tài liệu này.",
    more: (n: number) => `+${n} nữa`,
  },

  atlas: {
    label: "Bản đồ tài liệu. Kéo để di chuyển, giữ ⌘ hoặc Ctrl và cuộn để thu phóng.",
    restrictedAsk: "Hạn chế. Hãy xin quyền truy cập từ chủ sở hữu.",
    openInKnowledge: "Mở trong mục Tài liệu",
    tools: "Công cụ sơ đồ",
    find: "Tìm trong sơ đồ",
    matched: (n: number) => `${plural(n, "document")} khớp`,
    searching: "Đang tìm…",
    viewBy: "Xem theo",
    viewByNamed: ({ name }: { name: string }) => `Xem theo: ${name}`,
    hideDocs: "Ẩn tài liệu",
    showDocs: "Hiện tài liệu",
    expandAll: "Mở rộng tất cả",
    collapseAll: "Thu gọn hết",
    goTo: "Đi đến",
    goToTop: "Đi tới một mục lớn",
    goToCollection: "Đi tới một kho tài liệu",
    zoom: "Thu phóng",
    zoomOut: "Thu nhỏ (−)",
    zoom100: "Về 100% (0)",
    zoomIn: "Phóng to (+)",
    fit: "Vừa khung nhìn",
    reset: "Đặt lại bản đồ",
    noMatch: ({ q }: { q: string }) => `Không có gì trong sơ đồ khớp với “${q}”`,
    noMatchConcepts: "Sơ đồ tìm theo tên mục phân loại và các tài liệu bạn có thể đọc.",
    noMatchCollections: "Sơ đồ tìm theo tên kho tài liệu và các tài liệu bạn có thể đọc.",
    searchInKnowledge: "Tìm trong mục Tài liệu",
    emptyTitle: "Không gian làm việc chưa có tài liệu nào được công bố",
    emptyDescription: "Sơ đồ sẽ đầy dần khi tài liệu được công bố.",
  },

  legend: {
    changedRecently: (days: number) => `Thay đổi trong ${days} ngày qua`,
    eachTerritory: ({ scheme }: { scheme: string }) => `Mỗi vùng màu là một mục lớn của ${scheme}.`,
    severalConcepts: "Tài liệu thuộc nhiều mục sẽ xuất hiện ở từng mục.",
    levels: "Cách sắp xếp tài liệu",
  },

  /** The selected box's panel. */
  inspector: {
    label: "Chi tiết",
    close: "Đóng",
    membersOnly: "Chỉ thành viên mới xem được nội dung bên trong. Hãy xin quyền truy cập từ chủ sở hữu.",
    /** Before the other broader concepts it sits under. */
    alsoUnder: "Cũng thuộc",
    here: "Tại đây",
    hereCount: (n: number) => `Tại đây · ${plural(n, "document")}`,
    focus: "Tập trung",
    editInStudio: "Sửa trong Quản trị tài liệu",
  },

  /** The map background dialog and its Settings row. */
  background: {
    title: "Ảnh nền bản đồ",
    description: ({ workspace }: { workspace: string }) =>
      `Hiển thị phía sau bản đồ tài liệu cho mọi người trong ${workspace}. Ảnh được làm dịu để bản đồ vẫn dễ đọc.`,
    unreadable: "Không đọc được ảnh này. Hãy thử tệp khác.",
    remove: "Gỡ",
    cancel: "Hủy",
    save: "Lưu",
    dropHere: "Thả ảnh vào đây",
    choose: "Chọn ảnh",
    /** The image's name when it has none. */
    image: "Ảnh nền",
    replace: "Thay thế",
    tooSmall: ({ width }: { width: number }) => `Ảnh này rộng ${width} px nên có thể bị mờ trên màn hình lớn.`,
    strength: "Độ đậm",
    subtle: "Nhẹ nhàng",
    vivid: "Rõ nét",
    hint: "Ảnh chụp hoặc hình minh họa khổ ngang, rộng ít nhất 1600 px. JPG, PNG, WebP hoặc SVG, tối đa 10 MB.",
    none: "Chưa có ảnh nền",
    strengthValue: (n: number) => `Độ đậm ${n}%`,
    updatedBy: ({ by, when }: { by: string; when: string }) => `${by} đã cập nhật ${when}`,
    updated: ({ when }: { when: string }) => `cập nhật ${when}`,
    plain: "Sơ đồ dùng nền trơn.",
    change: "Thay đổi",
    add: "Thêm ảnh nền",
  },
};

export const mapText = defineMessages(vi, {
  page: {
    readable: (n) => `${plural(n, "document")} you can read`,
    notClassified: (n) => `${fmtNum(n)} not classified`,
    updatedRecently: (n) => `${n} updated in the last 30 days`,
    background: "Map background",
    editStructure: "Edit structure",
  },

  kinds: {
    workspace: "Workspace",
    collection: "Collection",
    folder: "Folder",
    document: "Document",
    collections: "Collections",
    restricted: "Restricted",
    untitledCollection: "Untitled collection",
    unclassified: "Not classified",
  },

  nodes: {
    new: "New",
    collapse: "Collapse",
    expand: "Expand",
    collapseNamed: ({ name }) => `Collapse ${name}`,
    expandNamed: ({ name }) => `Expand ${name}`,
    docsFailed: "Couldn’t load these documents.",
    more: (n) => `+${n} more`,
  },

  atlas: {
    label: "Knowledge map. Drag to move, hold ⌘ or Ctrl and scroll to zoom.",
    restrictedAsk: "Restricted. Ask its owners for access.",
    openInKnowledge: "Open in Knowledge",
    tools: "Map tools",
    find: "Find in the map",
    matched: (n) => `${plural(n, "document")} ${n === 1 ? "matches" : "match"}`,
    searching: "Searching…",
    viewBy: "View by",
    viewByNamed: ({ name }) => `View by: ${name}`,
    hideDocs: "Hide documents",
    showDocs: "Show documents",
    expandAll: "Expand all",
    collapseAll: "Collapse all",
    goTo: "Go to",
    goToTop: "Go to a top concept",
    goToCollection: "Go to a collection",
    zoom: "Zoom",
    zoomOut: "Zoom out (−)",
    zoom100: "Zoom to 100% (0)",
    zoomIn: "Zoom in (+)",
    fit: "Fit to view",
    reset: "Reset the map",
    noMatch: ({ q }) => `Nothing in the map matches “${q}”`,
    noMatchConcepts: "The map finds concept names and documents you can read.",
    noMatchCollections: "The map finds collection names and documents you can read.",
    searchInKnowledge: "Search in Knowledge",
    emptyTitle: "Your workspace has no published documents yet",
    emptyDescription: "The map fills in as documents are published.",
  },

  legend: {
    changedRecently: (days) => `Changed in the last ${days} days`,
    eachTerritory: ({ scheme }) => `Each colored territory is a top concept of ${scheme}.`,
    severalConcepts: "A document filed under several concepts appears under each.",
    levels: "How documents are organized",
  },

  inspector: {
    label: "Details",
    close: "Close",
    membersOnly: "Only its members can see what’s inside. Ask its owners for access.",
    alsoUnder: "Also under",
    here: "Here",
    hereCount: (n) => `Here · ${plural(n, "document")}`,
    focus: "Focus",
    editInStudio: "Edit in Knowledge Studio",
  },

  background: {
    title: "Map background",
    description: ({ workspace }) => `Shown behind the knowledge map for everyone in ${workspace}. It’s softened so the map stays readable.`,
    unreadable: "Couldn’t read this image. Try another file.",
    remove: "Remove",
    cancel: "Cancel",
    save: "Save",
    dropHere: "Drop an image here",
    choose: "Choose image",
    image: "Background image",
    replace: "Replace",
    tooSmall: ({ width }) => `This image is ${width} px wide, so it may look soft on large screens.`,
    strength: "Strength",
    subtle: "Subtle",
    vivid: "Vivid",
    hint: "A wide photo or illustration, at least 1600 px wide. JPG, PNG, WebP or SVG, up to 10 MB.",
    none: "No background",
    strengthValue: (n) => `Strength ${n}%`,
    updatedBy: ({ by, when }) => `updated ${when} by ${by}`,
    updated: ({ when }) => `updated ${when}`,
    plain: "The map uses the plain canvas.",
    change: "Change",
    add: "Add background",
  },
});
