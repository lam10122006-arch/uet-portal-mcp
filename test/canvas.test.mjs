import assert from 'node:assert/strict'
import test from 'node:test'
import { CanvasApi } from '../canvas.mjs'

const portal = 'https://portal.uet.vnu.edu.vn'

test('báo thiếu token trước khi gửi yêu cầu', async () => {
  const api = new CanvasApi(() => '', () => assert.fail('Đã gọi API khi thiếu token'))

  await assert.rejects(api.profile(), { code: 'TOKEN_REQUIRED' })
})

test('chỉ gửi GET đến UET và đọc các trang Canvas đến giới hạn', async () => {
  const requests = []
  const api = new CanvasApi(() => 'test-token', async (url, options) => {
    requests.push({ url: url.href, method: options.method, headers: options.headers, redirect: options.redirect })

    if (!url.searchParams.has('page')) {
      return Response.json([{ id: '1' }], {
        headers: { Link: `<${portal}/api/v1/courses?page=2>; rel="next"` },
      })
    }

    return Response.json([{ id: '2' }, { id: '3' }])
  })

  assert.deepEqual(await api.courses('active', 2), {
    items: [{ id: '1' }, { id: '2' }],
    has_more: true,
  })
  assert.equal(requests.length, 2)
  assert.equal(new URL(requests[0].url).searchParams.get('enrollment_state'), 'active')
  assert.equal(new URL(requests[0].url).searchParams.get('per_page'), '2')
  for (const request of requests) {
    assert.equal(new URL(request.url).origin, portal)
    assert.equal(request.headers.Authorization, 'Bearer test-token')
    assert.equal(request.headers.Accept, 'application/json+canvas-string-ids')
    assert.equal(request.method, 'GET')
    assert.equal(request.redirect, 'manual')
  }
})

test('từ chối chuyển hướng và không gửi tiếp yêu cầu có token', async () => {
  let requests = 0
  const api = new CanvasApi(() => 'test-token', async () => {
    requests += 1
    return Response.redirect('https://example.invalid/', 302)
  })

  await assert.rejects(api.profile(), { code: 'UNEXPECTED_REDIRECT' })
  assert.equal(requests, 1)
})

test('từ chối đường dẫn phân trang ngoài endpoint ban đầu', async () => {
  let requests = 0
  const api = new CanvasApi(() => 'test-token', async () => {
    requests += 1
    return Response.json([], {
      headers: { Link: '<https://example.invalid/api/v1/courses?page=2>; rel="next"' },
    })
  })

  await assert.rejects(api.courses(undefined, 5), { code: 'INVALID_PAGINATION' })
  assert.equal(requests, 1)
})

test('401 được ánh xạ thành lỗi xác thực và không trả lại nội dung phản hồi', async () => {
  const api = new CanvasApi(() => 'test-token', async () => Response.json(
    { status: 'unauthenticated', errors: [{ message: 'sensitive test-token' }] },
    { status: 401 },
  ))

  await assert.rejects(api.profile(), (error) => {
    assert.equal(error.code, 'UNAUTHORIZED')
    assert.equal(error.status, 401)
    assert.doesNotMatch(error.message, /test-token|sensitive/)
    return true
  })
})

test('phân biệt dữ liệu JSON với trang đăng nhập HTML', async () => {
  const api = new CanvasApi(() => 'test-token', async () => new Response('<html>Login</html>'))

  await assert.rejects(api.profile(), { code: 'INVALID_RESPONSE' })
})

test('danh sách thảo luận dùng phân trang đúng endpoint môn học', async () => {
  const api = new CanvasApi(() => 'test-token', async (url, options) => {
    assert.equal(options.method, 'GET')
    assert.equal(url.pathname, '/api/v1/courses/7/discussion_topics')
    assert.equal(url.searchParams.get('per_page'), '2')
    return Response.json([{ id: '9', title: 'Thảo luận tuần 1' }])
  })
  assert.deepEqual(await api.discussions('7', 2), {
    items: [{ id: '9', title: 'Thảo luận tuần 1' }], has_more: false,
  })
})

test('nộp văn bản dùng form Canvas và biến HTML thành văn bản an toàn', async () => {
  let requests = 0
  const api = new CanvasApi(() => 'test-token', async (url, options) => {
    requests += 1
    assert.equal(url.href, portal + '/api/v1/courses/7/assignments/8/submissions')
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    assert.equal(options.headers['Content-Type'], 'application/x-www-form-urlencoded;charset=UTF-8')
    const body = new URLSearchParams(options.body)
    assert.deepEqual([...body], [
      ['submission[submission_type]', 'online_text_entry'],
      ['submission[body]', '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;<br>\nDòng 2'],
    ])
    return Response.json({ id: '81', assignment_id: '8', submission_type: 'online_text_entry', body: 'private', user_id: '42' })
  })
  assert.deepEqual(await api.submitAssignment('7', '8', { text: '<script>alert("x")</script> & \'y\'\nDòng 2' }), {
    confirmed: true, course_id: '7', assignment_id: '8', submission_id: '81',
    submission_type: 'online_text_entry', url: portal + '/courses/7/assignments/8/submissions/42',
  })
  assert.equal(requests, 1)
})

test('nộp URL giữ nguyên URL HTTP(S) trong form và không gửi trường văn bản', async () => {
  const api = new CanvasApi(() => 'test-token', async (url, options) => {
    assert.deepEqual([...new URLSearchParams(options.body)], [
      ['submission[submission_type]', 'online_url'],
      ['submission[url]', 'https://example.invalid/work?a=1&b=2'],
    ])
    return Response.json({ id: '82' })
  })
  const receipt = await api.submitAssignment('7', '8', { url: 'https://example.invalid/work?a=1&b=2' })
  assert.equal(receipt.submission_type, 'online_url')
  assert.equal(receipt.url, portal + '/courses/7/assignments/8')
  assert.doesNotMatch(JSON.stringify(receipt), /example.invalid/)
})

test('trả lời thảo luận tạo bài cấp đầu bằng văn bản được escape', async () => {
  const api = new CanvasApi(() => 'test-token', async (url, options) => {
    assert.equal(url.pathname, '/api/v1/courses/7/discussion_topics/9/entries')
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'manual')
    assert.deepEqual([...new URLSearchParams(options.body)], [['message', '&lt;b&gt;Ý kiến&lt;/b&gt; &amp; góp ý']])
    return Response.json({ id: '91', message: 'private' })
  })
  assert.deepEqual(await api.postDiscussionReply('7', '9', '<b>Ý kiến</b> & góp ý'), {
    confirmed: true, course_id: '7', topic_id: '9', entry_id: '91',
    url: portal + '/courses/7/discussion_topics/9',
  })
})

test('ghi phân biệt từ chối rõ ràng với kết quả chưa biết và không tự thử lại', async () => {
  const cases = [
    [() => Response.json({ errors: ['private test-token'] }, { status: 403 }), 'WRITE_DENIED', 403],
    [() => Response.json({ errors: ['private test-token'] }, { status: 422 }), 'WRITE_DENIED', 422],
    [() => Response.json({}, { status: 503 }), 'WRITE_OUTCOME_UNKNOWN', 503],
    [() => Response.redirect('https://example.invalid/', 302), 'WRITE_OUTCOME_UNKNOWN', 302],
    [() => new Response('<html>Login</html>'), 'WRITE_OUTCOME_UNKNOWN', 200],
    [() => Response.json({ message: 'missing id' }), 'WRITE_OUTCOME_UNKNOWN', 200],
    [() => { throw new Error('private test-token') }, 'WRITE_OUTCOME_UNKNOWN', undefined],
  ]
  for (const [respond, code, status] of cases) {
    let requests = 0
    const api = new CanvasApi(() => 'test-token', async () => { requests += 1; return respond() })
    await assert.rejects(api.postDiscussionReply('7', '9', 'Nội dung'), (error) => {
      assert.equal(error.code, code)
      assert.equal(error.status, status)
      assert.doesNotMatch(error.message, /private|test-token/)
      return true
    })
    assert.equal(requests, 1)
  }
})

test('đọc đúng một trang bài thảo luận và chỉ giữ page từ liên kết tin cậy', async () => {
  const requests = []
  const api = new CanvasApi(() => 'test-token', async (url, options) => {
    requests.push({ url, options })
    return Response.json([{ id: '91', parent_id: null, message: '<p>Nội dung</p>' }], {
      headers: { Link: `<${portal}/api/v1/courses/7/discussion_topics/9/entries?page=opaque%2B2&per_page=99&include[]=private>; rel="next"` },
    })
  })
  assert.deepEqual(await api.discussionEntries('7', '9', { limit: 2, cursor: 'opaque+1&access_token=evil' }), {
    items: [{ id: '91', parent_id: null, message: '<p>Nội dung</p>' }], has_more: true, next_cursor: 'opaque+2',
  })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url.pathname, '/api/v1/courses/7/discussion_topics/9/entries')
  assert.deepEqual([...requests[0].url.searchParams], [['per_page', '2'], ['page', 'opaque+1&access_token=evil']])
  assert.equal(requests[0].options.method, 'GET')
  assert.equal(requests[0].options.redirect, 'manual')
  assert.equal(requests[0].options.headers.Authorization, 'Bearer test-token')
})

test('đọc hậu duệ của root giữ parent_id và kết thúc bằng cursor null', async () => {
  const api = new CanvasApi(() => 'test-token', async (url) => {
    assert.equal(url.pathname, '/api/v1/courses/7/discussion_topics/9/entries/91/replies')
    assert.equal(url.searchParams.get('per_page'), '3')
    return Response.json([{ id: '92', parent_id: '91' }, { id: '93', parent_id: '92' }])
  })
  assert.deepEqual(await api.discussionEntries('7', '9', { rootEntryId: '91', limit: 3 }), {
    items: [{ id: '92', parent_id: '91' }, { id: '93', parent_id: '92' }], has_more: false, next_cursor: null,
  })
})

test('đọc bài thảo luận từ chối phân trang ngoài endpoint và dữ liệu sai', async () => {
  for (const [body, link, code, cursor] of [
    [[], '<https://example.invalid/api/v1/courses/7/discussion_topics/9/entries?page=2>; rel="next"', 'INVALID_PAGINATION'],
    [[], `<${portal}/api/v1/courses/7/discussion_topics/10/entries?page=2>; rel="next"`, 'INVALID_PAGINATION'],
    [[], `<${portal}/api/v1/courses/7/discussion_topics/9/entries?page=2&access_token=secret>; rel="next"`, 'INVALID_PAGINATION'],
    [[], `<${portal}/api/v1/courses/7/discussion_topics/9/entries?page=same>; rel="next"`, 'INVALID_PAGINATION', 'same'],
    [[], `<${portal}/api/v1/courses/7/discussion_topics/9/entries?page=${'x'.repeat(1025)}>; rel="next"`, 'INVALID_PAGINATION'],
    [[], `<${portal}/api/v1/courses/7/discussion_topics/9/entries?per_page=2>; rel="next"`, 'INVALID_PAGINATION'],
    [{ id: '91' }, undefined, 'INVALID_RESPONSE'],
    [[null], undefined, 'INVALID_RESPONSE'],
    [[{ message: 'Thiếu ID' }], undefined, 'INVALID_RESPONSE'],
    [[{ id: 9007199254740992 }], undefined, 'INVALID_RESPONSE'],
    [[{ id: '0' }], undefined, 'INVALID_RESPONSE'],
  ]) {
    const api = new CanvasApi(() => 'test-token', async () => Response.json(body, { headers: link ? { Link: link } : {} }))
    await assert.rejects(api.discussionEntries('7', '9', { limit: 2, cursor }), { code })
  }
})

test('trả lời lồng nhau dùng parent bất kỳ và thêm parent vào receipt', async () => {
  const api = new CanvasApi(() => 'test-token', async (url, options) => {
    assert.equal(url.pathname, '/api/v1/courses/7/discussion_topics/9/entries/92/replies')
    assert.equal(options.method, 'POST')
    assert.deepEqual([...new URLSearchParams(options.body)], [['message', '&lt;b&gt;Góp ý&lt;/b&gt;']])
    return Response.json({ id: '93', parent_id: '92' })
  })
  assert.deepEqual(await api.postDiscussionReply('7', '9', '<b>Góp ý</b>', '92'), {
    confirmed: true, course_id: '7', topic_id: '9', entry_id: '93', parent_entry_id: '92',
    url: portal + '/courses/7/discussion_topics/9',
  })
})

test('sửa bài kiểm tra đúng entry rồi PUT văn bản escape và xác nhận đúng ID', async () => {
  const requests = []
  let tokenReads = 0
  const api = new CanvasApi(() => tokenReads++ === 0 ? 'test-token' : 'replaced-token', async (url, options) => {
    requests.push(options.method)
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    if (options.method === 'GET') {
      assert.equal(url.pathname, '/api/v1/courses/7/discussion_topics/9/entry_list')
      assert.deepEqual([...url.searchParams], [['ids[]', '92']])
      return Response.json([{ id: '92', parent_id: '91', attachment: null }])
    }
    assert.equal(url.pathname, '/api/v1/courses/7/discussion_topics/9/entries/92')
    assert.equal(options.method, 'PUT')
    assert.equal(options.redirect, 'manual')
    assert.deepEqual([...new URLSearchParams(options.body)], [['message', '&lt;b&gt;Sửa&lt;/b&gt;<br>\nDòng 2']])
    return Response.json({ id: '92', message: 'private' })
  })
  assert.deepEqual(await api.updateDiscussionEntry('7', '9', '92', '<b>Sửa</b>\nDòng 2'), {
    confirmed: true, course_id: '7', topic_id: '9', entry_id: '92', url: portal + '/courses/7/discussion_topics/9',
  })
  assert.deepEqual(requests, ['GET', 'PUT'])
  assert.equal(tokenReads, 1)
})

test('không PUT entry bị xóa, không khớp ID hoặc đang có tệp đính kèm', async () => {
  for (const [entries, code] of [
    [[{ id: '92', attachment: { id: '5', filename: 'bai.pdf' } }], 'ENTRY_HAS_ATTACHMENT'],
    [[{ id: '92', attachments: [{ id: '5' }] }], 'ENTRY_HAS_ATTACHMENT'],
    [[{ id: '92', deleted: true }], 'NOT_FOUND'],
    [[{ id: '93' }], 'NOT_FOUND'],
    [[], 'NOT_FOUND'],
    [{ id: '92' }, 'INVALID_RESPONSE'],
  ]) {
    let requests = 0
    const api = new CanvasApi(() => 'test-token', async (_url, options) => {
      requests += 1
      assert.equal(options.method, 'GET')
      return Response.json(entries)
    })
    await assert.rejects(api.updateDiscussionEntry('7', '9', '92', 'Sửa'), { code })
    assert.equal(requests, 1)
  }
})

test('DELETE không có form và chỉ 204 mới xác nhận đã xóa', async () => {
  let requests = 0
  const api = new CanvasApi(() => 'test-token', async (url, options) => {
    requests += 1
    assert.equal(url.pathname, '/api/v1/courses/7/discussion_topics/9/entries/92')
    assert.equal(options.method, 'DELETE')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    assert.equal(options.body, undefined)
    assert.equal(options.headers['Content-Type'], undefined)
    return new Response(null, { status: 204 })
  })
  assert.deepEqual(await api.deleteDiscussionEntry('7', '9', '92'), {
    confirmed: true, deleted: true, course_id: '7', topic_id: '9', entry_id: '92', url: portal + '/courses/7/discussion_topics/9',
  })
  assert.equal(requests, 1)
})

test('PUT và DELETE phân biệt lỗi ghi không thử lại hoặc lộ nội dung nhạy cảm', async () => {
  const cases = [
    [() => Response.json({ errors: ['private test-token'] }, { status: 403 }), 'WRITE_DENIED', 403],
    [() => Response.json({}, { status: 408 }), 'WRITE_OUTCOME_UNKNOWN', 408],
    [() => Response.json({}, { status: 503 }), 'WRITE_OUTCOME_UNKNOWN', 503],
    [() => Response.redirect('https://example.invalid/', 302), 'WRITE_OUTCOME_UNKNOWN', 302],
    [() => new Response('<html>Login</html>'), 'WRITE_OUTCOME_UNKNOWN', 200],
    [() => Response.json({ id: '93' }), 'WRITE_OUTCOME_UNKNOWN', 200],
    [() => { throw new Error('private test-token') }, 'WRITE_OUTCOME_UNKNOWN', undefined],
  ]
  for (const method of ['updateDiscussionEntry', 'deleteDiscussionEntry']) {
    for (const [respond, code, status] of cases) {
      const requests = []
      const api = new CanvasApi(() => 'test-token', async (_url, options) => {
        requests.push(options.method)
        return options.method === 'GET' ? Response.json([{ id: '92' }]) : respond()
      })
      await assert.rejects(api[method]('7', '9', '92', 'Sửa'), (error) => {
        assert.equal(error.code, code)
        assert.equal(error.status, status)
        assert.doesNotMatch(error.message, /private|test-token/)
        return true
      })
      assert.deepEqual(requests, method === 'updateDiscussionEntry' ? ['GET', 'PUT'] : ['DELETE'])
    }
  }
})
