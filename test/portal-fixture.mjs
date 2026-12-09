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
const failedDeleteAttempts = new Map()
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
