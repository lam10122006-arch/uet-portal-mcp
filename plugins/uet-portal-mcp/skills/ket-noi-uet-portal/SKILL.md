---
name: ket-noi-uet-portal
description: Use when người dùng chọn Thiết lập (Setup) UET Portal sau khi cài plugin trong Codex, yêu cầu mở trang nhập token UET Portal hoặc cần kết nối lại tài khoản trên Windows.
---

# Kết nối UET Portal

Người dùng tự nhập token trong biểu mẫu cục bộ trên máy Windows chạy Codex. Không yêu cầu token trong chat. Không đọc, thu thập, in hoặc ghi log token từ trình duyệt, tệp hay biến môi trường.

1. Gọi công cụ `open_token_setup` của plugin UET Portal đã cài với tham số rỗng.
2. Gửi liên kết loopback `http://127.0.0.1` đúng như kết quả trả về. Hướng dẫn người dùng mở liên kết trên cùng máy, tự dán token vào biểu mẫu rồi bấm **Lưu và kết nối**. Liên kết dùng một lần và hết hạn sau 5 phút. Nếu hết hạn, gọi lại `open_token_setup`. Biểu mẫu xác minh token và lưu bằng Windows DPAPI cho tài khoản Windows hiện tại.
3. Chờ người dùng báo biểu mẫu đã lưu rồi gọi `check_connection`. Chỉ xác nhận đã kết nối khi công cụ báo thành công. Nếu thất bại, nêu lỗi trả về từ công cụ và hướng dẫn mở lại biểu mẫu khi cần đổi token.

Nếu `open_token_setup` báo `TOKEN_ENVIRONMENT_ACTIVE`, phiên đang dùng `UET_PORTAL_TOKEN`. Gọi `check_connection` để kiểm tra kết nối. Khi người dùng muốn đổi sang biểu mẫu, hướng dẫn họ tự gỡ biến khỏi cấu hình MCP rồi khởi động lại Codex trước khi thử lại. Nếu báo `PLATFORM_UNSUPPORTED`, giải thích biểu mẫu cần Windows và dẫn đến mục cấu hình thủ công trong README.

Nếu người dùng chưa có token, hướng dẫn đăng nhập UET-LMS bằng VNU Mail, mở **Tài khoản → Cài đặt → Approved Integrations**. Nếu thiếu quyền tạo token, liên hệ quản trị UET-LMS. Token thủ công dành cho thử nghiệm bằng tài khoản cá nhân. Tích hợp cho nhiều người dùng cần OAuth Canvas do trường cấp.
