import { defineMessages } from "@/i18n/messages";

/** Inbox: the top row's bell and its notifications popover. Vietnamese is the source; English says the same for English readers. */
const vi = {
  title: "Thông báo",
  /** The bell's accessible name with unread notifications. */
  unread: ({ n }: { n: number }) => `Thông báo, ${n} chưa đọc`,
  markedAll: "Đã đánh dấu tất cả là đã đọc",
  /** What the inbox brings, by enabled feature (joined into `caughtUp`). */
  topic: {
    spaces: "hạn chót và thông báo",
    requests: "yêu cầu",
    admin: "đồng bộ và yêu cầu quyền truy cập",
    shared: "tài liệu được chia sẻ",
  },
  caughtUp: ({ topics }: { topics: readonly string[] }) =>
    `Cập nhật về ${topics.length > 1 ? `${topics.slice(0, -1).join(", ")} và ${topics.at(-1)}` : topics[0]} sẽ hiện ở đây.`,
  caughtUpTitle: "Bạn đã xử lý hết",
  close: "Đóng",
  loadFailed: "Không tải được nội dung này",
  retry: "Thử lại",
  needsYou: "Cần bạn",
  updates: "Cập nhật",
  settings: "Cài đặt thông báo",
  markAll: "Đánh dấu tất cả đã đọc",
  done: "Xong",
  dismissed: "Đã bỏ qua thông báo",
  approved: "Đã phê duyệt yêu cầu",
  declined: "Đã từ chối yêu cầu",
  approve: "Phê duyệt",
  decline: "Từ chối",
  reconnect: "Kết nối lại",
  dismiss: "Bỏ qua",
  /** A row's one call to action. */
  cta: { review: "Duyệt", revise: "Sửa đổi", reply: "Trả lời" },
};

export const inboxText = defineMessages(vi, {
  title: "Inbox",
  unread: ({ n }) => `Inbox, ${n} unread`,
  markedAll: "Marked all as read",
  topic: {
    spaces: "deadlines and announcements",
    requests: "requests",
    admin: "syncs and access requests",
    shared: "shared documents",
  },
  caughtUp: ({ topics }) => `Updates about ${topics.length > 1 ? `${topics.slice(0, -1).join(", ")} and ${topics.at(-1)}` : topics[0]} show up here.`,
  caughtUpTitle: "You’re all caught up",
  close: "Close",
  loadFailed: "Couldn’t load this",
  retry: "Try again",
  needsYou: "Needs you",
  updates: "Updates",
  settings: "Notification settings",
  markAll: "Mark all read",
  done: "Done",
  dismissed: "Notification dismissed",
  approved: "Request approved",
  declined: "Request declined",
  approve: "Approve",
  decline: "Decline",
  reconnect: "Reconnect",
  dismiss: "Dismiss",
  cta: { review: "Review", revise: "Revise", reply: "Reply" },
});
