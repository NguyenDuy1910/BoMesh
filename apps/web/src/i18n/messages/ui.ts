import { defineMessages } from "@/i18n/messages";

/** Shared UI components (`components/ui`): their built-in labels and defaults. Vietnamese is the source. */
const vi = {
  close: "Đóng",
  done: "Xong",
  cancel: "Hủy",
  confirm: "Xác nhận",
  undo: "Hoàn tác",
  clear: "Xóa",
  /** The bar over selected text (`SelectionToolbar`). */
  selection: {
    label: "Thao tác với vùng chọn",
    ask: "Hỏi AI",
    askPassage: "Hỏi AI về đoạn này",
    copy: "Sao chép",
    copied: "Đã sao chép",
    copyFailed: "Không sao chép được",
  },
  /** Status vocabulary of `StatusChip` (preview `STATUS`). */
  status: {
    doc: {
      ready: "Sẵn sàng",
      processing: "Đang xử lý",
      pending: "Đang chờ",
      failed: "Lỗi",
      outdated: "Cần cập nhật",
      unsupported: "Chưa tra cứu được",
    },
    source: {
      healthy: "Mới nhất",
      syncing: "Đang đồng bộ",
      failed: "Không đồng bộ được",
      reconnect: "Cần kết nối lại",
      paused: "Đã tạm dừng",
    },
    account: {
      connected: "Đã kết nối",
      expired: "Cần kết nối lại",
      error: "Không kết nối được",
      disabled: "Đã tắt",
    },
    run: {
      queued: "Đang chờ",
      running: "Đang xử lý",
      completed: "Đã hoàn thành",
      partial: "Đã hoàn tất nhưng có sự cố",
      failed: "Lỗi",
      cancelled: "Đã hủy",
    },
    member: { active: "Đang hoạt động", suspended: "Đã tạm ngưng", invited: "Đã mời" },
    request: { pending: "Đang chờ", approved: "Đã phê duyệt", denied: "Đã từ chối" },
    outcome: { success: "Thành công", failure: "Lỗi" },
    ws: { active: "Đang hoạt động", suspended: "Đã tạm ngưng", new: "Đang thiết lập" },
    service: { operational: "Hoạt động bình thường", degraded: "Suy giảm", down: "Sự cố" },
    connector: { builtin: "Tích hợp sẵn", enabled: "Đã bật", disabled: "Đã tắt", unavailable: "Không khả dụng" },
  },
  table: {
    selectAll: "Chọn tất cả",
    /** A row's checkbox; `name` is the row's label, or `row`. */
    select: ({ name }: { name: string }) => `Chọn ${name}`,
    row: (n: number) => `hàng ${n}`,
    actions: "Thao tác",
    rowActions: "Thao tác với dòng",
    moreActions: "Thao tác khác",
  },
  bulk: {
    label: "Thao tác hàng loạt",
    selected: (count: number) => `Đã chọn ${count}`,
    clearSelection: "Bỏ chọn",
  },
  noMatches: {
    /** `what`: the filtered noun as shown (plural in English). */
    title: ({ what }: { what: string }) => `Không có ${what} phù hợp`,
    what: "mục",
    description: "Thử từ khác hoặc xóa bộ lọc.",
    clearFilters: "Xóa bộ lọc",
  },
  confirmDialog: {
    typeExactly: ({ text }: { text: string }) => `Nhập chính xác ${text} để xác nhận.`,
    typeToConfirm: ({ text }: { text: string }) => `Nhập ${text} để xác nhận`,
  },
  error: {
    title: "Không tải được nội dung này",
    description: "Kiểm tra kết nối và thử lại. Không có dữ liệu nào bị mất.",
    reload: "Tải lại",
    retry: "Thử lại",
  },
  search: {
    placeholder: "Tìm kiếm",
    clear: "Xóa tìm kiếm",
  },
  saveBar: {
    message: "Thay đổi chưa lưu",
    save: "Lưu thay đổi",
    discard: "Bỏ",
  },
  pager: {
    previous: "Trang trước",
    next: "Trang tiếp",
  },
  filter: {
    /** Single-choice filter: the "any value" row. */
    any: ({ label }: { label: string }) => `${label}: tất cả`,
    by: ({ label }: { label: string }) => `Lọc theo ${label.toLowerCase()}`,
  },
  tick: { yes: "Được phép", no: "Không được phép" },
  progress: "Tiến độ",
  preview: {
    label: "Xem trước",
    tooltip: "Phần máy chủ của trang này vẫn đang ở dạng đề xuất.",
  },
  rename: "Đổi tên",
  barChart: "Biểu đồ cột",
  total: "Tổng",
  sections: "Mục",
  /** Connector registry names that aren't brands (`AppIcon` `APPS`). */
  apps: {
    upload: "Tải tệp lên",
    website: "Trang web",
    /** Who runs a website's sign-in ("Sign in with {provider}"). */
    websiteProvider: "trang web",
  },
};

export const uiText = defineMessages(vi, {
  close: "Close",
  done: "Done",
  cancel: "Cancel",
  confirm: "Confirm",
  undo: "Undo",
  clear: "Clear",
  selection: {
    label: "Selection actions",
    ask: "Ask AI",
    askPassage: "Ask AI about this passage",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Couldn’t copy",
  },
  status: {
    doc: {
      ready: "Ready",
      processing: "Processing",
      pending: "Pending",
      failed: "Failed",
      outdated: "Needs update",
      unsupported: "Not searchable",
    },
    source: {
      healthy: "Up to date",
      syncing: "Syncing",
      failed: "Sync failed",
      reconnect: "Reconnect needed",
      paused: "Paused",
    },
    account: {
      connected: "Connected",
      expired: "Reconnect needed",
      error: "Can’t connect",
      disabled: "Turned off",
    },
    run: {
      queued: "Queued",
      running: "In progress",
      completed: "Completed",
      partial: "Completed with issues",
      failed: "Failed",
      cancelled: "Cancelled",
    },
    member: { active: "Active", suspended: "Suspended", invited: "Invited" },
    request: { pending: "Pending", approved: "Approved", denied: "Declined" },
    outcome: { success: "Succeeded", failure: "Failed" },
    ws: { active: "Active", suspended: "Suspended", new: "Setting up" },
    service: { operational: "Operational", degraded: "Degraded", down: "Outage" },
    connector: { builtin: "Built in", enabled: "Turned on", disabled: "Turned off", unavailable: "Not available" },
  },
  table: {
    selectAll: "Select all",
    select: ({ name }) => `Select ${name}`,
    row: (n) => `row ${n}`,
    actions: "Actions",
    rowActions: "Row actions",
    moreActions: "More actions",
  },
  bulk: {
    label: "Bulk actions",
    selected: (count) => `${count} selected`,
    clearSelection: "Clear selection",
  },
  noMatches: {
    title: ({ what }) => `No ${what} match`,
    what: "items",
    description: "Try another word or clear the filters.",
    clearFilters: "Clear filters",
  },
  confirmDialog: {
    typeExactly: ({ text }) => `Type ${text} exactly to confirm.`,
    typeToConfirm: ({ text }) => `Type ${text} to confirm`,
  },
  error: {
    title: "This didn’t load",
    description: "Check your connection and try again. Nothing was lost.",
    reload: "Reload",
    retry: "Try again",
  },
  search: {
    placeholder: "Search",
    clear: "Clear search",
  },
  saveBar: {
    message: "Unsaved changes",
    save: "Save changes",
    discard: "Discard",
  },
  pager: {
    previous: "Previous page",
    next: "Next page",
  },
  filter: {
    any: ({ label }) => `${label}: all`,
    by: ({ label }) => `Filter by ${label.toLowerCase()}`,
  },
  tick: { yes: "Allowed", no: "Not allowed" },
  progress: "Progress",
  preview: {
    label: "Preview",
    tooltip: "This page’s backend is still a proposal.",
  },
  rename: "Rename",
  barChart: "Bar chart",
  total: "Total",
  sections: "Sections",
  apps: {
    upload: "File upload",
    website: "Website",
    websiteProvider: "the website",
  },
});
