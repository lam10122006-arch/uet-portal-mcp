# UET Portal MCP

Máy chủ MCP cục bộ kết nối với Codex qua `stdio`. Bạn có thể xem môn học, bài tập và thông báo, nộp bài hoặc đăng phản hồi trong phạm vi quyền Canvas của tài khoản. [Cổng UET-LMS](https://portal.uet.vnu.edu.vn/)

## Cài plugin từ GitHub trên Windows

Cần Git, Node.js 22.1 trở lên và Codex CLI hỗ trợ `codex plugin`. Mở PowerShell trên máy chạy Codex. Nếu máy đã đăng ký `uet_portal` bằng bộ cài Windows hoặc `codex mcp add`, chạy `codex mcp remove uet_portal` trước khi cài plugin. [Cài Codex CLI](https://developers.openai.com/codex/cli)

```powershell
codex plugin marketplace add lam10122006-arch/uet-portal-mcp --ref main
codex plugin add uet-portal-mcp@uet-portal
```

Plugin đi kèm bản chạy MCP. Chạy `codex plugin list` để kiểm tra có `uet-portal-mcp`. Quy trình cài đã được thử với Codex CLI 0.144.4. [Lệnh plugin của Codex](https://learn.chatgpt.com/docs/developer-commands?surface=cli#codex-plugin)

### Kết nối tài khoản UET-LMS

1. Đăng nhập UET-LMS bằng VNU Mail. Vào **Tài khoản → Cài đặt → Approved Integrations** để lấy token được cấp cho tích hợp. Nếu nút **+ New Access Token** bị khóa, hỏi quản trị UET-LMS về quyền API. [Hướng dẫn token Canvas](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth#manual-token-generation)
2. Mở chat Codex mới và yêu cầu **“Mở trang nhập token UET”**. Mở liên kết `http://127.0.0.1` do Codex trả về, nhập token rồi bấm **Lưu và kết nối**. Liên kết có hiệu lực 5 phút. Khi hết hạn hoặc cần đổi token, yêu cầu Codex mở lại trang.
3. Sau khi trang báo đã lưu, quay lại Codex và yêu cầu **“Kiểm tra kết nối UET Portal và liệt kê các môn học của tôi”**.

Token được xác minh với UET-LMS và lưu bằng Windows DPAPI tại `%LOCALAPPDATA%\UET Portal MCP\uet-portal.token`. Plugin và bộ cài Windows dùng chung vị trí này. Thiết lập token trên từng máy bằng tài khoản Windows chạy Codex.

Canvas dành token tạo thủ công cho thử nghiệm bằng tài khoản của chính người dùng. Ứng dụng tích hợp cho nhiều người dùng cần OAuth Canvas và thông tin đăng ký ứng dụng do trường cấp. [Hướng dẫn xác thực Canvas](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth) · [Chính sách API Canvas](https://www.instructure.com/policies/canvas-api-policy)

### Cập nhật plugin

Chạy lệnh sau rồi mở chat Codex mới. [Lệnh marketplace của Codex](https://learn.chatgpt.com/docs/developer-commands?surface=cli#codex-plugin-marketplace)

```powershell
codex plugin marketplace upgrade uet-portal
```

## Cài thủ công từ mã nguồn

Tải repo và chạy các lệnh sau trong thư mục repo để cài thư viện, kiểm thử và tạo bản chạy.

```sh
npm ci
npm test
npm run build
```

Bản chạy nằm tại `dist/uet-portal-mcp.cjs`.

### Dùng bộ cài Windows

Sau khi build, mở `Connect-UET-Portal.cmd`. Dán token vào ô được che trên cửa sổ **Kết nối UET Portal**, rồi bấm **Lưu và kết nối** để xác thực, lưu token mã hóa và đăng ký `uet_portal` trong Codex. Khởi động lại Codex sau khi bộ cài báo thành công. Trong Codex CLI, dùng `/mcp` để kiểm tra server.

### Cấu hình MCP trực tiếp

Trên Windows, chạy `& '.\set-uet-token.ps1'` trong PowerShell tại thư mục repo. Script kiểm tra token với UET-LMS rồi mã hóa bằng Windows DPAPI và lưu vào `.codex/uet-portal.token`. Dùng cùng một tài khoản Windows để thiết lập token và chạy MCP.

MCP đọc đường dẫn tệp mã hóa từ `UET_PORTAL_TOKEN_FILE`. Có thể truyền token bằng `UET_PORTAL_TOKEN` từ kho bí mật của trình chạy. Giá trị từ biến này được ưu tiên khi cấu hình đồng thời hai cách.

Thêm cấu hình sau vào `.codex/config.toml` của một thư mục làm việc đã được tin cậy hoặc vào cấu hình người dùng Codex. Thay các đường dẫn mẫu bằng đường dẫn tuyệt đối trên máy. [Hướng dẫn cấu hình MCP](https://developers.openai.com/codex/mcp)

```toml
[mcp_servers.uet_portal]
command = 'node'
args = ['/duong-dan/uet-portal-mcp/dist/uet-portal-mcp.cjs']
env_vars = ['UET_PORTAL_TOKEN']
tool_timeout_sec = 25

[mcp_servers.uet_portal.env]
UET_PORTAL_TOKEN_FILE = '/duong-dan/uet-portal-mcp/.codex/uet-portal.token'

[mcp_servers.uet_portal.tools.submit_assignment]
approval_mode = 'prompt'

[mcp_servers.uet_portal.tools.post_discussion_reply]
approval_mode = 'prompt'
```

Sau khi nạp cấu hình, gọi `check_connection` rồi thử “Liệt kê các môn học của tôi trên UET-LMS”.

## Công cụ

| Tên | Dữ liệu trả về |
| --- | --- |
| `check_connection` | Trạng thái xác thực và tên tài khoản. |
| `open_token_setup` | Liên kết mở trang nhập token cục bộ trên Windows. |
| `list_courses` | ID, mã, tên và thời gian môn học. Có thể lọc theo `enrollment_state`. |
| `list_assignments` | Bài tập, hạn nộp, liên kết Canvas và điểm đã công bố của tài khoản đang kết nối theo `course_id`. Kết quả có `score` (điểm nhận được), `points_possible` (điểm tối đa) và `grade` (giá trị theo thang chấm Canvas). Trường điểm chưa hiển thị có giá trị `null`. |
| `list_announcements` | Thông báo theo `course_id`, mặc định trong 14 ngày. |
| `list_discussions` | Tiêu đề, ID và liên kết các chủ đề thảo luận theo `course_id`. |
| `submit_assignment` | Nộp bài theo `course_id` và `assignment_id`, nhận văn bản hoặc liên kết tùy bài tập. |
| `post_discussion_reply` | Đăng phản hồi văn bản vào chủ đề theo `course_id` và `topic_id`. |

Truyền `course_id` dưới dạng chuỗi ID từ `list_courses`. Các công cụ liệt kê nhận `limit` từ 1 đến 100 và trả `has_more` khi còn mục ngoài giới hạn.

Codex được cấu hình hỏi xác nhận trước hai thao tác ghi. Dùng chế độ có phê duyệt và kiểm tra môn, đích, nội dung trong lời nhắc trước khi đồng ý. UET-LMS áp dụng quyền của tài khoản và các hình thức nộp bài mà giảng viên đã cho phép. [API nộp bài](https://developerdocs.instructure.com/services/canvas/resources/submissions#method.submissions.create) · [API phản hồi thảo luận](https://developerdocs.instructure.com/services/canvas/resources/discussion_topics#method.discussion_topics_api.add_entry)
