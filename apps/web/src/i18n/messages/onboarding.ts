import { defineMessages } from "@/i18n/messages";

/** Onboarding: the welcome card and Getting started under New chat. Vietnamese is the source; English says the same for English readers. */
const vi = {
  /** Welcome card (preview `M['onb-welcome']`). */
  welcome: {
    title: ({ workspace }: { workspace: string }) => `Chào mừng bạn đến với ${workspace}`,
    body: "Tại đây, bạn đặt câu hỏi và nhận câu trả lời từ các tài liệu bạn được xem, luôn kèm nguồn.",
    later: "Để sau",
    tour: "Xem hướng dẫn nhanh",
  },
  /** Getting started (preview `X.onboarding.gettingStarted`). */
  start: {
    title: "Bắt đầu",
    hidden: "Đã ẩn phần Bắt đầu",
    ask: { title: "Đặt câu hỏi đầu tiên", desc: "Mỗi câu trả lời đều ghi rõ lấy từ tài liệu nào.", action: "Hỏi" },
    open: {
      title: "Mở một tài liệu",
      desc: "Xem những gì không gian làm việc đang có, theo lĩnh vực, nghiệp vụ hoặc loại tài liệu.",
      action: "Tra cứu",
    },
    save: {
      title: "Lưu tài liệu bạn sẽ cần dùng lại",
      desc: "Chọn biểu tượng dấu trang trên tài liệu. Tài liệu đã lưu nằm trong mục Tài liệu › Đã lưu.",
      action: "Tìm tài liệu",
      /** Toast after Find one. */
      hint: "Chọn biểu tượng dấu trang trên một tài liệu để lưu tài liệu đó.",
    },
    allSetTitle: "Bạn đã sẵn sàng",
    allSetDesc: "Bạn đã hỏi, đọc và lưu tài liệu.",
    hide: "Ẩn",
    progress: ({ done, total }: { done: number; total: number }) => `Đã xong ${done}/${total}`,
    tour: "Xem hướng dẫn",
    hideTip: "Ẩn phần Bắt đầu",
    /** Screen-reader suffix of a finished step. */
    doneSuffix: " (đã xong)",
  },
};

export const onboardingText = defineMessages(vi, {
  welcome: {
    title: ({ workspace }) => `Welcome to ${workspace}`,
    body: "Here you ask questions and get answers from the documents you can read, with their sources.",
    later: "Later",
    tour: "Take a quick tour",
  },
  start: {
    title: "Getting started",
    hidden: "Getting started hidden",
    ask: { title: "Ask your first question", desc: "Every answer shows the documents it comes from.", action: "Ask" },
    open: {
      title: "Open a document",
      desc: "Browse what the workspace holds, by domain, work or document type.",
      action: "Browse",
    },
    save: {
      title: "Save one you’ll need again",
      desc: "Select the bookmark on a document. Saved ones stay in Knowledge › Saved.",
      action: "Find one",
      hint: "Select the bookmark on a document to save it.",
    },
    allSetTitle: "You’re all set",
    allSetDesc: "You’ve asked, read and saved.",
    hide: "Hide",
    progress: ({ done, total }) => `${done} of ${total} done`,
    tour: "Take the tour",
    hideTip: "Hide getting started",
    doneSuffix: " (done)",
  },
});
