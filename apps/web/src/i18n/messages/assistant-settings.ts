import { defineMessages } from "@/i18n/messages";
import { fmtNum, plural } from "@/lib/format";

/**
 * Assistant settings (Trợ lý): instructions, answer style, chat home (welcome and starters by role), capabilities, the
 * live preview and its sample answer. Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  /** Answer lengths (`WorkspaceAssistant.answerLength`). */
  styles: {
    CONCISE: { title: "Ngắn gọn", description: "Vài câu, phù hợp để tra nhanh." },
    BALANCED: { title: "Cân bằng", description: "Câu trả lời trước, sau đó là chi tiết chính." },
    DETAILED: { title: "Chi tiết", description: "Đầy đủ, kèm các bước và bối cảnh." },
  },

  errors: {
    shorten: (n: number) => `Rút ngắn ${fmtNum(n)} ký tự.`,
    welcomeEmpty: "Nhập lời chào.",
    welcomeTooLong: (max: number) => `Tối đa ${max} ký tự.`,
    starterTitle: "Thêm tiêu đề.",
    starterPrompt: "Thêm nội dung câu hỏi sẽ được gửi.",
  },

  page: {
    preview: "Xem trước",
    loadFailed: "Không tải được cài đặt trợ lý",
    published: "Đã công bố trợ lý",
    openChat: "Mở trò chuyện",
    discarded: "Đã hủy thay đổi",
    publish: "Công bố",
    /** Save bar; `fix` counts the fields to fix after a Publish attempt (0 when none). */
    unsaved: (fix: number) => `Thay đổi chưa lưu${fix ? ` · ${plural(fix, "field")} cần sửa` : ""}`,
  },

  /** A role's name when the role is gone. */
  memberRole: "Thành viên",

  /** The "Starters for" picker and the note under it; `role` is a role name. */
  audience: {
    startersFor: "Gợi ý mở đầu cho",
    allMembers: "Mọi thành viên",
    roles: "Vai trò",
    useAllMembers: "Dùng gợi ý của Mọi thành viên",
    shownToRest: (n: number) => `Hiển thị cho người có vai trò chưa có gợi ý riêng (${plural(n, "role")} đã có).`,
    shownToAll: "Hiển thị cho mọi người trong không gian làm việc.",
    shownToRole: ({ role }: { role: string }) => `Hiển thị cho người có vai trò ${role}.`,
    roleSeesAll: ({ role }: { role: string }) => `Người có vai trò ${role} thấy gợi ý của Mọi thành viên.`,
    createOwn: ({ role }: { role: string }) => `Tạo gợi ý riêng cho ${role}`,
  },

  starters: {
    starter: (n: number) => `Gợi ý mở đầu ${n}`,
    title: "Tiêu đề",
    titlePlaceholder: "Tìm chính sách",
    prompt: "Câu lệnh",
    promptPlaceholder: "Quy chế công tác nói gì về công tác phí?",
    moveUp: "Chuyển lên",
    moveDown: "Chuyển xuống",
    remove: "Gỡ gợi ý mở đầu",
    noneForRole: ({ role }: { role: string }) => `Chưa có gợi ý. ${role} chỉ thấy lời chào.`,
    noneForAll: "Chưa có gợi ý. Mọi thành viên chỉ thấy lời chào.",
    add: "Thêm gợi ý mở đầu",
  },

  form: {
    instructions: "Hướng dẫn",
    instructionsHint: "Phục vụ ai, ưu tiên gì, tránh gì.",
    answerStyle: "Kiểu trả lời",
    chatHome: "Trang chủ trò chuyện",
    chatHomeDescription: "Những gì mọi người thấy khi bắt đầu cuộc trò chuyện mới.",
    welcome: "Lời chào",
    welcomePlaceholder: "Tôi có thể giúp bạn tìm gì?",
  },

  capabilities: {
    title: "Khả năng",
    allOn: "Đã bật tất cả",
    oneOfTwo: "Đã bật 1/2",
    note: "Câu trả lời luôn lấy từ tài liệu của tổ chức.",
    cite: "Trích dẫn nguồn",
    citeDescription: "Mỗi nhận định đều liên kết đến đoạn trích gốc.",
    fileWork: "Phân tích và tạo tệp",
    fileWorkDescription: "Đọc bảng tính, tính toán và tạo tài liệu, bảng tính.",
  },

  preview: {
    asRole: ({ role }: { role: string }) => `Như ${role} thấy`,
    asEveryone: "Như mọi người thấy",
    description: "Những gì mọi người thấy với các thay đổi chưa công bố.",
    backToEditing: "Quay lại chỉnh sửa",
    live: "Xem trước trực tiếp",
    welcomeEmpty: "Lời chào",
    askAnything: "Hỏi bất cứ điều gì…",
    untitled: "Chưa đặt tên",
    sampleAnswer: ({ style }: { style: string }) => `Câu trả lời mẫu · ${style}`,
  },

  /** A sample answer for the style preview: content in the interface language, so the admin judges the style in it. */
  sample: {
    q: "Công tác phí được tính thế nào?",
    short: "Công tác trong nước được 500.000 đ/ngày, nước ngoài 110 USD/ngày cho tiền ăn.",
    lead: "Công tác phí chi trả tiền ăn và chi phí phát sinh khi đi công tác.",
    list: ["Trong nước: 500.000 đ/ngày", "Nước ngoài: 110 USD/ngày", "Ngày di chuyển được tính 75%"],
    sub: "Cách thanh toán",
    steps: ["Khai báo chuyến công tác trong vòng 30 ngày.", "Chỉ đính kèm hóa đơn lưu trú.", "Quản lý duyệt, Phòng Tài chính chi trả vào kỳ kế tiếp."],
    close: "Trường hợp ngoại lệ, hãy hỏi Phòng Tài chính trước khi đi.",
    docs: ["1 Quy chế công tác phí.pdf", "2 Hướng dẫn thanh toán.docx"],
  },
};

export const assistantSettingsText = defineMessages(vi, {
  styles: {
    CONCISE: { title: "Short", description: "A few sentences for quick lookups." },
    BALANCED: { title: "Balanced", description: "The answer first, then key details." },
    DETAILED: { title: "Detailed", description: "Thorough, with steps and context." },
  },

  errors: {
    shorten: (n) => (n === 1 ? "Shorten by 1 character." : `Shorten by ${fmtNum(n)} characters.`),
    welcomeEmpty: "Enter a welcome message.",
    welcomeTooLong: (max) => `Keep it to ${max} characters.`,
    starterTitle: "Add a title.",
    starterPrompt: "Add the prompt it sends.",
  },

  page: {
    preview: "Preview",
    loadFailed: "Couldn’t load assistant settings",
    published: "Assistant published",
    openChat: "Open chat",
    discarded: "Changes discarded",
    publish: "Publish",
    unsaved: (fix) => `Unsaved changes${fix ? ` · ${plural(fix, "field")} to fix` : ""}`,
  },

  memberRole: "Member",

  audience: {
    startersFor: "Starters for",
    allMembers: "All members",
    roles: "Roles",
    useAllMembers: "Use the All members starters",
    shownToRest: (n) => `Shown to anyone whose role doesn’t have its own (${plural(n, "role")} ${n === 1 ? "does" : "do"}).`,
    shownToAll: "Shown to everyone in the workspace.",
    shownToRole: ({ role }) => `Shown to people with the ${role} role.`,
    roleSeesAll: ({ role }) => `People with the ${role} role see the All members starters.`,
    createOwn: ({ role }) => `Give ${role} their own starters`,
  },

  starters: {
    starter: (n) => `Starter ${n}`,
    title: "Title",
    titlePlaceholder: "Find a policy",
    prompt: "Prompt",
    promptPlaceholder: "What does our travel policy say about per diem?",
    moveUp: "Move up",
    moveDown: "Move down",
    remove: "Remove starter",
    noneForRole: ({ role }) => `No starters yet. People with the ${role} role see only the welcome message.`,
    noneForAll: "No starters yet. All members see only the welcome message.",
    add: "Add starter",
  },

  form: {
    instructions: "Instructions",
    instructionsHint: "Who it serves, what to prioritize, what to avoid.",
    answerStyle: "Answer style",
    chatHome: "Chat home",
    chatHomeDescription: "What people see when they start a new chat.",
    welcome: "Welcome message",
    welcomePlaceholder: "What can I help you find?",
  },

  capabilities: {
    title: "Capabilities",
    allOn: "All on",
    oneOfTwo: "1 of 2 on",
    note: "Answers always come from your organization’s documents.",
    cite: "Cite sources",
    citeDescription: "Every claim links to the passage it came from.",
    fileWork: "Analyze and create files",
    fileWorkDescription: "Read spreadsheets, calculate and create documents and spreadsheets.",
  },

  preview: {
    asRole: ({ role }) => `As ${role} sees it`,
    asEveryone: "As everyone sees it",
    description: "What people see with your unpublished changes.",
    backToEditing: "Back to editing",
    live: "Live preview",
    welcomeEmpty: "Welcome message",
    askAnything: "Ask anything…",
    untitled: "Untitled",
    sampleAnswer: ({ style }) => `Sample answer · ${style}`,
  },

  sample: {
    q: "What’s our per diem?",
    short: "Domestic trips get $75 a day and international trips $110 a day for meals.",
    lead: "Per diem covers meals and incidentals on business trips.",
    list: ["Domestic: $75 a day", "International: $110 a day", "Travel days are paid at 75%"],
    sub: "How to claim",
    steps: ["Log the trip within 30 days.", "Attach receipts only for lodging.", "Your manager approves; Finance pays in the next cycle."],
    close: "For exceptions, ask Finance before you travel.",
    docs: ["1 Travel & Expense Policy.pdf", "2 Expense How-to.docx"],
  },
});
