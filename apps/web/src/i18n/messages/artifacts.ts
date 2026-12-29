import { defineMessages, type Widen } from "@/i18n/messages";
import { fmtNum } from "@/lib/format";

/**
 * Files the assistant writes (artifacts): cards in answers, the file panel (preview, changes, history, edit in place),
 * versions, downloads, rename and save to knowledge, plus attachments of the composer and the knowledge picker.
 * Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  file: {
    /** A file with no name yet, or a format nobody names. */
    file: "Tệp",
    untitled: "Tệp chưa đặt tên",
    loading: "Đang tải…",
    close: "Đóng",
    cancel: "Hủy",
    save: "Lưu",
  },

  /** Format names on cards and in the download menu ("CSV", "PDF", "Markdown" are names and stay as they are). */
  format: {
    excel: "Bảng tính Excel",
    word: "Tài liệu Word",
    text: "Văn bản",
    csvSheet: "Bảng tính dạng CSV",
  },

  versions: {
    /** Button and menu names of the version picker. */
    version: "Phiên bản",
    versions: "Phiên bản",
    numbered: (n: number) => `Phiên bản ${n}`,
    /** Right after "v3" on the version picker button. */
    latestSuffix: " · Mới nhất",
    item: ({ n, latest }: { n: number; latest: boolean }) => (latest ? `Phiên bản ${n} · Mới nhất` : `Phiên bản ${n}`),
    latest: "Mới nhất",
    current: "Hiện tại",
    compare: "So sánh với bản trước",
    all: "Tất cả phiên bản",
    /** Titles of versions without a summary; "Do bạn chỉnh sửa" is also the summary of a hand edit. */
    first: "Phiên bản đầu tiên",
    editedByYou: "Do bạn chỉnh sửa",
    byAssistant: "Do trợ lý tạo",
    /** Summary of a cell edit ("A3"). */
    editedCell: (ref: string) => `Đã chỉnh sửa ${ref}`,
  },

  /** Change marks (legend of the Changes tab and tags on changed blocks). */
  changes: {
    added: "Đã thêm",
    changed: "Đã thay đổi",
    removed: "Đã gỡ",
  },

  panel: {
    discard: {
      title: "Bỏ các thay đổi?",
      description: "Thay đổi của bạn chưa được lưu thành phiên bản.",
      confirm: "Bỏ thay đổi",
    },
    savedAsVersion: (n: number) => `Đã lưu thành phiên bản ${n}`,
    undoFailed: "Không hoàn tác được",
    saveFailed: "Không lưu được",
    restore: {
      title: (n: number) => `Khôi phục phiên bản ${n}?`,
      description: ({ next, n }: { next: number; n: number }) =>
        `Thao tác này tạo phiên bản ${next}, bản sao của phiên bản ${n}. Mọi phiên bản đều được giữ trong Lịch sử.`,
      confirm: "Khôi phục",
      done: (n: number) => `Đã khôi phục thành phiên bản ${n}`,
      failed: "Không khôi phục được",
    },
    generating: {
      title: "Trợ lý đang viết tệp này",
      description: "Tệp sẽ hiện ở đây ngay khi phiên bản đầu tiên sẵn sàng.",
    },
    empty: {
      title: "Tệp này chưa có nội dung",
      failed: "Trợ lý chưa viết xong tệp này.",
      nothing: "Chưa có gì được lưu.",
    },
    firstVersion: {
      title: "Đây là phiên bản đầu tiên",
      sheet: "Sửa một ô hoặc yêu cầu chỉnh sửa để tạo phiên bản mới.",
      doc: "Chỉnh sửa hoặc yêu cầu thay đổi để tạo phiên bản mới.",
    },
    /** Header line after the file name and size: who made the version and when ("2 giờ trước"). */
    byline: ({ you, when }: { you: boolean; when: string }) => (you ? `do bạn chỉnh sửa ${when}` : `do trợ lý tạo ${when}`),
    narrower: "Hẹp hơn",
    wider: "Rộng hơn",
    views: "Chế độ xem tệp",
    tabs: {
      preview: "Xem trước",
      changes: "Thay đổi",
      history: "Lịch sử",
    },
    edit: "Chỉnh sửa",
    viewingOld: ({ n, total }: { n: number; total: number }) => `Bạn đang xem phiên bản ${n} của ${total}`,
    viewLatest: "Xem bản mới nhất",
    unsaved: "Thay đổi chưa lưu",
    noChanges: "Chưa có thay đổi",
    saveAsVersion: (n: number) => `Lưu thành phiên bản ${n}`,
    revising: (n: number) => `Đang tạo phiên bản ${n}… bạn có thể tiếp tục xem lại.`,
    versionLoadFailed: "Không tải được phiên bản này",
    withheld: {
      title: "Bạn không xem được một phần của tệp này",
      description: "Nội dung trích dẫn nguồn bạn hiện không mở được nên đã bị ẩn.",
    },
    noPreview: {
      title: "Tệp này chưa có bản xem trước",
      description: "Tải xuống để mở trên máy tính.",
    },
    cantCompare: {
      title: "Không thể so sánh các phiên bản này tại đây",
      description: "Tải xuống cả hai phiên bản để so sánh.",
    },
    compareLoadFailed: "Không tải được nội dung để so sánh",
  },

  /** In-place editor of a Markdown version. */
  editor: {
    formatting: "Định dạng",
    bold: "In đậm",
    italic: "In nghiêng",
    heading: "Tiêu đề",
    bulletedList: "Danh sách dấu đầu dòng",
    undo: "Hoàn tác",
    savingMakes: (n: number) => `Lưu sẽ tạo phiên bản ${n}`,
    editTitle: (title: string) => `Sửa ${title}`,
  },

  /** The CSV formula bar. */
  sheet: {
    selectCell: "Chọn một ô để xem hoặc sửa giá trị",
    valueOf: (ref: string) => `Giá trị của ${ref}`,
  },

  download: {
    download: "Tải xuống",
    failed: "Không tải xuống được",
    versionFailed: "Không tải xuống được phiên bản này.",
    done: ({ file, n }: { file: string; n: number }) => `Đã tải xuống ${file} (phiên bản ${n})`,
  },

  /** The panel's ⋯ menu. */
  more: {
    more: "Thêm",
    saveToKnowledge: "Lưu vào kho tài liệu…",
    rename: "Đổi tên",
    showInConversation: "Hiện trong cuộc trò chuyện",
  },

  history: {
    view: "Xem",
    restore: "Khôi phục",
    restoreNote: "Khôi phục sẽ tạo phiên bản mới. Không có gì bị ghi đè.",
    builtFrom: "Tạo từ",
    hiddenSources: (n: number) => `${fmtNum(n)} tài liệu bạn không mở được`,
  },

  rename: {
    title: "Đổi tên tệp",
    name: "Tên",
    enterName: "Nhập tên.",
    renamed: "Đã đổi tên tệp",
  },

  publish: {
    title: "Lưu vào kho tài liệu",
    description: "Biến tệp này thành tài liệu mọi người có thể tìm, đọc và đặt câu hỏi.",
    collection: "Kho tài liệu",
    documentName: "Tên tài liệu",
    enterDocumentName: "Nhập tên tài liệu.",
    withAccess: ({ place }: { place: string }) => `Những người có quyền truy cập ${place} có thể tìm và trích dẫn.`,
    thisCollection: "kho tài liệu này",
    /** The place a toast names when the collection has no name. */
    knowledge: "kho tài liệu",
    savedTo: ({ place }: { place: string }) => `Đã lưu vào ${place}`,
    open: "Mở",
  },

  /** File cards inside an answer. */
  card: {
    writing: "Đang viết…",
    writeFailed: "Không viết được",
    meta: ({ n, format, size }: { n: number; format: string; size: string | null }) =>
      `Phiên bản ${n} · ${format}${size ? ` · ${size}` : ""}`,
    open: ({ title, n }: { title: string; n: number }) => `Mở ${title}, phiên bản ${n}`,
    cards: "Tệp từ câu trả lời này",
    /** Work an answer started or changed (create_quiz, create_report, revise_artifact): it opens its Work page. */
    quiz: "Bài luyện tập",
    quizWriting: "Đang viết câu hỏi",
    quizFailed: "Chưa tạo được",
    openQuiz: (title: string) => `Mở ${title}`,
    report: "Báo cáo",
    reportWriting: "Đang viết",
    /** A change asked for in the conversation is being applied. */
    updating: "Đang cập nhật",
    /** After such a change; `when` is "vừa xong", "5 phút trước", … */
    updated: (when: string) => `Đã cập nhật ${when}`,
  },

  /** Paperclip menu, drop zone and composer attachments. */
  attach: {
    attach: "Đính kèm tệp",
    addToMessage: "Thêm vào tin nhắn này",
    upload: "Tải lên từ máy tính…",
    toMyFiles: "Vào Tệp của tôi",
    fromKnowledge: "Thêm từ kho tài liệu…",
    readInPlace: "Đọc tại chỗ",
    chooseFiles: "Chọn tệp để đính kèm",
    pickerTitle: "Thêm từ kho tài liệu",
    pickerDescription: "Trợ lý đọc các tài liệu này ngay tại chỗ. Không có gì bị sao chép; quy tắc truy cập vẫn được áp dụng.",
    messageFull: (n: number) => `Tin nhắn này đã có ${n} tệp.`,
    drop: "Thả tệp để đính kèm",
    dropHint: "PDF, Office, văn bản và CSV · tối đa 100 MB",
    tooMany: (n: number) => `Bạn có thể thêm tối đa ${n} tệp vào một tin nhắn.`,
    blocked: "Không thể đính kèm tệp video và ứng dụng",
    tooLarge: "Lớn hơn 100 MB",
    myFilesNotReady: "Tệp của tôi chưa sẵn sàng",
    addedMany: (n: number) => `Đã thêm ${n} tệp vào Tệp của tôi`,
    addedOne: (name: string) => `Đã thêm ${name} vào Tệp của tôi`,
  },

  /** An attached file's chip. */
  chip: {
    /** A sample document, attached by a quick start. */
    sample: "Mẫu",
    remove: "Gỡ",
    removeName: (name: string) => `Gỡ ${name}`,
    open: (name: string) => `Mở ${name}`,
    uploading: (pct: number) => `Đang tải lên ${fmtNum(pct)}%`,
    cantAttach: "Không đính kèm được",
    noAccess: "Không có quyền truy cập",
    reading: "Đang đọc…",
  },

  /** Add from knowledge (documents referenced in place). */
  picker: {
    pickOne: "Chọn ít nhất một tài liệu.",
    selectedRoom: ({ n, left }: { n: number; left: number }) => `Đã chọn ${n} · bạn có thể thêm ${left} tài liệu nữa`,
    selectedFull: (n: number) => `Đã chọn ${n} · đã đạt giới hạn`,
    room: (n: number) => `Bạn có thể thêm ${n} tài liệu nữa`,
    addCount: (n: number) => `Thêm ${fmtNum(n)} tài liệu`,
    addDocuments: "Thêm tài liệu",
    searchPlaceholder: "Tìm kiếm tài liệu bạn có quyền truy cập",
    searchLabel: "Tìm kiếm tài liệu",
    noMatch: {
      title: "Không có tài liệu phù hợp",
      description: "Hãy thử từ khác, hoặc xóa tìm kiếm để tra cứu theo kho tài liệu.",
      clear: "Xóa tìm kiếm",
    },
    noPublished: {
      title: "Chưa có tài liệu đã công bố để thêm",
      description: "Tài liệu được công bố vào một kho tài liệu sẽ hiển thị ở đây.",
    },
    nothingLeft: {
      title: "Không còn gì để thêm",
      description: "Mọi tài liệu bạn có quyền truy cập đều đã có ở đây.",
    },
    documents: "Tài liệu",
    showMore: (n: number) => `Hiển thị thêm ${n}`,
  },

  /** Toast after the assistant wrote a new version. */
  revised: {
    onVersion: ({ title, n }: { title: string; n: number }) => `${title} đang ở phiên bản ${n}`,
    reviewChanges: "Xem lại thay đổi",
  },
};

/** The artifacts catalog in one language (what `useMessages(artifactsText)` returns). */
export type ArtifactsText = Widen<typeof vi>;

export const artifactsText = defineMessages(vi, {
  file: {
    file: "File",
    untitled: "Untitled file",
    loading: "Loading…",
    close: "Close",
    cancel: "Cancel",
    save: "Save",
  },

  format: {
    excel: "Excel spreadsheet",
    word: "Word document",
    text: "Text",
    csvSheet: "Spreadsheet as CSV",
  },

  versions: {
    version: "Version",
    versions: "Versions",
    numbered: (n) => `Version ${n}`,
    latestSuffix: " · Latest",
    item: ({ n, latest }) => (latest ? `Version ${n} · Latest` : `Version ${n}`),
    latest: "Latest",
    current: "Current",
    compare: "Compare with previous",
    all: "All versions",
    first: "First version",
    editedByYou: "Edited by you",
    byAssistant: "By the assistant",
    editedCell: (ref) => `Edited ${ref}`,
  },

  changes: {
    added: "Added",
    changed: "Changed",
    removed: "Removed",
  },

  panel: {
    discard: {
      title: "Discard your changes?",
      description: "Your changes haven’t been saved as a version.",
      confirm: "Discard changes",
    },
    savedAsVersion: (n) => `Saved as version ${n}`,
    undoFailed: "Couldn’t undo",
    saveFailed: "Couldn’t save",
    restore: {
      title: (n) => `Restore version ${n}?`,
      description: ({ next, n }) => `This makes version ${next}, a copy of version ${n}. Every version stays in History.`,
      confirm: "Restore",
      done: (n) => `Restored as version ${n}`,
      failed: "Couldn’t restore",
    },
    generating: {
      title: "The assistant is writing this file",
      description: "It appears here as soon as the first version is ready.",
    },
    empty: {
      title: "This file has no content",
      failed: "The assistant couldn’t finish writing it.",
      nothing: "Nothing has been saved yet.",
    },
    firstVersion: {
      title: "This is the first version",
      sheet: "Edit a cell or ask for changes to make a new version.",
      doc: "Edit it or ask for changes to make a new version.",
    },
    byline: ({ you, when }) => (you ? `edited by you ${when}` : `by the assistant ${when}`),
    narrower: "Narrower",
    wider: "Wider",
    views: "File views",
    tabs: {
      preview: "Preview",
      changes: "Changes",
      history: "History",
    },
    edit: "Edit",
    viewingOld: ({ n, total }) => `You’re viewing version ${n} of ${total}`,
    viewLatest: "View latest",
    unsaved: "Unsaved changes",
    noChanges: "No changes yet",
    saveAsVersion: (n) => `Save as version ${n}`,
    revising: (n) => `Working on version ${n}… you can keep reviewing.`,
    versionLoadFailed: "Couldn’t load this version",
    withheld: {
      title: "Part of this file isn’t available to you",
      description: "It cites sources you can’t open now, so that content is hidden.",
    },
    noPreview: {
      title: "There’s no preview for this file yet",
      description: "Download it to open it on your computer.",
    },
    cantCompare: {
      title: "These versions can’t be compared here",
      description: "Download both versions to compare them.",
    },
    compareLoadFailed: "Couldn’t load the content to compare",
  },

  editor: {
    formatting: "Formatting",
    bold: "Bold",
    italic: "Italic",
    heading: "Heading",
    bulletedList: "Bulleted list",
    undo: "Undo",
    savingMakes: (n) => `Saving makes version ${n}`,
    editTitle: (title) => `Edit ${title}`,
  },

  sheet: {
    selectCell: "Select a cell to see or edit its value",
    valueOf: (ref) => `Value of ${ref}`,
  },

  download: {
    download: "Download",
    failed: "Couldn’t download",
    versionFailed: "Couldn’t download this version.",
    done: ({ file, n }) => `Downloaded ${file} (version ${n})`,
  },

  more: {
    more: "More",
    saveToKnowledge: "Save to knowledge…",
    rename: "Rename",
    showInConversation: "Show in conversation",
  },

  history: {
    view: "View",
    restore: "Restore",
    restoreNote: "Restoring makes a new version. Nothing is overwritten.",
    builtFrom: "Built from",
    hiddenSources: (n) => (n === 1 ? "1 document you can’t open" : `${fmtNum(n)} documents you can’t open`),
  },

  rename: {
    title: "Rename file",
    name: "Name",
    enterName: "Enter a name.",
    renamed: "File renamed",
  },

  publish: {
    title: "Save to knowledge",
    description: "Turn this file into a document people can find, read and ask about.",
    collection: "Collection",
    documentName: "Document name",
    enterDocumentName: "Enter a document name.",
    withAccess: ({ place }) => `People with access to ${place} can find and cite it.`,
    thisCollection: "this collection",
    knowledge: "knowledge",
    savedTo: ({ place }) => `Saved to ${place}`,
    open: "Open",
  },

  card: {
    writing: "Writing…",
    writeFailed: "Couldn’t be written",
    meta: ({ n, format, size }) => `Version ${n} · ${format}${size ? ` · ${size}` : ""}`,
    open: ({ title, n }) => `Open ${title}, version ${n}`,
    cards: "Files from this answer",
    quiz: "Practice quiz",
    quizWriting: "Writing questions",
    quizFailed: "Not created",
    openQuiz: (title) => `Open ${title}`,
    report: "Report",
    reportWriting: "Being written",
    updating: "Updating",
    updated: (when) => `Updated ${when}`,
  },

  attach: {
    attach: "Attach files",
    addToMessage: "Add to this message",
    upload: "Upload from computer…",
    toMyFiles: "To My files",
    fromKnowledge: "Add from knowledge…",
    readInPlace: "Read in place",
    chooseFiles: "Choose files to attach",
    pickerTitle: "Add from knowledge",
    pickerDescription: "The assistant reads these where they are. Nothing is copied; access rules still apply.",
    messageFull: (n) => (n === 1 ? "This message already has 1 file." : `This message already has ${n} files.`),
    drop: "Drop files to attach",
    dropHint: "PDF, Office, text and CSV · up to 100 MB",
    tooMany: (n) => (n === 1 ? "You can add 1 file to one message." : `You can add up to ${n} files to one message.`),
    blocked: "Video and app files can’t be attached",
    tooLarge: "Larger than 100 MB",
    myFilesNotReady: "My files isn’t ready yet",
    addedMany: (n) => `Added ${n} files to My files`,
    addedOne: (name) => `Added ${name} to My files`,
  },

  chip: {
    sample: "Sample",
    remove: "Remove",
    removeName: (name) => `Remove ${name}`,
    open: (name) => `Open ${name}`,
    uploading: (pct) => `Uploading ${fmtNum(pct)}%`,
    cantAttach: "Can’t attach",
    noAccess: "No access",
    reading: "Reading…",
  },

  picker: {
    pickOne: "Select at least one document.",
    selectedRoom: ({ n, left }) => `${n} selected · you can add ${left} more`,
    selectedFull: (n) => `${n} selected · that’s the limit`,
    room: (n) => `You can add ${n} more`,
    addCount: (n) => (n === 1 ? "Add 1 document" : `Add ${fmtNum(n)} documents`),
    addDocuments: "Add documents",
    searchPlaceholder: "Search documents you can access",
    searchLabel: "Search documents",
    noMatch: {
      title: "No documents match",
      description: "Try another word, or clear the search to browse by collection.",
      clear: "Clear search",
    },
    noPublished: {
      title: "No published documents to add",
      description: "Documents published to a collection show up here.",
    },
    nothingLeft: {
      title: "Nothing left to add",
      description: "Every document you can access is already here.",
    },
    documents: "Documents",
    showMore: (n) => `Show ${n} more`,
  },

  revised: {
    onVersion: ({ title, n }) => `${title} is on version ${n}`,
    reviewChanges: "Review changes",
  },
});
