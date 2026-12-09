# UET Portal MCP

Máy chủ MCP cục bộ kết nối với Codex qua `stdio`. Bạn có thể xem môn học, bài tập và thông báo, nộp bài hoặc đăng phản hồi trong phạm vi quyền Canvas của tài khoản. [Cổng UET-LMS](https://portal.uet.vnu.edu.vn/)

## Cài plugin từ GitHub trên Windows

Cần Node.js 22.1 trở lên và Codex CLI có lệnh `codex plugin`. Plugin đi kèm bản chạy MCP. Nếu bạn chuyển từ bộ cài Windows hoặc cách đăng ký thủ công, chạy `codex mcp remove uet_portal` để bỏ mục đăng ký cũ trước khi cài plugin.

```powershell
codex plugin marketplace add lam10122006-arch/uet-portal-mcp --ref main
codex plugin add uet-portal-mcp@uet-portal
```

Mở chat Codex mới và yêu cầu **“Mở trang nhập token UET”**. Mở liên kết `http://127.0.0.1` do công cụ `open_token_setup` trả về, nhập token Canvas và bấm **Lưu và kết nối**. Khi trang báo thành công, quay lại Codex và yêu cầu **“Liệt kê các môn học của tôi trên UET-LMS”**.

Trang cài đặt dùng một liên kết tạm thời trên máy đang chạy Codex. Token được xác minh với UET-LMS và lưu bằng Windows DPAPI tại `%LOCALAPPDATA%\UET Portal MCP\uet-portal.token`. Plugin dùng cùng vị trí lưu token với bộ cài Windows.

Cập nhật plugin từ GitHub bằng lệnh sau. [Lệnh marketplace của Codex](https://learn.chatgpt.com/docs/developer-commands?surface=cli#codex-plugin-marketplace)

```powershell
codex plugin marketplace upgrade uet-portal
```

## Bộ cài Windows

Cài Node.js 22.1 trở lên và Codex CLI. Bộ cài đã được kiểm tra với Codex CLI 0.144.4.

Nếu tải mã nguồn từ GitHub, chạy `npm ci` và `npm run build` trong thư mục repo để tạo bản chạy.

1. Mở `Connect-UET-Portal.cmd` trong thư mục bộ cài đã giải nén hoặc trong thư mục repo đã build.
2. Mở UET-LMS, vào **Cài đặt tài khoản → Approved Integrations** và tạo token cho tài khoản của bạn. [Hướng dẫn token Canvas](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth#manual-token-generation)
3. Dán token vào ô được che trên màn hình **Kết nối UET Portal**, rồi bấm **Lưu và kết nối**. Cửa sổ xác thực với UET-LMS, mã hóa token bằng Windows DPAPI và đăng ký `uet_portal` trong Codex.
4. Khởi động lại Codex và gõ `/mcp` để kiểm tra server. Thử hỏi “Dùng UET Portal kiểm tra kết nối và liệt kê các môn học của tôi”.

Mỗi người tự chạy bộ cài trên máy mình. Token được lưu theo tài khoản Windows. Bộ cài kết nối trực tiếp đến Canvas UET-LMS qua HTTPS để kiểm tra token và gọi API. Kết quả của các công cụ được trả về chat Codex đang yêu cầu. Khi thay token, mở lại cửa sổ kết nối và nhập token mới.

Canvas dành token tạo thủ công cho thử nghiệm bằng tài khoản của chính người dùng. Ứng dụng tích hợp cho nhiều người dùng cần OAuth Canvas và thông tin đăng ký ứng dụng do trường cấp. [Chính sách và hướng dẫn Canvas](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth)

## Cài đặt

Yêu cầu Node.js 22.1 trở lên. Tại thư mục repo, chạy các lệnh sau để cài thư viện, kiểm thử và tạo bản chạy.

```sh
npm ci
npm test
npm run build
```

Bản chạy nằm tại `dist/uet-portal-mcp.cjs`.

## Xác thực qua dòng lệnh

Dùng token Canvas được cấp cho tài khoản UET-LMS. Canvas kiểm tra quyền theo từng môn, bài tập và chủ đề thảo luận. [Xác thực Canvas](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth) · [Chính sách API Canvas](https://www.instructure.com/policies/canvas-api-policy)

Trên Windows, chạy `& '.\set-uet-token.ps1'` trong PowerShell tại thư mục repo. Script kiểm tra token với UET-LMS rồi mã hóa bằng Windows DPAPI và lưu vào `.codex/uet-portal.token`. Dùng cùng một tài khoản Windows để thiết lập token và chạy MCP.

MCP đọc đường dẫn tệp mã hóa từ biến `UET_PORTAL_TOKEN_FILE`. Môi trường khác có thể truyền token bằng `UET_PORTAL_TOKEN` từ kho bí mật của trình chạy.

## Cấu hình Codex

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
| `list_assignments` | Tên bài tập, hạn nộp và liên kết Canvas theo `course_id`. |
| `list_announcements` | Thông báo theo `course_id`, mặc định trong 14 ngày. |
| `list_discussions` | Tiêu đề, ID và liên kết các chủ đề thảo luận theo `course_id`. |
| `submit_assignment` | Nộp bài theo `course_id` và `assignment_id`, nhận văn bản hoặc liên kết tùy bài tập. |
| `post_discussion_reply` | Đăng phản hồi văn bản vào chủ đề theo `course_id` và `topic_id`. |

Truyền `course_id` dưới dạng chuỗi ID từ `list_courses`. Các công cụ liệt kê nhận `limit` từ 1 đến 100 và trả `has_more` khi còn mục ngoài giới hạn.

Codex được cấu hình hỏi xác nhận trước hai thao tác ghi. Dùng chế độ có phê duyệt và kiểm tra môn, đích, nội dung trong lời nhắc trước khi đồng ý. UET-LMS áp dụng quyền của tài khoản và các hình thức nộp bài mà giảng viên đã cho phép. [API nộp bài](https://developerdocs.instructure.com/services/canvas/resources/submissions#method.submissions.create) · [API phản hồi thảo luận](https://developerdocs.instructure.com/services/canvas/resources/discussion_topics#method.discussion_topics_api.add_entry)
