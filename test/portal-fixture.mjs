import assert from 'node:assert/strict'

globalThis.fetch = async (url, options) => {
  assert.equal(url.origin, 'https://portal.uet.vnu.edu.vn')
  assert.equal(options.redirect, 'manual')
  assert.equal(options.headers.Authorization, 'Bearer test-token')

  if (options.method === 'POST') {
    assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded;charset=UTF-8')
    const body = new URLSearchParams(options.body)
    if (url.pathname === '/api/v1/courses/9007199254740993/assignments/8/submissions') {
      assert.equal(body.get('submission[submission_type]'), 'online_text_entry')
      assert.equal(body.get('submission[body]'), '&lt;b&gt;Bài làm&lt;/b&gt;')
      return Response.json({ id: '80', user_id: '42', body: 'Không trả lại nội dung riêng tư' })
    }
    if (url.pathname === '/api/v1/courses/9007199254740993/discussion_topics/9/entries') {
      assert.deepEqual([...body], [['message', 'Ý kiến &amp; góp ý']])
      return Response.json({ id: '90', message: 'Không trả lại nội dung riêng tư' })
    }
    assert.fail(`Endpoint ghi không có trong dữ liệu kiểm thử: ${url.pathname}`)
  }
  assert.equal(options.method, 'GET')

  switch (url.pathname) {
    case '/api/v1/users/self/profile':
      return Response.json({ id: '42', name: 'Tài khoản kiểm thử', primary_email: 'private@example.invalid' })
    case '/api/v1/courses':
      return Response.json([{ id: '9007199254740993', name: 'Cấu trúc dữ liệu', course_code: 'INT2203' }])
    case '/api/v1/courses/9007199254740993/assignments': {
      const assignments = [
        {
          id: '8', name: 'Bài số 1', due_at: '2026-12-11T16:59:00Z', points_possible: 10,
          submission: { score: 8.5, grade: '8.5', posted_at: '2026-12-12T09:00:00Z', body: 'Nội dung riêng tư' },
        },
        {
          id: '11', name: 'Bài số 2', points_possible: 20,
          submission: { score: 0, grade: '0', posted_at: '2026-12-12T09:00:00Z' },
        },
        { id: '12', name: 'Bài số 3', points_possible: 10 },
        {
          id: '13', name: 'Bài số 4', points_possible: 10,
          submission: { score: 9, grade: '9', posted_at: null },
        },
      ]
      const includeSubmission = url.searchParams.getAll('include[]').includes('submission')
      return Response.json(includeSubmission ? assignments : assignments.map(({ submission, ...assignment }) => assignment))
    }
    case '/api/v1/courses/9007199254740993/discussion_topics':
      return Response.json([{ id: '9', title: 'Trao đổi tuần 1', message: 'Không cần trả lại' }])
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
