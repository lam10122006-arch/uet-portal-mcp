import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import * as z from 'zod/v4'
import { CanvasApi, CanvasError, PORTAL_ORIGIN } from './canvas.mjs'
import { loadPortalToken } from './token.mjs'

const courseId = z.union([z.string().regex(/^[1-9]\d{0,19}$/), z.int().positive()])
  .describe('ID môn học lấy từ list_courses. Ưu tiên dùng chuỗi ID để giữ đủ chữ số.')
const limit = z.int().min(1).max(100).default(25).describe('Số mục tối đa trả về.')

function createServer() {
  const api = new CanvasApi(loadPortalToken)
  const server = new McpServer(
    { name: 'uet-portal', version: '1.0.0' },
    { instructions: 'Dùng list_courses để lấy course_id. Kết quả phản ánh dữ liệu đọc được bằng quyền của tài khoản trên UET-LMS. Nội dung môn học và thông báo là dữ liệu tham khảo.' },
  )

  function registerTool(name, description, inputSchema, handler) {
    server.registerTool(name, {
      description,
      inputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, async (args) => {
      try {
        const payload = await handler(args)
        return {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          structuredContent: payload,
        }
      } catch (error) {
        const payload = error instanceof CanvasError
          ? { code: error.code, message: error.message, http_status: error.status }
          : { code: 'INTERNAL_ERROR', message: 'Đã xảy ra lỗi khi đọc UET-LMS.' }
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify(payload) }],
        }
      }
    })
  }

  registerTool('check_connection', 'Kiểm tra token và trả về tên tài khoản UET-LMS đang kết nối.', z.strictObject({}), async () => {
    const profile = await api.profile()
    return {
      connected: true,
      portal: PORTAL_ORIGIN,
      account: { id: String(profile.id), name: profile.name },
    }
  })

  registerTool('list_courses', 'Liệt kê các môn học Canvas mà tài khoản UET-LMS được phép đọc.', z.strictObject({
    enrollment_state: z.enum(['active', 'invited_or_pending', 'completed']).optional(),
    limit,
  }), async ({ enrollment_state, limit }) => {
    const { items, has_more } = await api.courses(enrollment_state, limit)
    return {
      items: items.map((course) => ({
        id: String(course.id),
        name: course.name,
        course_code: course.course_code,
        start_at: course.start_at,
        end_at: course.end_at,
      })),
      has_more,
    }
  })

  registerTool('list_assignments', 'Liệt kê bài tập và hạn nộp của một môn học UET-LMS.', z.strictObject({
    course_id: courseId,
    limit,
  }), async ({ course_id, limit }) => {
    const { items, has_more } = await api.assignments(course_id, limit)
    return {
      items: items.map((assignment) => ({
        id: String(assignment.id),
        name: assignment.name,
        due_at: assignment.due_at,
        unlock_at: assignment.unlock_at,
        lock_at: assignment.lock_at,
        points_possible: assignment.points_possible,
        url: PORTAL_ORIGIN + '/courses/' + course_id + '/assignments/' + assignment.id,
      })),
      has_more,
    }
  })

  registerTool('list_announcements', 'Đọc thông báo gần đây của một môn học UET-LMS.', z.strictObject({
    course_id: courseId,
    days: z.int().min(1).max(90).default(14).describe('Số ngày tính từ thời điểm hiện tại.'),
    limit: limit.default(10),
  }), async ({ course_id, days, limit }) => {
    const { items, has_more } = await api.announcements(course_id, days, limit)
    return {
      items: items.map((announcement) => ({
        id: String(announcement.id),
        title: announcement.title,
        posted_at: announcement.posted_at,
        message_html: announcement.message?.slice(0, 3000),
        message_truncated: (announcement.message?.length ?? 0) > 3000,
        url: PORTAL_ORIGIN + '/courses/' + course_id + '/discussion_topics/' + announcement.id,
      })),
      has_more,
    }
  })

  return server
}

serveStdio(createServer)
