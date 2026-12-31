import { defineMessages } from "@/i18n/messages";
import { fmtNum, plural } from "@/lib/format";

/**
 * People (Người dùng & phân quyền): members, groups, roles and permissions, access requests, the member, group and role
 * drawers, plus the dialog and drawer frames other areas borrow. Vietnamese is the source; English says the same for
 * English readers.
 */
const vi = {
  common: {
    close: "Đóng",
    cancel: "Hủy",
    moreActions: "Thao tác khác",
    /** A member or requester without a name or email. */
    someone: "Ai đó",
    /** Chip beside your own name. */
    you: "Bạn",
    name: "Tên",
    description: "Mô tả",
    /** After a field label. */
    optional: "(không bắt buộc)",
    knowledgeAccessFailed: "Không tải được quyền truy cập tài liệu.",
  },

  /** Built-in workspace roles (preview `D.roles`). */
  builtIn: {
    admin: { label: "Quản trị viên", description: "Toàn quyền với không gian làm việc này." },
    member: { label: "Thành viên", description: "Đặt câu hỏi, tra cứu tài liệu được phép truy cập và gửi tài liệu để duyệt." },
  },

  /** Why a member's role or account can't change. */
  guard: {
    ownRole: "Bạn không thể đổi vai trò của chính mình",
    lastAdminRole: "Quản trị viên không gian làm việc cuối cùng phải giữ vai trò này",
    suspendSelf: "Bạn không thể tạm ngưng chính mình",
    removeSelf: "Bạn không thể gỡ chính mình",
    suspendLastAdmin: "Bạn không thể tạm ngưng quản trị viên không gian làm việc cuối cùng",
    removeLastAdmin: "Bạn không thể gỡ quản trị viên không gian làm việc cuối cùng",
  },

  /** The last two of a list of names ("A, B và C"). */
  and: ({ first, last }: { first: string; last: string }) => `${first} và ${last}`,

  nameError: {
    groupEmpty: "Nhập tên nhóm.",
    groupTaken: "Đã có nhóm với tên này.",
    roleEmpty: "Nhập tên vai trò.",
    roleTaken: "Đã có vai trò với tên này.",
  },

  /** Collection role words, one set product-wide (preview `KB_ROLES`), and where a member's access comes from. */
  access: {
    owner: "Chủ sở hữu",
    editor: "Người chỉnh sửa",
    viewer: "Người xem",
    allMembers: "Mọi thành viên",
    direct: "Chia sẻ trực tiếp",
  },

  /** What a role can add, in plain language (preview `D.permCatalog`). */
  permissions: {
    groups: {
      knowledge: "Tài liệu",
      people: "Người dùng & phân quyền",
      workspace: "Không gian làm việc",
    },
    items: {
      knowledge: "Quản lý kho tài liệu và duyệt tài liệu được gửi",
      sources: "Quản lý nguồn dữ liệu và đồng bộ",
      spaces: "Quản lý cộng đồng và yêu cầu gửi đến cộng đồng",
      people: "Quản lý thành viên và nhóm",
      roles: "Quản lý vai trò",
      access: "Phê duyệt hoặc từ chối yêu cầu truy cập",
      overview: "Xem trang tổng quan không gian làm việc",
      activity: "Xem nhật ký hoạt động và lượt đăng nhập",
      settings: "Thay đổi cài đặt không gian làm việc và trợ lý",
    },
  },

  /** Page header actions. */
  page: {
    inviteLink: "Liên kết mời",
    addPeople: "Thêm người",
    createGroup: "Tạo nhóm",
    createRole: "Tạo vai trò",
    /** After Show members from a role that can't be deleted yet. */
    moveThem: "Chọn họ, rồi dùng Đổi vai trò để chuyển họ",
  },

  members: {
    person: "Người",
    role: "Vai trò",
    groups: "Nhóm",
    lastActive: "Hoạt động lần cuối",
    notYet: "Chưa",
    roleOf: ({ name }: { name: string }) => `Vai trò của ${name}`,
    searchPlaceholder: "Tìm theo tên hoặc email",
    searchLabel: "Tìm kiếm người",
    status: "Trạng thái",
    active: "Đang hoạt động",
    suspended: "Đã tạm ngưng",
    emptyTitle: "Chỉ có bạn ở đây",
    emptyDescription: "Thêm người đã có tài khoản BoMesh. Họ có thể bắt đầu hỏi ngay.",
    /** "No {what} match". */
    noMatches: "người",
    tableLabel: "Thành viên",
    changeRole: "Đổi vai trò",
    changeRoleTo: "Đổi vai trò thành",
    suspend: "Tạm ngưng",
  },

  /** Toasts of role changes, suspend, reactivate and remove. `skipped`: people left as they were (0 for none). */
  memberActions: {
    keepAdmin: "Cần giữ ít nhất một quản trị viên không gian làm việc",
    roleChangedMany: ({ count, role, skipped }: { count: number; role: string; skipped: number }) =>
      `${count} người giờ là ${role}${skipped ? ` · đã bỏ qua ${plural(skipped, "person")}` : ""}`,
    roleChangedOne: ({ name, role, skipped }: { name: string; role: string; skipped: number }) =>
      `${name} hiện là ${role}${skipped ? ` · đã bỏ qua ${plural(skipped, "person")}` : ""}`,
    roleUndone: "Đã hoàn tác thay đổi vai trò",
    allSuspended: "Tất cả người được chọn đã bị tạm ngưng",
    suspendedOne: ({ name, skipped }: { name: string; skipped: number }) => `Đã tạm ngưng ${name}${skipped ? ` · đã bỏ qua ${plural(skipped, "person")}` : ""}`,
    suspendedMany: ({ count, skipped }: { count: number; skipped: number }) =>
      `Đã tạm ngưng ${count} người${skipped ? ` · đã bỏ qua ${plural(skipped, "person")}` : ""}`,
    reactivated: ({ name }: { name: string }) => `${name} có thể đăng nhập lại`,
    removeTitle: ({ name }: { name: string }) => `Gỡ ${name}?`,
    removeDescription: ({ workspace }: { workspace: string }) =>
      `Họ mất quyền truy cập ${workspace} ngay lập tức. Các cuộc trò chuyện của họ sẽ bị xóa sau 30 ngày.`,
    remove: "Gỡ",
    removed: ({ name }: { name: string }) => `Đã gỡ ${name}`,
  },

  addPeople: {
    invalidEmail: "Địa chỉ email không hợp lệ",
    noAccount: "Không có tài khoản BoMesh nào với email này",
    alreadyMember: "Đã là thành viên",
    /** One or two names, already joined. */
    added: ({ names }: { names: string }) => `Đã thêm ${names}`,
    addedMany: (n: number) => `Đã thêm ${n} người`,
    title: "Thêm người",
    description: ({ workspace }: { workspace: string }) => `Họ sẽ tham gia ${workspace} ngay lập tức.`,
    removeEmail: ({ email }: { email: string }) => `Gỡ ${email}`,
    addAnother: "Thêm người khác",
    emailLabel: "Địa chỉ email",
    needOne: "Thêm ít nhất một địa chỉ email.",
    hint: "Dán hoặc nhập email, cách nhau bằng dấu phẩy. Mỗi người cần có tài khoản BoMesh.",
    role: "Vai trò",
    addToGroups: "Thêm vào nhóm",
    noGroups: "Không có",
    later: "Bạn có thể đổi vai trò và nhóm sau.",
    submit: (n: number) => (n > 1 ? `Thêm ${n} người` : "Thêm người"),
  },

  memberDrawer: {
    suspend: "Tạm ngưng",
    removeFromWorkspace: "Gỡ khỏi không gian làm việc",
    /** Title once the member is gone. */
    removedTitle: "Đã gỡ thành viên",
    lastActive: ({ when }: { when: string }) => `Hoạt động lần cuối ${when}`,
    noLongerMember: "Người này không còn là thành viên",
    /** When the group has no name to show. */
    groupFallback: "nhóm",
    addedTo: ({ name, group }: { name: string; group: string }) => `Đã thêm ${name} vào ${group}`,
    removedFrom: ({ name, group }: { name: string; group: string }) => `Đã gỡ ${name} khỏi ${group}`,
    /** Below the collections shared with them. */
    plusEveryone: (n: number) => `Thêm ${plural(n, "collection")} mà mọi thành viên đều mở được.`,
    onlyEveryone: (n: number) => `Chỉ ${plural(n, "collection")} mà mọi thành viên đều mở được.`,
    adminOpensAll: "Quản trị viên không gian làm việc có thể mở mọi kho tài liệu.",
    showAll: (n: number) => `Hiện tất cả ${n}`,
    showLess: "Thu gọn",
    noneShared: ({ name }: { name: string }) => `Chưa có kho tài liệu nào được chia sẻ với ${name}.`,
    suspendedTitle: "Đã tạm ngưng",
    suspendedDescription: ({ name }: { name: string }) => `${name} không thể đăng nhập cho đến khi được kích hoạt lại.`,
    reactivate: "Kích hoạt lại",
    role: "Vai trò",
    groups: "Nhóm",
    noGroups: "Chưa có nhóm.",
    knowledgeAccess: "Quyền truy cập tài liệu",
    signInDetails: "Chi tiết đăng nhập",
    joined: ({ date }: { date: string }) => `Đã tham gia ${date}`,
    lastSignIn: "Đăng nhập lần cuối",
    noSignIns: "Chưa có lượt đăng nhập",
  },

  groups: {
    noDescription: "Không có mô tả",
    noMembers: "Chưa có thành viên",
    emptyTitle: "Chưa có nhóm",
    emptyDescription: "Nhóm giúp bạn chia sẻ tài liệu với cả nhóm chỉ trong một bước.",
    search: "Tìm kiếm nhóm",
    /** "No {what} match". */
    noMatches: "nhóm",
    saved: ({ name }: { name: string }) => `Đã lưu ${name}`,
    created: ({ name }: { name: string }) => `Đã tạo ${name}`,
    editTitle: "Sửa thông tin nhóm",
    createTitle: "Tạo nhóm",
    editDescription: "Đổi tên hoặc mô tả ai thuộc nhóm. Thành viên và quyền truy cập giữ nguyên.",
    createDescription: "Chia sẻ tài liệu với cả nhóm chỉ trong một bước.",
    next: "Tiếp theo, bạn sẽ thêm người vào nhóm.",
    saveChanges: "Lưu thay đổi",
    create: "Tạo nhóm",
    namePlaceholder: "VD: Chăm sóc khách hàng",
    descriptionPlaceholder: "Ai thuộc nhóm này",
  },

  groupDrawer: {
    deletedTitle: "Đã xóa nhóm",
    gone: "Nhóm này không còn tồn tại",
    deleteTitle: ({ name }: { name: string }) => `Xóa ${name}?`,
    membersKeep: "Các thành viên vẫn ở lại không gian làm việc nhưng mất quyền truy cập có được từ nhóm này.",
    nobody: "Nhóm này không có ai.",
    oneStopsSharing: "Một kho tài liệu sẽ ngừng chia sẻ với nhóm.",
    manyStopSharing: (n: number) => `${n} kho tài liệu sẽ ngừng chia sẻ với nhóm.`,
    delete: "Xóa nhóm",
    deleted: ({ name }: { name: string }) => `Đã xóa ${name}`,
    editDetails: "Sửa chi tiết",
    membersTitle: (n: number) => `Thành viên · ${fmtNum(n)}`,
    addPlaceholder: "Thêm người theo tên hoặc email",
    addLabel: "Thêm người vào nhóm",
    add: "Thêm",
    noOneElse: ({ q }: { q: string }) => `Không còn ai khác khớp với “${q}”.`,
    removeFromGroup: ({ name }: { name: string }) => `Gỡ ${name} khỏi nhóm`,
    emptyManage: "Nhóm chưa có ai. Tìm ở trên để thêm người.",
    empty: "Nhóm này chưa có ai.",
    notShared: "Chưa được chia sẻ với kho tài liệu nào. Hãy chia sẻ từ thẻ Quyền truy cập của kho tài liệu.",
  },

  roles: {
    emptyTitle: "Chưa có vai trò",
    emptyDescription: "Vai trò quyết định mọi người có thể làm gì trong không gian làm việc này.",
    everyMember: "Mọi thành viên đều đặt câu hỏi, tra cứu tài liệu, gửi tài liệu để duyệt và gửi yêu cầu được.",
    /** After `everyMember`: nothing to tick here, or custom roles to tick. */
    addHint: "Vai trò thêm các quyền dưới đây.",
    tickHint: "Đánh dấu quyền mà vai trò có thêm, có hiệu lực ngay.",
    tickLabel: ({ permission, role }: { permission: string; role: string }) => `${permission} · ${role}`,
    lastPermission: "Vai trò cần ít nhất một quyền",
    pickLabel: "Vai trò cần xem",
    tableLabel: "Vai trò và quyền",
    permissions: "Quyền",
    /** A role holds only part of a permission (it was made outside the form). */
    partly: "Một phần",
    actions: ({ name }: { name: string }) => `Thao tác với vai trò ${name}`,
    delete: "Xóa vai trò",
    deleted: ({ name }: { name: string }) => `Đã xóa ${name}`,
    holders: (n: number) => `${plural(n, "member")} có vai trò này`,
    blockedTitle: ({ name }: { name: string }) => `Chưa thể xóa ${name}`,
    blockedDescription: "Chuyển mọi người có vai trò này sang vai trò khác, rồi xóa vai trò.",
    showMembers: "Hiện thành viên",
    andMore: (n: number) => `Và ${n} người khác`,
  },

  roleForm: {
    createTitle: "Tạo vai trò",
    renameTitle: "Đổi tên vai trò",
    description: "Mọi việc thành viên làm được, cộng thêm các quyền bạn chọn ở đây.",
    namePlaceholder: "VD: Trưởng nhóm hỗ trợ",
    descriptionPlaceholder: "Người có vai trò này làm gì",
    noneChosen: "Chọn ít nhất một quyền.",
    create: "Tạo vai trò",
    save: "Lưu",
    created: ({ name }: { name: string }) => `Đã tạo ${name}`,
    saved: ({ name }: { name: string }) => `Đã lưu ${name}`,
  },

  requests: {
    /** "{who} wants {role} access to {collection}": the values are shown emphasized. */
    wants: ({ who, role, collection }: { who: string; role: string; collection: string }) => `${who} muốn có quyền ${role} đối với ${collection}`,
    aCollection: "một kho tài liệu",
    approved: ({ who, role, collection }: { who: string | undefined; role: string; collection: string | undefined }) =>
      `${who ?? "Người này"} giờ là ${role} của ${collection ?? "kho tài liệu"}`,
    declined: ({ who }: { who: string | undefined }) => (who ? `Đã từ chối yêu cầu của ${who}` : "Đã từ chối yêu cầu"),
    emptyTitle: "Không có yêu cầu đang chờ",
    emptyDescription: "Khi có người yêu cầu quyền truy cập kho tài liệu bị hạn chế, yêu cầu sẽ hiện ở đây.",
    label: ({ who }: { who: string }) => `Yêu cầu truy cập của ${who}`,
    decline: "Từ chối",
    approve: "Phê duyệt",
    recent: "Đã xử lý gần đây",
    decided: ({ approved, by, when }: { approved: boolean; by: string | undefined; when: string }) =>
      `${by ? `${by} đã ${approved ? "phê duyệt" : "từ chối"}` : approved ? "Đã phê duyệt" : "Đã từ chối"} · ${when}`,
  },
};

export const peopleText = defineMessages(vi, {
  common: {
    close: "Close",
    cancel: "Cancel",
    moreActions: "More actions",
    someone: "Someone",
    you: "You",
    name: "Name",
    description: "Description",
    optional: "(optional)",
    knowledgeAccessFailed: "Couldn’t load knowledge access.",
  },

  builtIn: {
    admin: { label: "Workspace admin", description: "Full control of this workspace." },
    member: { label: "Member", description: "Ask questions, browse the knowledge they can access and contribute documents for review." },
  },

  guard: {
    ownRole: "You can’t change your own role",
    lastAdminRole: "The last workspace admin keeps this role",
    suspendSelf: "You can’t suspend yourself",
    removeSelf: "You can’t remove yourself",
    suspendLastAdmin: "You can’t suspend the last workspace admin",
    removeLastAdmin: "You can’t remove the last workspace admin",
  },

  and: ({ first, last }) => `${first} and ${last}`,

  nameError: {
    groupEmpty: "Enter a group name.",
    groupTaken: "A group with this name already exists.",
    roleEmpty: "Enter a role name.",
    roleTaken: "A role with this name already exists.",
  },

  access: {
    owner: "Owner",
    editor: "Editor",
    viewer: "Viewer",
    allMembers: "All members",
    direct: "Shared directly",
  },

  permissions: {
    groups: {
      knowledge: "Knowledge",
      people: "People",
      workspace: "Workspace",
    },
    items: {
      knowledge: "Manage collections and review submitted documents",
      sources: "Manage sources and syncs",
      spaces: "Manage spaces and their requests",
      people: "Manage members and groups",
      roles: "Manage roles",
      access: "Approve or decline access requests",
      overview: "View the workspace overview",
      activity: "View activity and sign-ins",
      settings: "Change workspace and assistant settings",
    },
  },

  page: {
    inviteLink: "Invite link",
    addPeople: "Add people",
    createGroup: "Create group",
    createRole: "Create role",
    moveThem: "Select them, then use Change role to move them",
  },

  members: {
    person: "Person",
    role: "Role",
    groups: "Groups",
    lastActive: "Last active",
    notYet: "Not yet",
    roleOf: ({ name }) => `${name}’s role`,
    searchPlaceholder: "Search by name or email",
    searchLabel: "Search people",
    status: "Status",
    active: "Active",
    suspended: "Suspended",
    emptyTitle: "Only you are here",
    emptyDescription: "Add people who already have a BoMesh account. They can start asking right away.",
    noMatches: "people",
    tableLabel: "Members",
    changeRole: "Change role",
    changeRoleTo: "Change role to",
    suspend: "Suspend",
  },

  memberActions: {
    keepAdmin: "Keep at least one workspace admin",
    roleChangedMany: ({ count, role, skipped }) => `${fmtNum(count)} people are now ${role}${skipped ? ` · ${plural(skipped, "person")} skipped` : ""}`,
    roleChangedOne: ({ name, role, skipped }) => `${name} is now ${role}${skipped ? ` · ${plural(skipped, "person")} skipped` : ""}`,
    roleUndone: "Role change undone",
    allSuspended: "Everyone selected is already suspended",
    suspendedOne: ({ name, skipped }) => `Suspended ${name}${skipped ? ` · ${plural(skipped, "person")} skipped` : ""}`,
    suspendedMany: ({ count, skipped }) => `Suspended ${fmtNum(count)} people${skipped ? ` · ${plural(skipped, "person")} skipped` : ""}`,
    reactivated: ({ name }) => `${name} can sign in again`,
    removeTitle: ({ name }) => `Remove ${name}?`,
    removeDescription: ({ workspace }) => `They lose access to ${workspace} right away. Their conversations are deleted after 30 days.`,
    remove: "Remove",
    removed: ({ name }) => `Removed ${name}`,
  },

  addPeople: {
    invalidEmail: "Not a valid email address",
    noAccount: "No BoMesh account uses this email",
    alreadyMember: "Already a member",
    added: ({ names }) => `Added ${names}`,
    addedMany: (n) => `Added ${fmtNum(n)} people`,
    title: "Add people",
    description: ({ workspace }) => `They join ${workspace} right away.`,
    removeEmail: ({ email }) => `Remove ${email}`,
    addAnother: "Add another person",
    emailLabel: "Email addresses",
    needOne: "Add at least one email address.",
    hint: "Paste or type emails, separated by commas. Each person needs a BoMesh account.",
    role: "Role",
    addToGroups: "Add to groups",
    noGroups: "None",
    later: "You can change roles and groups later.",
    submit: (n) => (n > 1 ? `Add ${fmtNum(n)} people` : n === 1 ? "Add person" : "Add people"),
  },

  memberDrawer: {
    suspend: "Suspend",
    removeFromWorkspace: "Remove from workspace",
    removedTitle: "Member removed",
    lastActive: ({ when }) => `Last active ${when}`,
    noLongerMember: "This person is no longer a member",
    groupFallback: "the group",
    addedTo: ({ name, group }) => `Added ${name} to ${group}`,
    removedFrom: ({ name, group }) => `Removed ${name} from ${group}`,
    plusEveryone: (n) => `Plus ${plural(n, "collection")} all members can open.`,
    onlyEveryone: (n) => `Only the ${plural(n, "collection")} all members can open.`,
    adminOpensAll: "Workspace admins can open every collection.",
    showAll: (n) => `Show all ${fmtNum(n)}`,
    showLess: "Show less",
    noneShared: ({ name }) => `No collections are shared with ${name} yet.`,
    suspendedTitle: "Suspended",
    suspendedDescription: ({ name }) => `${name} can’t sign in until they’re reactivated.`,
    reactivate: "Reactivate",
    role: "Role",
    groups: "Groups",
    noGroups: "No groups yet.",
    knowledgeAccess: "Knowledge access",
    signInDetails: "Sign-in details",
    joined: ({ date }) => `Joined ${date}`,
    lastSignIn: "Last sign-in",
    noSignIns: "No sign-ins yet",
  },

  groups: {
    noDescription: "No description",
    noMembers: "No members yet",
    emptyTitle: "No groups yet",
    emptyDescription: "Groups let you share knowledge with a whole team in one step.",
    search: "Search groups",
    noMatches: "groups",
    saved: ({ name }) => `Saved ${name}`,
    created: ({ name }) => `Created ${name}`,
    editTitle: "Edit group details",
    createTitle: "Create group",
    editDescription: "Rename it or say who belongs in it. Members and access stay as they are.",
    createDescription: "Share knowledge with a whole team in one step.",
    next: "Next, you’ll add people to it.",
    saveChanges: "Save changes",
    create: "Create group",
    namePlaceholder: "e.g. Customer support",
    descriptionPlaceholder: "Who belongs in this group",
  },

  groupDrawer: {
    deletedTitle: "Group deleted",
    gone: "This group no longer exists",
    deleteTitle: ({ name }) => `Delete ${name}?`,
    membersKeep: "Its members stay in the workspace but lose access that came from this group.",
    nobody: "No one is in this group.",
    oneStopsSharing: "One collection stops being shared with it.",
    manyStopSharing: (n) => `${fmtNum(n)} collections stop being shared with it.`,
    delete: "Delete group",
    deleted: ({ name }) => `Deleted ${name}`,
    editDetails: "Edit details",
    membersTitle: (n) => `Members · ${fmtNum(n)}`,
    addPlaceholder: "Add people by name or email",
    addLabel: "Add people to group",
    add: "Add",
    noOneElse: ({ q }) => `No one else matches “${q}”.`,
    removeFromGroup: ({ name }) => `Remove ${name} from group`,
    emptyManage: "No one is in this group yet. Search above to add people.",
    empty: "No one is in this group yet.",
    notShared: "Not shared with any collection yet. Share from a collection’s Access tab.",
  },

  roles: {
    emptyTitle: "No roles yet",
    emptyDescription: "Roles decide what people can do in this workspace.",
    everyMember: "Every member can ask questions, browse knowledge, contribute documents and send requests.",
    addHint: "Roles add to that.",
    tickHint: "Tick what a role adds; it applies right away.",
    tickLabel: ({ permission, role }) => `${permission} · ${role}`,
    lastPermission: "A role needs at least one permission",
    pickLabel: "Role to show",
    tableLabel: "Roles and permissions",
    permissions: "Permissions",
    partly: "Partly",
    actions: ({ name }) => `Actions for ${name}`,
    delete: "Delete role",
    deleted: ({ name }) => `Deleted ${name}`,
    holders: (n) => `${plural(n, "member")} with this role`,
    blockedTitle: ({ name }) => `Can’t delete ${name} yet`,
    blockedDescription: "Move everyone with this role to another role, then delete it.",
    showMembers: "Show members",
    andMore: (n) => `And ${fmtNum(n)} more`,
  },

  roleForm: {
    createTitle: "Create role",
    renameTitle: "Rename role",
    description: "Everything a member can do, plus what you choose here.",
    namePlaceholder: "e.g. Support lead",
    descriptionPlaceholder: "What people with this role do",
    noneChosen: "Choose at least one permission.",
    create: "Create role",
    save: "Save",
    created: ({ name }) => `Created ${name}`,
    saved: ({ name }) => `Saved ${name}`,
  },

  requests: {
    wants: ({ who, role, collection }) => `${who} wants ${role} access to ${collection}`,
    aCollection: "a collection",
    approved: ({ who, role, collection }) => `${who ?? "This person"} is now ${role} on ${collection ?? "the collection"}`,
    declined: ({ who }) => (who ? `Declined ${who}’s request` : "Request declined"),
    emptyTitle: "No pending requests",
    emptyDescription: "When someone asks for access to a restricted collection, it shows up here.",
    label: ({ who }) => `Access request from ${who}`,
    decline: "Decline",
    approve: "Approve",
    recent: "Recently decided",
    decided: ({ approved, by, when }) => `${approved ? "Approved" : "Declined"}${by ? ` by ${by}` : ""} · ${when}`,
  },
});

export type PeopleText = (typeof peopleText)["vi"];
