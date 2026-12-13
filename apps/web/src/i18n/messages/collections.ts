import { defineMessages } from "@/i18n/messages"; // never `from "."`: the test resolver needs the alias
import { fmtNum, plural } from "@/lib/format";

type Role = "viewer" | "editor" | "owner";

/**
 * Collections (Knowledge Studio → Collections, a collection's Contents, Access and Settings, its folders, sharing and
 * access requests). Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  common: {
    cancel: "Hủy",
    save: "Lưu",
    open: "Mở",
    name: "Tên",
    description: "Mô tả",
    optional: "(không bắt buộc)",
    details: "Chi tiết",
    /** A person whose name isn't known. */
    someone: "Ai đó",
    /** A group whose name isn't known. */
    group: "Nhóm",
    remove: ({ name }: { name: string }) => `Gỡ ${name}`,
    add: ({ name }: { name: string }) => `Thêm ${name}`,
    roleOf: ({ name }: { name: string }) => `Vai trò của ${name}`,
    created: ({ name }: { name: string }) => `Đã tạo “${name}”`,
    moveTo: "Chuyển đến…",
    addAtLeastOne: "Thêm ít nhất một người hoặc nhóm.",
    noOneCalled: ({ q }: { q: string }) => `Không có ai tên “${q}” trong không gian làm việc này.`,
  },

  /** Name checks of a collection and of a folder (preview `nameError`, `folderNameError`). */
  nameErrors: {
    required: "Nhập tên.",
    tooLong: (max: number) => `Dùng tối đa ${max} ký tự.`,
    collectionTaken: ({ name }: { name: string }) => `“${name}” đã tồn tại. Hãy chọn tên khác.`,
    folderTaken: ({ name }: { name: string }) => `“${name}” đã có ở đây. Hãy chọn tên khác.`,
  },

  roles: {
    viewer: { label: "Người xem", desc: "Có thể tìm kiếm và đọc tài liệu trong đó." },
    editor: { label: "Người chỉnh sửa", desc: "Có thể thêm tài liệu và sửa thông tin tài liệu." },
    owner: { label: "Chủ sở hữu", desc: "Có thể duyệt tài liệu chờ duyệt, quản lý quyền truy cập và cài đặt." },
  },

  /** General access: chip label and the sentence under General access (preview `KB_ACCESS`, `kbAccessDesc`). */
  access: {
    personal: { label: "Chỉ bạn", long: "Chỉ bạn mới thấy nội dung này." },
    workspace: {
      label: "Mọi thành viên",
      long: ({ name }: { name: string }) => `Mọi thành viên của ${name} đều tìm thấy và hỏi được về nội dung này.`,
      /** While the workspace is public, anyone who joins it is a member too. */
      longPublic: ({ name }: { name: string }) =>
        `Mọi thành viên của ${name} đều tìm thấy và hỏi được về nội dung này, kể cả người tự tham gia khi không gian làm việc đang công khai.`,
      /** Stands in for the workspace's name when it has none. */
      unnamed: "không gian làm việc",
    },
    private: { label: "Riêng tư", long: "Chỉ chủ sở hữu của nó." },
    restricted: { label: "Hạn chế", long: "Chỉ những người và nhóm bạn thêm." },
  },

  /** Import folders: what's wrong with the JSON file (`folderTree.ts`); `at` is a JSON path like `$.folders[2]`. */
  folderFile: {
    notJson: "Tệp không phải JSON hợp lệ.",
    notList: "Tệp phải là một danh sách thư mục, hoặc một đối tượng có danh sách “folders”.",
    noName: ({ at }: { at: string }) => `Thư mục tại ${at} không có tên.`,
    descriptionNotText: ({ at }: { at: string }) => `Mô tả tại ${at} không phải văn bản.`,
    descriptionTooLong: ({ at }: { at: string }) => `Mô tả tại ${at} dài hơn 2.000 ký tự.`,
    foldersNotList: ({ at }: { at: string }) => `Mục “folders” tại ${at} không phải danh sách.`,
    empty: "Tệp không có thư mục nào.",
    tooMany: "Tệp có hơn 1.000 thư mục. Hãy tách thành các tệp nhỏ hơn.",
    /** The downloadable template: sample folders in the interface language. */
    template: {
      faculty: "Khoa Kỹ thuật",
      facultyDescription: "Hiển thị trên bản đồ tài liệu khi có người chọn thư mục này.",
      slides: "Slide bài giảng",
      exams: "Đề thi & đáp án",
      examsDescription: "Không bắt buộc: mô tả cho từng thư mục.",
      forms: "Biểu mẫu",
    },
  },

  /** Toasts of collection and folder operations (`operations.ts`). */
  operations: {
    archived: ({ name }: { name: string }) => `Đã lưu trữ “${name}”`,
    folderSaved: "Đã lưu thư mục",
    moved: ({ name, to }: { name: string; to: string }) => `Đã di chuyển “${name}” đến ${to}`,
    /** A removed folder; what was in it moved up to `to`. */
    removed: ({ name, docs, folders, to }: { name: string; docs: number; folders: number; to: string }) => {
      const what = [docs && plural(docs, "document"), folders && plural(folders, "folder")].filter(Boolean).join(" và ");
      return `Đã xóa “${name}”${what ? `. ${what} trong đó đã được chuyển sang ${to}` : ""}`;
    },
    accessSaved: "Đã lưu quyền truy cập",
    restricted: ({ name }: { name: string }) => `Giờ chỉ những người bạn thêm mới đọc được “${name}”`,
    /** Back to the access above: `sameAs` is the folder or collection above, `who` who reads it. */
    inherited: ({ name, sameAs, who }: { name: string; sameAs: string; who: string }) => `“${name}” lại có cùng quyền truy cập với ${sameAs}: ${who}`,
  },

  /** Title of the access request sent to the owners. */
  requestTitle: ({ name }: { name: string }) => `Quyền truy cập ${name}`,

  /** Knowledge Studio → Collections. */
  list: {
    sorts: { updated: "Mới cập nhật", name: "Tên", docs: "Nhiều tài liệu nhất" },
    create: "Tạo kho tài liệu",
    emptyTitle: "Tạo kho tài liệu đầu tiên",
    emptyDescription:
      "Kho tài liệu quyết định ai được đọc tài liệu của một nhóm hay bộ phận. Tài liệu từ nguồn dữ liệu và tệp tải lên đều được đưa vào một kho tài liệu.",
    sampleData: "Dữ liệu mẫu",
    sampleDataTip: "Không gian làm việc này chứa nội dung minh họa hư cấu.",
    search: "Tìm kiếm kho tài liệu",
    access: "Quyền truy cập",
    /** No matches: “Không có {noMatches} phù hợp”. */
    noMatches: "kho tài liệu",
    noDescription: "Không có mô tả",
    linkedTip: "Tài liệu từ kho tài liệu khác hiển thị ở đây mà không cần sao chép",
    linked: (n: number) => `${fmtNum(n)} liên kết`,
  },

  /** A collection's page (`/studio/collections/[id]`). */
  page: {
    unavailable: "Không khả dụng",
    unavailableTitle: "Kho tài liệu này không khả dụng",
    unavailableDescription: "Kho này có thể đã được lưu trữ, hoặc bạn không quản lý nó.",
    goToCollections: "Đến Kho tài liệu",
    tabs: { contents: "Nội dung", access: "Quyền truy cập" },
    sections: "Các phần của kho tài liệu",
    inReview: (n: number) => `${plural(n, "submission")} đang chờ duyệt`,
    failed: (n: number) => `${plural(n, "document")} không xử lý được`,
    show: "Hiển thị",
    review: (n: number) => `Duyệt ${fmtNum(n)}`,
    openInDocuments: "Mở trong Tài liệu",
    openInKnowledge: "Mở trong mục Tài liệu",
    addSource: "Thêm nguồn dữ liệu",
    copyLink: "Sao chép liên kết",
    addDocuments: "Thêm tài liệu",
    more: "Thêm",
    actionsFor: ({ name }: { name: string }) => `Thao tác cho ${name}`,
  },

  /** Contents: the folder tree, the open folder's folders and documents, and who reads them. */
  contents: {
    folders: "Thư mục",
    collapse: ({ name }: { name: string }) => `Thu gọn ${name}`,
    expand: ({ name }: { name: string }) => `Mở rộng ${name}`,
    manageAccess: "Quản lý quyền truy cập",
    ownAccess: ({ names }: { names: string }) => `Quyền truy cập riêng: ${names || "chưa có ai"}`,
    othersCantSee: ({ name }: { name: string }) => `Những người đọc khác của ${name} không xem được.`,
    /** Link to the folder above that decides access. */
    setThere: "đặt tại đó",
    sameAsCollection: ({ who }: { who: string }) => `Giống kho tài liệu: ${who}`,
    restrictAccess: "Giới hạn quyền truy cập",
    topLevel: "Cấp cao nhất",
    peopleWithAccess: ({ name }: { name: string }) => `Những người có quyền truy cập ${name}`,
    removeTitle: ({ name }: { name: string }) => `Gỡ “${name}”?`,
    removeDescription: ({ to, who }: { to: string; who: string }) =>
      `Nội dung bên trong sẽ di chuyển đến ${to} và mất quyền truy cập riêng của thư mục này: ${who} sẽ đọc được.`,
    removeFolder: "Gỡ thư mục",
    editDetails: "Sửa chi tiết…",
    manageAccessMenu: "Quản lý quyền truy cập…",
    restrictAccessMenu: "Giới hạn quyền truy cập…",
    status: "Trạng thái",
    updated: "Đã cập nhật",
    /** A folder row's kind. */
    folder: "Thư mục",
    ownAccessShort: "Quyền truy cập riêng",
    location: "Vị trí",
    folderActions: "Thao tác với thư mục",
    newFolder: "Thư mục mới",
    moreWays: "Cách khác để thêm thư mục",
    importJson: "Nhập thư mục từ JSON…",
    search: ({ name }: { name: string }) => `Tìm kiếm ${name}`,
    noMatch: ({ q }: { q: string }) => `Không có gì tên “${q}”`,
    noMatchDescription: "Tìm kiếm trong mọi thư mục của kho tài liệu này.",
    emptyFolder: "Thư mục này trống",
    emptyHere: "Chưa có gì ở đây",
    emptyDescription: "Thêm tài liệu vào đây, hoặc tạo thư mục để sắp xếp chúng.",
    table: "Thư mục và tài liệu",
  },

  /** Access tab: access requests, general access, people and groups. */
  accessTab: {
    nowRole: ({ name, role }: { name: string; role: Role }) =>
      `${name} hiện là ${role === "owner" ? "chủ sở hữu" : role === "editor" ? "người chỉnh sửa" : "người xem"}`,
    needsOwner: "Mỗi kho tài liệu cần có chủ sở hữu. Hãy đặt người khác làm chủ sở hữu trước.",
    lastOwner: "Không gỡ được chủ sở hữu cuối cùng. Hãy đặt người khác làm chủ sở hữu trước.",
    removeSelfTitle: "Tự gỡ quyền truy cập?",
    removeSelfAdmin: "Bạn vẫn quản lý được với vai trò quản trị viên không gian làm việc.",
    removeSelf: "Bạn sẽ không thể mở trừ khi có người chia sẻ lại.",
    removeConfirm: "Gỡ",
    removed: ({ name }: { name: string }) => `Đã gỡ ${name}`,
    /** Who a decision toast names when the requester's name isn't known. */
    request: "yêu cầu",
    approved: ({ who }: { who: string }) => `Đã phê duyệt ${who}`,
    declined: ({ who }: { who: string }) => `Đã từ chối ${who}`,
    asked: (n: number) => `${plural(n, "person")} đã yêu cầu quyền truy cập`,
    decideInPeople: "Bạn xử lý yêu cầu truy cập của mọi kho tài liệu trong mục Người dùng & phân quyền.",
    openRequests: "Mở các yêu cầu truy cập",
    decline: "Từ chối",
    approve: "Phê duyệt",
    general: "Quyền truy cập chung",
    people: "Người và nhóm",
    adminsAlways: "Quản trị viên không gian làm việc luôn có thể quản lý mọi kho tài liệu.",
    inviteLinks: "Liên kết mời",
    share: "Chia sẻ",
    /** After your own name in the list. */
    you: "(bạn)",
    noSharesTitle: "Chưa chia sẻ với ai",
    noSharesDescription: "Chia sẻ để cấp quyền chỉnh sửa hoặc chủ sở hữu.",
    sharedWith: ({ names }: { names: readonly string[] }) => `Đã chia sẻ với ${names.length === 1 ? names[0] : `${names.length} người và nhóm`}`,
  },

  /** Share a collection (preview `M['kb-share']`). */
  share: {
    title: "Chia sẻ",
    description: "Cấp quyền cho người hoặc nhóm. Họ mở được ngay.",
    adminsAlways: "Quản trị viên luôn quản lý được.",
    shareWith: (n: number) => `Chia sẻ với ${n}`,
    peopleOrGroups: "Người hoặc nhóm",
    searchPlaceholder: "Tìm theo tên hoặc email",
    everyoneHasAccess: "Mọi thành viên đều đã có quyền truy cập.",
    role: "Vai trò",
  },

  /** New collection (preview `M['kb-create']`). */
  create: {
    title: "Tạo kho tài liệu",
    description: "Nơi chứa tài liệu của một nhóm hoặc một chủ đề. Tiếp theo, hãy thêm tệp hoặc kết nối nguồn dữ liệu.",
    youOwnIt: "Bạn sẽ là chủ sở hữu. Bạn có thể đổi quyền truy cập bất cứ lúc nào.",
    contribute: "Gửi tài liệu",
    namePlaceholder: "VD: Runbook thanh toán",
    descriptionPlaceholder: "VD: Runbook cho các kênh thanh toán",
    descriptionHint: "Cho mọi người biết họ có thể hỏi về điều gì.",
    whoCanSee: "Ai có thể xem",
  },

  /** Settings tab. */
  settings: {
    saved: "Đã lưu thay đổi",
    detailsDescription: "Hiển thị trong bộ lọc Tra cứu và khi mọi người chọn phạm vi để hỏi.",
    archive: "Lưu trữ kho tài liệu",
    archiveDescription: (n: number) =>
      `${n ? `Gỡ kho tài liệu này và ${plural(n, "document")} khỏi câu trả lời và tìm kiếm cho mọi người.` : "Gỡ với mọi người."} Bạn có thể hoàn tác ngay sau đó.`,
  },

  /** New folder, folder details and a folder's own access. */
  folder: {
    detailsTitle: "Chi tiết thư mục",
    newTitle: "Thư mục mới",
    in: ({ where }: { where: string }) => `Trong ${where}`,
    readableBy: ({ who }: { who: string }) => `Người đọc được: ${who}`,
    create: "Tạo thư mục",
    namePlaceholder: "VD: Khiếu nại giao dịch",
    descriptionPlaceholder: "VD: Bộ chứng từ và mã lý do cho tra soát thẻ",
    descriptionHint: "Hiện trên Trang chủ khi có người chọn nó.",
    whoReads: ({ name }: { name: string }) => `Ai đọc được “${name}”`,
    giveOwnAccess: ({ name }: { name: string }) => `Đặt quyền truy cập riêng cho “${name}”`,
    accessDescription: ({ above }: { above: string }) =>
      `Chỉ những người và nhóm dưới đây đọc được thư mục này và mọi thứ bên trong. Người đọc được ${above} không xem được bên trong nếu chưa được thêm vào đây. Quản trị viên không gian làm việc luôn xem được.`,
    useCollectionAccess: "Dùng quyền truy cập của kho tài liệu",
    restrict: "Giới hạn thư mục",
    addPeople: "Thêm người hoặc nhóm",
  },

  /** Import folders from a JSON file (preview `M['kb-folder-import']`). */
  importFolders: {
    templateDownloaded: "Đã tải mẫu",
    chooseJson: "Hãy chọn một tệp JSON.",
    title: "Nhập thư mục từ JSON",
    description: ({ where }: { where: string }) =>
      `Tạo cây thư mục trong ${where}. Các thư mục đã có được giữ nguyên, và bạn kiểm tra mọi thay đổi trước khi áp dụng.`,
    nothingUntilImport: "Chưa có gì thay đổi cho đến khi bạn nhập.",
    /** Drop zone: the lead, then the highlighted link that opens the file picker. */
    drop: "Thả tệp JSON vào đây hoặc",
    browse: "chọn tệp",
    dropHint: "Mỗi thư mục có tên, có thể kèm mô tả và các thư mục con",
    downloadTemplate: "Tải mẫu",
    created: (n: number) => `Đã tạo ${plural(n, "folder")}`,
    untitled: "Chưa đặt tên",
    checkFailed: "Không kiểm tra được các thay đổi",
    skipped: (n: number) => `${plural(n, "folder")} sẽ bị bỏ qua`,
    nothingToChange: "Không có gì thay đổi",
    restAlreadyHere: "Các thư mục còn lại trong tệp đều đã có ở đây.",
    allAlreadyHere: "Mọi thư mục trong tệp đều đã có ở đây.",
    toCreate: "Thư mục sẽ tạo",
    /** Followed by where the folders go and who reads it. */
    usesAccessOf: "Thư mục mới dùng quyền truy cập của",
    alreadyThere: (n: number) => `${plural(n, "folder")} đã có.`,
    importAdds: "Nhập sẽ thêm các thư mục mới bên dưới.",
    checkTitle: "Kiểm tra thay đổi",
    back: "Quay lại",
    close: "Đóng",
    importN: (n: number) => `Nhập ${plural(n, "folder")}`,
    import: "Nhập",
    chooseAnother: "Chọn tệp khác",
  },

  /** Request access to a locked collection (preview `M['kb-request']`). */
  request: {
    reasonRequired: "Cho chủ sở hữu biết lý do bạn cần quyền truy cập.",
    sent: ({ name }: { name: string }) => `Đã gửi yêu cầu đến chủ sở hữu của ${name}`,
    title: "Yêu cầu quyền truy cập",
    description: ({ name }: { name: string }) => `Hãy đề nghị chủ sở hữu ${name} chia sẻ với bạn.`,
    send: "Gửi yêu cầu",
    accessYouNeed: "Quyền truy cập bạn cần",
    reason: "Lý do",
    reasonPlaceholder: "VD: Tôi cần giờ chốt quyết toán để rà soát sự cố",
    reasonHint: "Chủ sở hữu sẽ thấy nội dung này cùng yêu cầu của bạn.",
    pending: "Đang chờ",
    off: "Yêu cầu quyền truy cập đang tắt trong không gian làm việc này. Hãy hỏi trực tiếp chủ sở hữu.",
  },
};

export const collectionsText = defineMessages(vi, {
  common: {
    cancel: "Cancel",
    save: "Save",
    open: "Open",
    name: "Name",
    description: "Description",
    optional: "(optional)",
    details: "Details",
    someone: "Someone",
    group: "Group",
    remove: ({ name }) => `Remove ${name}`,
    add: ({ name }) => `Add ${name}`,
    roleOf: ({ name }) => `Role for ${name}`,
    created: ({ name }) => `Created “${name}”`,
    moveTo: "Move to…",
    addAtLeastOne: "Add at least one person or group.",
    noOneCalled: ({ q }) => `No one called “${q}” in this workspace.`,
  },

  nameErrors: {
    required: "Enter a name.",
    tooLong: (max) => `Use ${max} characters or fewer.`,
    collectionTaken: ({ name }) => `“${name}” already exists. Choose another name.`,
    folderTaken: ({ name }) => `“${name}” is already here. Choose another name.`,
  },

  roles: {
    viewer: { label: "Viewer", desc: "Can search and read its documents." },
    editor: { label: "Editor", desc: "Can add documents and edit their details." },
    owner: { label: "Owner", desc: "Can review submissions and manage access and settings." },
  },

  access: {
    personal: { label: "Only you", long: "Only you can see this." },
    workspace: {
      label: "All members",
      long: ({ name }) => `All members of ${name} can find it and ask about it.`,
      longPublic: ({ name }) => `All members of ${name} can find it and ask about it, including anyone who joins while it’s public.`,
      unnamed: "the workspace",
    },
    private: { label: "Private", long: "Only its owners." },
    restricted: { label: "Restricted", long: "Only the people and groups you add." },
  },

  folderFile: {
    notJson: "The file isn’t valid JSON.",
    notList: "The file must be a list of folders, or an object with a “folders” list.",
    noName: ({ at }) => `The folder at ${at} has no name.`,
    descriptionNotText: ({ at }) => `The description at ${at} isn’t text.`,
    descriptionTooLong: ({ at }) => `The description at ${at} is longer than 2,000 characters.`,
    foldersNotList: ({ at }) => `The “folders” entry at ${at} isn’t a list.`,
    empty: "The file has no folders.",
    tooMany: "The file has more than 1,000 folders. Split it into smaller files.",
    template: {
      faculty: "Faculty of Engineering",
      facultyDescription: "Shown on the knowledge map when someone selects this folder.",
      slides: "Lecture slides",
      exams: "Exams & answers",
      examsDescription: "Optional: a description for each folder.",
      forms: "Forms",
    },
  },

  operations: {
    archived: ({ name }) => `Archived “${name}”`,
    folderSaved: "Folder saved",
    moved: ({ name, to }) => `Moved “${name}” to ${to}`,
    removed: ({ name, docs, folders, to }) => {
      const what = [docs && plural(docs, "document"), folders && plural(folders, "folder")].filter(Boolean).join(" and ");
      return `Removed “${name}”${what ? `. Its ${what} moved to ${to}` : ""}`;
    },
    accessSaved: "Access saved",
    restricted: ({ name }) => `Only the people you added can read “${name}” now`,
    inherited: ({ name, sameAs, who }) => `“${name}” has the same access as ${sameAs} again: ${who}`,
  },

  requestTitle: ({ name }) => `Access to ${name}`,

  list: {
    sorts: { updated: "Recently updated", name: "Name", docs: "Most documents" },
    create: "Create collection",
    emptyTitle: "Create your first collection",
    emptyDescription: "A collection decides who can read a team’s or a function’s documents. Sources and uploads land in one.",
    sampleData: "Sample data",
    sampleDataTip: "This workspace holds fictional demo content.",
    search: "Search collections",
    access: "Access",
    noMatches: "collections",
    noDescription: "No description",
    linkedTip: "Documents from other collections shown here without a copy",
    linked: (n) => `${fmtNum(n)} linked`,
  },

  page: {
    unavailable: "Unavailable",
    unavailableTitle: "This collection isn’t available",
    unavailableDescription: "It may have been archived, or you don’t manage it.",
    goToCollections: "Go to Collections",
    tabs: { contents: "Contents", access: "Access" },
    sections: "Collection sections",
    inReview: (n) => `${plural(n, "submission")} waiting for review`,
    failed: (n) => `${plural(n, "document")} couldn’t be processed`,
    show: "Show",
    review: (n) => `Review ${fmtNum(n)}`,
    openInDocuments: "Open in Documents",
    openInKnowledge: "Open in Knowledge",
    addSource: "Add source",
    copyLink: "Copy link",
    addDocuments: "Add documents",
    more: "More",
    actionsFor: ({ name }) => `Actions for ${name}`,
  },

  contents: {
    folders: "Folders",
    collapse: ({ name }) => `Collapse ${name}`,
    expand: ({ name }) => `Expand ${name}`,
    manageAccess: "Manage access",
    ownAccess: ({ names }) => `Own access: ${names || "no one yet"}`,
    othersCantSee: ({ name }) => `Other readers of ${name} don’t see it.`,
    setThere: "set there",
    sameAsCollection: ({ who }) => `Same as the collection: ${who}`,
    restrictAccess: "Restrict access",
    topLevel: "Top level",
    peopleWithAccess: ({ name }) => `People with access to ${name}`,
    removeTitle: ({ name }) => `Remove “${name}”?`,
    removeDescription: ({ to, who }) => `What’s in it moves to ${to} and loses this folder’s own access: ${who} will be able to read it.`,
    removeFolder: "Remove folder",
    editDetails: "Edit details…",
    manageAccessMenu: "Manage access…",
    restrictAccessMenu: "Restrict access…",
    status: "Status",
    updated: "Updated",
    folder: "Folder",
    ownAccessShort: "Own access",
    location: "Location",
    folderActions: "Folder actions",
    newFolder: "New folder",
    moreWays: "More ways to add folders",
    importJson: "Import folders from JSON…",
    search: ({ name }) => `Search ${name}`,
    noMatch: ({ q }) => `Nothing called “${q}”`,
    noMatchDescription: "Search looks through every folder of this collection.",
    emptyFolder: "This folder is empty",
    emptyHere: "Nothing here yet",
    emptyDescription: "Add documents here, or make a folder to organize them.",
    table: "Folders and documents",
  },

  accessTab: {
    nowRole: ({ name, role }) => `${name} is now ${role === "owner" ? "an owner" : role === "editor" ? "an editor" : "a viewer"}`,
    needsOwner: "Every collection needs an owner. Make someone else an owner first.",
    lastOwner: "You can’t remove the last owner. Make someone else an owner first.",
    removeSelfTitle: "Remove your access?",
    removeSelfAdmin: "You’ll still manage it as a workspace admin.",
    removeSelf: "You won’t be able to open it unless someone shares it again.",
    removeConfirm: "Remove",
    removed: ({ name }) => `Removed ${name}`,
    request: "request",
    approved: ({ who }) => `Approved ${who}`,
    declined: ({ who }) => `Declined ${who}`,
    asked: (n) => `${plural(n, "person")} asked for access`,
    decideInPeople: "You decide access requests for every collection in People.",
    openRequests: "Open access requests",
    decline: "Decline",
    approve: "Approve",
    general: "General access",
    people: "People and groups",
    adminsAlways: "Workspace admins can always manage every collection.",
    inviteLinks: "Invite links",
    share: "Share",
    you: "(you)",
    noSharesTitle: "Not shared with anyone yet",
    noSharesDescription: "Share it to give people edit or owner rights.",
    sharedWith: ({ names }) => `Shared with ${names.length === 1 ? names[0] : `${fmtNum(names.length)} people and groups`}`,
  },

  share: {
    title: "Share",
    description: "Give people or groups access. They can open it right away.",
    adminsAlways: "Admins can always manage it.",
    shareWith: (n) => `Share with ${fmtNum(n)}`,
    peopleOrGroups: "People or groups",
    searchPlaceholder: "Search by name or email",
    everyoneHasAccess: "Every member already has access.",
    role: "Role",
  },

  create: {
    title: "Create collection",
    description: "A home for a team’s or a subject’s documents. Add files or connect a source next.",
    youOwnIt: "You’ll be its owner. You can change access any time.",
    contribute: "Contribute",
    namePlaceholder: "e.g. Payments runbooks",
    descriptionPlaceholder: "e.g. Runbooks for the payment rails",
    descriptionHint: "Tells people what they can ask about.",
    whoCanSee: "Who can see it",
  },

  settings: {
    saved: "Changes saved",
    detailsDescription: "Shown in Browse filters and when people choose what to ask about.",
    archive: "Archive collection",
    archiveDescription: (n) =>
      `${n ? `Removes it and its ${plural(n, "document")} from answers and search for everyone.` : "Removes it for everyone."} You can undo right after.`,
  },

  folder: {
    detailsTitle: "Folder details",
    newTitle: "New folder",
    in: ({ where }) => `In ${where}`,
    readableBy: ({ who }) => `Readable by: ${who}`,
    create: "Create folder",
    namePlaceholder: "e.g. Transaction disputes",
    descriptionPlaceholder: "e.g. Evidence packs and reason codes for card disputes",
    descriptionHint: "Shown on Home when someone selects it.",
    whoReads: ({ name }) => `Who can read “${name}”`,
    giveOwnAccess: ({ name }) => `Give “${name}” its own access`,
    accessDescription: ({ above }) =>
      `Only the people and groups below can read this folder and everything in it. People who can read ${above} don’t see inside unless they’re added here. Workspace admins always can.`,
    useCollectionAccess: "Use the collection’s access",
    restrict: "Restrict folder",
    addPeople: "Add people or groups",
  },

  importFolders: {
    templateDownloaded: "Template downloaded",
    chooseJson: "Choose a JSON file.",
    title: "Import folders from JSON",
    description: ({ where }) => `Create a folder tree in ${where}. Folders already there are kept, and you check every change before it’s applied.`,
    nothingUntilImport: "Nothing changes until you import.",
    drop: "Drop a JSON file here or",
    browse: "browse",
    dropHint: "Each folder has a name, and can have a description and folders of its own",
    downloadTemplate: "Download template",
    created: (n) => `Created ${plural(n, "folder")}`,
    untitled: "Untitled",
    checkFailed: "Couldn’t check the changes",
    skipped: (n) => `${plural(n, "folder")} will be skipped`,
    nothingToChange: "Nothing to change",
    restAlreadyHere: "The other folders in the file are already here.",
    allAlreadyHere: "Every folder in the file is already here.",
    toCreate: "New folders",
    usesAccessOf: "New folders use the access of",
    alreadyThere: (n) => `${plural(n, "folder")} already there.`,
    importAdds: "Import adds the new folders below.",
    checkTitle: "Check the changes",
    back: "Back",
    close: "Close",
    importN: (n) => `Import ${plural(n, "folder")}`,
    import: "Import",
    chooseAnother: "Choose another file",
  },

  request: {
    reasonRequired: "Tell the owners why you need access.",
    sent: ({ name }) => `Request sent to the owners of ${name}`,
    title: "Request access",
    description: ({ name }) => `Ask the owners of ${name} to share it with you.`,
    send: "Send request",
    accessYouNeed: "Access you need",
    reason: "Reason",
    reasonPlaceholder: "e.g. I need the settlement cut-off times for an incident review",
    reasonHint: "The owners see this with your request.",
    pending: "Pending",
    off: "Access requests are off in this workspace. Ask the owners directly.",
  },
});
