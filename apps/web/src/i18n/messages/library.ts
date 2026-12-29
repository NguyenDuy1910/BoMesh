import { defineMessages } from "@/i18n/messages"; // never `from "."`: the test resolver needs the alias
import { plural } from "@/lib/format";

type Who = { who: string };
type Name = { name: string };
type Collection = { collection: string };
type Title = { title: string };

/**
 * Library (Saved, My files, the contribution panel and how a contribution's history reads).
 * Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  /** Who did something: the member, or someone whose name isn't known. */
  who: { you: "Bạn", someone: "Ai đó" },
  /** Stands in for the collection's name while it isn't chosen. */
  theCollection: "kho tài liệu",
  untitled: "Tài liệu chưa đặt tên",
  optional: "(không bắt buộc)",
  open: "Mở",

  /** A contribution's events as sentences, the actor first (history, alerts, lists). */
  event: {
    submitted: ({ who }: Who) => `${who} đã gửi`,
    resubmitted: ({ who }: Who) => `${who} đã gửi lại`,
    changes: ({ who }: Who) => `${who} đã yêu cầu chỉnh sửa`,
    rejected: ({ who }: Who) => `${who} đã từ chối`,
    approved: ({ who }: Who) => `${who} đã duyệt`,
    withdrawn: ({ who }: Who) => `${who} đã rút lại`,
  },
  /** What happens next (or happened last) at the end of the history. */
  tail: {
    analyzing: "Trợ lý đang đọc tệp",
    analyzingDesc: "Trợ lý đề xuất khái niệm và kho tài liệu cho người duyệt.",
    review: "Đang chờ người duyệt",
    reviewDesc: ({ collection }: Collection) => `Người duyệt của ${collection} sẽ kiểm tra trước khi công bố.`,
    changesMine: "Đang chờ bạn sửa đổi",
    changes: "Đang chờ bản sửa đổi",
    queued: "Đang chờ xử lý",
    queuedDesc: "Người duyệt quyết định khi nào xử lý. Trước đó, tìm kiếm và trợ lý chưa dùng được tài liệu này.",
    publishing: "Đang xử lý",
    publishingDesc: "Tệp sẽ tra cứu được sau vài phút.",
    published: "Đã công bố",
    publishedDesc: ({ collection }: Collection) => `Tra cứu được trong ${collection}.`,
    storedDesc: "Mọi người có thể tải xuống. Loại tệp này không tra cứu được.",
    merged: "Đã công bố thành phiên bản mới",
    mergedDesc: ({ name }: Name) => `Tệp đã thay thế phiên bản trước của “${name}”.`,
    failed: "Không xử lý được",
    failedDesc: "Đã thông báo cho người duyệt.",
  },
  timeline: { empty: "Chưa có lịch sử." },

  /** The contribution panel. */
  drawer: {
    close: "Đóng",
    title: "Tài liệu đã gửi",
    missing: "Không có tài liệu đã gửi",
    missingTitle: "Tài liệu đã gửi này không khả dụng",
    missingDesc: "Có thể nó đã bị rút lại.",
    contributedBy: ({ name }: Name) => `Do ${name} gửi`,
    /** Followed by the earlier document's link. */
    newVersionOf: "Phiên bản mới của",
    publishedDocument: "tài liệu đã công bố",
    withdraw: "Rút lại",
    resubmit: "Gửi lại",
    wontPublish: "Tệp sẽ không được công bố.",
    approved: "Đã duyệt",
    approvedDesc: "Cảm ơn bạn đã chia sẻ.",
    waiting: "Người duyệt đang xem",
    waitingDesc: "Bạn chỉ nhận thông báo khi người duyệt cần bạn bổ sung.",
  },
  revise: {
    title: "Sửa và gửi lại",
    noteMissing: "Mô tả những gì bạn đã thay đổi.",
    replacementFile: "Tệp thay thế",
    removeFile: "Gỡ tệp",
    chooseFile: "Chọn tệp",
    keepFile: "Giữ tệp hiện tại nếu bạn chỉ cần giải thích thêm.",
    whatChanged: "Bạn đã thay đổi gì?",
    placeholder: "VD: Đã bỏ đáp án đầy đủ và giữ cách làm của tôi",
    required: "Bắt buộc",
  },
  /** Contribution actions (toasts). */
  actions: {
    withdrawn: ({ title }: Title) => `Đã rút lại “${title}”`,
    noMyFiles: "Bạn chưa có thư mục Tệp của tôi để tải tệp mới lên.",
    resubmitted: "Đã gửi duyệt lại",
  },
  /** My files. */
  files: {
    upload: "Tải lên",
    drop: "Thả vào để thêm vào Tệp của tôi",
    search: "Tìm kiếm tệp của tôi",
    onlyYou: "Chỉ bạn có thể xem",
    noMatches: "tệp",
    uploading: (percent: number) => `Đang tải lên ${percent}%`,
    preparing: "Đang chuẩn bị…",
    failed: "Không chuẩn bị được",
    prepareFailed: "Không thể chuẩn bị tệp này",
    retry: "Thử lại",
    openOnly: "Chỉ mở xem",
    openOnlyTip: "Trợ lý không đọc được loại tệp này. Bạn vẫn có thể mở tệp.",
    changes: "Cần chỉnh sửa",
    revise: "Sửa đổi",
    sentForReview: "Đã gửi duyệt",
    /** ⋯: let the assistant read a file it hasn't read yet. */
    useInAnswers: "Dùng để hỏi đáp",
    contribute: "Gửi tài liệu này…",
    refusedOne: ({ name }: Name) => `Không thêm được ${name}. Chỉ thêm được tài liệu tối đa 100 MB.`,
    refused: (n: number) => `Không thêm được ${plural(n, "file")}. Chỉ thêm được tài liệu tối đa 100 MB.`,
    uploadFailedOne: ({ name }: Name) => `Không tải lên được ${name}`,
    uploadFailed: (n: number) => `Không tải lên được ${plural(n, "file")}`,
  },
  /** The kinds of files a gallery holds. */
  kinds: { label: "Loại tệp", all: "Tất cả", docs: "Tài liệu", slides: "Trang chiếu", sheets: "Bảng tính" },
  /** Saved. */
  saved: {
    sorts: { saved: "Mới lưu", updated: "Mới cập nhật", title: "Tiêu đề A–Z" },
    search: "Tìm kiếm mục đã lưu",
    noMatches: "tài nguyên đã lưu",
  },
  /** Contribute a file from My files. */
  share: {
    title: "Gửi tài liệu này?",
    description: "Người duyệt xem trước, sau đó mọi người tìm được. Khi được công bố, tệp sẽ rời khỏi Tệp của tôi.",
    sent: "Đã gửi. Cảm ơn bạn đã chia sẻ.",
    cancel: "Hủy",
    send: "Gửi",
  },
  sort: {
    current: ({ value }: { value: string }) => `Sắp xếp: ${value}`,
    by: "Sắp xếp theo",
  },
};

export const libraryText = defineMessages(vi, {
  who: { you: "You", someone: "Someone" },
  theCollection: "the collection",
  untitled: "Untitled document",
  optional: "(optional)",
  open: "Open",

  event: {
    submitted: ({ who }) => `${who} submitted it`,
    resubmitted: ({ who }) => `${who} resubmitted it`,
    changes: ({ who }) => `${who} asked for changes`,
    rejected: ({ who }) => `${who} declined it`,
    approved: ({ who }) => `${who} approved it`,
    withdrawn: ({ who }) => `${who} withdrew it`,
  },
  tail: {
    analyzing: "The assistant is reading it",
    analyzingDesc: "It suggests concepts and a collection for the reviewer.",
    review: "Waiting for a reviewer",
    reviewDesc: ({ collection }) => `The reviewers of ${collection} check it before it’s published.`,
    changesMine: "Waiting for your revision",
    changes: "Waiting for a revision",
    queued: "Waiting to be processed",
    queuedDesc: "A reviewer chooses when it’s processed. Until then search and the assistant can’t use it.",
    publishing: "Processing",
    publishingDesc: "It will be searchable in a few minutes.",
    published: "Published",
    publishedDesc: ({ collection }) => `Searchable in ${collection}.`,
    storedDesc: "People can download it. This file type can’t be searched.",
    merged: "Published as a new version",
    mergedDesc: ({ name }) => `It replaced the earlier version of “${name}”.`,
    failed: "Processing failed",
    failedDesc: "The reviewers have been told.",
  },
  timeline: { empty: "No history yet." },

  drawer: {
    close: "Close",
    title: "Contribution",
    missing: "Contribution not available",
    missingTitle: "This contribution isn’t available",
    missingDesc: "It may have been withdrawn.",
    contributedBy: ({ name }) => `Contributed by ${name}`,
    newVersionOf: "New version of",
    publishedDocument: "a published document",
    withdraw: "Withdraw",
    resubmit: "Resubmit",
    wontPublish: "It won’t be published.",
    approved: "Approved",
    approvedDesc: "Thank you for contributing.",
    waiting: "With the reviewers",
    waitingDesc: "You hear back only if they need something from you.",
  },
  revise: {
    title: "Revise and resubmit",
    noteMissing: "Say what you changed.",
    replacementFile: "Replacement file",
    removeFile: "Remove file",
    chooseFile: "Choose a file",
    keepFile: "Keep the current file if you only need to explain something.",
    whatChanged: "What did you change?",
    placeholder: "e.g. Removed the full answers and kept my approach",
    required: "Required",
  },
  actions: {
    withdrawn: ({ title }) => `Withdrew “${title}”`,
    noMyFiles: "You don’t have a My files folder to upload the new file to.",
    resubmitted: "Resubmitted for review",
  },
  files: {
    upload: "Upload",
    drop: "Drop to add to My files",
    search: "Search my files",
    onlyYou: "Only you can see these",
    noMatches: "files",
    uploading: (percent) => `Uploading ${percent}%`,
    preparing: "Preparing…",
    failed: "Couldn’t prepare",
    prepareFailed: "This file can’t be prepared",
    retry: "Try again",
    openOnly: "Open only",
    openOnlyTip: "The assistant can’t read this kind of file. You can still open it.",
    changes: "Changes requested",
    revise: "Revise",
    sentForReview: "Sent for review",
    useInAnswers: "Use in answers",
    contribute: "Contribute…",
    refusedOne: ({ name }) => `Couldn’t add ${name}. Only documents up to 100 MB can be added.`,
    refused: (n) => `Couldn’t add ${plural(n, "file")}. Only documents up to 100 MB can be added.`,
    uploadFailedOne: ({ name }) => `Couldn’t upload ${name}`,
    uploadFailed: (n) => `Couldn’t upload ${plural(n, "file")}`,
  },
  kinds: { label: "File types", all: "All", docs: "Documents", slides: "Slides", sheets: "Spreadsheets" },
  saved: {
    sorts: { saved: "Recently saved", updated: "Recently updated", title: "Title A–Z" },
    search: "Search saved",
    noMatches: "saved resources",
  },
  share: {
    title: "Contribute this file?",
    description: "A reviewer checks it, then everyone can find it. It leaves My files once it’s published.",
    sent: "Sent. Thank you for contributing.",
    cancel: "Cancel",
    send: "Send",
  },
  sort: {
    current: ({ value }) => `Sort: ${value}`,
    by: "Sort by",
  },
});
