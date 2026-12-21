import test from 'node:test'
import assert from 'node:assert/strict'
import { CanvasApi } from '../canvas.mjs'
import { readPdfPages } from '../pdf.mjs'

const portal = 'https://portal.uet.vnu.edu.vn'
const cdn = 'https://cdn-files.uet.vnu.edu.vn'
const file = (patch = {}) => ({ id: '22', display_name: 'BTVN.pdf', 'content-type': 'application/pdf',
  size: 12, url: portal + '/files/22/download?verifier=fixture', ...patch })
const pdf = () => new Response('%PDF-fixture', { headers: { 'Content-Type': 'application/pdf' } })
const denied = code => error => error.code === code

test('tệp đã nộp chỉ nhận URL đúng bài, không gọi mạng cho đích sai', async () => {
  let calls = 0
  const api = new CanvasApi(() => 'fixture-token', async () => { calls++; return pdf() })
  for (const patch of [{ url: 'https://private.invalid/test.pdf' }, { url: cdn + '/uet/account_1/attachments/22/a.pdf' },
    { url: portal + '/files/23/download' }, { url: portal + '/courses/12/files/22/download' },
    { url: portal + '/files/22/download?access_token=bad' }, { url: portal + '/files/22/download#part' },
    { url: 'https://name:secret@portal.uet.vnu.edu.vn/files/22/download' }]) {
    await assert.rejects(api.submissionPdf('11', file(patch)), denied('UNSAFE_FILE_URL'))
  }
  await assert.rejects(api.submissionPdf('../11', file()), denied('INVALID_RESPONSE'))
  await assert.rejects(api.submissionPdf('11', file({ id: 'not-id' })), denied('INVALID_RESPONSE'))
  assert.equal(calls, 0)
})

test('verifier chỉ chuyển tới Portal, chuyển hướng đúng CDN không nhận token', async () => {
  const requests = []
  const api = new CanvasApi(() => 'fixture-token', async (input, options) => {
    const url = new URL(input)
    requests.push(url.origin)
    assert.equal(options.redirect, 'manual')
    if (url.origin === portal) {
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture-token')
      assert.equal(url.searchParams.get('verifier'), 'fixture')
      return new Response(null, { status: 302, headers: { Location: cdn + '/uet/account_1/attachments/22/a.pdf?signature=fake' } })
    }
    assert.equal(new Headers(options.headers).has('authorization'), false)
    return pdf()
  })
  const result = await api.submissionPdf('11', file())
  assert.equal(result.file.id, '22')
  assert.equal(result.bytes.toString(), '%PDF-fixture')
  assert.deepEqual(requests, [portal, cdn])
})

test('giới hạn loại, dung lượng, quyền và redirect được giữ khi đọc tệp đã nộp', async () => {
  let count = 0
  const api = new CanvasApi(() => 'fixture-token', async () => { count++; return pdf() })
  await assert.rejects(api.submissionPdf('11', file({ 'content-type': 'text/html' })), denied('UNSUPPORTED_FILE_TYPE'))
  await assert.rejects(api.submissionPdf('11', file({ size: 20 * 1024 * 1024 + 1 })), denied('FILE_TOO_LARGE'))
  await assert.rejects(api.submissionPdf('11', file({ locked_for_user: true })), denied('FORBIDDEN'))
  assert.equal(count, 0)
  const redirect = new CanvasApi(() => 'fixture-token', async () => new Response(null, {
    status: 302, headers: { Location: 'http://127.0.0.1/private' },
  }))
  await assert.rejects(redirect.submissionPdf('11', file()), denied('UNSAFE_FILE_URL'))
  const large = new CanvasApi(() => 'fixture-token', async () => new Response('%PDF-large', {
    headers: { 'Content-Length': String(20 * 1024 * 1024 + 1) },
  }))
  await assert.rejects(large.submissionPdf('11', file()), denied('FILE_TOO_LARGE'))
  const invalid = new CanvasApi(() => 'fixture-token', async () => new Response('<html>login</html>'))
  await assert.rejects(invalid.submissionPdf('11', file()), denied('INVALID_PDF'))
})

function annotatedPdf(links) {
  const commands = 'BT /F1 12 Tf 72 720 Td (Homework solution) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R /Annots [' +
      links.map((_, i) => (i + 6) + ' 0 R').join(' ') + '] >>',
    '<< /Length ' + commands.length + ' >>\nstream\n' + commands + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...links.map(url => '<< /Type /Annot /Subtype /Link /Rect [20 20 60 60] /A << /S /URI /URI (' +
      url.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)') + ') >> >>'),
  ]
  let result = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(result)); result += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n' })
  const xref = Buffer.byteLength(result)
  result += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' +
    offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF'
  return Buffer.from(result)
}

test('đọc annotation trong PDF giả, loại URL đăng nhập, trùng và giao thức lạ', async () => {
  const bytes = annotatedPdf(['https://example.invalid/review', 'https://example.invalid/review',
    'http://example.invalid/test', 'javascript:alert(1)', 'file:///private', 'https://user:secret@example.invalid/'])
  const normal = await readPdfPages(bytes, 1, 1)
  assert.equal(Object.hasOwn(normal.pages[0], 'links'), false)
  const result = await readPdfPages(bytes, 1, 1, { includeLinks: true })
  assert.equal(result.pages[0].text, 'Homework solution')
  assert.deepEqual(result.pages[0].links, ['https://example.invalid/review', 'http://example.invalid/test'])
  assert.equal(result.pages[0].links_truncated, false)
})

test('giới hạn 50 annotation URL trên một trang và báo khi còn liên kết', async () => {
  const bytes = annotatedPdf(Array.from({ length: 52 }, (_, i) => 'https://example.invalid/' + i))
  const result = await readPdfPages(bytes, 1, 1, { includeLinks: true })
  assert.equal(result.pages[0].links.length, 50)
  assert.equal(result.pages[0].links_truncated, true)
})
