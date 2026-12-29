import { defineMessages } from "@/i18n/messages";

/** What a product tour step's body may mention. */
interface TourContext {
  workspace: string;
  /** A touch device: no keyboard shortcuts to mention. */
  touch: boolean;
}

/**
 * The app shell (`components/shell`): account menu, Preferences, Appearance, command palette, product tour, keyboard
 * shortcuts, workspace switcher, session and whole-page states. Vietnamese is the source; English says the same for
 * English readers.
 */
const vi = {
  appearance: "Giao diện",
  comingSoon: "Sắp ra mắt",
  /** A sidebar rail row's tooltip. */
  comingSoonTip: ({ label }: { label: string }) => `${label} · Sắp ra mắt`,
  browseKnowledge: "Tra cứu tài liệu",
  signOut: "Đăng xuất",

  account: {
    platformAdmin: "Quản trị viên nền tảng",
    platformOperator: "Người vận hành nền tảng",
    trigger: "Tài khoản và tùy chọn",
    menu: "Tài khoản",
    help: "Trợ giúp",
    shortcuts: "Phím tắt",
    samples: "Xem mẫu",
    tour: "Hướng dẫn sản phẩm",
    leaveItem: ({ name }: { name: string }) => `Rời ${name}`,
    leave: {
      title: ({ name }: { name: string }) => `Rời ${name}?`,
      confirm: "Rời khỏi",
      loseAccess: "Bạn sẽ mất quyền truy cập tài liệu và các cuộc trò chuyện của mình ở đó, kể cả những gì chỉ được chia sẻ riêng với bạn.",
      rejoinPublic: "Bạn có thể tham gia lại bất cứ lúc nào khi không gian làm việc còn công khai.",
      rejoinPrivate: "Để quay lại, quản trị viên phải thêm hoặc mời bạn lần nữa.",
      lastAdmin: "Bạn là quản trị viên cuối cùng của không gian làm việc. Hãy đặt người khác làm quản trị viên trước khi rời đi.",
      left: ({ name }: { name: string }) => `Bạn đã rời ${name}`,
    },
  },

  /** The Appearance drawer (preview `DR.appearance`). */
  appearanceDrawer: {
    description: "Thay đổi toàn bộ ứng dụng ngay lập tức. Được lưu cho bạn trên thiết bị này.",
    themeCard: ({ name }: { name: string }) => `Giao diện ${name}`,
    recommended: "Đề xuất",
    mode: "Chế độ",
    light: "Sáng",
    dark: "Tối",
    system: "Theo hệ thống",
    theme: "Chủ đề giao diện",
    moreThemes: "Chủ đề khác",
    themeCount: (n: number) => `${n} chủ đề`,
    customize: "Tùy chỉnh",
    /** The Customize disclosure's summary when a custom accent hue is in use. */
    custom: "Tùy chỉnh",
    accent: "Màu nhấn",
    customHue: "Sắc độ tùy chỉnh",
    hue: "Sắc độ",
    accentHint: "Nút, liên kết, vùng chọn, viền tiêu điểm và đánh dấu.",
    tint: "Sắc nền",
    tintHint: "Mức màu nhấn phủ lên nền, thẻ, đường viền và văn bản.",
    radius: "Bo góc",
    font: "Phông chữ",
    wasReset: ({ name }: { name: string }) => `Đã đặt lại giao diện về ${name}`,
    resetTo: ({ name }: { name: string }) => `Đặt lại về ${name}`,
  },

  /** Preferences (preview `M.prefs`). */
  preferences: {
    title: "Tùy chọn",
    description: "Thay đổi được áp dụng ngay và lưu cho bạn.",
    /** The appearance row: mode, accent and font names arrive translated. */
    look: ({ mode, accent, font }: { mode: string; accent: string; font: string }) => `Chế độ ${mode} · màu nhấn ${accent} · ${font}`,
    change: "Thay đổi",
    displayName: "Tên hiển thị",
    enterName: "Nhập tên hiển thị.",
    nameUpdated: "Đã cập nhật tên hiển thị",
    pressEnter: "Nhấn Enter để lưu.",
    email: "Email",
    emailManaged: "Do nhà cung cấp dịch vụ đăng nhập quản lý.",
    steps: {
      title: "Hiện cách tìm ra câu trả lời",
      description: "Hiện các bước tìm kiếm và phân tích phía trên mỗi câu trả lời.",
      shown: "Đã hiện các bước trả lời",
      hidden: "Đã ẩn các bước trả lời",
    },
    notifications: {
      title: "Thông báo qua email",
      on: "Đã bật thông báo email",
      off: "Đã tắt thông báo email",
      sourceFailures: { title: "Một nguồn dữ liệu ngừng đồng bộ", description: "Để tài liệu không lỗi thời mà không ai hay." },
      accessRequests: { title: "Có người yêu cầu quyền truy cập", description: "Cho các kho tài liệu bạn sở hữu." },
      citedDocumentChanges: {
        title: "Tài liệu tôi dùng thay đổi",
        description: "Khi một nguồn được trích dẫn trong cuộc trò chuyện của bạn được cập nhật.",
      },
      weeklySummary: {
        title: "Tóm tắt hằng tuần",
        admin: "Câu hỏi, khoảng trống tài liệu và tình trạng đồng bộ.",
        member: "Tài liệu mới được chia sẻ với bạn.",
      },
    },
  },

  /** The ⌘K command palette (preview `paletteResults`). */
  palette: {
    placeholder: "Tìm, hỏi hoặc đi đến…",
    platformPlaceholder: "Tìm không gian làm việc, người dùng, trang…",
    results: "Kết quả",
    noResults: "Không có kết quả",
    tryAnother: "Hãy thử từ khác.",
    cancel: "Hủy",
    toMove: "để chuyển",
    toOpen: "để mở",
    toClose: "để đóng",
    group: {
      goTo: "Đi đến",
      recentConversations: "Cuộc trò chuyện gần đây",
      actions: "Thao tác",
      bestMatch: "Phù hợp nhất",
      searchOrAsk: "Tìm kiếm hoặc hỏi",
      conversations: "Cuộc trò chuyện",
      more: "Thêm",
    },
    contribute: "Gửi tài liệu",
    newCollection: "Tạo kho tài liệu",
    addSource: "Thêm nguồn dữ liệu",
    addPeople: "Thêm người",
    lightMode: "Chuyển sang chế độ sáng",
    darkMode: "Chuyển sang chế độ tối",
    searchDocuments: ({ query }: { query: string }) => `Tìm tài liệu cho “${query}”`,
    askAi: ({ query }: { query: string }) => `Hỏi AI “${query}”`,
    withSources: "Trả lời kèm nguồn",
    requestAccess: "Yêu cầu quyền truy cập",
    allResults: ({ query }: { query: string }) => `Xem tất cả kết quả cho “${query}”`,
  },

  /** The product tour on New chat (preview `features/chat.js` TOUR). */
  tour: {
    steps: {
      ask: {
        title: "Hỏi bất cứ điều gì",
        body: ({ workspace }: TourContext) =>
          `Câu trả lời chỉ lấy từ các tài liệu bạn được xem trong ${workspace}, luôn kèm nguồn. Bạn có thể đính kèm tệp hoặc chọn phạm vi tìm; các gợi ý là câu hỏi mà người cùng vai trò với bạn hay hỏi.`,
      },
      start: {
        title: "Thử với tài liệu mẫu",
        body: (_: TourContext) => "Kết quả đã làm xong từ tài liệu mẫu: trả lời một câu hỏi, đọc câu trả lời có nguồn, mở một báo cáo.",
      },
      knowledge: {
        title: "Tài liệu",
        body: (_: TourContext) =>
          "Mọi tài liệu của không gian làm việc, theo lĩnh vực, nghiệp vụ, loại tài liệu và đối tượng. Chọn một chủ đề để xem tài liệu của nó.",
      },
      chat: {
        title: "Trò chuyện mới",
        body: (_: TourContext) =>
          "Quay lại đây bất cứ lúc nào để bắt đầu cuộc trò chuyện mới. Các cuộc trò chuyện của bạn nằm trong mục Gần đây, phía dưới thanh bên.",
      },
      search: {
        title: "Tìm mọi thứ",
        body: ({ touch }: TourContext) =>
          touch ? "Tìm cuộc trò chuyện, tài liệu và trang." : "Tìm kiếm cuộc trò chuyện, tài liệu và trang, hoặc nhấn ⌘K.",
      },
    },
    step: ({ n, total }: { n: number; total: number }) => `Bước ${n}/${total}`,
    skip: "Bỏ qua hướng dẫn",
    back: "Quay lại",
    next: "Tiếp",
    allSet: "Mọi thứ đã sẵn sàng. Hãy đặt câu hỏi đầu tiên hoặc mở một tài liệu.",
  },

  /** Keyboard shortcuts (preview `M.shortcuts`). */
  shortcuts: {
    title: "Phím tắt",
    searchOrAsk: "Tìm kiếm hoặc hỏi",
    newChat: "Trò chuyện mới",
    toggleSidebar: "Thu gọn hoặc mở rộng thanh bên",
    send: "Gửi tin nhắn",
    newLine: "Xuống dòng",
    close: "Đóng hộp thoại hoặc bảng",
  },

  /** The workspace switcher (preview `MENUS.ws`). */
  workspaceMenu: {
    switched: ({ name }: { name: string }) => `Đã chuyển sang ${name}`,
    trigger: ({ name }: { name: string }) => `Chuyển không gian làm việc: ${name}`,
    publicWorkspaces: "Không gian làm việc công khai",
    back: "Quay lại không gian làm việc",
    all: "Tất cả không gian làm việc",
  },

  /** Optional workspace modules: what each does (their names are the sidebar's). */
  modules: {
    spaces: "Tổ chức mọi người, tài liệu và công việc theo nhóm, dự án, văn phòng hoặc khóa học.",
    work: "Quy trình AI tạo bản tổng hợp, bản nháp, tài liệu ôn tập và bài kiểm tra.",
    requests: "Mọi người gửi yêu cầu đến nhóm dịch vụ và văn phòng; nhân viên xử lý theo hàng đợi.",
  },
  moduleOff: {
    title: ({ name, workspace }: { name: string; workspace: string }) => `${name} chưa được bật trong ${workspace}`,
    /** `what`: the module's description; then who can turn it on. */
    description: ({ what, admin }: { what: string; admin: boolean }) =>
      `${what} ${admin ? "Bạn có thể bật trong Cài đặt → Thiết lập không gian làm việc." : "Hãy hỏi quản trị viên không gian làm việc nếu nhóm bạn cần."}`,
    openSetup: "Mở thiết lập không gian làm việc",
  },
  comingSoonPage: {
    title: ({ name }: { name: string }) => `${name} sắp ra mắt`,
    description: ({ what }: { what: string }) => `${what} Tính năng này sẽ có trong bản cập nhật tới.`,
  },
  noAccess: {
    title: "Bạn không có quyền truy cập trang này",
    description: "Hãy hỏi quản trị viên không gian làm việc nếu bạn cần. Mọi thứ bạn có thể dùng đều ở thanh bên.",
  },
  notFound: {
    title: "Trang này không tồn tại",
    description: "Liên kết có thể đã cũ hoặc bị nhập sai.",
  },
  sessionExpired: {
    title: "Phiên đăng nhập đã hết hạn",
    description: "Đăng nhập lại để làm tiếp từ chỗ bạn dừng. Trang này vẫn được giữ nguyên.",
  },
  workspaceFailed: {
    title: "Không mở được không gian làm việc này",
    chooseAnother: "Chọn không gian làm việc khác",
  },
};

export const shellText = defineMessages(vi, {
  appearance: "Appearance",
  comingSoon: "Coming soon",
  comingSoonTip: ({ label }) => `${label} · Coming soon`,
  browseKnowledge: "Browse knowledge",
  signOut: "Sign out",

  account: {
    platformAdmin: "Platform admin",
    platformOperator: "Platform operator",
    trigger: "Account and preferences",
    menu: "Account",
    help: "Help",
    shortcuts: "Keyboard shortcuts",
    samples: "See samples",
    tour: "Product tour",
    leaveItem: ({ name }) => `Leave ${name}`,
    leave: {
      title: ({ name }) => `Leave ${name}?`,
      confirm: "Leave",
      loseAccess: "You lose access to its documents and your conversations there, including anything shared only with you.",
      rejoinPublic: "You can join again any time while the workspace is public.",
      rejoinPrivate: "To come back, an admin has to add or invite you again.",
      lastAdmin: "You’re the last workspace admin. Make someone else an admin before you leave.",
      left: ({ name }) => `You left ${name}`,
    },
  },

  appearanceDrawer: {
    description: "Changes the whole app right away. Saved for you on this device.",
    themeCard: ({ name }) => `${name} theme`,
    recommended: "Recommended",
    mode: "Mode",
    light: "Light",
    dark: "Dark",
    system: "Match system",
    theme: "Theme",
    moreThemes: "More themes",
    themeCount: (n) => (n === 1 ? "1 theme" : `${n} themes`),
    customize: "Customize",
    custom: "Custom",
    accent: "Accent color",
    customHue: "Custom hue",
    hue: "Hue",
    accentHint: "Buttons, links, selection, focus rings and highlights.",
    tint: "Background tint",
    tintHint: "How much the accent colors the canvas, cards, borders and text.",
    radius: "Corner radius",
    font: "Font",
    wasReset: ({ name }) => `Appearance reset to ${name}`,
    resetTo: ({ name }) => `Reset to ${name}`,
  },

  preferences: {
    title: "Preferences",
    description: "Changes apply right away and are saved for you.",
    look: ({ mode, accent, font }) => `${mode} mode · ${accent} accent · ${font}`,
    change: "Change",
    displayName: "Display name",
    enterName: "Enter a display name.",
    nameUpdated: "Display name updated",
    pressEnter: "Press Enter to save.",
    email: "Email",
    emailManaged: "Managed by your sign-in provider.",
    steps: {
      title: "Show how answers were found",
      description: "Show the search and analysis steps above each answer.",
      shown: "Answer steps shown",
      hidden: "Answer steps hidden",
    },
    notifications: {
      title: "Email notifications",
      on: "Email notification turned on",
      off: "Email notification turned off",
      sourceFailures: { title: "A source stops syncing", description: "So documents don’t go stale unnoticed." },
      accessRequests: { title: "Someone requests access", description: "For collections you own." },
      citedDocumentChanges: {
        title: "Documents I rely on change",
        description: "When a source cited in your conversations is updated.",
      },
      weeklySummary: {
        title: "Weekly summary",
        admin: "Questions, knowledge gaps and sync health.",
        member: "New documents shared with you.",
      },
    },
  },

  palette: {
    placeholder: "Search, ask or go to…",
    platformPlaceholder: "Search workspaces, users, pages…",
    results: "Results",
    noResults: "No results",
    tryAnother: "Try another word.",
    cancel: "Cancel",
    toMove: "to move",
    toOpen: "to open",
    toClose: "to close",
    group: {
      goTo: "Go to",
      recentConversations: "Recent conversations",
      actions: "Actions",
      bestMatch: "Best match",
      searchOrAsk: "Search or ask",
      conversations: "Conversations",
      more: "More",
    },
    contribute: "Contribute",
    newCollection: "New collection",
    addSource: "Add source",
    addPeople: "Add people",
    lightMode: "Switch to light mode",
    darkMode: "Switch to dark mode",
    searchDocuments: ({ query }) => `Search documents for “${query}”`,
    askAi: ({ query }) => `Ask AI “${query}”`,
    withSources: "Answer with sources",
    requestAccess: "Request access",
    allResults: ({ query }) => `See all results for “${query}”`,
  },

  tour: {
    steps: {
      ask: {
        title: "Ask anything",
        body: ({ workspace }) =>
          `Answers come only from documents you can read in ${workspace}, always with their sources. You can attach files or choose what to search; the suggestions are questions people in your role often ask.`,
      },
      start: {
        title: "Try a sample",
        body: () => "Finished results from a sample document: answer a question, read an answer with its source, open a report.",
      },
      knowledge: {
        title: "Knowledge",
        body: () =>
          "Every document in the workspace, by domain, line of work, document type and audience. Choose a topic to see its documents.",
      },
      chat: {
        title: "New chat",
        body: () =>
          "Come back here any time to start a new conversation. Your conversations are under Recent, lower in the sidebar.",
      },
      search: {
        title: "Search anything",
        body: ({ touch }) =>
          touch ? "Search conversations, documents and pages." : "Search conversations, documents and pages, or press ⌘K.",
      },
    },
    step: ({ n, total }) => `Step ${n} of ${total}`,
    skip: "Skip tour",
    back: "Back",
    next: "Next",
    allSet: "You’re all set. Ask your first question or open a document.",
  },

  shortcuts: {
    title: "Keyboard shortcuts",
    searchOrAsk: "Search or ask",
    newChat: "New chat",
    toggleSidebar: "Collapse or expand the sidebar",
    send: "Send message",
    newLine: "New line",
    close: "Close dialog or panel",
  },

  workspaceMenu: {
    switched: ({ name }) => `Switched to ${name}`,
    trigger: ({ name }) => `Switch workspace: ${name}`,
    publicWorkspaces: "Public workspaces",
    back: "Back to workspace",
    all: "All workspaces",
  },

  modules: {
    spaces: "Organize people, documents and work by team, project, office or course.",
    work: "AI workflows that produce summaries, drafts, study guides and quizzes.",
    requests: "People send requests to service teams and offices; staff work through them as a queue.",
  },
  moduleOff: {
    title: ({ name, workspace }) => `${name} isn’t turned on in ${workspace}`,
    description: ({ what, admin }) =>
      `${what} ${admin ? "You can turn it on in Settings → Workspace setup." : "Ask a workspace admin if your team needs it."}`,
    openSetup: "Open workspace setup",
  },
  comingSoonPage: {
    title: ({ name }) => `${name} is coming soon`,
    description: ({ what }) => `${what} It’s coming in the next update.`,
  },
  noAccess: {
    title: "You don’t have access to this page",
    description: "Ask a workspace admin if you need it. Everything you can use is in the sidebar.",
  },
  notFound: {
    title: "This page doesn’t exist",
    description: "The link may be old or mistyped.",
  },
  sessionExpired: {
    title: "Your session expired",
    description: "Sign in again to pick up where you left off. This page stays as it is.",
  },
  workspaceFailed: {
    title: "Couldn’t open this workspace",
    chooseAnother: "Choose another workspace",
  },
});
