# UET Portal MCP

Máy chủ MCP cục bộ để đọc môn học, bài tập, hạn nộp và thông báo trên UET-LMS. Máy chủ kết nối qua stdio và sử dụng quyền đọc của tài khoản Canvas đã được cấp cho token. [Cổng UET-LMS](https://portal.uet.vnu.edu.vn/)

## Cài đặt

Yêu cầu Node.js 22.1 trở lên. Tại thư mục repo, chạy các lệnh sau để cài thư viện, kiểm thử và tạo bản chạy.

```sh
npm ci
npm test
npm run build
```

Bản chạy nằm tại `dist/uet-portal-mcp.cjs`.

## Xác thực

Dùng token Canvas được cấp cho tích hợp UET-LMS với quyền đọc hồ sơ, môn học, bài tập và thông báo. [Xác thực Canvas](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth) · [Chính sách API Canvas](https://www.instructure.com/policies/canvas-api-policy)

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
```

Sau khi nạp cấu hình, gọi `check_connection` rồi thử “Liệt kê các môn học của tôi trên UET-LMS”.

## Công cụ

| Tên | Dữ liệu trả về |
| --- | --- |
| `check_connection` | Trạng thái xác thực và tên tài khoản. |
| `list_courses` | ID, mã, tên và thời gian môn học. Có thể lọc theo `enrollment_state`. |
| `list_assignments` | Tên bài tập, hạn nộp và liên kết Canvas theo `course_id`. |
| `list_announcements` | Thông báo theo `course_id`, mặc định trong 14 ngày. |

Truyền `course_id` dưới dạng chuỗi ID từ `list_courses`. Các công cụ liệt kê nhận `limit` từ 1 đến 100 và trả `has_more` khi còn mục ngoài giới hạn.
