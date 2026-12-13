import { defineMessages } from "@/i18n/messages";
import { fmtNum, plural } from "@/lib/format";

/**
 * Platform console (shared pieces, vocabularies of `modules/platform/model.ts`, Workspaces, Users, Connectors, Usage).
 * Indexing, Audit log and System health are in `platform-ops.ts`. Vietnamese is the source; English says the same for
 * English readers.
 */
const vi = {
  /** Words every console page shares (`components/shared.tsx`, column and field labels). */
  shared: {
    /** Every platform page is a proposal on top of the API; each header carries one Preview chip (SCREEN_INVENTORY). */
    previewTip: "Bảng điều khiển nền tảng là bản đề xuất thiết kế; một số số liệu trong bản xem trước chưa có trong API.",
    /** Rows that belong to no workspace. */
    platform: "Nền tảng",
    close: "Đóng",
    moreActions: "Thao tác khác",
    copyFailed: "Không sao chép được. Hãy chọn văn bản và tự sao chép.",
    removedWorkspace: "Không gian làm việc đã gỡ",
    unknownPerson: "Người không xác định",
    status: "Trạng thái",
    workspace: "Không gian làm việc",
    workspaces: "Không gian làm việc",
    members: "Thành viên",
    questions: "Câu hỏi",
    template: "Mẫu",
    when: "Thời điểm",
    timeRange: "Khoảng thời gian",
    exportCsv: "Xuất CSV",
  },

  /** Errors the console's API layer raises itself (`api.ts`). */
  api: {
    operationTimeout: "Việc này lâu hơn dự kiến. Hãy kiểm tra lại sau một phút.",
    exportWithoutFile: "Đã xuất xong nhưng không có tệp. Hãy thử lại.",
  },

  /** Time windows and retention periods, keyed by days. */
  periods: {
    "1": "24 giờ",
    "7": "7 ngày",
    "30": "30 ngày",
    "90": "90 ngày",
    "180": "180 ngày",
    "365": "1 năm",
  },

  /** Preview `WS_STATUS`, plus "Archived". */
  workspaceStatus: {
    active: "Đang hoạt động",
    new: "Đang thiết lập",
    suspended: "Đã tạm ngưng",
    archived: "Đã lưu trữ",
  },

  /** Preview `TEMPLATES`, keyed by `Workspace.template`. */
  templates: {
    ENTERPRISE: { label: "Doanh nghiệp", description: "Tài liệu doanh nghiệp với nguồn dữ liệu và quyền truy cập được quản lý." },
    CAMPUS: {
      label: "Trường học",
      description: "Khóa học, nhóm nghiên cứu và văn phòng: học tập, nghiên cứu và dịch vụ sinh viên trong một không gian làm việc.",
    },
  },

  /** Preview `newErrors()`. */
  newWorkspaceErrors: {
    nameMissing: "Nhập tên cho không gian làm việc.",
    nameShort: "Dùng ít nhất 2 ký tự.",
    codeMissing: "Nhập địa chỉ web.",
    codeInvalid: "Dùng 3–40 chữ thường, số hoặc dấu gạch ngang.",
    /** `name` = the workspace already using the address. */
    codeTaken: (name: string) => `Đã được ${name} sử dụng. Hãy thử tên khác.`,
    emailMissing: "Nhập email của quản trị viên đầu tiên.",
    emailInvalid: "Nhập địa chỉ email đầy đủ, ví dụ sam@litware.com.",
  },

  roles: {
    ADMIN: "Quản trị viên nền tảng",
    OPERATOR: "Người vận hành nền tảng",
    NONE: "Tiêu chuẩn",
  },

  /** How a connector signs in (`Connector.authenticationType`). */
  authMethod: {
    OAUTH: "Đăng nhập bằng OAuth",
    API_TOKEN: "URL trang và token API",
    NONE: "Không có",
  },

  /** Backend `errorClass` vocabulary (provider-neutral, never raw messages). */
  errorClasses: {
    unsupported_format: { label: "Không hỗ trợ hoặc không đọc được", hint: "Không phân tích được tệp. Tệp được lưu nhưng không tra cứu được." },
    content_unavailable: { label: "Tệp không khả dụng", hint: "Không đọc được tệp. Không gian làm việc phải thay tệp này." },
    provider_refused: { label: "Nhà cung cấp AI đã từ chối", hint: "Nhà cung cấp mô hình đã từ chối nội dung này. Thử lại hiếm khi có tác dụng." },
    interrupted: { label: "Bị gián đoạn", hint: "Quá trình xử lý dừng trước khi xong. Thường sẽ ổn khi thử lại." },
    internal: { label: "Lỗi xử lý", hint: "Đã có lỗi khi xử lý. Thử lại thường sẽ khắc phục được." },
  },

  /** Processing phase of an indexing task (`IngestionTask.phase`). */
  phases: {
    QUEUED: "Đang chờ",
    FETCHING: "Tải về",
    PARSING: "Phân tích",
    OCR: "OCR",
    CLASSIFYING: "Phân loại",
    CHUNKING: "Phân đoạn",
    EMBEDDING: "Cho phép tra cứu",
    INDEXING: "Lập chỉ mục",
  },

  /** Preview `JOB`; `held` = queued or running while the workspace's ingestion is paused. */
  jobStatus: {
    queued: "Đang chờ",
    running: "Đang chạy",
    held: "Đang chờ",
    done: "Xong",
    failed: "Lỗi",
    cancelled: "Đã hủy",
  },

  /** Preview `TYPES`: the file-type groups of the indexing policy. */
  fileTypes: {
    pdf: "PDF",
    word: "Word (DOC, DOCX)",
    slides: "PowerPoint (PPT, PPTX)",
    sheets: "Excel và CSV",
    text: "Văn bản và Markdown",
    html: "Trang web (HTML)",
    images: "Hình ảnh (PNG, JPG)",
    zip: "Tệp nén ZIP",
  },

  policyErrors: {
    types: "Cho phép ít nhất một loại tệp.",
    maxMb: (max: number) => `Nhập số nguyên từ 1 đến ${fmtNum(max)}.`,
  },

  /** Audit event areas (`AuditEvent.category`). */
  auditCategories: {
    KNOWLEDGE: "Tài liệu",
    FILES: "Tệp",
    SOURCES: "Nguồn",
    PEOPLE: "Người dùng & phân quyền",
    SETTINGS: "Cài đặt",
    SPACES: "Cộng đồng",
    REQUESTS: "Yêu cầu",
    SIGN_IN: "Đăng nhập",
  },

  /** Platform-console wording that differs from the workspace Activity sentences, keyed by API method. */
  auditActions: {
    CreateUser: "Đã tạo tài khoản",
    ResetPassword: "Đã đặt lại mật khẩu",
    PauseWorkspaceIngestion: "Đã tạm dừng lập chỉ mục",
    ResumeWorkspaceIngestion: "Đã tiếp tục lập chỉ mục",
    UpdateIngestionPolicy: "Đã cập nhật chính sách lập chỉ mục",
  },
  unknownAction: "Hành động không xác định",

  /** Backend `errorCategory` (`bomesh/health.py`) in plain words. */
  errorCategories: {
    timeout: "Hết thời gian chờ",
    connection_failed: "Không kết nối được",
    invalid_response: "Phản hồi không hợp lệ",
    no_project_access: "Không có quyền truy cập dự án",
    incomplete_configuration: "Cấu hình chưa đầy đủ",
    not_configured: "Chưa cấu hình",
    authentication_failed: "Xác thực thất bại",
    resource_not_found: "Không tìm thấy tài nguyên",
    rate_limited: "Bị giới hạn tần suất",
    upstream_error: "Lỗi từ dịch vụ bên ngoài",
  },
  unknownCause: "Không rõ nguyên nhân",
  serviceError: "Lỗi dịch vụ",

  /** Preview `fmtDur` for incident durations. */
  incidentDuration: {
    minutes: (m: number) => `${m} phút`,
    hoursMinutes: (h: number, m: number) => `${h} giờ ${m} phút`,
  },

  /** Workspaces page (`WorkspacesPage.tsx`). */
  workspaces: {
    /** Header summary parts after the workspace count, joined with " · ". */
    summarySuspended: (n: number) => `${fmtNum(n)} đã tạm ngưng`,
    summarySettingUp: (n: number) => `${fmtNum(n)} đang thiết lập`,
    summaryArchived: (n: number) => `${fmtNum(n)} đã lưu trữ`,
    summaryAllActive: "tất cả đang hoạt động",
    ready: (name: string) => `${name} đã sẵn sàng`,
    open: "Mở",
    create: "Tạo không gian làm việc",
    emptyTitle: "Chưa có không gian làm việc",
    emptyDescription: "Tạo một không gian làm việc cho mỗi khách hàng hoặc nhóm. Quản trị viên đầu tiên sẽ thiết lập phần còn lại.",
    search: "Tìm kiếm không gian làm việc",
    questions30: "Câu hỏi, 30 ngày",
    /** `<NoMatches what>`: the noun as shown. */
    noMatches: "không gian làm việc",
  },

  /** Create workspace dialog (`CreateWorkspaceDialog.tsx`). */
  createWorkspace: {
    title: "Tạo không gian làm việc",
    description: "Không gian làm việc riêng cho một khách hàng hoặc một nhóm. Quản trị viên đầu tiên sẽ thiết lập phần còn lại.",
    emailHint: "Người này trở thành quản trị viên đầu tiên và mời những người còn lại.",
    hasAccount: (name: string) => `${name} đã có tài khoản.`,
    willInvite: "Chúng tôi sẽ gửi email mời người này tạo tài khoản.",
    createdWithAdmin: ({ workspace, admin }: { workspace: string; admin: string }) =>
      `Đã tạo ${workspace}. ${admin} là quản trị viên đầu tiên.`,
    createdWithInvite: ({ workspace, email }: { workspace: string; email: string }) =>
      `Đã tạo ${workspace}. Đã gửi lời mời đến ${email}.`,
    codeTaken: "Đã được không gian làm việc khác dùng. Hãy thử địa chỉ khác.",
    name: "Tên",
    namePlaceholderCampus: "VD: Đại học Hà Nội",
    namePlaceholderEnterprise: "VD: Litware Labs",
    webAddress: "Địa chỉ web",
    codeEdited: "Mọi người đăng nhập tại địa chỉ này. Sau này không thể thay đổi.",
    codeSuggested: "Tự điền từ tên. Bạn có thể đổi trước khi tạo không gian làm việc.",
    firstAdmin: "Quản trị viên đầu tiên",
    footnote: "Sẵn sàng sau vài giây. Quản trị viên có thể đổi mẫu sau.",
    cancel: "Hủy",
    create: "Tạo không gian làm việc",
  },

  /** Workspace drawer and its actions (`WorkspaceDrawer.tsx`). */
  workspaceDrawer: {
    notMember: (name: string) => `Bạn không phải thành viên của ${name}`,
    switched: (name: string) => `Đã chuyển sang ${name}`,
    urlCopied: "Đã sao chép URL không gian làm việc",
    suspended: (name: string) => `Đã tạm ngưng ${name}. Thành viên không đăng nhập được.`,
    reactivated: (name: string) => `Đã kích hoạt lại ${name}`,
    restored: (name: string) => `Đã khôi phục ${name}`,
    loading: "Đang tải không gian làm việc",
    notFound: "Không tìm thấy không gian làm việc",
    gone: "Không gian làm việc này không còn tồn tại",
    restore: "Khôi phục không gian làm việc",
    reactivate: "Kích hoạt lại",
    open: "Mở không gian làm việc",
    copyUrl: "Sao chép URL",
    suspend: "Tạm ngưng không gian làm việc",
    /** `when` = relative time inside a sentence. */
    archivedNote: (when: string) => `Đã lưu trữ ${when}. Thành viên không mở được cho đến khi được khôi phục.`,
    created: "Ngày tạo",
    questions30: "Câu hỏi, 30 ngày qua",
    noQuestionsArchived: "Không có câu hỏi khi đang lưu trữ.",
    noQuestionsSuspended: "Không có câu hỏi khi đang tạm ngưng.",
    lastWeek: (n: number) => `${fmtNum(n)} trong 7 ngày qua.`,
    admins: "Quản trị viên",
    adminsHidden: "Chỉ thành viên của không gian làm việc này mới xem được quản trị viên.",
    adminsFailed: "Không tải được danh sách quản trị viên.",
    noAdmins: "Chưa có quản trị viên. Lời mời quản trị viên đầu tiên đang chờ.",
  },

  /** Users page and user drawer (`UsersPage.tsx`). */
  users: {
    statusActive: "Đang hoạt động",
    statusSuspended: "Đã tạm ngưng",
    never: "Chưa bao giờ",
    makeAdminTitle: (name: string) => `Đặt ${name} làm quản trị viên nền tảng?`,
    makeAdminDescription: "Người này sẽ quản lý mọi không gian làm việc, người dùng và trình kết nối trên bản triển khai này.",
    makeAdminConfirm: "Đặt làm quản trị viên nền tảng",
    nowAdmin: (name: string) => `${name} giờ là quản trị viên nền tảng`,
    nowOperator: (name: string) => `${name} giờ là người vận hành nền tảng`,
    noLongerAdmin: (name: string) => `${name} không còn là quản trị viên nền tảng`,
    noLongerOperator: (name: string) => `${name} không còn là người vận hành nền tảng`,
    suspended: (name: string) => `Đã tạm ngưng ${name}. Họ không đăng nhập được vào không gian làm việc nào.`,
    reactivated: (name: string) => `Đã kích hoạt lại ${name}`,
    loading: "Đang tải tài khoản",
    notFound: "Không tìm thấy tài khoản",
    gone: "Tài khoản này không còn tồn tại",
    /** Your own account's name. */
    you: (name: string) => `${name} (bạn)`,
    /** After your own name in the table. */
    youTag: "(bạn)",
    suspend: "Tạm ngưng tài khoản",
    reactivate: "Kích hoạt lại tài khoản",
    lastActive: "Hoạt động lần cuối",
    platformRole: "Vai trò nền tảng",
    workspacesFailed: "Không tải được các không gian làm việc.",
    /** A membership's meta in the drawer. */
    membershipSuspended: "Đã tạm ngưng",
    membershipAdmin: "Quản trị",
    membershipMember: "Thành viên",
    notInYours: "Không thuộc không gian làm việc nào mà bạn tham gia.",
    noWorkspacesTitle: "Không thuộc không gian làm việc nào",
    noWorkspacesDescription: "Quản trị viên nền tảng có thể quản lý không gian làm việc mà không cần tham gia.",
    hiddenNote: "Chỉ liệt kê các không gian làm việc bạn tham gia. Bảng điều khiển nền tảng không thấy thành viên của không gian làm việc khác.",
    ownRole: "Bạn không thể thay đổi vai trò nền tảng của chính mình.",
    adminDescription: "Có thể quản lý mọi không gian làm việc, người dùng và trình kết nối.",
    includedInAdmin: "Đã bao gồm trong quyền quản trị viên nền tảng.",
    operatorDescription: "Có thể xem mọi không gian làm việc, người dùng và tác vụ lập chỉ mục mà không thay đổi chúng.",
    emptyTitle: "Chưa có tài khoản",
    emptyDescription: "Mọi người sẽ hiển thị tại đây khi đăng ký hoặc được mời vào không gian làm việc.",
    search: "Tìm theo tên hoặc email",
    tableLabel: "Người dùng",
    person: "Người",
    /** `<NoMatches what>`: the noun as shown. */
    noMatches: "người",
  },

  /** Connectors page, connector drawer and requests dialog (`ConnectorsPage.tsx`). */
  connectors: {
    enabled: (name: string) => `${name} đã khả dụng cho các không gian làm việc`,
    disabled: (name: string) => `Đã tắt ${name}. Các không gian làm việc ngừng đồng bộ từ đó.`,
    clientIdMissing: "Nhập client ID.",
    signInSaved: (name: string) => `Đã lưu cài đặt đăng nhập của ${name}`,
    secretStored: "Được lưu mã hóa. Để trống để giữ giá trị hiện tại.",
    secretRequired: "Cần có trước khi các không gian làm việc kết nối được.",
    saveSignIn: "Lưu cài đặt đăng nhập",
    discard: "Bỏ",
    /** The built-in upload "connector". */
    upload: "Tải tệp lên",
    uploadDescription: "Tệp PDF, Office, văn bản và ZIP được tải lên trực tiếp.",
    available: "Khả dụng cho không gian làm việc",
    uploadAlwaysOn: "Có sẵn. Mọi không gian làm việc đều có thể tải tệp lên, nên không tắt được.",
    notFound: "Không tìm thấy trình kết nối",
    loading: "Đang tải trình kết nối",
    signInMethod: "Phương thức đăng nhập",
    usedBy: "Đang được dùng ở",
    availableOn: "Quản trị viên không gian làm việc có thể kết nối làm nguồn dữ liệu.",
    /** `n` = workspaces that used the connector. */
    availableOff: (n: number) =>
      `Không gian làm việc không kết nối được. ${plural(n, "workspace")} đã ngừng đồng bộ; tài liệu vẫn tra cứu được.`,
    signInClient: "Ứng dụng đăng nhập",
    demandTitle: (name: string) => `${name} yêu cầu`,
    demandDescription: (n: number) => `${plural(n, "workspace")} đã yêu cầu trình kết nối này. Bản triển khai này chưa có nó.`,
    askedForIt: "Đã yêu cầu trình kết nối này",
    noRequestsTitle: "Chưa có yêu cầu",
    noRequestsDescription: "Các không gian làm việc yêu cầu sẽ hiện ở đây.",
    demandFootnote: "Trình kết nối được thêm trong cấu hình triển khai.",
    done: "Xong",
    emptyTitle: "Chưa cài đặt trình kết nối",
    emptyDescription: "Trình kết nối sẽ hiển thị khi được thêm vào bản triển khai này.",
    availableDescription: "Quản trị viên không gian làm việc có thể kết nối chúng làm nguồn dữ liệu. Mở một mục để bật hoặc tắt.",
    alwaysOn: "Luôn bật",
    cantConnect: "Không gian làm việc không kết nối được",
    inUse: (n: number) => `${plural(n, "workspace")} đang sử dụng`,
    requested: "Đã yêu cầu",
    requestedDescription: "Chưa có trên bản triển khai này. Mở để xem ai đã yêu cầu.",
    requestedBy: (n: number) => `Do ${plural(n, "workspace")} yêu cầu`,
  },

  /** Usage page (`UsagePage.tsx`). */
  usage: {
    /** `days` = the window ("7", "30"). */
    saved: (days: string) => `Đã lưu mức sử dụng của ${days} ngày qua`,
    emptyTitle: "Chưa có mức sử dụng",
    emptyDescription: "Mức sử dụng sẽ hiển thị khi mọi người bắt đầu đặt câu hỏi.",
    /** Totals sentence: the noun after each (separately styled) number. */
    questionsNoun: (_n: number) => "câu hỏi",
    activeNoun: (_n: number) => "người hoạt động",
    processedNoun: (_n: number) => "tài liệu đã xử lý",
    tableLabel: "Mức sử dụng theo không gian làm việc",
    /** `share` = the percentage, already formatted. */
    shareOfQuestions: (share: string) => `${share}% tổng số câu hỏi`,
    shareLabel: "Tỷ lệ trên tổng số câu hỏi",
    activePeople: "Người dùng hoạt động",
    processed: "Tài liệu đã xử lý",
  },
};

export const platformText = defineMessages(vi, {
  shared: {
    previewTip: "The platform console is a design proposal; some numbers the preview shows aren’t in the API yet.",
    platform: "Platform",
    close: "Close",
    moreActions: "More actions",
    copyFailed: "Couldn’t copy. Select the text and copy it instead.",
    removedWorkspace: "Removed workspace",
    unknownPerson: "Unknown person",
    status: "Status",
    workspace: "Workspace",
    workspaces: "Workspaces",
    members: "Members",
    questions: "Questions",
    template: "Template",
    when: "When",
    timeRange: "Time range",
    exportCsv: "Export CSV",
  },

  api: {
    operationTimeout: "This is taking longer than expected. Check again in a minute.",
    exportWithoutFile: "The export finished without a file. Try again.",
  },

  periods: {
    "1": "24 hours",
    "7": "7 days",
    "30": "30 days",
    "90": "90 days",
    "180": "180 days",
    "365": "1 year",
  },

  workspaceStatus: {
    active: "Active",
    new: "Setting up",
    suspended: "Suspended",
    archived: "Archived",
  },

  templates: {
    ENTERPRISE: { label: "Enterprise", description: "Company knowledge with governed sources and access." },
    CAMPUS: {
      label: "Campus",
      description: "Courses, research groups and offices: learning, research and student services in one workspace.",
    },
  },

  newWorkspaceErrors: {
    nameMissing: "Enter a name for the workspace.",
    nameShort: "Use at least 2 characters.",
    codeMissing: "Enter a web address.",
    codeInvalid: "Use 3–40 lowercase letters, numbers or hyphens.",
    codeTaken: (name) => `Already used by ${name}. Try another.`,
    emailMissing: "Enter the email of the first admin.",
    emailInvalid: "Enter a full email address, like sam@litware.com.",
  },

  roles: {
    ADMIN: "Platform admin",
    OPERATOR: "Platform operator",
    NONE: "Standard",
  },

  authMethod: {
    OAUTH: "Sign in with OAuth",
    API_TOKEN: "Site URL and API token",
    NONE: "None",
  },

  errorClasses: {
    unsupported_format: { label: "Unsupported or unreadable", hint: "The file couldn’t be parsed. It’s stored but not searchable." },
    content_unavailable: { label: "File unavailable", hint: "The file couldn’t be read. The workspace has to replace it." },
    provider_refused: { label: "Refused by the AI provider", hint: "The model provider declined this content. A retry rarely helps." },
    interrupted: { label: "Interrupted", hint: "Processing stopped before it finished. Usually clears on retry." },
    internal: { label: "Processing error", hint: "Something failed while processing. Usually clears on retry." },
  },

  phases: {
    QUEUED: "Queued",
    FETCHING: "Fetch",
    PARSING: "Parse",
    OCR: "OCR",
    CLASSIFYING: "Classify",
    CHUNKING: "Chunk",
    EMBEDDING: "Make searchable",
    INDEXING: "Index",
  },

  jobStatus: {
    queued: "Queued",
    running: "Running",
    held: "On hold",
    done: "Done",
    failed: "Failed",
    cancelled: "Canceled",
  },

  fileTypes: {
    pdf: "PDF",
    word: "Word (DOC, DOCX)",
    slides: "PowerPoint (PPT, PPTX)",
    sheets: "Excel and CSV",
    text: "Text and Markdown",
    html: "Web pages (HTML)",
    images: "Images (PNG, JPG)",
    zip: "ZIP archives",
  },

  policyErrors: {
    types: "Allow at least one file type.",
    maxMb: (max) => `Enter a whole number from 1 to ${fmtNum(max)}.`,
  },

  auditCategories: {
    KNOWLEDGE: "Knowledge",
    FILES: "Files",
    SOURCES: "Sources",
    PEOPLE: "People",
    SETTINGS: "Settings",
    SPACES: "Spaces",
    REQUESTS: "Requests",
    SIGN_IN: "Sign-in",
  },

  auditActions: {
    CreateUser: "Created account",
    ResetPassword: "Reset password",
    PauseWorkspaceIngestion: "Paused indexing",
    ResumeWorkspaceIngestion: "Resumed indexing",
    UpdateIngestionPolicy: "Updated indexing policies",
  },
  unknownAction: "Unknown action",

  errorCategories: {
    timeout: "Timed out",
    connection_failed: "Couldn’t connect",
    invalid_response: "Invalid response",
    no_project_access: "No access to the project",
    incomplete_configuration: "Incomplete configuration",
    not_configured: "Not configured",
    authentication_failed: "Authentication failed",
    resource_not_found: "Resource not found",
    rate_limited: "Rate limited",
    upstream_error: "Error from an external service",
  },
  unknownCause: "Unknown cause",
  serviceError: "Service error",

  incidentDuration: {
    minutes: (m) => `${m} min`,
    hoursMinutes: (h, m) => `${h} h ${m} min`,
  },

  workspaces: {
    summarySuspended: (n) => `${fmtNum(n)} suspended`,
    summarySettingUp: (n) => `${fmtNum(n)} setting up`,
    summaryArchived: (n) => `${fmtNum(n)} archived`,
    summaryAllActive: "all active",
    ready: (name) => `${name} is ready`,
    open: "Open",
    create: "Create workspace",
    emptyTitle: "No workspaces yet",
    emptyDescription: "Create a workspace for each customer or team. Its first admin sets up the rest.",
    search: "Search workspaces",
    questions30: "Questions, 30 days",
    noMatches: "workspaces",
  },

  createWorkspace: {
    title: "Create workspace",
    description: "A private home for one customer or team. Its first admin sets up the rest.",
    emailHint: "They become its first admin and invite everyone else.",
    hasAccount: (name) => `${name} already has an account.`,
    willInvite: "We’ll email them an invite to create an account.",
    createdWithAdmin: ({ workspace, admin }) => `Created ${workspace}. ${admin} is its first admin.`,
    createdWithInvite: ({ workspace, email }) => `Created ${workspace}. Invite sent to ${email}.`,
    codeTaken: "Already used by another workspace. Try another address.",
    name: "Name",
    namePlaceholderCampus: "e.g. Hanoi University",
    namePlaceholderEnterprise: "e.g. Litware Labs",
    webAddress: "Web address",
    codeEdited: "People sign in at this address. It can’t be changed later.",
    codeSuggested: "Filled in from the name. You can change it until the workspace is created.",
    firstAdmin: "First admin",
    footnote: "Ready in a few seconds. The admin can change the template later.",
    cancel: "Cancel",
    create: "Create workspace",
  },

  workspaceDrawer: {
    notMember: (name) => `You’re not a member of ${name}`,
    switched: (name) => `Switched to ${name}`,
    urlCopied: "Workspace URL copied",
    suspended: (name) => `Suspended ${name}. Members can’t sign in.`,
    reactivated: (name) => `Reactivated ${name}`,
    restored: (name) => `Restored ${name}`,
    loading: "Loading workspace",
    notFound: "Workspace not found",
    gone: "This workspace no longer exists",
    restore: "Restore workspace",
    reactivate: "Reactivate",
    open: "Open workspace",
    copyUrl: "Copy URL",
    suspend: "Suspend workspace",
    archivedNote: (when) => `Archived ${when}. Members can’t open it until it’s restored.`,
    created: "Created",
    questions30: "Questions, last 30 days",
    noQuestionsArchived: "No questions while it’s archived.",
    noQuestionsSuspended: "No questions while it’s suspended.",
    lastWeek: (n) => `${fmtNum(n)} in the last 7 days.`,
    admins: "Admins",
    adminsHidden: "Only members of this workspace can see its admins.",
    adminsFailed: "Couldn’t load admins.",
    noAdmins: "No admins yet. The first admin’s invite is pending.",
  },

  users: {
    statusActive: "Active",
    statusSuspended: "Suspended",
    never: "Never",
    makeAdminTitle: (name) => `Make ${name} a platform admin?`,
    makeAdminDescription: "They’ll manage every workspace, user and connector on this deployment.",
    makeAdminConfirm: "Make platform admin",
    nowAdmin: (name) => `${name} is now a platform admin`,
    nowOperator: (name) => `${name} is now a platform operator`,
    noLongerAdmin: (name) => `${name} is no longer a platform admin`,
    noLongerOperator: (name) => `${name} is no longer a platform operator`,
    suspended: (name) => `Suspended ${name}. They can’t sign in to any workspace.`,
    reactivated: (name) => `Reactivated ${name}`,
    loading: "Loading account",
    notFound: "Account not found",
    gone: "This account no longer exists",
    you: (name) => `${name} (you)`,
    youTag: "(you)",
    suspend: "Suspend account",
    reactivate: "Reactivate account",
    lastActive: "Last active",
    platformRole: "Platform role",
    workspacesFailed: "Couldn’t load workspaces.",
    membershipSuspended: "Suspended",
    membershipAdmin: "Admin",
    membershipMember: "Member",
    notInYours: "Not in any workspace you belong to.",
    noWorkspacesTitle: "Not in any workspace",
    noWorkspacesDescription: "Platform admins can manage workspaces without joining them.",
    hiddenNote: "Only workspaces you belong to are listed. Members of other workspaces aren’t visible to the platform console.",
    ownRole: "You can’t change your own platform role.",
    adminDescription: "Can manage every workspace, user and connector.",
    includedInAdmin: "Included in platform admin.",
    operatorDescription: "Can see every workspace, user and indexing job without changing them.",
    emptyTitle: "No accounts yet",
    emptyDescription: "People appear here once they sign up or are invited to a workspace.",
    search: "Search by name or email",
    tableLabel: "Users",
    person: "Person",
    noMatches: "people",
  },

  connectors: {
    enabled: (name) => `${name} is available to workspaces`,
    disabled: (name) => `Turned off ${name}. Workspaces stop syncing from it.`,
    clientIdMissing: "Enter the client ID.",
    signInSaved: (name) => `Saved ${name} sign-in settings`,
    secretStored: "Stored encrypted. Leave empty to keep the current one.",
    secretRequired: "Required before workspaces can connect it.",
    saveSignIn: "Save sign-in settings",
    discard: "Discard",
    upload: "File upload",
    uploadDescription: "PDF, Office, text and ZIP files uploaded directly.",
    available: "Available to workspaces",
    uploadAlwaysOn: "Built in. Every workspace can upload files, so it can’t be turned off.",
    notFound: "Connector not found",
    loading: "Loading connector",
    signInMethod: "Sign-in method",
    usedBy: "Used by",
    availableOn: "Workspace admins can connect it as a source.",
    availableOff: (n) => `Workspaces can’t connect it. ${plural(n, "workspace")} stopped syncing; their documents stay searchable.`,
    signInClient: "Sign-in client",
    demandTitle: (name) => `${name} requests`,
    demandDescription: (n) => `${plural(n, "workspace")} asked for this connector. It isn’t on this deployment yet.`,
    askedForIt: "Asked for this connector",
    noRequestsTitle: "No requests yet",
    noRequestsDescription: "Workspaces that ask for it appear here.",
    demandFootnote: "Connectors are added in the deployment configuration.",
    done: "Done",
    emptyTitle: "No connectors installed",
    emptyDescription: "Connectors appear once they’re added to this deployment.",
    availableDescription: "Workspace admins can connect these as sources. Open one to turn it on or off.",
    alwaysOn: "Always on",
    cantConnect: "Workspaces can’t connect it",
    inUse: (n) => `Used by ${plural(n, "workspace")}`,
    requested: "Requested",
    requestedDescription: "Not on this deployment yet. Open one to see who asked.",
    requestedBy: (n) => `Requested by ${plural(n, "workspace")}`,
  },

  usage: {
    saved: (days) => `Saved usage for the last ${days} days`,
    emptyTitle: "No usage yet",
    emptyDescription: "Usage appears once people start asking questions.",
    questionsNoun: (n) => (n === 1 ? "question" : "questions"),
    activeNoun: (n) => (n === 1 ? "active person" : "active people"),
    processedNoun: (n) => (n === 1 ? "document processed" : "documents processed"),
    tableLabel: "Usage by workspace",
    shareOfQuestions: (share) => `${share}% of all questions`,
    shareLabel: "Share of all questions",
    activePeople: "Active people",
    processed: "Documents processed",
  },
});
