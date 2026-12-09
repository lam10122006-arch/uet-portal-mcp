import assert from 'node:assert/strict'
import { request } from 'node:http'
import test from 'node:test'
import { createTokenSetup } from '../setup-page.mjs'

function send(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, agent: false }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

function post(url, token, extra = {}) {
  return send(url, {
    method: 'POST',
    headers: { origin: new URL(url).origin, 'content-type': 'application/x-www-form-urlencoded', ...extra },
    body: new URLSearchParams({ token }).toString(),
  })
}

test('trang loopback dùng phiên chung, bảo vệ phản hồi và lưu token đúng một lần', async () => {
  const saved = []
  const open = createTokenSetup({
    verifyToken: async (token) => assert.equal(token, 'synthetic-valid-token'),
    saveToken: async (token) => { saved.push(token) },
    ttlMs: 1000,
  })
  const [session, sameSession] = await Promise.all([open(), open()])
  assert.deepEqual(session, sameSession)
  assert.equal(new URL(session.url).hostname, '127.0.0.1')
  assert.ok(Date.parse(session.expires_at) > Date.now())
  const page = await send(session.url)
  assert.equal(page.status, 200)
  assert.match(page.text, /type="password"/)
  assert.equal(page.headers['cache-control'], 'no-store')
  assert.equal(page.headers['referrer-policy'], 'same-origin')
  assert.equal(page.headers['x-frame-options'], 'DENY')
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/)
  assert.equal(page.headers['access-control-allow-origin'], undefined)
  const result = await post(session.url, 'synthetic-valid-token')
  assert.equal(result.status, 200)
  assert.doesNotMatch(result.text, /synthetic-valid-token/)
  assert.deepEqual(saved, ['synthetic-valid-token'])
  await assert.rejects(send(session.url))
})

test('từ chối origin và host sai trước khi gọi kiểm tra hoặc lưu', async () => {
  let checked = 0
  const open = createTokenSetup({
    verifyToken: async () => { checked += 1 },
    saveToken: () => {},
    ttlMs: 1000,
  })
  const { url } = await open()
  assert.equal((await post(url, 'synthetic-token', { origin: 'https://example.invalid' })).status, 403)
  assert.equal((await post(url, 'synthetic-token', { origin: 'null' })).status, 403)
  assert.equal((await post(url, 'synthetic-token', { origin: '' })).status, 403)
  const wrongHost = await send(url, { headers: { host: 'example.invalid' } })
  assert.equal(wrongHost.status, 403)
  assert.ok(!wrongHost.text.includes(new URL(url).pathname))
  const unknownPath = await send(new URL('/', url))
  assert.equal(unknownPath.status, 404)
  assert.ok(!unknownPath.text.includes(new URL(url).pathname))
  assert.equal(checked, 0)
  assert.equal((await post(url, 'synthetic-token')).status, 200)
})

test('lỗi kiểm tra hoặc lưu không lộ dữ liệu và cho nhập lại', async () => {
  const saved = []
  const open = createTokenSetup({
    verifyToken: async (token) => {
      if (token === 'synthetic-bad-token') throw new Error(`upstream secret ${token}`)
    },
    saveToken: (token) => {
      if (token === 'synthetic-storage-error') throw new Error(`storage secret ${token}`)
      saved.push(token)
    },
    ttlMs: 1000,
  })
  const { url } = await open()
  for (const token of ['synthetic-bad-token', 'synthetic-storage-error']) {
    const result = await post(url, token)
    assert.equal(result.status, 400)
    assert.doesNotMatch(result.text, /synthetic-|upstream secret|storage secret/)
  }
  assert.equal((await post(url, 'synthetic-good-token')).status, 200)
  assert.deepEqual(saved, ['synthetic-good-token'])
})

test('chặn gửi trùng trong khi kiểm tra và chỉ lưu một token', async () => {
  let release
  let entered
  const started = new Promise((resolve) => { entered = resolve })
  const pending = new Promise((resolve) => { release = resolve })
  const saved = []
  const open = createTokenSetup({
    verifyToken: async () => { entered(); await pending },
    saveToken: (token) => { saved.push(token) },
    ttlMs: 1000,
  })
  const { url } = await open()
  const first = post(url, 'synthetic-first')
  await started
  assert.equal((await post(url, 'synthetic-second')).status, 409)
  release()
  assert.equal((await first).status, 200)
  assert.deepEqual(saved, ['synthetic-first'])
})

test('giới hạn kiểu và kích thước nội dung, không nhận token từ query', async () => {
  let checked = 0
  const open = createTokenSetup({
    verifyToken: async () => { checked += 1 },
    saveToken: () => {},
    ttlMs: 1000,
  })
  const { url } = await open()
  assert.equal((await post(url, 'synthetic-token', { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post(url, 'x'.repeat(9000))).status, 413)
  assert.equal((await post(`${url}?token=synthetic-query`, 'synthetic-token')).status, 404)
  assert.equal(checked, 0)
  assert.equal((await post(url, 'synthetic-token')).status, 200)
})

test('hết hạn đóng listener, tạo phiên mới và chặn lưu sau kiểm tra quá hạn', async () => {
  let release
  let entered
  const started = new Promise((resolve) => { entered = resolve })
  const pending = new Promise((resolve) => { release = resolve })
  const saved = []
  const open = createTokenSetup({
    verifyToken: async () => { entered(); await pending },
    saveToken: (token) => { saved.push(token) },
    ttlMs: 80,
  })
  const session = await open()
  const result = post(session.url, 'synthetic-expired').catch(() => null)
  await started
  await new Promise((resolve) => setTimeout(resolve, 120))
  release()
  await result
  assert.deepEqual(saved, [])
  await assert.rejects(send(session.url))
  const next = await open()
  assert.notEqual(next.url, session.url)
})
