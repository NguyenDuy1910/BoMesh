import { defineMessages } from "@/i18n/messages";
import { plural } from "@/lib/format";

/**
 * Workspace settings (Cài đặt): General (name, logo, web address, who can join, advanced and archiving) and Workspace
 * setup (modules, space types, AI workflows, map background, template), plus the file checks shared with the
 * knowledge map background. Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  identity: {
    nameEmpty: "Nhập tên không gian làm việc.",
    nameTooLong: (max: number) => `Tên tối đa ${max} ký tự.`,
  },

  /** Optional modules (Workspace setup › Modules). */
  modules: {
    spaces: { label: "Cộng đồng", desc: "Tổ chức mọi người, tài liệu và công việc theo nhóm, dự án, văn phòng hoặc khóa học." },
    work: { label: "Công việc", desc: "Quy trình AI tạo bản tổng hợp, bản nháp, tài liệu ôn tập và bài kiểm tra." },
    requests: { label: "Yêu cầu", desc: "Mọi người gửi yêu cầu đến nhóm dịch vụ và văn phòng; nhân viên xử lý theo hàng đợi." },
  },

  /** What a workspace starts with (preview `TEMPLATES`). */
  templates: {
    ENTERPRISE: { label: "Doanh nghiệp", desc: "Tài liệu doanh nghiệp với nguồn dữ liệu và quyền truy cập được quản lý." },
    CAMPUS: {
      label: "Trường học",
      desc: "Khóa học, nhóm nghiên cứu và văn phòng: học tập, nghiên cứu và dịch vụ sinh viên trong một không gian làm việc.",
    },
  },

  /** The knowledge map background: file checks and the toast after a save. */
  mapBg: {
    badType: "Hãy dùng ảnh JPG, PNG, WebP hoặc SVG.",
    tooLarge: "Ảnh lớn hơn 10 MB. Hãy chọn ảnh nhỏ hơn.",
    updated: "Đã cập nhật ảnh nền bản đồ",
    added: "Đã thêm ảnh nền bản đồ",
    removed: "Đã gỡ ảnh nền bản đồ",
  },

  logo: {
    badType: "Hãy dùng ảnh PNG, JPEG hoặc WebP.",
    tooLarge: "Logo phải có dung lượng tối đa 1 MB. Hãy chọn ảnh nhỏ hơn.",
    updated: "Đã cập nhật logo",
    added: "Đã thêm logo",
    removed: "Đã xóa logo",
    description:
      "Hiển thị thay cho chữ cái đầu ở thanh bên, danh sách không gian làm việc và trang tham gia. PNG, JPEG hoặc WebP, tối đa 1 MB; ảnh hình gì cũng được đặt trọn trong ô vuông.",
    updatedAgo: ({ when }: { when: string }) => `Đã cập nhật ${when}`,
    none: "Chưa có logo",
    showingInitial: "Đang hiển thị chữ cái đầu của tên.",
    replace: "Thay thế",
    upload: "Tải logo lên",
    remove: "Gỡ",
  },

  changeUndone: "Đã hoàn tác thay đổi",

  general: {
    saved: "Đã lưu cài đặt",
    nameTitle: "Tên không gian làm việc",
    nameDescription: "Hiển thị trong điều hướng, lời mời và email.",
    addressTitle: "Địa chỉ web",
    addressDescription: "Nơi mọi người đăng nhập vào không gian làm việc này. Địa chỉ được đặt khi tạo không gian làm việc và không thể thay đổi.",
    copyAddress: "Sao chép địa chỉ web",
    addressCopied: "Đã sao chép địa chỉ web",
    addressCopyFailed: "Không sao chép được. Hãy chọn địa chỉ rồi tự sao chép.",
  },

  /** The notice above General while the workspace is archived. */
  archived: {
    restored: "Đã khôi phục không gian làm việc",
    title: "Đã lưu trữ",
    description: ({ name, when, until }: { name: string; when: string; until: string }) =>
      `${name} đã được lưu trữ ${when}. Thành viên không thể mở. Quản trị viên nền tảng có thể khôi phục đến ${until}.`,
    restore: "Khôi phục không gian làm việc",
  },

  join: {
    madePublic: ({ name }: { name: string }) => `${name} đã công khai. Bất kỳ ai có tài khoản đều có thể tham gia với tư cách thành viên.`,
    madePrivate: ({ name }: { name: string }) => `${name} đã chuyển sang riêng tư. Chỉ người được mời mới tham gia được.`,
    publicTitle: ({ name }: { name: string }) => `Công khai ${name}?`,
    publicConfirm: "Công khai",
    publicAnyone: "Bất kỳ ai có tài khoản BoMesh đều có thể tham gia và trở thành thành viên ngay.",
    publicReads: (n: number) => `Thành viên mới đọc được ${plural(n, "collection")} mở cho mọi thành viên, gửi tài liệu để duyệt và dùng trợ lý.`,
    publicReview: "Nếu có kho nào không nên đến tay người ngoài tổ chức, hãy rà soát quyền truy cập kho tài liệu trước.",
    reviewCollections: "Rà soát kho tài liệu",
    privateTitle: ({ name }: { name: string }) => `Chuyển ${name} sang riêng tư?`,
    privateConfirm: "Đặt riêng tư",
    privateNoNew: "Người mới sẽ không thể tự tham gia nữa.",
    privateStay: "Những người đã tham gia vẫn là thành viên cho đến khi quản trị viên gỡ họ.",
    title: "Ai được tham gia",
    description: "Không gian làm việc công khai cho phép bất kỳ ai có tài khoản BoMesh tự tham gia với tư cách thành viên.",
    invited: "Chỉ người được mời",
    invitedDescription: "Quản trị viên thêm người hoặc gửi cho họ liên kết mời.",
    anyone: "Bất kỳ ai có tài khoản",
    anyoneDescription: "Họ tự tham gia và trở thành thành viên.",
    link: "Liên kết tham gia",
    copyLink: "Sao chép liên kết tham gia",
    linkCopied: "Đã sao chép liên kết tham gia",
    linkCopyFailed: "Không sao chép được. Hãy chọn liên kết rồi sao chép.",
    linkHint: "Chia sẻ trên website hoặc trong thông báo. Liên kết mở trang có nút Tham gia; mọi người đăng nhập hoặc tạo tài khoản trước.",
  },

  advanced: {
    archiveTitle: ({ name }: { name: string }) => `Lưu trữ ${name}?`,
    archiveDescription: "Mọi người mất quyền truy cập và việc đồng bộ nguồn dữ liệu tạm dừng. Quản trị viên nền tảng có thể khôi phục trong 30 ngày.",
    archive: "Lưu trữ không gian làm việc",
    archivedToast: "Đã lưu trữ không gian làm việc",
    title: "Nâng cao",
    summaryWithArchive: "ID không gian làm việc, lưu trữ",
    summary: "ID không gian làm việc",
    id: "ID không gian làm việc",
    copyId: "Sao chép ID không gian làm việc",
    idCopied: "Đã sao chép ID không gian làm việc",
    idCopyFailed: "Không sao chép được. Hãy chọn ID rồi tự sao chép.",
    idHint: "Dùng cho yêu cầu hỗ trợ và lệnh gọi API.",
    archiveText: ({ name }: { name: string }) =>
      `Lưu trữ ${name}. Không gian làm việc sẽ biến mất với mọi người; dữ liệu được giữ lại và quản trị viên nền tảng có thể khôi phục trong 30 ngày.`,
  },

  setup: {
    loadFailed: "Không tải được cài đặt",
    loadFailedDescription: "Hãy thử lại. Cài đặt của bạn chưa thay đổi.",
    moduleOn: ({ label, name }: { label: string; name: string }) => `${label} đã bật cho mọi người trong ${name}`,
    moduleOff: ({ label }: { label: string }) => `${label} đã tắt và ẩn khỏi điều hướng`,
    keepSpaceType: "Giữ ít nhất một loại cộng đồng khi Cộng đồng đang bật.",
    /** `types`: the space type's plural name, lower-cased. */
    spaceTypeOn: ({ types }: { types: string }) => `Mọi người giờ có thể tạo ${types}`,
    spaceTypeOff: ({ types }: { types: string }) => `Không tạo được ${types} mới. Các mục hiện có được giữ nguyên.`,
    keepWorkflow: "Giữ ít nhất một quy trình AI khi Công việc đang bật.",
    workflowOn: ({ label }: { label: string }) => `${label} đã có trong Công việc`,
    workflowOff: ({ label }: { label: string }) => `${label} đã tắt. Công việc đã lưu được giữ nguyên.`,
    modulesTitle: "Mô-đun",
    modulesDescription: "Thay đổi áp dụng cho mọi người ngay lập tức. Tắt mô-đun sẽ ẩn nó; không có gì bị xóa.",
    spaceTypesTitle: "Loại cộng đồng",
    spaceTypesDescription: "Cách mọi người nhóm thành viên, tài liệu và công việc.",
    workflowsTitle: "Quy trình AI",
    workflowsDescription: "Quy trình có hướng dẫn mà mọi người bắt đầu từ Công việc hoặc từ cộng đồng của họ.",
    /** `types`: space type names joined with "or" ("Khóa học hoặc Nhóm"). */
    turnOnTypes: ({ types }: { types: string }) => `Bật cộng đồng ${types} để dùng`,
    turnOnSpaces: "Bật Cộng đồng để dùng",
    everywhere: "Mọi nơi",
    mapBgTitle: "Ảnh nền bản đồ",
    mapBgDescription: "Ảnh phía sau bản đồ tài liệu, cho mọi người trong không gian làm việc. Ảnh được làm dịu để bản đồ vẫn dễ đọc.",
    templateTitle: "Mẫu",
    templateDescription: "Xác định các mô-đun, loại cộng đồng và quy trình AI mà không gian làm việc này bắt đầu với.",
    changeTemplate: "Đổi mẫu",
    templateNote: "Mẫu được chọn khi tạo không gian làm việc.",
    resetToast: ({ template }: { template: string }) => `Quay lại mặc định ${template}`,
    reset: ({ template }: { template: string }) => `Đặt lại về mặc định ${template}`,
  },
};

export const workspaceSettingsText = defineMessages(vi, {
  identity: {
    nameEmpty: "Enter a workspace name.",
    nameTooLong: (max) => `Keep the name to ${max} characters.`,
  },

  modules: {
    spaces: { label: "Spaces", desc: "Organize people, materials and work by team, project, office or course." },
    work: { label: "Work", desc: "AI workflows that produce summaries, drafts, study guides and quizzes." },
    requests: { label: "Requests", desc: "People send requests to service teams and offices; staff work through a queue." },
  },

  templates: {
    ENTERPRISE: { label: "Enterprise", desc: "Company knowledge with managed sources and access." },
    CAMPUS: { label: "Campus", desc: "Courses, research groups and offices: learning, research and student services in one workspace." },
  },

  mapBg: {
    badType: "Use a JPG, PNG, WebP or SVG image.",
    tooLarge: "That image is larger than 10 MB. Choose a smaller one.",
    updated: "Map background updated",
    added: "Map background added",
    removed: "Map background removed",
  },

  logo: {
    badType: "Use a PNG, JPEG or WebP image.",
    tooLarge: "The logo must be 1 MB or smaller. Choose a smaller image.",
    updated: "Logo updated",
    added: "Logo added",
    removed: "Logo removed",
    description:
      "Shown instead of the first letter in the sidebar, the workspace list and the join page. PNG, JPEG or WebP up to 1 MB; any shape is fitted whole into the square.",
    updatedAgo: ({ when }) => `Updated ${when}`,
    none: "No logo yet",
    showingInitial: "Showing the first letter of the name.",
    replace: "Replace",
    upload: "Upload logo",
    remove: "Remove",
  },

  changeUndone: "Change undone",

  general: {
    saved: "Settings saved",
    nameTitle: "Workspace name",
    nameDescription: "Shown in navigation, invitations and emails.",
    addressTitle: "Web address",
    addressDescription: "Where people sign in to this workspace. It’s set when the workspace is created and can’t be changed.",
    copyAddress: "Copy web address",
    addressCopied: "Web address copied",
    addressCopyFailed: "Couldn’t copy. Select the address and copy it yourself.",
  },

  archived: {
    restored: "Workspace restored",
    title: "Archived",
    description: ({ name, when, until }) => `${name} was archived ${when}. Members can’t open it. A platform admin can restore it until ${until}.`,
    restore: "Restore workspace",
  },

  join: {
    madePublic: ({ name }) => `${name} is public. Anyone with an account can join as a member.`,
    madePrivate: ({ name }) => `${name} is private. Only invited people can join.`,
    publicTitle: ({ name }) => `Make ${name} public?`,
    publicConfirm: "Make public",
    publicAnyone: "Anyone with a BoMesh account can join and become a member right away.",
    publicReads: (n) => `New members can read the ${plural(n, "collection")} open to all members, contribute documents for review and use the assistant.`,
    publicReview: "If any of them shouldn’t reach people outside your organization, review collection access first.",
    reviewCollections: "Review collections",
    privateTitle: ({ name }) => `Make ${name} private?`,
    privateConfirm: "Make private",
    privateNoNew: "New people can no longer join by themselves.",
    privateStay: "Everyone who already joined stays a member until an admin removes them.",
    title: "Who can join",
    description: "A public workspace lets anyone with a BoMesh account join by themselves as a member.",
    invited: "Invited people only",
    invitedDescription: "Admins add people or send them an invite link.",
    anyone: "Anyone with an account",
    anyoneDescription: "They join by themselves and become members.",
    link: "Join link",
    copyLink: "Copy join link",
    linkCopied: "Join link copied",
    linkCopyFailed: "Couldn’t copy. Select the link and copy it.",
    linkHint: "Share it on your website or in announcements. It opens a page with a Join button; people sign in or create an account first.",
  },

  advanced: {
    archiveTitle: ({ name }) => `Archive ${name}?`,
    archiveDescription: "Everyone loses access and source syncs pause. A platform admin can restore it for 30 days.",
    archive: "Archive workspace",
    archivedToast: "Workspace archived",
    title: "Advanced",
    summaryWithArchive: "Workspace ID, archive",
    summary: "Workspace ID",
    id: "Workspace ID",
    copyId: "Copy workspace ID",
    idCopied: "Workspace ID copied",
    idCopyFailed: "Couldn’t copy. Select the ID and copy it yourself.",
    idHint: "For support requests and API calls.",
    archiveText: ({ name }) => `Archive ${name}. It disappears for everyone; its data is kept and a platform admin can restore it for 30 days.`,
  },

  setup: {
    loadFailed: "Couldn’t load settings",
    loadFailedDescription: "Try again. Your settings haven’t changed.",
    moduleOn: ({ label, name }) => `${label} is on for everyone in ${name}`,
    moduleOff: ({ label }) => `${label} is off and hidden from navigation`,
    keepSpaceType: "Keep at least one space type while Spaces is on.",
    spaceTypeOn: ({ types }) => `People can now create ${types}`,
    spaceTypeOff: ({ types }) => `New ${types} can’t be created. Existing ones stay.`,
    keepWorkflow: "Keep at least one AI workflow while Work is on.",
    workflowOn: ({ label }) => `${label} is available in Work`,
    workflowOff: ({ label }) => `${label} is off. Saved work stays.`,
    modulesTitle: "Modules",
    modulesDescription: "Changes apply to everyone right away. Turning a module off hides it; nothing is deleted.",
    spaceTypesTitle: "Space types",
    spaceTypesDescription: "How people group members, materials and work.",
    workflowsTitle: "AI workflows",
    workflowsDescription: "Guided workflows people start from Work or from their spaces.",
    turnOnTypes: ({ types }) => `Turn on ${types} spaces to use this`,
    turnOnSpaces: "Turn on Spaces to use this",
    everywhere: "Anywhere",
    mapBgTitle: "Map background",
    mapBgDescription: "An image behind the knowledge map, for everyone in this workspace. It’s softened so the map stays readable.",
    templateTitle: "Template",
    templateDescription: "Sets the modules, space types and AI workflows this workspace starts with.",
    changeTemplate: "Change template",
    templateNote: "The template is chosen when the workspace is created.",
    resetToast: ({ template }) => `Back to the ${template} defaults`,
    reset: ({ template }) => `Reset to ${template} defaults`,
  },
});
