# UET Portal MCP

[Website UET Portal MCP – Cài đặt cho Codex và hướng dẫn sử dụng](https://uet-mcp.pages.dev/)

Máy chủ MCP cục bộ kết nối với Codex qua `stdio`. Bạn có thể xem môn học, thành viên lớp, bài tập, thông báo và thảo luận, nộp bài, thao tác với phản hồi và đọc hoặc gửi tin Hộp thư trong phạm vi quyền Canvas của tài khoản. [Cổng UET-LMS](https://portal.uet.vnu.edu.vn/)

## Cài plugin từ GitHub trên Windows

Cần **Codex desktop** và **Git** trên Windows x64 hoặc ARM64. Gói Marketplace đi kèm Node.js để chạy MCP cục bộ ngay cả khi máy chưa cài Node.js.

1. [Tải UET Portal từ GitHub](https://github.com/lam10122006-arch/uet-portal-mcp/archive/refs/heads/main.zip), giải nén rồi chạy **`Install-UET-Portal.cmd`** ở thư mục gốc.
2. Bộ mở cài đặt chỉ thêm marketplace GitHub `uet-portal` rồi mở thẻ **UET Portal** trong **Plugins** của Codex. Bấm **Cài (Install)**, sau đó **Thiết lập (Setup)**. Codex dùng [kỹ năng thiết lập đi kèm plugin](https://developers.openai.com/plugins/build/plugins#add-an-onboarding-skill) để mở bước nhập token.
3. Làm theo mục **Kết nối tài khoản UET-LMS** bên dưới để dán token vào biểu mẫu trên máy.

Nếu marketplace đã được đăng ký, tìm **UET Portal** trong **Plugins**. Để mở thẳng thẻ cài từ Windows, nhấn **Win + R**, dán `codex://plugins/install/uet-portal-mcp?marketplace=uet-portal` rồi nhấn **Enter**.

Lần đầu khởi chạy, plugin giải nén Node.js đi kèm vào `%LOCALAPPDATA%\UET Portal MCP\runtime` và kiểm tra SHA-256 của tệp thực thi. Các lần sau dùng bản đã giải nén. [Bản phát hành Node.js và mã kiểm tra](https://nodejs.org/dist/v22.24.0/)

Nếu đã dùng bộ cài MCP thủ công trước đây, chạy `codex mcp remove uet_portal` trước khi cài plugin để dùng một kết nối UET Portal. Token DPAPI đã lưu ở vị trí mặc định vẫn dùng được.

### Cài bằng Codex CLI (thủ công)

Cần Codex CLI hỗ trợ `codex plugin`. Mở PowerShell trên máy chạy Codex. [Cài Codex CLI](https://developers.openai.com/codex/cli)

```powershell
codex plugin marketplace add lam10122006-arch/uet-portal-mcp --ref main
codex plugin add uet-portal-mcp@uet-portal
```

Plugin đi kèm bản chạy MCP và kỹ năng thiết lập. Chạy `codex plugin list` để kiểm tra có `uet-portal-mcp`, rồi mở chat mới và yêu cầu **“Mở trang nhập token UET Portal”**. Quy trình CLI đã được thử với Codex CLI 0.144.4. [Lệnh plugin của Codex](https://learn.chatgpt.com/docs/developer-commands?surface=cli#codex-plugin)

### Kết nối tài khoản UET-LMS

1. Đăng nhập UET-LMS bằng VNU Mail. Vào **Tài khoản → Cài đặt → Approved Integrations** để lấy token được cấp cho tích hợp. Nếu nút **+ New Access Token** bị khóa, hỏi quản trị UET-LMS về quyền API. [Hướng dẫn token Canvas](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth#manual-token-generation)
2. Sau khi chọn **Thiết lập (Setup)** trong Plugins, Codex mở bước nhập token. Nếu chưa thấy bước này, mở chat Codex mới và yêu cầu **“Mở trang nhập token UET Portal”**. Mở liên kết `http://127.0.0.1` do Codex trả về trên cùng máy. Chỉ dán token vào biểu mẫu rồi bấm **Lưu và kết nối**. Liên kết dùng một lần, có hiệu lực 5 phút. Khi hết hạn hoặc cần đổi token, yêu cầu Codex mở lại trang.
3. Sau khi trang báo đã lưu, quay lại Codex và báo **“Đã lưu token, kiểm tra kết nối UET Portal”**. Khi kết nối thành công, thử yêu cầu **“Liệt kê các môn học của tôi”**.

Token được xác minh với UET-LMS và lưu bằng Windows DPAPI tại `%LOCALAPPDATA%\UET Portal MCP\uet-portal.token`. Plugin và bộ cài Windows dùng chung vị trí này. Thiết lập token trên từng máy bằng tài khoản Windows chạy Codex.

Nếu phiên đang dùng `UET_PORTAL_TOKEN`, Codex kiểm tra kết nối hiện tại bằng `check_connection`. Muốn chuyển sang biểu mẫu, tự gỡ biến này khỏi cấu hình MCP và khởi động lại Codex trước khi chọn **Thiết lập**.

Canvas dành token tạo thủ công cho thử nghiệm bằng tài khoản của chính người dùng. Ứng dụng tích hợp cho nhiều người dùng cần OAuth Canvas và thông tin đăng ký ứng dụng do trường cấp. [Hướng dẫn xác thực Canvas](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth) · [Chính sách API Canvas](https://www.instructure.com/policies/canvas-api-policy)

### Nhận thông báo qua email (tùy chọn)

Khi lần đầu thiết lập trên Windows bằng **Thiết lập (Setup)**, sau khi lưu token, hãy quay lại chat báo “Tôi đã lưu token”. Codex kiểm tra kết nối rồi hỏi bạn có muốn nhận email không. Chọn **Bỏ qua** để dùng plugin bình thường. Khi máy đã có tệp token, Codex không hỏi lại lúc đổi token.

Nếu chọn **Có, thiết lập email**, bạn cần kết nối Gmail có quyền gửi thư và có tính năng lập lịch cục bộ trong Codex. Xác nhận địa chỉ nhận và lịch trước khi bật. Lịch đề xuất kiểm tra các môn đang học mỗi 4 giờ, báo thông báo mới, thay đổi hạn nộp và nhắc một lần trong 24 giờ trước hạn với bài chưa nộp. Máy cần bật, có mạng và Codex đang chạy. Plugin không tự gửi thư khi cài đặt.

Bạn có thể yêu cầu Codex “Bật email thông báo UET Portal”, “Đổi lịch email UET Portal” hoặc “Tắt email thông báo UET Portal” bất cứ lúc nào.

### Kiểm tra và hẹn nộp bài tập về nhà (tùy chọn)

Lần đầu kết nối, Codex hỏi riêng **“Bạn có muốn bật hỗ trợ bài tập về nhà không?”**. Mặc định là **Bỏ qua**. Bạn có thể bật kiểm tra bài đã làm dù không nhận email. Bật hoặc tắt bằng câu “Bật hỗ trợ bài tập về nhà UET Portal” hoặc “Tắt hỗ trợ bài tập về nhà UET Portal”. Khi tắt, các lịch chưa gửi và biên nhận email của tính năng này được vô hiệu hóa.

Khi đã bật, hỏi “Kiểm tra bài tập về nhà môn này”. Codex đọc đề và bản đã nộp, đối chiếu từng yêu cầu, rồi nhận xét điểm đúng, lỗi và phần thiếu kèm vị trí trong bài. Kết quả phân biệt trạng thái nộp, nhận xét của Codex và phản hồi hoặc điểm do giảng viên công bố. Với PDF đã nộp, có thể đọc văn bản hoặc xem ảnh để kiểm tra công thức, bảng và bản scan. Tệp không đọc được hoặc tài liệu còn thiếu sẽ được ghi rõ.

Phần rà soát còn kiểm tra số câu, các mục theo rubric nếu có, định dạng và tên tệp, thông tin sinh viên hoặc nhóm theo đề, đơn vị và ký hiệu, trích dẫn, tệp đính kèm, hạn và thời điểm nộp. Bài lập trình được đối chiếu yêu cầu đầu vào/đầu ra, trường hợp biên, phiên bản phụ thuộc, tệp được phép sửa và commit hoặc tag cần nộp trước hạn. Chỉ chạy mã sau khi rà nội dung trên bản sao biệt lập. Kết quả test chưa chạy sẽ được ghi rõ.

Với liên kết trong bài hoặc PDF đã nộp, Codex kiểm tra khả năng xem khi chưa đăng nhập và ghi thời điểm kiểm tra. Link mở công khai là bằng chứng tại thời điểm đó, chưa xác nhận quyền đích danh của giảng viên hay việc thầy đã xem. Khi link yêu cầu đăng nhập, cần đối chiếu danh sách quyền chia sẻ với đúng tài khoản giảng viên bạn cung cấp nếu có kết nối hỗ trợ, hoặc nhờ bạn kiểm tra phần chia sẻ. Plugin không tự cấp hay đổi quyền. Link lỗi, bị từ chối hoặc chưa đủ dữ liệu sẽ được nêu riêng.

Hẹn nộp áp dụng cho bài cá nhân ghi rõ bài tập về nhà, mở ít nhất **3 ngày (72 giờ)** và có hạn nộp cụ thể. Bài phải chưa nộp và đã có email nhắc đúng hạn được Gmail xác nhận gửi. Thi, quiz, bài nhóm, dự án và bài chỉ cho tải tệp lên được loại trừ. Hiện hỗ trợ văn bản và URL. Codex chuẩn bị hoặc kiểm tra lời giải khi bạn yêu cầu, trình bày toàn bộ bản đề nghị và xin bạn duyệt riêng từng bài trước khi đặt lịch.

Lịch Windows kiểm tra lại đề, hạn, trạng thái nộp và tùy chọn trước khi gửi lúc còn 5 phút. Nếu dữ liệu thay đổi hoặc bạn đã nộp, lịch bỏ qua. Cần bản plugin Windows đã đóng gói, token DPAPI ở vị trí mặc định, máy bật, đăng nhập Windows và có mạng. Phải đặt lịch trước mốc 5 phút. Khi đã vào 5 phút cuối, bạn có thể dùng luồng nộp bài trực tiếp có xác nhận. Hỏi “Xem các lịch nộp bài UET” hoặc “Hủy lịch nộp bài này” để theo dõi và hủy.

Biên nhận là mã thư do Gmail trả về cho Codex sau khi gửi lời nhắc trong 24 giờ cuối. Plugin lưu mã thư theo tài khoản, môn, bài và hạn. Plugin không có quyền tự đọc hộp thư Gmail để kiểm chứng mã này. Nếu đã có lịch email từ phiên bản cũ, hãy yêu cầu Codex cập nhật lịch để ghi nhận các thư nhắc mới khi bật hỗ trợ bài tập.

Windows DPAPI mã hóa nội dung đã duyệt trên máy. Bạn có thể hủy trước khi tác vụ bắt đầu gửi. Khi trạng thái là `verify_on_portal`, hãy kiểm tra trực tiếp UET-LMS trước khi quyết định nộp lại.

### Cập nhật plugin

Chạy lệnh sau rồi mở chat Codex mới. [Lệnh marketplace của Codex](https://learn.chatgpt.com/docs/developer-commands?surface=cli#codex-plugin-marketplace)

```powershell
codex plugin marketplace upgrade uet-portal
```

## Cài thủ công từ mã nguồn

Cài Node.js 22.1 trở lên nếu bạn muốn tự build từ mã nguồn. Tải repo và chạy các lệnh sau trong thư mục repo để cài thư viện, kiểm thử và tạo bản chạy.

```sh
npm ci
npm test
npm run build
```

Bản chạy nằm tại `dist/uet-portal-mcp.cjs`.

`npm test` bao gồm kiểm thử E2E qua MCP `stdio` cho toàn bộ công cụ với Canvas giả lập. Trên Windows, E2E còn kiểm tra trang thiết lập token qua loopback và mã hóa DPAPI bằng dữ liệu trong thư mục tạm. `npm run build` tạo bản chạy và gói plugin. Để kiểm thử gói trên Windows, đặt `UET_MCP_TEST_SERVER` trỏ tới tệp vừa build.

```powershell
$env:UET_MCP_TEST_SERVER = (Resolve-Path '.\dist\uet-portal-mcp.cjs').Path
npm test
Remove-Item Env:UET_MCP_TEST_SERVER
```

### Dùng bộ cài MCP Windows (thủ công)

Sau khi build, mở `Connect-UET-Portal.cmd` để đăng ký MCP trực tiếp. Dán token vào ô được che trên cửa sổ **Kết nối UET Portal**, rồi bấm **Lưu và kết nối** để xác thực, lưu token mã hóa và đăng ký `uet_portal` trong Codex. Khởi động lại Codex sau khi bộ cài báo thành công. Trong Codex CLI, dùng `/mcp` để kiểm tra server. Chọn một cách cài để tránh hai kết nối UET Portal trùng nhau.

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

[mcp_servers.uet_portal.tools.update_discussion_entry]
approval_mode = 'prompt'

[mcp_servers.uet_portal.tools.delete_discussion_entry]
approval_mode = 'prompt'

[mcp_servers.uet_portal.tools.send_inbox_message]
approval_mode = 'prompt'
```

Sau khi nạp cấu hình, gọi `check_connection` rồi thử “Liệt kê các môn học của tôi trên UET-LMS”.

## Công cụ

| Tên | Dữ liệu trả về |
| --- | --- |
| `check_connection` | Trạng thái xác thực và tên tài khoản. |
| `open_token_setup` | Liên kết mở trang nhập token cục bộ trên Windows. |
| `list_courses` | ID, mã, tên và thời gian môn học. Có thể lọc theo `enrollment_state`. |
| `list_course_members` | Một trang thành viên theo `course_id`, gồm tên hiển thị, ID Canvas và vai trò nếu được cung cấp. Có thể lọc theo tên hoặc vai trò. |
| `list_course_roles` | Đếm người theo bảy vai trò trong People của một lớp, có thể tìm theo tên. |
| `list_course_files` | Liệt kê hoặc tìm theo tên trong mục Files của môn học. Trả ID tệp, tên, loại, dung lượng và liên kết xem trên UET-LMS. |
| `read_course_pdf` | Trích văn bản PDF theo trang, dùng ID tệp từ danh sách hoặc tham số `preview` trong liên kết UET-LMS. |
| `read_course_pdf_page` | Xem ảnh một trang PDF để đọc bản scan, công thức, bảng và sơ đồ. |
| `list_assignments` | Bài tập, hạn nộp, liên kết Canvas và điểm đã công bố của tài khoản đang kết nối theo `course_id`. Kết quả có `score` (điểm nhận được), `points_possible` (điểm tối đa) và `grade` (giá trị theo thang chấm Canvas). Trường điểm chưa hiển thị có giá trị `null`. |
| `list_upcoming_assignments` | Bài tập chưa hoàn thành sắp đến hạn trên các môn của tài khoản, theo thứ tự hạn nộp gần nhất. Gồm tên bài, môn, hạn nộp và liên kết Canvas. |
| `get_homework_settings` | Tùy chọn hỗ trợ bài tập và các lịch của tài khoản hiện tại, không trả nội dung lời giải. |
| `set_homework_enabled` | Lưu lựa chọn bật hoặc tắt sau khi người dùng đồng ý. Tắt sẽ vô hiệu hóa lịch chưa gửi và biên nhận cũ. |
| `get_homework` | Trạng thái nộp, đề bài, văn bản đã nộp, tên tệp đính kèm và điều kiện hẹn nộp của một bài. |
| `review_homework` | Đọc dữ liệu đề và bản nộp, liên kết, tệp đính kèm, các mục cần rà soát và phản hồi hoặc rubric từ Portal để Codex nhận xét có bằng chứng. |
| `read_homework_pdf` | Đọc văn bản và liên kết từng trang PDF thuộc bản nộp, hoặc trả ảnh trang đầu trong dải khi chọn `image`. |
| `check_homework_link` | Kiểm tra ẩn danh một URL đã trích từ chính bài hoặc PDF đã nộp, trả trạng thái và thời điểm kiểm tra, không thay đổi quyền chia sẻ. |
| `record_homework_notice` | Ghi nhận ID thư Gmail đã gửi nhắc đúng bài và hạn để xét điều kiện hẹn nộp. |
| `preview_homework` | Xem trước toàn bộ nội dung, đích, hạn, mốc nộp và mã duyệt của bản đề nghị. |
| `schedule_homework` | Đặt lịch nộp bản đã được duyệt trước hạn 5 phút. |
| `cancel_homework` | Vô hiệu hóa một lịch chưa gửi theo mã duyệt. |
| `list_announcements` | Thông báo theo `course_id`, mặc định trong 14 ngày. |
| `list_discussions` | Tiêu đề, ID và liên kết các chủ đề thảo luận theo `course_id`. |
| `list_discussion_entries` | Đọc một trang bài cấp đầu theo `course_id` và `topic_id`. Truyền `root_entry_id` để đọc các cấp phản hồi dưới bài đó. Nhận `limit` mặc định 25, tối đa 50. Mỗi mục có `parent_entry_id` để xác định bài được trả lời. |
| `submit_assignment` | Nộp bài theo `course_id` và `assignment_id`, nhận văn bản hoặc liên kết tùy bài tập. |
| `post_discussion_reply` | Đăng phản hồi văn bản vào chủ đề theo `course_id` và `topic_id`. Truyền thêm `parent_entry_id` để trả lời một bài viết hoặc phản hồi cụ thể. |
| `update_discussion_entry` | Sửa nội dung văn bản thuần bằng `message` của mục có `entry_id` trong `course_id`, `topic_id`. |
| `delete_discussion_entry` | Xóa mục có `entry_id` trong `course_id`, `topic_id`. |
| `list_inbox_conversations` | Đọc một trang cuộc hội thoại từ Hộp thư hoặc Đã gửi. Trả tiêu đề, người tham gia, trạng thái đọc và đoạn xem trước. |
| `get_inbox_conversation` | Đọc các tin nhắn trong một cuộc hội thoại theo `conversation_id`, từ mới đến cũ. |
| `search_inbox_recipients` | Tìm người nhận Hộp thư bằng `query`. Có thể truyền `course_id` để phân biệt người trùng tên trong một môn học. |
| `send_inbox_message` | Tạo cuộc hội thoại Hộp thư mới với một `recipient_id` lấy từ `search_inbox_recipients`. Nhập `subject` tối đa 255 ký tự và `message` dạng văn bản thuần. Có thể truyền cùng `course_id` đã dùng để tìm người nhận. |

Truyền `course_id` dưới dạng chuỗi ID từ `list_courses`. `list_course_members` và `list_discussion_entries` đọc từng trang, mặc định 25 và tối đa 50 mục. Để đọc tiếp, truyền `next_cursor` khác `null` vào `cursor` và giữ nguyên các tham số còn lại. Các công cụ liệt kê trả về danh sách tổng hợp nhận `limit` từ 1 đến 100 và trả `has_more` khi còn mục ngoài giới hạn.

Codex hỏi phê duyệt riêng trước mỗi lần nộp bài, đăng, sửa hoặc xóa bài thảo luận. Hãy kiểm tra môn học, mục cần thao tác và toàn bộ nội dung sẽ gửi. Lệnh xóa cần xác nhận rõ bài sẽ bị xóa.

### Bài tập sắp đến hạn

Hỏi Codex “Tuần tới tôi còn bài nào phải nộp trên UET-LMS?”. `list_upcoming_assignments` đọc các mục loại bài tập (`assignment`) trong Planner cá nhân. Mặc định công cụ tìm trên tất cả môn từ lúc gọi tới 7 ngày sau. Có thể chọn `days` từ 1 đến 30 và lọc theo `course_id`. Hạn nộp và khoảng tra cứu được trả dưới dạng thời gian UTC. [API Planner Canvas](https://developerdocs.instructure.com/services/canvas/resources/planner#method.planner.index)

`limit` là số mục tối đa trên một trang, mặc định 25 và tối đa 50. Khi `next_cursor` có giá trị, truyền riêng giá trị đó vào `cursor` để tiếp tục trong cùng khoảng tra cứu. Một trang có thể có ít bài hơn `limit` vì Planner còn chứa các loại mục khác.

### Xem thành viên lớp

Ví dụ, khi cần tìm sinh viên tên Anh trong lớp Mạng máy tính, dùng `list_courses` với `query` là tên hoặc mã lớp như `INT2213_6`. Đối chiếu mã lớp nếu có nhiều lớp trùng tên. Gọi `list_course_members` với `course_id` vừa tìm được, `query` là `Anh` và `role` là `Student`. Với tên chỉ có một ký tự, MCP lọc từng trang theo tên trên máy, bỏ qua dấu và chữ hoa. Tiếp tục đọc khi còn `next_cursor` kể cả khi trang hiện tại rỗng.

Bỏ trống `role` hoặc dùng `All Roles` để tìm trong toàn lớp. Các nhãn hỗ trợ gồm `Student`, `Teacher`, `Supervisor`, `Read-Only`, `TA`, `Designer` và `Observer`. Có thể dùng dạng viết thường. Canvas áp dụng quyền xem danh sách của tài khoản trong môn học. [API danh sách thành viên](https://developerdocs.instructure.com/services/canvas/resources/courses#method.courses.users)

`list_course_roles` nhận `course_id` và bộ lọc tên `query` tùy chọn. Công cụ đọc các trang thành viên, đếm mỗi ID một lần trong tổng số và một lần cho từng vai trò. `unclassified` là số người chưa xác định được vai trò. Nếu có người giữ nhiều vai trò, tổng số theo từng vai trò có thể lớn hơn số người.

### Tìm tệp và đọc PDF của môn

Hỏi Codex “Đọc Lab2.pdf môn Thiết kế số và vi xử lý”. Dùng `list_course_files` với `course_id` và một phần tên tệp qua `query`. Nếu kết quả có `next_cursor`, truyền giá trị đó vào `cursor` để đọc tiếp với cùng truy vấn. [API Files của Canvas](https://developerdocs.instructure.com/services/canvas/resources/files)

Gọi `read_course_pdf` với `course_id` và `file_id`. Công cụ mặc định đọc 3 trang từ trang 1, tối đa 5 trang mỗi lần. Dùng `next_page` làm `start_page` để đọc tiếp. PDF được giới hạn ở 20 MiB và văn bản mỗi trang tối đa 8.000 ký tự.

Với bản scan, công thức, sơ đồ hoặc trang chỉ trích được tiêu đề, gọi `read_course_pdf_page` với cùng hai ID và `page` (mặc định 1). Mỗi lần gọi trả một ảnh PNG, kích thước ảnh, số trang hiện tại, tổng số trang và `next_page`. Plugin dựng ảnh trên máy với cạnh dài tối đa 1.600 pixel, giảm xuống 960 pixel nếu ảnh vượt 3 MiB. Cần dùng ứng dụng MCP và mô hình hỗ trợ ảnh để đọc nội dung hoặc chuyển công thức sang LaTeX.

### Đọc Hộp thư và tin đã gửi

Hỏi Codex “Mở những tin tôi vừa gửi qua UET Portal” hoặc “Liệt kê tin chưa đọc trên UET-LMS”. Dùng `list_inbox_conversations` với `scope` là `inbox` (mặc định), `sent`, `unread`, `starred` hoặc `archived`. Để đọc trang tiếp theo, truyền `next_cursor` vào `cursor` với cùng phạm vi và cỡ trang. [API Hộp thư Canvas](https://developerdocs.instructure.com/services/canvas/resources/conversations#method.conversations.index)

Dùng ID từ danh sách hoặc từ kết quả gửi tin để gọi `get_inbox_conversation`. Công cụ mở cuộc hội thoại ở chế độ chỉ đọc, trả nội dung từ mới đến cũ, mặc định 10 tin và tối đa 20 tin mỗi lần. Để đọc tiếp, truyền `next_before_message_id` vào `before_message_id` với cùng `conversation_id`. [API đọc cuộc hội thoại Canvas](https://developerdocs.instructure.com/services/canvas/resources/conversations#method.conversations.show)

### Soạn tin trong Hộp thư

Tìm người nhận bằng `search_inbox_recipients` với `query` là tên cần tìm. Nếu có nhiều người trùng tên, chọn môn học từ `list_courses` rồi tìm lại với `course_id`. Chọn một người trong kết quả tìm kiếm để gọi `send_inbox_message`. Nếu đã tìm theo môn học, dùng cùng `course_id` khi gửi. [API tìm người nhận](https://developerdocs.instructure.com/services/canvas/resources/search)

Trước mỗi lần gửi, Codex trình bày tên và ID người nhận, môn học nếu có, tiêu đề `subject` và toàn bộ nội dung `message`, rồi chờ người dùng phê duyệt. Tin nhắn cần có tiêu đề tối đa 255 ký tự và nội dung văn bản thuần. [API Hộp thư](https://developerdocs.instructure.com/services/canvas/resources/conversations)

Sau khi gửi, có thể mở cuộc hội thoại bằng `get_inbox_conversation` hoặc dùng liên kết trong kết quả. Nếu kết quả chưa xác định, kiểm tra các cuộc hội thoại trong **Đã gửi** bằng `list_inbox_conversations` với `scope: sent`. Chỉ xin phê duyệt gửi lại sau khi xác minh lần trước chưa gửi thành công.

Canvas áp dụng quyền của tài khoản và có thể yêu cầu đăng bài đầu tiên trước khi cho đọc phản hồi. Hãy sửa bài có tệp đính kèm trên UET-LMS để giữ tệp vì API sửa nội dung có thể gỡ tệp cũ. UET-LMS cũng áp dụng các hình thức nộp bài mà giảng viên đã cho phép. [API nộp bài](https://developerdocs.instructure.com/services/canvas/resources/submissions#method.submissions.create) · [API thảo luận](https://developerdocs.instructure.com/services/canvas/resources/discussion_topics)
