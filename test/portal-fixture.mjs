import assert from 'node:assert/strict'

globalThis.fetch = async (url, options) => {
  assert.equal(url.origin, 'https://portal.uet.vnu.edu.vn')
  assert.equal(options.method, 'GET')
  assert.equal(options.headers.Authorization, 'Bearer test-token')

  switch (url.pathname) {
    case '/api/v1/users/self/profile':
      return Response.json({ id: '42', name: 'Tài khoản kiểm thử', primary_email: 'private@example.invalid' })
    case '/api/v1/courses':
      return Response.json([{ id: '9007199254740993', name: 'Cấu trúc dữ liệu', course_code: 'INT2203' }])
    case '/api/v1/courses/9007199254740993/assignments':
      return Response.json([{ id: '8', name: 'Bài số 1', due_at: '2026-12-11T16:59:00Z' }])
    case '/api/v1/announcements': {
      assert.equal(url.searchParams.get('context_codes[]'), 'course_9007199254740993')
      const duration = Date.parse(url.searchParams.get('end_date')) - Date.parse(url.searchParams.get('start_date'))
      assert.equal(duration, 7 * 24 * 60 * 60 * 1000)
      return Response.json([{ id: '9', title: 'Đổi phòng học', message: '<p>Phòng 201</p>' }])
    }
    default:
      assert.fail(`Endpoint không có trong dữ liệu kiểm thử: ${url.pathname}`)
  }
}
