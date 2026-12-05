/**
 * The error catalog (preview docs: feedback-design-system.md §7.2, product-language-guidelines.md §4.10 and §4.13):
 * what an API failure says to the person, by `google.rpc.ErrorInfo.reason`, else by status family. Never the server's
 * own message (English, technical, with resource names and IDs), a status code or an internal ID.
 *
 * Pure data and lookups, no imports: `client.ts` builds `describeError()` on it.
 */

/** What to offer next: `retry` the same request, `reload` the page's data, `signIn` again, or nothing (`none`). */
export type ErrorAction = "retry" | "reload" | "signIn" | "none";

export interface DescribedError {
  /** One or two sentences: what happened and what to do. */
  message: string;
  action: ErrorAction;
}

const say = (message: string, action: ErrorAction = "none"): DescribedError => ({ message, action });

/** By `ErrorInfo.reason`. A reason the server sends that is missing here falls back to its status family. */
export const BY_REASON: Readonly<Record<string, DescribedError>> = {
  // Sign-in and accounts
  INVALID_CREDENTIALS: say("Email, tên đăng nhập hoặc mật khẩu không đúng."),
  EMAIL_ALREADY_USED: say("Email này đã có tài khoản. Hãy đăng nhập."),
  USERNAME_ALREADY_USED: say("Tên đăng nhập này đã có người dùng. Hãy chọn tên khác."),
  RESET_TOKEN_INVALID: say("Liên kết này không còn dùng được. Hãy yêu cầu liên kết mới."),
  USER_SUSPENDED: say("Tài khoản này đang bị tạm ngưng. Hãy liên hệ quản trị viên."),
  // Workspaces and membership
  NOT_WORKSPACE_MEMBER: say("Người này không phải là thành viên đang hoạt động của không gian làm việc."),
  MEMBER_SUSPENDED: say("Tư cách thành viên của bạn ở không gian làm việc này đang bị tạm ngưng. Hãy liên hệ quản trị viên."),
  MEMBER_NOT_ACTIVE: say("Thành viên này không còn hoạt động."),
  ALREADY_MEMBER: say("Người này đã là thành viên."),
  LAST_ADMIN: say("Hãy chỉ định thêm một quản trị viên khác trước."),
  SELF_MODIFICATION: say("Bạn không thể tự thay đổi vai trò của mình."),
  ROLE_ESCALATION: say("Bạn không thể cấp quyền cao hơn quyền bạn đang có."),
  ROLE_DELETED: say("Vai trò này đã bị xoá."),
  WORKSPACE_ARCHIVED: say("Không gian làm việc này đã được lưu trữ, nên không thể thay đổi."),
  WORKSPACE_CODE_TAKEN: say("Địa chỉ này đã được dùng. Hãy chọn địa chỉ khác."),
  INVALID_WORKSPACE_STATE: say("Không gian làm việc đang ở trạng thái không cho phép việc này."),
  MODULE_DISABLED: say("Tính năng này đang tắt trong không gian làm việc. Hãy hỏi quản trị viên."),
  // Spaces and requests
  NOT_SPACE_MEMBER: say("Bạn chưa là thành viên của cộng đồng này."),
  LAST_SPACE_LEAD: say("Hãy chỉ định thêm một trưởng nhóm khác trước."),
  SPACE_NOT_OPEN: say("Cộng đồng này không mở tự do. Hãy gửi yêu cầu tham gia."),
  REQUEST_NOT_ELIGIBLE: say("Yêu cầu này không đáp ứng điều kiện của loại yêu cầu."),
  REQUEST_KIND_MISMATCH: say("Loại yêu cầu này không thực hiện được thao tác đó."),
  // Knowledge items
  ETAG_MISMATCH: say("Người khác đã thay đổi mục này. Hãy tải lại để xem thay đổi.", "reload"),
  ASSESSMENT_REVIEW_REQUIRED: say("Tài liệu có cảnh báo: hãy xác nhận kèm ghi chú trước khi công bố."),
  COLLECTION_NOT_EMPTY: say("Kho tài liệu này vẫn còn nội dung."),
  PARENT_DELETED: say("Thư mục chứa mục này đã bị xoá. Hãy khôi phục thư mục trước."),
  TARGET_DELETED: say("Tài liệu này đã bị xoá."),
  TARGET_MOVED: say("Tài liệu này đã được chuyển đi kể từ khi gửi đóng góp."),
  MOVE_INTO_DESCENDANT: say("Không thể chuyển một mục vào chính nó hoặc vào thư mục con của nó."),
  SUBTREE_HAS_FOREIGN_BOUNDARY: say("Trong đó có thư mục bạn không có quyền thay đổi."),
  PERSONAL_COLLECTION: say("Không thể chia sẻ Tệp của tôi."),
  LINK_TARGET_NOT_DOCUMENT: say("Chỉ có thể tạo lối tắt tới một tài liệu."),
  LINK_TARGET_NOT_ALLOWED: say("Không thể tạo lối tắt tới tài liệu này."),
  LINK_TO_OWN_PARENT: say("Tài liệu này đã nằm trong thư mục đó."),
  CONTRIBUTION_OPEN: say("Tài liệu đang có một đóng góp chờ duyệt. Hãy đợi đóng góp đó được xử lý."),
  CANDIDATE_NOT_PROCESSED: say("Hãy xử lý tài liệu trước khi duyệt."),
  CONTENT_NOT_PROCESSED: say("Tài liệu chưa được xử lý xong. Hãy thử lại sau."),
  CONTENT_NOT_AVAILABLE: say("Mục này không có nội dung để xem."),
  CONTENT_VERSION_UNAVAILABLE: say("Phiên bản này của tài liệu không còn."),
  UPLOAD_INCOMPLETE: say("Tệp chưa tải lên xong. Hãy đợi rồi thử lại.", "retry"),
  FILE_TOO_LARGE: say("Tệp quá lớn để tải lên."),
  TOO_LARGE: say("Tệp quá lớn để xử lý."),
  FORMAT_NOT_ALLOWED: say("Định dạng tệp này không được phép ở đây."),
  FORMAT_NOT_SUPPORTED: say("BoMesh chưa đọc được định dạng tệp này."),
  ITEM_TYPE_MISMATCH: say("Nội dung này không cùng loại với tệp đang có."),
  CONVERSATION_ATTACHMENT: say("Tệp đính kèm trong cuộc trò chuyện chỉ nằm trong Tệp của tôi."),
  NO_CHANGES: say("Không có gì thay đổi so với phiên bản trước."),
  // Sharing
  NO_ACCESS: say("Bạn chưa có quyền truy cập. Hãy xin quyền từ người chia sẻ."),
  NOT_IN_AUDIENCE: say("Liên kết này không dành cho tài khoản của bạn."),
  AUDIENCE_CANNOT_READ_SOURCES: say("Người nhận không đọc được các tài liệu mà cuộc trò chuyện này trích dẫn."),
  SHARE_CREATOR_NOT_ALLOWED: say("Người tạo lời mời này không còn quyền chia sẻ nó."),
  CONVERSATION_DELETED: say("Cuộc trò chuyện này đã bị xoá."),
  // Classification
  NO_PUBLISHED_SCHEME: say("Không gian làm việc chưa công bố bộ phân loại nào."),
  CONCEPT_HAS_NARROWER: say("Khái niệm này còn khái niệm con. Hãy chuyển hoặc ngừng dùng chúng trước."),
  CONCEPT_IN_USE: say("Khái niệm này vẫn đang được dùng ở nơi khác."),
  CONCEPT_PUBLISHED: say("Khái niệm đã công bố không xoá được. Hãy ngừng dùng nó."),
  TAXONOMY_INVALID: say("Bộ phân loại có lỗi cần sửa trước khi công bố."),
  TEMPLATE_CONFLICT: say("Thay đổi từ mẫu xung đột với chỉnh sửa của bạn."),
  TEMPLATE_UNPUBLISHED: say("Mẫu này chưa được công bố."),
  NOT_A_FORK: say("Bộ phân loại này không được tạo từ mẫu."),
  // Ingestion and sources
  CONNECTION_NOT_ACTIVE: say("Kết nối tới nguồn này đã hết hạn. Hãy kết nối lại."),
  SOURCE_MANAGED: say("Tài liệu này do nguồn đồng bộ quản lý, nên không sửa trực tiếp được."),
  INGESTION_ALREADY_PAUSED: say("Việc xử lý tài liệu đã được tạm dừng."),
  VISION_MODEL_UNAVAILABLE: say("Chưa có mô hình đọc hình ảnh. Hãy xử lý mà không đọc hình ảnh, hoặc hỏi quản trị viên nền tảng."),
  OPERATION_NOT_CANCELLABLE: say("Việc này không thể dừng được nữa."),
  KNOWLEDGE_GAP_ALREADY_OPEN: say("Khoảng trống kiến thức này đang mở."),
  KNOWLEDGE_GAP_NOT_OPEN: say("Khoảng trống kiến thức này đã được xử lý."),
  // Search and the assistant
  SEARCH_UNAVAILABLE: say("Tìm kiếm đang tạm thời không phản hồi. Hãy thử lại.", "retry"),
  MODEL_STREAM_ERROR: say("Trợ lý không trả lời được. Hãy thử lại.", "retry"),
  AGENT_EXECUTION_FAILED: say("Trợ lý không trả lời được. Hãy thử lại.", "retry"),
  EMPTY_ANSWER: say("Trợ lý không trả lời được. Hãy thử lại.", "retry"),
};

/** By canonical status, when the reason is unknown or absent. */
export const BY_STATUS: Readonly<Record<string, DescribedError>> = {
  UNAVAILABLE: say("Không kết nối được BoMesh. Hãy kiểm tra kết nối rồi thử lại.", "retry"),
  DEADLINE_EXCEEDED: say("BoMesh phản hồi quá lâu. Hãy thử lại.", "retry"),
  PERMISSION_DENIED: say("Bạn không có quyền làm việc này. Hãy hỏi quản trị viên không gian làm việc."),
  NOT_FOUND: say("Mục này không khả dụng. Có thể nó đã được chuyển đi, hoặc bạn không có quyền truy cập."),
  ALREADY_EXISTS: say("Mục này đã có rồi."),
  FAILED_PRECONDITION: say("Chưa thể làm việc này lúc này."),
  ABORTED: say("Người khác đã thay đổi mục này. Hãy tải lại để xem thay đổi.", "reload"),
  INVALID_ARGUMENT: say("Hãy kiểm tra lại thông tin vừa nhập."),
  OUT_OF_RANGE: say("Hãy kiểm tra lại thông tin vừa nhập."),
  RESOURCE_EXHAUSTED: say("Có quá nhiều yêu cầu. Hãy đợi một lát rồi thử lại.", "retry"),
  UNAUTHENTICATED: say("Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để tiếp tục.", "signIn"),
};

export const UNKNOWN_ERROR: DescribedError = say("Đã xảy ra lỗi. Hãy thử lại.", "retry");
