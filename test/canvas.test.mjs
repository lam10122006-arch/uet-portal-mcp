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
