import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSubmissionLinks, probeHomeworkLink } from '../homework-links.mjs'

const drive = 'https://drive.google.com/file/d/FAKE_FILE_ID_123/view'
const doc = 'https://docs.google.com/document/d/FAKE_DOCUMENT_ID/edit'
const github = 'https://github.com/example/homework'
const html = body => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
const publicRepo = '<meta name="octolytics-dimension-repository_id" content="123"><meta name="octolytics-dimension-repository_public" content="true"><main>README</main>'

test('trích URL nộp, href, ký tự HTML và văn bản, loại trùng và thông tin đăng nhập', () => {
  assert.deepEqual(extractSubmissionLinks({
    url: drive,
    body_html: '<a href="' + drive + '">Bài</a><a href="' + doc + '?usp=sharing&amp;tab=t.0">Tài liệu</a>' +
      ' ' + github + '. <a href="https://user:password@example.invalid/file">cấm</a>' +
      '<a href="https://example.invalid/?access_token=secret">cấm</a>' +
      '<a href="http://example.invalid/">cấm</a><a href="https://example.invalid/#id_token=secret">cấm</a>',
  }), [drive, doc + '?usp=sharing&tab=t.0', github])
  assert.deepEqual(extractSubmissionLinks({ body_html: '<a href="https:&#47;&#47;example.invalid/a">Link</a>' }), ['https://example.invalid/a'])
  assert.equal(extractSubmissionLinks({ body_html: Array.from({ length: 30 }, (_, n) => 'https://example.invalid/' + n).join(' ') }).length, 20)
  assert.deepEqual(extractSubmissionLinks({ url: 'https://example.invalid/?resourcekey=secret' }), [])
})

test('không gọi mạng với URL ngoài phạm vi, IP, host giả và trang thao tác', async () => {
  let count = 0
  for (const url of [
    'http://github.com/example/homework', 'https://127.0.0.1/x', 'https://localhost/a',
    'https://drive.google.com.evil.invalid/file/d/FAKE_FILE_ID_123/view', 'https://docs.google.com@evil.invalid/document/d/FAKE_ID_123/edit',
    'https://github.com/example/homework/settings', 'https://github.com/example/homework/issues/new',
    'https://docs.google.com/document/d/FAKE_FILE_ID_123/delete', 'https://drive.google.com/uc?export=download&id=FAKE_FILE_ID_123',
    github + '?token=secret', drive + '?resourcekey=secret', github + '?action=delete',
    'https://github.com:8443/example/homework', 'https://github.com/example/homework/blob/main/../../settings',
  ]) {
    const result = await probeHomeworkLink(url, async () => { count++; return html(publicRepo) })
    assert.equal(result.status, 'unsupported', url)
  }
  assert.equal(count, 0)
})

test('GET ẩn danh chỉ kết luận công khai khi có metadata nội dung phù hợp', async () => {
  const result = await probeHomeworkLink(github, async (url, options) => {
    assert.equal(url, github)
    assert.equal(options.method, 'GET')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.deepEqual(Object.keys(options.headers), ['Accept'])
    assert.ok(options.signal instanceof AbortSignal)
    return html(publicRepo)
  })
  assert.equal(result.status, 'public_readable')
  assert.deepEqual(Object.keys(result), ['status', 'provider', 'reason'])
  for (const markup of ['<html>Loading...</html>', '<title>Google Docs</title>', '<meta name="octolytics-dimension-repository_public" content="true">']) {
    assert.equal((await probeHomeworkLink(github, async () => html(markup))).status, 'unknown')
  }
  assert.equal((await probeHomeworkLink(drive, async () => new Response('%PDF-1.7\nFAKE', { headers: { 'content-type': 'application/pdf' } }))).status, 'public_readable')
  assert.equal((await probeHomeworkLink(drive, async () => new Response('Loading', { headers: { 'content-type': 'application/pdf' } }))).status, 'unknown')
})

test('không coi nội dung README là lỗi chia sẻ hoặc suy quyền của một tệp từ quyền kho', async () => {
  const fetch = async () => html(publicRepo + '<h1>Access denied</h1><p>Request access</p>')
  assert.equal((await probeHomeworkLink(github + '.git', fetch)).status, 'public_readable')
  assert.equal((await probeHomeworkLink(github + '/blob/main/a.py', fetch)).status, 'unknown')
  assert.deepEqual(extractSubmissionLinks({ body_html: '<link rel="stylesheet" href="https://example.invalid/style"><p>' + github + '</p>' }), [github])
})

test('phân biệt yêu cầu đăng nhập, thiếu quyền và không tìm thấy', async () => {
  for (const [markup, expected] of [
    ['<title>Sign in - Google Accounts</title>', 'sign_in_required'],
    ['<form action="https://accounts.google.com/signin">', 'sign_in_required'],
    ['<h1>You need access</h1><button>Request access</button>', 'access_denied'],
    ['<h1>Bạn cần quyền truy cập</h1>', 'access_denied'],
    ['<title>File not found</title>', 'not_found'],
  ]) assert.equal((await probeHomeworkLink(doc, async () => html(markup))).status, expected)
  for (const [code, expected] of [[401, 'sign_in_required'], [403, 'access_denied'], [404, 'not_found'], [410, 'not_found'], [429, 'unknown'], [500, 'unknown']]) {
    assert.equal((await probeHomeworkLink(drive, async () => new Response('', { status: code }))).status, expected)
  }
})

test('chuyển hướng đăng nhập hoặc ngoài phạm vi không được theo tiếp', async () => {
  for (const [location, expected] of [
    ['https://accounts.google.com/v3/signin?continue=abc', 'sign_in_required'],
    ['https://evil.invalid/file', 'unknown'], ['http://127.0.0.1/file', 'unknown'],
    ['https://drive.google.com/file/d/FAKE_FILE_ID_123/delete', 'unknown'],
    [drive + '?access_token=private', 'unknown'],
    [drive.replace('FAKE_FILE_ID_123', 'FAKE_FILE_ID_456'), 'unknown'],
  ]) {
    let calls = 0
    const result = await probeHomeworkLink(drive, async () => { calls++; return new Response(null, { status: 302, headers: { location } }) })
    assert.equal(result.status, expected)
    assert.equal(calls, 1)
    assert.ok(!JSON.stringify(result).includes(location))
  }
  assert.equal((await probeHomeworkLink(github, async () => new Response(null, { status: 302, headers: { location: 'https://github.com/login?return_to=abc' } }))).status, 'sign_in_required')
})

test('chỉ theo trang xem cùng nhà cung cấp và chặn vòng lặp', async () => {
  let calls = 0
  const result = await probeHomeworkLink(drive, async () => {
    calls++
    return calls === 1 ? new Response(null, { status: 302, headers: { location: drive.replace('/view', '/preview') } }) : html('<title>Loading</title>')
  })
  assert.equal(result.status, 'unknown')
  assert.equal(calls, 2)
  calls = 0
  assert.equal((await probeHomeworkLink(drive, async () => { calls++; return new Response(null, { status: 302, headers: { location: drive } }) })).status, 'unknown')
  assert.equal(calls, 1)
})

test('giới hạn dung lượng, lỗi mạng và nội dung không được đưa vào kết quả', async () => {
  const tooLarge = new Response('private', { headers: { 'content-length': '3000000', 'content-type': 'text/html' } })
  assert.equal((await probeHomeworkLink(drive, async () => tooLarge)).status, 'unknown')
  assert.equal((await probeHomeworkLink(drive, async () => new Response('a'.repeat(2100000), { headers: { 'content-type': 'text/html' } }))).status, 'unknown')
  const result = await probeHomeworkLink(drive, async () => { throw new Error('private token') })
  assert.equal(result.status, 'unknown')
  assert.ok(!JSON.stringify(result).includes('private token'))
})

test('chỉ công bố đọc được Google Docs khi trang chứa nội dung hoặc bản xuất bản', async () => {
  assert.equal((await probeHomeworkLink(doc, async () => html('<div class="kix-appview-editor"></div>'))).status, 'unknown')
  assert.equal((await probeHomeworkLink(doc, async () => html('<div class="kix-appview-editor"></div><script>DOCS_modelChunk = [[1,"Bài tập"]]</script>'))).status, 'public_readable')
  const published = 'https://docs.google.com/document/d/e/FAKE_PUBLISHED_ID/pub'
  assert.equal((await probeHomeworkLink(published, async () => html('<div id="contents">Bài tập</div>'))).status, 'public_readable')
})
