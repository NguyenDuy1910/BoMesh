import { defineMessages } from "@/i18n/messages"; // never `from "."`: the test resolver needs the alias
import { fmtNum } from "@/lib/format";

/**
 * Dự án (Projects): `/projects`, a project's page, the project and conversation ⋯ menus, their name dialogs and the
 * toasts after them. Vietnamese is the source; English says the same for English readers.
 */
const vi = {
  common: {
    cancel: "Hủy",
    rename: "Đổi tên",
    options: ({ name }: { name: string }) => `Tùy chọn cho ${name}`,
  },

  /** Projects kept by the development adapter (the API has none yet). */
  dev: {
    label: "Dữ liệu phát triển",
    tooltip: "Dự án đang được lưu trong trình duyệt này để phát triển. API chưa hỗ trợ dự án.",
    unavailable: "Dự án chưa khả dụng.",
    notFound: "Dự án này không khả dụng.",
  },

  toast: {
    renamed: ({ name }: { name: string }) => `Đã đổi tên thành “${name}”`,
    pinned: "Đã ghim",
    unpinned: "Đã bỏ ghim",
    deleted: ({ name }: { name: string }) => `Đã xóa “${name}”`,
    /** A deleted project's conversations stay in Recent. */
    deletedWithConversations: ({ name, count }: { name: string; count: number }) =>
      `Đã xóa “${name}”. ${fmtNum(count)} cuộc trò chuyện của dự án vẫn nằm trong mục Gần đây.`,
    movedTo: ({ name }: { name: string }) => `Đã chuyển vào “${name}”`,
    removed: "Đã gỡ khỏi dự án",
    created: ({ name }: { name: string }) => `Đã tạo “${name}”`,
    documentsAdded: (n: number) => `Đã thêm ${fmtNum(n)} tài liệu vào dự án`,
  },

  /** `/projects`. */
  list: {
    newProject: "Dự án mới",
    emptyTitle: "Chưa có dự án nào",
    emptyDescription:
      "Dự án gom các cuộc trò chuyện liên quan lại với nhau, kèm các tài liệu mà mọi cuộc trò chuyện mới trong dự án đều dùng. Chỉ bạn thấy được dự án của mình.",
    search: "Tìm dự án",
    /** What "No … match" names. */
    noMatches: "dự án",
  },

  /** A project's page (`/project/{id}`). */
  page: {
    documents: "Tài liệu dự án",
    documentsNote: "Mọi cuộc trò chuyện mới ở đây đều bắt đầu với các tài liệu này",
    add: "Thêm",
    removeDocument: ({ name }: { name: string }) => `Gỡ ${name} khỏi dự án này`,
    addFromKnowledge: "Thêm tài liệu từ mục Tài liệu",
    addDescription: "Mọi cuộc trò chuyện mới ở đây sẽ bắt đầu với các tài liệu này. Không có gì bị sao chép; quy tắc truy cập vẫn được áp dụng.",
    pickerTitle: ({ name }: { name: string }) => `Thêm tài liệu vào ${name}`,
    pickerDescription:
      "Các cuộc trò chuyện mới trong dự án này sẽ bắt đầu với những tài liệu này. Không có gì bị sao chép; quy tắc truy cập vẫn được áp dụng.",
    full: (n: number) => `Dự án này đã có ${fmtNum(n)} tài liệu.`,
    notFound: "Không tìm thấy dự án",
    missingTitle: "Không có dự án này",
    missingDescription: "Có thể nó đã bị xóa hoặc thuộc về người khác.",
    options: "Tùy chọn dự án",
    newChatIn: ({ name }: { name: string }) => `Trò chuyện mới trong ${name}`,
    conversations: "Cuộc trò chuyện",
    noConversations:
      "Các cuộc trò chuyện bạn bắt đầu ở đây sẽ nằm trong dự án này. Bạn cũng có thể chuyển một cuộc trò chuyện vào đây từ menu ⋯ của nó.",
  },

  /** The project and conversation ⋯ menus. */
  menu: {
    deleteProject: "Xóa dự án",
    pin: "Ghim",
    unpin: "Bỏ ghim",
    moveToOther: "Chuyển sang dự án khác",
    moveTo: "Chuyển vào dự án",
    newProject: "Dự án mới…",
    removeFromProject: "Gỡ khỏi dự án",
    deleteConversation: "Xóa cuộc trò chuyện",
  },

  /** New project and Rename dialogs. */
  dialog: {
    nameRequired: "Nhập tên.",
    duplicate: "Bạn đã có một dự án với tên này.",
    renameConversation: "Đổi tên cuộc trò chuyện",
    create: "Tạo dự án",
    renameProject: "Đổi tên dự án",
    moveHint: ({ title }: { title: string }) => `“${title}” sẽ được chuyển vào dự án này.`,
    private: "Chỉ bạn mới thấy các dự án của mình.",
    createDescription: "Gom các cuộc trò chuyện liên quan lại với nhau, cùng tài liệu mà mọi cuộc trò chuyện mới sẽ bắt đầu từ đó.",
    name: "Tên",
    placeholder: "VD: Rà soát quyền truy cập hằng quý",
  },
};

export const projectsText = defineMessages(vi, {
  common: {
    cancel: "Cancel",
    rename: "Rename",
    options: ({ name }) => `Options for ${name}`,
  },

  dev: {
    label: "Development data",
    tooltip: "Projects are kept in this browser for development. The API doesn’t support projects yet.",
    unavailable: "Projects aren’t available yet.",
    notFound: "This project isn’t available.",
  },

  toast: {
    renamed: ({ name }) => `Renamed to “${name}”`,
    pinned: "Pinned",
    unpinned: "Unpinned",
    deleted: ({ name }) => `Deleted “${name}”`,
    deletedWithConversations: ({ name, count }) =>
      `Deleted “${name}”. ${count === 1 ? "Its conversation stays" : `Its ${fmtNum(count)} conversations stay`} in Recent.`,
    movedTo: ({ name }) => `Moved to “${name}”`,
    removed: "Removed from project",
    created: ({ name }) => `Created “${name}”`,
    documentsAdded: (n) => `Added ${n === 1 ? "1 document" : `${fmtNum(n)} documents`} to the project`,
  },

  list: {
    newProject: "New project",
    emptyTitle: "No projects yet",
    emptyDescription:
      "A project keeps related conversations together, with the documents every new conversation in it uses. Only you can see your projects.",
    search: "Search projects",
    noMatches: "projects",
  },

  page: {
    documents: "Project documents",
    documentsNote: "Every new conversation here starts with these documents",
    add: "Add",
    removeDocument: ({ name }) => `Remove ${name} from this project`,
    addFromKnowledge: "Add documents from Knowledge",
    addDescription: "Every new conversation here will start with these documents. Nothing is copied; access rules still apply.",
    pickerTitle: ({ name }) => `Add documents to ${name}`,
    pickerDescription: "New conversations in this project will start with these documents. Nothing is copied; access rules still apply.",
    full: (n) => `This project already has ${fmtNum(n)} documents.`,
    notFound: "Project not found",
    missingTitle: "This project isn’t available",
    missingDescription: "It may have been deleted, or it belongs to someone else.",
    options: "Project options",
    newChatIn: ({ name }) => `New chat in ${name}`,
    conversations: "Conversations",
    noConversations: "Conversations you start here stay in this project. You can also move one here from its ⋯ menu.",
  },

  menu: {
    deleteProject: "Delete project",
    pin: "Pin",
    unpin: "Unpin",
    moveToOther: "Move to another project",
    moveTo: "Move to project",
    newProject: "New project…",
    removeFromProject: "Remove from project",
    deleteConversation: "Delete conversation",
  },

  dialog: {
    nameRequired: "Enter a name.",
    duplicate: "You already have a project with this name.",
    renameConversation: "Rename conversation",
    create: "Create project",
    renameProject: "Rename project",
    moveHint: ({ title }) => `“${title}” will move into this project.`,
    private: "Only you can see your projects.",
    createDescription: "Keep related conversations together, with the documents every new conversation starts from.",
    name: "Name",
    placeholder: "e.g. Quarterly access review",
  },
});
