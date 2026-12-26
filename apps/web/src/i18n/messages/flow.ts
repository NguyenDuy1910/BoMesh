import { defineMessages } from "@/i18n/messages";
import { fmtNum } from "@/lib/format";

/**
 * The rail of steps (`modules/flow`): what a step of a run says, from its kind, subject and count (the server sends no
 * label), and the cards of the documents it read or found. Shared by the Ask tab and Work.
 */
const vi = {
  /** A step's words, by kind: READ/SEARCH/WRITE name their subject when the server gives one. */
  step: {
    reading: (subject: string) => `Đang đọc ${subject}`,
    readingPlain: "Đang đọc tài liệu",
    searching: (subject: string) => `Đang tìm trong thư viện về ${subject}`,
    searchingPlain: "Đang tìm trong thư viện",
    outlining: "Đang lập dàn ý",
    writing: (subject: string) => `Đang viết ${subject}`,
    writingQuestions: ({ done, total }: { done: number; total: number }) => `Đang soạn câu hỏi ${fmtNum(done)}/${fmtNum(total)}`,
    writingPlain: "Đang viết",
    checking: ({ done, total }: { done: number; total: number }) => `Đang kiểm tra từng đáp án ${fmtNum(done)}/${fmtNum(total)}`,
    checkingPlain: "Đang kiểm tra từng đáp án",
    saving: "Đang lưu",
  },
  /** The cards of the documents a step read or found. */
  docs: {
    untitled: "Tài liệu chưa đặt tên",
    found: "Tài liệu tìm thấy",
    /** A found document's source numbers once the answer cites it. */
    sourceNumbers: (ns: readonly number[]) => `Nguồn ${ns.join(", ")}`,
    showMore: "Xem thêm",
    showLess: "Thu gọn",
    showOthers: "Xem các tài liệu khác đã tìm thấy",
    hideOthers: "Ẩn các tài liệu khác",
    showFound: "Xem tài liệu đã tìm thấy",
    hideFound: "Ẩn tài liệu đã tìm thấy",
  },
};

export const flowText = defineMessages(vi, {
  step: {
    reading: (subject) => `Reading ${subject}`,
    readingPlain: "Reading documents",
    searching: (subject) => `Looking in the library for ${subject}`,
    searchingPlain: "Looking in the library",
    outlining: "Making the outline",
    writing: (subject) => `Writing ${subject}`,
    writingQuestions: ({ done, total }) => `Writing questions ${fmtNum(done)}/${fmtNum(total)}`,
    writingPlain: "Writing",
    checking: ({ done, total }) => `Checking each answer ${fmtNum(done)}/${fmtNum(total)}`,
    checkingPlain: "Checking each answer",
    saving: "Saving",
  },
  docs: {
    untitled: "Untitled document",
    found: "Documents found",
    sourceNumbers: (ns) => `${ns.length === 1 ? "Source" : "Sources"} ${ns.join(", ")}`,
    showMore: "Show more",
    showLess: "Show less",
    showOthers: "Show the other documents found",
    hideOthers: "Hide the other documents",
    showFound: "Show the documents found",
    hideFound: "Hide the documents found",
  },
});

export type FlowMessages = (typeof flowText)["vi"];
