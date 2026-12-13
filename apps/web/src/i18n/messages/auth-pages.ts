import { defineMessages } from "@/i18n/messages";

/**
 * Signed-out pages and the auth module (`modules/auth`): sign in, create account, password reset, the workspace
 * chooser, workspace links, Google sign-in and the built-in role names. Vietnamese is the source; English says the same
 * for English readers. Shared sign-in wording (the dialog's titles, Welcome) is in the shell-wide catalog (`auth`).
 */
const vi = {
  email: "Email",
  password: "Mật khẩu",
  /** Between the password form and Google. */
  or: "hoặc",
  showPassword: "Hiện mật khẩu",
  hidePassword: "Ẩn mật khẩu",
  backToSignIn: "Quay lại đăng nhập",
  /** Before the account's email ("Đã đăng nhập bằng an@company.com"). */
  signedInAs: "Đã đăng nhập bằng",
  close: "Đóng",
  tryAgain: "Thử lại",

  /** A new password's strength meter and rules. */
  newPassword: {
    strength: "Độ mạnh mật khẩu",
    level: { weak: "Yếu", fair: "Trung bình", good: "Tốt", strong: "Mạnh" },
    rule: {
      length: "Ít nhất 8 ký tự",
      mix: "Chữ và số",
      extra: "Thêm ký hiệu hoặc từ 12 ký tự để mạnh hơn",
    },
    /** Under the field before anything is typed. */
    hint: "Ít nhất 8 ký tự, gồm chữ và số.",
    tooWeak: "Dùng ít nhất 8 ký tự gồm chữ và số.",
  },

  validation: {
    identifierRequired: "Nhập email hoặc tên người dùng.",
    fullEmail: "Nhập địa chỉ email đầy đủ, ví dụ name@company.com.",
    usernameTooShort: "Tên người dùng có ít nhất 3 ký tự.",
    passwordRequired: "Nhập mật khẩu.",
    emailRequired: "Nhập email, ví dụ name@company.com.",
  },

  signIn: {
    lead: "Chào mừng trở lại. Đăng nhập để tiếp tục vào không gian làm việc của bạn.",
    identifier: "Email hoặc tên người dùng",
    forgot: "Quên mật khẩu?",
    wrongCredentials: "Email hoặc mật khẩu không đúng",
    suspended: "Tài khoản này đã bị tạm ngưng. Hãy liên hệ quản trị viên.",
    /** The session came back incomplete. */
    failed: "Không đăng nhập được.",
  },

  /** Google sign-in failures. */
  google: {
    load: "Không tải được đăng nhập bằng Google.",
    unsupported: "Trình duyệt này không hỗ trợ đăng nhập bằng Google.",
    clientId: "Không thể dùng nhiều client ID của Google trên cùng một trang.",
    noCredential: "Google không trả về thông tin đăng nhập. Hãy thử lại.",
  },

  signUp: {
    title: "Tạo tài khoản",
    submit: "Tạo tài khoản",
    name: "Họ và tên",
    /** A sample full name. */
    namePlaceholder: "Nguyễn Văn An",
    nameRequired: "Nhập tên của bạn.",
    emailUsed: "Email này đã được dùng cho một tài khoản.",
    /** Link after "this email already has an account". */
    signInInstead: "Đăng nhập",
    usernameTaken: "Tên người dùng này đã có người sử dụng.",
    terms: "Tôi đồng ý với điều khoản dịch vụ và chính sách quyền riêng tư",
    termsRequired: "Hãy chấp nhận điều khoản để tiếp tục.",
    googleTerms: "Khi tiếp tục với Google, bạn đồng ý với điều khoản dịch vụ và chính sách quyền riêng tư.",
    created: "Đã tạo tài khoản",
    haveAccount: "Đã có tài khoản?",
    signIn: "Đăng nhập",
  },

  reset: {
    title: "Đặt lại mật khẩu",
    lead: "Nhập email bạn dùng để đăng nhập. Chúng tôi sẽ gửi cho bạn một liên kết để chọn mật khẩu mới.",
    send: "Gửi liên kết đặt lại",
    sentTitle: "Kiểm tra email",
    sent: ({ email }: { email: string }) =>
      `Nếu có tài khoản dùng ${email}, chúng tôi đã gửi tới đó một liên kết để chọn mật khẩu mới. Liên kết chỉ dùng được một lần, trong 30 phút.`,
    resent: "Đã gửi lại. Hãy dùng email mới nhất.",
    /** Followed by the `resend` link. */
    noEmail: "Không thấy email? Hãy xem thư mục spam, hoặc",
    resend: "gửi lại",
    expiredTitle: "Liên kết này không còn dùng được",
    expiredLead: "Liên kết đặt lại chỉ dùng được một lần, trong 30 phút. Hãy yêu cầu liên kết mới và dùng email mới nhất.",
    sendNew: "Gửi liên kết mới",
    newTitle: "Chọn mật khẩu mới",
    newLead: "Bạn sẽ bị đăng xuất ở mọi nơi và có thể đăng nhập bằng mật khẩu mới.",
    newPassword: "Mật khẩu mới",
    change: "Đổi mật khẩu",
    changed: "Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.",
  },

  /** `/workspaces`: choose, join or wait for a workspace. */
  chooser: {
    added: ({ workspace }: { workspace: string }) => `Bạn đã được thêm vào ${workspace}`,
    notYet: "Chưa có. Chưa không gian làm việc nào thêm hoặc mời bạn.",
    /** The public group's label when the account has no workspace yet. */
    joinTitle: "Tham gia không gian làm việc",
    publicTitle: "Không gian làm việc công khai",
    publicNote: "Bất kỳ ai có tài khoản BoMesh đều có thể tham gia các không gian làm việc này và trở thành thành viên.",
    join: "Tham gia",
    waiting: "Đang chờ quản trị viên thêm bạn?",
    checkAgain: "Kiểm tra lại",
    emptyTitle: "Bạn chưa ở trong không gian làm việc nào",
    emptyDescription: "Khi quản trị viên thêm hoặc mời bạn, không gian làm việc sẽ hiện ở đây.",
    search: "Tìm kiếm không gian làm việc",
    /** `NoMatches` noun, as shown ("Không có … phù hợp"; English: plural). */
    noMatch: "không gian làm việc",
    archived: "Đã lưu trữ",
    archivedNote: "Đã lưu trữ. Hãy nhờ quản trị viên nền tảng khôi phục.",
    lastOpened: ({ when }: { when: string }) => `Mở lần cuối ${when}`,
    signOut: "Đăng xuất",
    /** Platform operators' group above the console row. */
    administration: "Quản trị",
    consoleDescription: "Không gian làm việc, người dùng, trình kết nối và tình trạng hệ thống",
    template: { ENTERPRISE: "Doanh nghiệp", CAMPUS: "Trường học" },
  },

  /** `/w/[code]`: a workspace's own address. */
  link: {
    opening: "Đang mở liên kết…",
    switchAccount: "Dùng tài khoản khác",
    failedTitle: "Không mở được liên kết này",
    brokenTitle: "Liên kết này không dùng được",
    brokenLead: "Hãy kiểm tra bạn đã sao chép đủ liên kết, hoặc xin người gửi một liên kết mới.",
    home: "Đến BoMesh",
  },

  /** Built-in workspace roles (`roleLabel`). */
  role: { admin: "Quản trị viên", member: "Thành viên" },
};

export const authPagesText = defineMessages(vi, {
  email: "Email",
  password: "Password",
  or: "or",
  showPassword: "Show password",
  hidePassword: "Hide password",
  backToSignIn: "Back to sign in",
  signedInAs: "Signed in as",
  close: "Close",
  tryAgain: "Try again",

  newPassword: {
    strength: "Password strength",
    level: { weak: "Weak", fair: "Fair", good: "Good", strong: "Strong" },
    rule: {
      length: "At least 8 characters",
      mix: "Letters and numbers",
      extra: "A symbol or 12+ characters for extra strength",
    },
    hint: "At least 8 characters, with letters and numbers.",
    tooWeak: "Use at least 8 characters with letters and numbers.",
  },

  validation: {
    identifierRequired: "Enter your email or username.",
    fullEmail: "Enter a full email address, like name@company.com.",
    usernameTooShort: "Usernames have at least 3 characters.",
    passwordRequired: "Enter your password.",
    emailRequired: "Enter an email like name@company.com.",
  },

  signIn: {
    lead: "Welcome back. Sign in to continue to your workspace.",
    identifier: "Email or username",
    forgot: "Forgot password?",
    wrongCredentials: "Email or password is incorrect",
    suspended: "This account is suspended. Contact your administrator.",
    failed: "Couldn’t sign in.",
  },

  google: {
    load: "Couldn’t load Google sign-in.",
    unsupported: "This browser doesn’t support Google sign-in.",
    clientId: "Only one Google client ID can be used on a page.",
    noCredential: "Google didn’t return your sign-in details. Try again.",
  },

  signUp: {
    title: "Create your account",
    submit: "Create account",
    name: "Full name",
    namePlaceholder: "Kevin Ng",
    nameRequired: "Enter your name.",
    emailUsed: "An account already uses this email.",
    signInInstead: "Sign in instead",
    usernameTaken: "That username is already taken.",
    terms: "I agree to the terms of service and privacy policy",
    termsRequired: "Accept the terms to continue.",
    googleTerms: "By continuing with Google, you agree to the terms of service and privacy policy.",
    created: "Account created",
    haveAccount: "Already have an account?",
    signIn: "Sign in",
  },

  reset: {
    title: "Reset your password",
    lead: "Enter the email you sign in with. We’ll send you a link to choose a new password.",
    send: "Send reset link",
    sentTitle: "Check your email",
    sent: ({ email }) => `If an account uses ${email}, we sent it a link to choose a new password. The link works once, for 30 minutes.`,
    resent: "Sent again. Use the newest email.",
    noEmail: "No email? Check spam, or",
    resend: "send it again",
    expiredTitle: "This link doesn’t work anymore",
    expiredLead: "Reset links work once, for 30 minutes. Ask for a new one and use the newest email.",
    sendNew: "Send a new link",
    newTitle: "Choose a new password",
    newLead: "You’ll be signed out everywhere and can sign in with the new password.",
    newPassword: "New password",
    change: "Change password",
    changed: "Password changed. Sign in with your new password.",
  },

  chooser: {
    added: ({ workspace }) => `You were added to ${workspace}`,
    notYet: "Not yet. No workspace has added or invited you.",
    joinTitle: "Join a workspace",
    publicTitle: "Public workspaces",
    publicNote: "Anyone with a BoMesh account can join these and becomes a member.",
    join: "Join",
    waiting: "Waiting for an admin to add you?",
    checkAgain: "Check again",
    emptyTitle: "You’re not in a workspace yet",
    emptyDescription: "When a workspace admin adds or invites you, it shows up here.",
    search: "Search workspaces",
    noMatch: "workspaces",
    archived: "Archived",
    archivedNote: "Archived. Ask a platform admin to restore it.",
    lastOpened: ({ when }) => `Last opened ${when}`,
    signOut: "Sign out",
    administration: "Administration",
    consoleDescription: "Workspaces, users, connectors and system health",
    template: { ENTERPRISE: "Enterprise", CAMPUS: "Campus" },
  },

  link: {
    opening: "Opening the link…",
    switchAccount: "Use another account",
    failedTitle: "This link didn’t open",
    brokenTitle: "This link doesn’t work",
    brokenLead: "Check that you copied all of it, or ask whoever sent it for a new one.",
    home: "Go to BoMesh",
  },

  role: { admin: "Workspace admin", member: "Member" },
});
