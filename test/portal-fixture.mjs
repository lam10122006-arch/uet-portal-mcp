import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'

const { spawnSync } = childProcess
const dpapiStages = ['start', 'module', 'input', 'done']
childProcess.spawnSync = (file, args, options) => {
  const encodedIndex = Array.isArray(args) ? args.indexOf('-EncodedCommand') + 1 : 0
  if (!encodedIndex || !file.endsWith('powershell.exe')) return spawnSync(file, args, options)

  const script = Buffer.from(args[encodedIndex], 'base64').toString('utf16le')
  if (!script.includes('[Console]::In.ReadToEnd()')) return spawnSync(file, args, options)

  const mark = (stage) => '[Console]::Error.WriteLine("UET-DPAPI-' + stage + '")'
  const tracedScript = [
    mark('start'),
    script
      .replace(/^(Import-Module .+)$/m, '$1\n' + mark('module'))
      .replace(/^(.+ReadToEnd\(\))$/m, '$1\n' + mark('input')),
    mark('done'),
  ].join('\n')
  const tracedArgs = [...args]
  tracedArgs[encodedIndex] = Buffer.from(tracedScript, 'utf16le').toString('base64')
  const result = spawnSync(file, tracedArgs, options)
  if (result.status !== 0) {
    // Chỉ ghi mốc thực thi và mã tiến trình. Dữ liệu token không xuất hiện trong log.
    const stages = dpapiStages.filter((stage) => result.stderr?.includes('UET-DPAPI-' + stage))
    console.error('DPAPI kiểm thử:', JSON.stringify({ stages, status: result.status, error: result.error?.code }))
  }
  return result
}
syncBuiltinESMExports()

const topicPath = '/api/v1/courses/9007199254740993/discussion_topics/9'
const rootId = '9007199254740995'
const createdAt = '2026-12-09T08:00:00Z'
const homeworkDue = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
const homeworkUnlock = new Date(Date.parse(homeworkDue) - 3 * 24 * 60 * 60 * 1000).toISOString()
const failedDeleteAttempts = new Map()
const inboxAttempts = new Map()
const plannerQueries = new Map()
const inboxMessage = '  <b>Chào cô Nguyễn Ánh</b> & "xin phép"\nDòng hai 😀\n  '
const entries = new Map([
  [rootId, { id: rootId, parent_id: null, user_name: 'Giảng viên', message: '<p>Câu hỏi tuần 1</p>', created_at: createdAt, updated_at: createdAt }],
  ['92', { id: '92', parent_id: rootId, user_name: 'Bạn học', message: '<p>Ý kiến ban đầu</p>' }],
  ['93', { id: '93', user_name: 'Bạn học', message: 'x'.repeat(3001), attachment: { id: '930', display_name: 'ghi-chu.txt' } }],
  ['94', { id: '94', deleted: true }],
])

globalThis.fetch = async (url, options) => {
  assert.equal(url.origin, 'https://portal.uet.vnu.edu.vn')
  assert.equal(options.redirect, 'manual')
  assert.equal(options.headers.Authorization, 'Bearer test-token')

  if (options.method === 'DELETE') {
    const failureStatus = url.pathname === topicPath + '/entries/96' ? 403
      : url.pathname === topicPath + '/entries/97' ? 503 : null
    if (failureStatus) {
      failedDeleteAttempts.set(failureStatus, (failedDeleteAttempts.get(failureStatus) ?? 0) + 1)
      return Response.json({ message: 'Lỗi giả lập, không được tự gửi lại' }, { status: failureStatus })
    }
    assert.equal(url.pathname, topicPath + '/entries/91')
    assert.deepEqual([...failedDeleteAttempts], [[403, 1], [503, 1]], 'Không được tự thử lại thao tác ghi bị lỗi')
    assert.equal(options.body, undefined)
    assert.equal(entries.get('91')?.deleted, undefined, 'Không được tự gửi lại lệnh xóa')
    entries.set('91', { id: '91', parent_id: '92', deleted: true })
    return new Response(null, { status: 204 })
  }

  if (options.method === 'PUT') {
    assert.equal(url.pathname, topicPath + '/entries/91', 'Không được PUT bài có tệp đính kèm')
    assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded;charset=UTF-8')
    const body = new URLSearchParams(options.body)
    assert.deepEqual([...body], [['message', '&lt;b&gt;Đã sửa&lt;/b&gt; &amp; &quot;đúng&quot;<br>\nDòng hai']])
    const entry = entries.get('91')
    assert.ok(entry, 'Cần đăng trả lời trước khi sửa')
    assert.equal(entry.message, '&lt;p&gt;Trả lời lồng&lt;/p&gt;')
    Object.assign(entry, { message: body.get('message'), updated_at: '2026-12-09T08:01:00Z' })
    return Response.json(entry)
  }

  if (options.method === 'POST') {
    assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded;charset=UTF-8')
    const body = new URLSearchParams(options.body)
    if (url.pathname === '/api/v1/conversations') {
      const recipient = body.get('recipients[]')
      const count = (inboxAttempts.get(recipient) ?? 0) + 1
      inboxAttempts.set(recipient, count)
      assert.equal(count, 1, 'Không được tự thử lại thao tác gửi Inbox')
      assert.deepEqual([...body].sort(([left], [right]) => left.localeCompare(right)), [
        ['body', inboxMessage],
        ...(recipient === '501' ? [['context_code', 'course_9007199254740993']] : []),
        ['force_new', 'true'], ['group_conversation', 'false'], ['mode', 'sync'],
        ['recipients[]', recipient], ['subject', 'Trao đổi <tuần 1> & góp ý 😀'],
      ].sort(([left], [right]) => left.localeCompare(right)))
      assert.ok(['501', '502', '5403', '5500', '5501', '5502', '5503', '5504', '5505', '5506', '5507'].includes(recipient))
      if (recipient === '5403') return Response.json({ message: 'Bị từ chối' }, { status: 403 })
      if (recipient === '5500') throw new TypeError('Lỗi mạng giả lập sau khi gửi')
      if (recipient === '5501') return new Response('không phải JSON', { status: 201 })
      const conversation = {
        id: '9007199254740999', audience: [recipient], subject: body.get('subject'),
        participants: [{ id: recipient, name: 'Không trả lại thông tin riêng tư' }],
        messages: [{ body: inboxMessage }],
      }
      if (recipient === '5502') conversation.audience = ['999']
      if (recipient === '5503') conversation.audience.push('999')
      if (recipient === '5504') conversation.subject = 'Sai tiêu đề'
      if (recipient === '5507') conversation.id = 'course_9'
      if (recipient === '502') {
        for (const failedId of ['5403', '5500', '5501', '5502', '5503', '5504', '5505', '5506', '5507']) {
          assert.equal(inboxAttempts.get(failedId), 1, 'Lỗi gửi phải dừng sau đúng một yêu cầu')
        }
      }
      return Response.json(recipient === '5505' ? conversation
        : recipient === '5506' ? [conversation, conversation] : [conversation], { status: 201 })
    }
    if (url.pathname === '/api/v1/courses/9007199254740993/assignments/8/submissions') {
      assert.equal(body.get('submission[submission_type]'), 'online_text_entry')
      assert.equal(body.get('submission[body]'), '&lt;b&gt;Bài làm&lt;/b&gt;')
      return Response.json({ id: '80', user_id: '42', body: 'Không trả lại nội dung riêng tư' })
    }
    if (url.pathname === '/api/v1/courses/9007199254740993/discussion_topics/9/entries') {
      assert.deepEqual([...body], [['message', 'Ý kiến &amp; góp ý']])
      assert.ok(!entries.has('90'), 'Không được tự gửi lại lệnh đăng')
      const entry = { id: '90', parent_id: null, user_name: 'Tài khoản kiểm thử', message: body.get('message'), created_at: createdAt }
      entries.set(entry.id, entry)
      return Response.json(entry)
    }
    if (url.pathname === topicPath + '/entries/92/replies') {
      assert.deepEqual([...body], [['message', '&lt;p&gt;Trả lời lồng&lt;/p&gt;']])
      assert.ok(!entries.has('91'), 'Không được tự gửi lại lệnh đăng lồng')
      const entry = { id: '91', parent_id: '92', user_name: 'Tài khoản kiểm thử', message: body.get('message'), created_at: createdAt }
      entries.set(entry.id, entry)
      return Response.json(entry)
    }
    assert.fail(`Endpoint ghi không có trong dữ liệu kiểm thử: ${url.pathname}`)
  }
  assert.equal(options.method, 'GET')

  if (url.pathname === '/api/v1/conversations') {
    const scope = url.searchParams.get('scope') ?? 'inbox'
    const page = url.searchParams.get('page')
    assert.ok(['inbox', 'sent', 'unread', 'starred', 'archived'].includes(scope))
    assert.deepEqual([...url.searchParams.keys()].sort(), ['per_page', ...(scope === 'inbox' ? [] : ['scope']), ...(page ? ['page'] : [])].sort())
    assert.equal(url.searchParams.get('per_page'), scope === 'inbox' ? '25' : '2')
    if (page === 'denied') return Response.json({ message: 'Riêng tư' }, { status: 403 })
    if (page === 'invalid-shape') return Response.json({ id: 701 })
    if (page === 'invalid-id') return Response.json([{ id: 'course_9' }])
    if (page === 'wrong-origin' || page === 'wrong-path') {
      const next = page === 'wrong-origin'
        ? 'https://untrusted.invalid/api/v1/conversations?page=2'
        : 'https://portal.uet.vnu.edu.vn/api/v1/users/self/profile?page=2'
      return Response.json([], { headers: { Link: `<${next}>; rel="next"` } })
    }
    if (page) {
      assert.equal(page, 'inbox/next+page')
      return Response.json([{ id: 702 }])
    }
    const next = new URL(url)
    next.searchParams.set('page', 'inbox/next+page')
    // Chỉ nhận page từ Link; không nhận bộ lọc hay cỡ trang bị thay thế.
    next.searchParams.set('scope', scope === 'sent' ? 'archived' : 'sent')
    next.searchParams.set('per_page', '50')
    return Response.json([{
      id: '9007199254740999', subject: 'Trao đổi học tập', workflow_state: 'unread', message_count: 3,
      participants: [{ id: '9007199254740997', name: 'Nguyễn Ánh', email: 'private@example.invalid', avatar_url: 'https://private.invalid/avatar' }],
      last_message: 'Tin gần nhất', last_message_at: '2026-12-09T15:00:00+07:00',
      last_authored_message: 'Tin đã gửi', last_authored_message_at: '2026-12-09T14:00:00+07:00',
      private: 'Không đưa vào kết quả',
    }], { headers: { Link: `<${next.href}>; rel="next"` } })
  }

  const conversationMatch = /^\/api\/v1\/conversations\/(\d+)$/.exec(url.pathname)
  if (conversationMatch) {
    assert.deepEqual([...url.searchParams], [['auto_mark_as_read', 'false']], 'Đọc hội thoại không được đánh dấu đã đọc')
    const id = conversationMatch[1]
    if (id === '7403') return Response.json({ message: 'Riêng tư' }, { status: 403 })
    if (id === '7711') return Response.json({ id: '999' })
    if (id === '7712') return Response.json({ id, messages: 'sai kiểu' })
    if (id === '702') return Response.json({ id, messages: [] })
    if (id === '704') return Response.json({ id, last_authored_message_at: '2026-12-09T08:00:00Z', messages: [] })
    return Response.json({
      id, subject: 'Trao đổi học tập', workflow_state: id === '703' ? 'archived' : 'unread',
      participants: [{ id: 501, name: 'Giảng viên', email: 'private@example.invalid' }],
      messages: [
        { id: '9007199254740998', author_id: '501', created_at: '2026-12-09T15:00:00+07:00', body: '<p>Tin mới 😀</p>', attachments: [{ id: 1, url: 'https://private.invalid/download' }] },
        { id: 92, author_id: 42, created_at: '2026-12-09T07:00:00Z', body: 'Tin trước', attachments: [] },
        { id: 91 },
      ],
    })
  }

  if (url.pathname === '/api/v1/planner/items') {
    const scope = url.searchParams.get('context_codes[]')
    const page = url.searchParams.get('page')
    const size = url.searchParams.get('per_page')
    assert.equal(options.headers.Accept, 'application/json+canvas-string-ids')
    assert.equal(url.searchParams.get('filter'), 'incomplete_items')
    assert.equal(url.searchParams.get('order'), 'asc')
    assert.deepEqual([...url.searchParams.keys()].sort(), [
      'start_date', 'end_date', 'filter', 'order', 'per_page',
      ...(scope ? ['context_codes[]'] : []), ...(page ? ['page'] : []),
    ].sort())
    const start = url.searchParams.get('start_date')
    const end = url.searchParams.get('end_date')
    assert.equal(new Date(start).toISOString(), start)
    assert.equal(new Date(end).toISOString(), end)
    if (scope === 'course_7429') return Response.json({ message: 'Không trả lại chi tiết riêng tư' }, { status: 429 })
    assert.equal(size, scope ? '2' : '25')
    assert.equal(Date.parse(end) - Date.parse(start), (scope ? 3 : 7) * 86_400_000)
    if (scope) assert.equal(scope, 'course_9007199254740993')
    const key = scope ?? 'all'
    if (!page) plannerQueries.set(key, { start, end, size })
    else assert.deepEqual({ start, end, size }, plannerQueries.get(key), 'Mã tiếp tục phải giữ nguyên cửa sổ thời gian, phạm vi và cỡ trang')

    const date = (offset) => new Date(Date.parse(start) + offset).toISOString()
    const assignment = (id, courseId, offset, overrides = {}) => ({
      plannable_type: 'assignment', plannable_id: id, course_id: courseId,
      context_name: courseId === '7' ? 'Toán rời rạc' : 'Cấu trúc dữ liệu',
      plannable_date: date(offset), html_url: 'https://untrusted.invalid/private',
      plannable: { id: '999', title: 'Bài ' + id, due_at: '2000-01-01T00:00:00Z', description: 'Nội dung riêng tư' },
      submissions: { submitted: false, excused: false, score: 9, grade: '9' },
      ...overrides,
    })
    const next = (nativePage) => {
      const target = new URL(url)
      target.searchParams.set('page', nativePage)
      // Link của Canvas không được phép thay thế bộ lọc đã chốt trong mã tiếp tục.
      target.searchParams.set('filter', 'all')
      target.searchParams.set('per_page', '50')
      target.searchParams.set('start_date', '2000-01-01T00:00:00.000Z')
      target.searchParams.set('context_codes[]', 'course_999')
      return { headers: { Link: `<${target.href}>; rel="next"` } }
    }
    if (!page) {
      return Response.json([
        assignment('10', '9007199254740993', 1000, { plannable_type: 'quiz' }),
        assignment('11', '9007199254740993', 2000, { planner_override: { marked_complete: true } }),
      ], next('planner/two'))
    }
    if (page === 'planner/two') {
      const valid = assignment('81', '9007199254740993', 3_600_000)
      if (scope) return Response.json([valid, assignment('82', '7', 7_200_000)], next('planner+three'))
      return Response.json([
        valid, assignment('82', '7', 7_200_000),
        assignment('12', '7', 3000, { submissions: { submitted: true } }),
        assignment('13', '7', 4000, { submissions: { excused: true } }),
        assignment('14', '7', 5000, { plannable_date: null }),
        assignment('15', '7', 6000, { plannable_date: 'không phải ngày' }),
        assignment('16', '7', -1),
        assignment('17', '7', Date.parse(end) - Date.parse(start) + 1),
      ], next('planner+three'))
    }
    assert.equal(page, 'planner+three')
    return Response.json([assignment('83', '9007199254740993', 10_800_000, { context_name: null })])
  }

  const rolesMatch = /^\/api\/v1\/courses\/(880[1-5])\/users$/.exec(url.pathname)
  if (rolesMatch) {
    const courseId = rolesMatch[1]
    const type = url.searchParams.get('enrollment_type[]')
    const role = url.searchParams.get('enrollment_role[]')
    const query = url.searchParams.get('search_term')
    const page = url.searchParams.get('page')
    assert.deepEqual(url.searchParams.getAll('include[]'), ['enrollments'])
    assert.deepEqual([...url.searchParams.keys()].sort(), [
      'include[]', 'per_page', ...(type ? ['enrollment_type[]'] : []),
      ...(role ? ['enrollment_role[]'] : []), ...(query ? ['search_term'] : []),
      ...(page ? ['page'] : []),
    ].sort())
    if (courseId === '8802') {
      assert.equal(url.searchParams.get('per_page'), '1')
      assert.equal(query, 'Nguyễn Ánh 😀')
      if (role) {
        assert.ok(['Supervisor', 'Read-Only'].includes(role))
        assert.equal(type, null, 'Vai trò tùy chỉnh phải dùng enrollment_role[]')
      } else if (type) assert.ok(['teacher', 'ta', 'student'].includes(type))
      if (page) {
        assert.equal(page, 'roles/two')
        // Canvas có thể trả cả vai trò tùy chỉnh kế thừa loại ghi danh đang lọc.
        if (type === 'teacher' || type === 'student') {
          const enrollment = type === 'teacher'
            ? { role: 'Supervisor', type: 'TeacherEnrollment' }
            : { role: 'Read-Only', type: 'StudentEnrollment' }
          return Response.json([{ id: '902', name: 'Nguyễn Ánh 😀', enrollments: [enrollment] }])
        }
        return Response.json([])
      }
      const next = new URL(url)
      next.searchParams.set('page', 'roles/two')
      next.searchParams.set('search_term', 'Bộ lọc lạ')
      next.searchParams.set('per_page', '50')
      next.searchParams.set('enrollment_role[]', 'Sai vai trò')
      next.searchParams.set('enrollment_type[]', 'observer')
      return Response.json([{ id: '901', name: 'Nguyễn Ánh 😀', enrollments: [{ role: role ?? type ?? 'Student' }] }], {
        headers: { Link: `<${next.href}>; rel="next"` },
      })
    }
    assert.equal(url.searchParams.get('per_page'), '50')
    assert.equal(type, null)
    assert.equal(role, null)
    if (courseId === '8804') return Response.json({ message: 'private-auth-error' }, { status: 401 })
    if (courseId === '8803') return Response.json([])
    if (query) assert.equal(query, 'Nguyễn 😀')
    if (page) {
      assert.equal(page, 'summary/two')
      if (courseId === '8805') return Response.json({ message: 'private-auth-error' }, { status: 403 })
      if (query) return Response.json([{ id: '910', name: 'Nguyễn 😀 B', enrollments: [{ type: 'StudentEnrollment' }] }])
      return Response.json([
        { id: '901', name: 'Trùng người', enrollments: [{ role: 'Supervisor', type: 'TeacherEnrollment' }] },
        { id: 903, name: 'Trùng đa vai trò', enrollments: [{ type: 'TeacherEnrollment' }, { role: 'TA' }] },
        { id: '904', name: 'Trùng ID số và chuỗi', enrollments: [{ role: 'Student' }] },
        { id: '905', name: 'Trùng thiếu vai trò' },
        { id: '906', name: 'Quan sát', enrollments: [{ role: 'Vai trò riêng', type: 'ObserverEnrollment' }] },
        { id: '907', name: 'Vai trò chưa biết', enrollments: [{ role: 'Unknown', type: 'UnknownEnrollment' }] },
        { id: '909', name: 'Sinh viên khác', enrollments: [{ type: 'StudentEnrollment' }] },
      ])
    }
    const next = new URL(url)
    next.searchParams.set('page', 'summary/two')
    next.searchParams.set('per_page', '1')
    next.searchParams.set('search_term', 'Không được thay bộ lọc')
    const items = query
      ? [{ id: '903', name: 'Nguyễn 😀 A', enrollments: [{ type: 'TeacherEnrollment' }] }]
      : [
        { id: '901', name: 'Người giám sát', enrollments: [{ role: 'Supervisor', type: 'TeacherEnrollment' }, { role: 'Supervisor', type: 'TeacherEnrollment' }] },
        { id: '902', name: 'Chỉ đọc', enrollments: [{ role: 'Read-Only', type: 'StudentEnrollment' }] },
        { id: '903', name: 'Đa vai trò', email: 'private-role@example.invalid', sis_user_id: 'SIS-PRIVATE', enrollments: [{ type: 'TeacherEnrollment', grades: 'private-grades' }, { type: 'TeacherEnrollment' }, { type: 'TaEnrollment' }] },
        { id: 904, name: 'Sinh viên', enrollments: [{ role: 'Student' }] },
        { id: '905', name: 'Thiếu vai trò' },
      ]
    return Response.json(items, { headers: { Link: `<${next.href}>; rel="next"` } })
  }

  const membersMatch = /^\/api\/v1\/courses\/(9007199254740993|321|7403|771[1-4])\/users$/.exec(url.pathname)
  if (membersMatch) {
    const courseId = membersMatch[1]
    assert.deepEqual(url.searchParams.getAll('include[]'), ['enrollments'])
    const role = url.searchParams.get('enrollment_type[]')
    assert.deepEqual([...url.searchParams.keys()].sort(), [
      'include[]', 'per_page', ...(role ? ['enrollment_type[]'] : []),
      ...(url.searchParams.has('search_term') ? ['search_term'] : []),
      ...(url.searchParams.has('page') ? ['page'] : []),
    ].sort())
    if (courseId === '321') {
      assert.ok(['student', 'ta', 'observer', 'designer'].includes(role))
      assert.equal(url.searchParams.get('per_page'), '50')
      return Response.json([])
    }
    if (role) {
      assert.equal(role, 'teacher')
      assert.equal(url.searchParams.get('search_term'), 'Nguyễn Ánh 😀')
      assert.equal(url.searchParams.get('per_page'), '1')
      if (url.searchParams.has('page')) {
        assert.equal(url.searchParams.get('page'), 'opaque/two')
        return Response.json([])
      }
      const next = new URL(url)
      next.searchParams.set('page', 'opaque/two')
      next.searchParams.set('per_page', '50')
      next.searchParams.set('include[]', 'grades')
      next.searchParams.set('enrollment_type[]', 'student')
      next.searchParams.set('search_term', 'Bộ lọc không được thay thế')
      return Response.json([{ id: '9007199254740997', name: 'Nguyễn Ánh 😀', enrollments: [{ role: 'Giảng viên' }] }], {
        headers: { Link: `<${next.href}>; rel="next"` },
      })
    }
    assert.equal(url.searchParams.get('per_page'), '25')
    if (courseId === '7403') return Response.json({ message: 'Không có quyền' }, { status: 403 })
    if (courseId === '7711') return Response.json([{ id: 'course_9', name: 'Sai ID' }])
    if (courseId === '7712') return Response.json([{ id: '501', name: { private: true } }])
    if (courseId === '7713' || courseId === '7714') {
      const next = courseId === '7713'
        ? 'https://portal.uet.vnu.edu.vn/api/v1/users/self/profile?page=2'
        : 'https://untrusted.invalid/api/v1/courses/7714/users?page=2'
      return Response.json([], { headers: { Link: `<${next}>; rel="next"` } })
    }
    return Response.json([
      {
        id: '9007199254740997', name: 'Nguyễn Ánh 😀', short_name: 'Tên ngắn',
        email: 'private@example.invalid', sis_user_id: 'SIS-PRIVATE', avatar_url: 'https://example.invalid/private.png',
        enrollments: [
          { role: 'Giảng viên', type: 'TeacherEnrollment', grades: { private: 'private-grades' } },
          { role: 'Giảng viên', type: 'TeacherEnrollment' }, { type: 'TaEnrollment' },
        ],
      },
      { id: 502, name: 'Bạn học', enrollments: [{ type: 'StudentEnrollment' }] },
      { id: '503', name: 'Quan sát viên' },
    ])
  }

  if (url.pathname === '/api/v1/search/recipients') {
    assert.equal(url.searchParams.get('search'), 'Nguyễn Ánh 😀')
    assert.equal(url.searchParams.get('type'), 'user')
    const selectedCourse = url.searchParams.get('context')
    assert.deepEqual([...url.searchParams.keys()].sort(), selectedCourse
      ? ['context', 'per_page', 'search', 'type'] : ['per_page', 'search', 'type'])
    assert.equal(url.searchParams.get('per_page'), selectedCourse ? '7' : '2')
    if (selectedCourse) assert.equal(selectedCourse, 'course_9007199254740993')
    const recipients = [
      { id: 'course_9007199254740993', name: 'Cả môn', type: 'context' },
      { id: 'group_6', name: 'Cả nhóm', type: 'context' },
      {
        id: '9007199254740997', full_name: 'Nguyễn Ánh 😀', name: 'Tên ngắn',
        common_courses: { '9007199254740993': ['TeacherEnrollment'], '999': ['StudentEnrollment'] },
        avatar_url: 'https://example.invalid/private.png', pronouns: 'riêng tư', email: 'private@example.invalid',
      },
      { id: 502, name: 'Nguyễn Ánh dự phòng', common_courses: { '999': ['StudentEnrollment'] } },
      { id: 'course_7', name: 'Cả môn khác' },
      { id: 'group_8', name: 'Nhóm khác' },
      { id: 'course_9', name: 'Cả môn cuối' },
    ]
    const next = new URL(url)
    next.searchParams.set('page', '2')
    return Response.json(selectedCourse ? recipients : recipients.slice(2, 4), selectedCourse ? { headers: { Link: `<${next.href}>; rel="next"` } } : {})
  }

  if (url.pathname === topicPath + '/entries') {
    const roots = [...entries.values()].filter((entry) => !entry.parent_id)
    if (url.searchParams.get('per_page') === '1') {
      if (url.searchParams.get('page') === '2') return Response.json([entries.get('93')])
      const next = new URL(url)
      next.searchParams.set('page', '2')
      return Response.json([entries.get(rootId)], { headers: { Link: `<${next.href}>; rel="next"` } })
    }
    return Response.json(roots)
  }
  if (url.pathname === topicPath + '/entries/' + rootId + '/replies') {
    return Response.json([...entries.values()].filter((entry) => entry.parent_id))
  }
  if (url.pathname === topicPath + '/entry_list') {
    const ids = url.searchParams.getAll('ids[]')
    assert.equal(ids.length, 1)
    assert.ok(['91', '93'].includes(ids[0]))
    return Response.json(ids.map((id) => entries.get(id)))
  }

  switch (url.pathname) {
    case '/api/v1/courses/123/assignments/456/submissions/self':
      assert.deepEqual(url.searchParams.getAll('include[]').sort(), ['rubric_assessment', 'submission_comments'])
      return Response.json({
        user_id: '42', assignment_id: '456', workflow_state: 'unsubmitted',
        submitted_at: null, body: null, url: null,
        submission_comments: [{
          comment: 'Cần giải thích', created_at: '2026-12-21T08:00:00Z',
          author_name: 'TÊN TÁC GIẢ RIÊNG TƯ', author_email: 'private-feedback@example.invalid',
        }],
      })
    case '/api/v1/courses/123/assignments/456':
      assert.equal(url.searchParams.get('include[]'), 'submission')
      return Response.json({
        id: '456', course_id: '123', name: 'BTVN 1', description: '<p>Tính 1 + 1.</p>',
        submission_types: ['online_text_entry'], published: true, locked_for_user: false,
        due_at: homeworkDue, unlock_at: homeworkUnlock, lock_at: null, allowed_attempts: -1,
        group_category_id: null, quiz_id: null,
        submission: { user_id: '42', assignment_id: '456', workflow_state: 'unsubmitted',
          submitted_at: null, submission_type: null, attempt: null, score: null, grade: null, graded_at: null },
      })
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
