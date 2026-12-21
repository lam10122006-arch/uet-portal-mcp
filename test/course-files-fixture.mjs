import assert from 'node:assert/strict'

const portal = 'https://portal.uet.vnu.edu.vn'
const course = '9007199254740993'
const cdn = 'https://cdn-files.uet.vnu.edu.vn'

// PDF nhỏ tự tạo giúp kiểm tra bộ phân tích thật mà không dùng tài liệu người học.
function createPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R 8 0 R 10 0 R] /Count 4 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    '',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 70000 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 9 0 R >>',
    '',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Scan 12 0 R >> >> /Contents 11 0 R >>',
    '',
    '',
  ]
  const pageCommands = [
    [3, 'BT /F1 12 Tf 72 720 Td (Laboratory 2: Basic combinational circuits) Tj ET'],
    [5, 'BT /F1 12 Tf 72 720 Td (Comparator, priority encoder and barrel shifter) Tj ET'],
    [8, 'BT /F1 12 Tf 72 720 Td (' + 'A'.repeat(8000) + ') Tj 0 -20 Td (Phan tiep theo) Tj ET'],
    [10, 'q 612 0 0 792 0 0 cm /Scan Do Q'],
  ]
  for (const [index, commands] of pageCommands) {
    objects[index] = '<< /Length ' + commands.length + ' >>\nstream\n' + commands + '\nendstream'
  }
  // Trang scan có bốn ô màu và không có lớp chữ để phân biệt với trích văn bản.
  const pixels = 'FF000000FF000000FFFFFF00>'
  objects[11] = '<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ' + pixels.length + ' >>\nstream\n' + pixels + '\nendstream'
  let output = '%PDF-1.4\n'
  const offsets = [0]
  for (let index = 0; index < objects.length; index++) {
    offsets.push(Buffer.byteLength(output))
    output += (index + 1) + ' 0 obj\n' + objects[index] + '\nendobj\n'
  }
  const xref = Buffer.byteLength(output)
  output += 'xref\n0 13\n0000000000 65535 f \n'
  output += offsets.slice(1).map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
  output += 'trailer\n<< /Size 13 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n'
  return Buffer.from(output)
}

const bytes = createPdf()
const file = (id = '1611590') => ({
  id, display_name: 'Lab2.pdf', filename: 'Lab2.pdf', 'content-type': 'application/pdf',
  size: bytes.length, url: portal + '/files/' + id + '/download?verifier=test-verifier',
})

globalThis.fetch = async (input, options) => {
  const url = new URL(input)
  const headers = new Headers(options.headers)
  assert.equal(options.method, 'GET')
  assert.equal(options.redirect, 'manual')
  if (url.origin === cdn) {
    assert.equal(headers.has('authorization'), false, 'CDN tuyệt đối không nhận token Canvas')
    assert.match(url.pathname, /^\/uet\/account_1\/attachments\/161159[04]\/Lab2\.pdf$/)
    return new Response(url.pathname.includes('1611594') ? Buffer.from('%PDF-broken') : bytes, {
      headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(bytes.length) },
    })
  }
  assert.equal(url.origin, portal, 'Chỉ API Portal và CDN được phép trong fixture')
  assert.equal(headers.get('authorization'), 'Bearer test-token')

  if (url.pathname === '/api/v1/courses/' + course + '/files') {
    assert.equal(url.searchParams.get('search_term'), 'Lab')
    assert.equal(url.searchParams.get('per_page'), '1')
    if (url.searchParams.get('page') === '2') return Response.json([{ ...file('1611591'), display_name: 'Lab3.pdf' }])
    const next = new URL(url)
    next.searchParams.set('page', '2')
    return Response.json([file()], { headers: { Link: '<' + next.href + '>; rel="next"' } })
  }
  const metadata = new RegExp('^/api/v1/courses/' + course + '/files/(161159[0-7])$').exec(url.pathname)
  if (metadata) {
    const id = metadata[1]
    if (id === '1611591') return Response.json({}, { status: 403 })
    if (id === '1611596') return Response.json({}, { status: 404 })
    if (id === '1611592') return Response.json({ ...file(id), display_name: 'notes.txt', 'content-type': 'text/plain' })
    if (id === '1611597') return Response.json({ ...file(id), url: 'http://127.0.0.1/private.pdf' })
    return Response.json(file(id))
  }
  const download = /^\/files\/(161159[0-7])\/download$/.exec(url.pathname)
  if (download) {
    assert.equal(url.searchParams.get('verifier'), 'test-verifier')
    const id = download[1]
    const target = id === '1611593' ? 'https://example.invalid/private.pdf'
      : cdn + '/uet/account_1/attachments/' + id + '/Lab2.pdf'
    return new Response(null, { status: 302, headers: { Location: target } })
  }
  assert.fail('Endpoint không có trong fixture tệp: ' + url.pathname)
}
