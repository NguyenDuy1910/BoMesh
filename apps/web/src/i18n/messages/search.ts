import { defineMessages } from "@/i18n/messages";

/** Search (`/search`): a grouped overview of one query. Vietnamese is the source; English says the same for English readers. */
const vi = {
  label: "Tìm kiếm",
  placeholder: "Tìm tài liệu, kho tài liệu và cuộc trò chuyện",
  /** Same wording as Browse and ⌘K: "Hỏi AI", answered with sources. */
  askAi: "Hỏi AI",
  withSources: "Trả lời kèm nguồn",
  emptyTitle: "Tìm kiếm trong không gian làm việc",
  emptyDesc: "Tìm tài liệu theo tên hoặc nội dung, kho tài liệu và các cuộc trò chuyện trước đây.",
  /** Result groups. */
  group: {
    /** "Thành viên", not the People area's name. */
    people: "Thành viên",
    docs: "Tài liệu",
    kbs: "Kho tài liệu",
    convs: "Cuộc trò chuyện",
  },
  understood: "Hiểu là",
  locked: "Đã khóa",
  newConversation: "Cuộc trò chuyện mới",
  noResults: ({ q }: { q: string }) => `Không có kết quả cho “${q}”`,
  noResultsDesc: "Hãy thử từ khác, hoặc hỏi AI ở trên — trợ lý trả lời từ mọi thứ bạn có quyền truy cập.",
  clear: "Xóa tìm kiếm",
  allResults: "Tất cả kết quả",
  /** `count` arrives formatted ("1.234", "20+"). */
  seeAllInKnowledge: ({ count }: { count: string }) => `Xem tất cả ${count} trong mục Tài liệu`,
  openInKnowledge: "Mở trong mục Tài liệu",
  seeAll: ({ count }: { count: string }) => `Xem tất cả ${count}`,
};

export const searchText = defineMessages(vi, {
  label: "Search",
  placeholder: "Search documents, collections and conversations",
  askAi: "Ask AI",
  withSources: "Answered with sources",
  emptyTitle: "Search your workspace",
  emptyDesc: "Find documents by name or content, collections and past conversations.",
  group: {
    people: "Members",
    docs: "Documents",
    kbs: "Collections",
    convs: "Conversations",
  },
  understood: "Understood as",
  locked: "Locked",
  newConversation: "New conversation",
  noResults: ({ q }) => `No results for “${q}”`,
  noResultsDesc: "Try different words, or ask AI above — it answers from everything you can access.",
  clear: "Clear search",
  allResults: "All results",
  seeAllInKnowledge: ({ count }) => `See all ${count} in Knowledge`,
  openInKnowledge: "Open in Knowledge",
  seeAll: ({ count }) => `See all ${count}`,
});
