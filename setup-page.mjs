import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const MAX_BODY_BYTES = 8192

function documentPage(path, nonce, message = '', success = false, showForm = true) {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Kết nối cổng học tập · UET Portal MCP</title>
  <style nonce="${nonce}">
    :root{color-scheme:light;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#182b3a;background:#eff3f7}
    *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:28px 18px}
    main{width:100%;max-width:960px;display:grid;grid-template-columns:.85fr 1.15fr;background:#fff;border:1px solid #dce4eb;border-radius:24px;overflow:hidden;box-shadow:0 24px 70px #233c5610}
    aside{padding:42px 32px;background:#163a4b;color:#e3edf0;display:flex;flex-direction:column;justify-content:space-between;gap:48px}
    .brand{font-size:13px;font-weight:700;letter-spacing:.07em}aside p{font-size:14px;line-height:1.7;color:#d4e3e9;margin:0}aside p+p{margin-top:20px}
    section{padding:42px 38px}
    h1{font-size:27px;line-height:1.25;letter-spacing:-.03em;margin:0 0 12px}.intro{font-size:14px;line-height:1.65;color:#546675;margin:0 0 28px}
    label{display:block;font-size:14px;font-weight:650;margin-bottom:10px}input{width:100%;min-height:50px;border:1px solid #9aaebc;border-radius:10px;font:inherit;padding:12px 14px;background:#fcfdff;color:#182b3a}
    input:focus-visible,button:focus-visible{outline:3px solid #83bcb8;outline-offset:3px}.hint{font-size:12px;line-height:1.6;color:#5b6d79;margin:10px 0 22px}
    button{width:100%;min-height:48px;border:0;border-radius:10px;background:#176957;color:#fff;font:inherit;font-weight:650;cursor:pointer;padding:12px 18px}button:hover{background:#115443}
    .note{font-size:12px;line-height:1.65;color:#657580;margin:22px 0 0}.message{border:1px solid #d7a679;background:#fff6ed;padding:14px;border-radius:10px;font-size:14px;line-height:1.6;margin:0 0 22px}
    .success{border-color:#9ccbbc;background:#effaf5}
    @media(max-width:700px){body{padding:18px 12px}main{max-width:480px;grid-template-columns:1fr;border-radius:18px}aside{padding:26px;gap:22px}aside p{font-size:13px}section{padding:30px 26px}h1{font-size:25px}}
  </style>
</head>
<body>
<main>
  <aside aria-label="Thông tin kết nối">
    <div class="brand">UET PORTAL MCP</div>
    <div><p>Trang thiết lập chỉ mở trên máy đang chạy MCP. Liên kết tạm thời tự đóng khi phiên hết hạn.</p><p>Trên Windows, token được mã hóa bằng DPAPI và được đọc bằng cùng tài khoản Windows đã lưu token.</p></div>
  </aside>
  <section aria-labelledby="heading">
    <h1 id="heading">${success ? 'Token đã được lưu' : 'Thêm token Canvas'}</h1>
    <p class="intro">${success ? 'Bạn có thể đóng tab này và quay lại cuộc trò chuyện để tiếp tục.' : 'Dán token Canvas được cấp cho tích hợp UET-LMS để kết nối MCP.'}</p>
    ${message ? `<p class="message${success ? ' success' : ''}" role="${success ? 'status' : 'alert'}">${message}</p>` : ''}
    ${success || !showForm ? '' : `<form action="${path}" method="post" autocomplete="off">
      <label for="token">Token truy cập cá nhân</label>
      <input id="token" name="token" type="password" required maxlength="4096" autocomplete="new-password" autocapitalize="none" spellcheck="false" aria-describedby="token-hint" autofocus>
      <p class="hint" id="token-hint">Token được ẩn khi nhập. Chỉ lưu sau khi kiểm tra kết nối với Canvas thành công.</p>
      <button type="submit">Lưu và kết nối</button>
    </form>
    <p class="note">Sau khi kết nối thành công, phiên thiết lập sẽ đóng. Mở lại từ công cụ MCP khi cần đổi token.</p>`}
  </section>
</main>
</body>
</html>`
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0
        reject(Object.assign(new Error('Nội dung quá lớn.'), { status: 413 }))
      } else {
        chunks.push(chunk)
      }
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => reject(new Error('Không đọc được nội dung.')))
    req.on('aborted', () => reject(new Error('Yêu cầu đã bị ngắt.')))
  })
}

export function createTokenSetup({ verifyToken, saveToken, ttlMs = 300_000 }) {
  if (typeof verifyToken !== 'function' || typeof saveToken !== 'function') {
    throw new TypeError('Cần cung cấp hàm kiểm tra và lưu token.')
  }
  if (!Number.isInteger(ttlMs) || ttlMs <= 0 || ttlMs > 2_147_483_647) {
    throw new TypeError('Thời hạn phiên không hợp lệ.')
  }

  let active
  let opening

  async function start() {
    const path = `/setup/${randomBytes(32).toString('hex')}`
    const session = { busy: false, closed: false }
    let timer
    let origin
    let host
    let expiresAt

    function close(force = false) {
      session.closed = true
      clearTimeout(timer)
      if (active === session) active = undefined
      server.close()
      if (force) server.closeAllConnections()
    }

    function reply(res, status, message = '', success = false) {
      if (res.destroyed || res.writableEnded) return
      const nonce = randomBytes(16).toString('base64')
      res.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        // Giữ Origin của biểu mẫu cùng nguồn và chặn Referer sang nguồn khác.
        'Referrer-Policy': 'same-origin',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
        Connection: 'close',
      })
      res.end(documentPage(path, nonce, message, success, [200, 400, 409, 413].includes(status)))
    }

    async function handle(req, res) {
      if (req.headers.host !== host) return reply(res, 403, 'Yêu cầu không hợp lệ.')
      if (session.closed || Date.now() >= expiresAt) return reply(res, 410, 'Phiên thiết lập đã kết thúc. Hãy mở một phiên mới từ MCP.')
      if (req.url !== path) return reply(res, 404, 'Không tìm thấy trang thiết lập.')
      if (req.method === 'GET') return reply(res, 200)
      if (req.method !== 'POST') return reply(res, 405, 'Phương thức không được hỗ trợ.')
      if (req.headers.origin !== origin) return reply(res, 403, 'Yêu cầu không hợp lệ. Hãy gửi từ trang thiết lập này.')
      if (!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
        return reply(res, 415, 'Định dạng nội dung không được hỗ trợ.')
      }
      if (session.busy) return reply(res, 409, 'Một yêu cầu đang được xử lý. Vui lòng chờ rồi thử lại nếu cần.')
      session.busy = true
      let token
      try {
        const raw = await readBody(req)
        const params = new URLSearchParams(raw)
        const keys = [...params.keys()]
        token = params.get('token')?.trim()
        if (keys.length !== 1 || keys[0] !== 'token' || !token || token.length > 4096 || /[\u0000-\u0020\u007f]/u.test(token)) {
          return reply(res, 400, 'Hãy nhập một token hợp lệ vào ô bên dưới.')
        }
        await verifyToken(token)
        // Không lưu kết quả kiểm tra đã hoàn tất sau khi phiên hết hạn.
        if (session.closed || Date.now() >= expiresAt) return reply(res, 410, 'Phiên thiết lập đã kết thúc. Hãy mở một phiên mới từ MCP.')
        await saveToken(token)
        reply(res, 200, 'Đã kiểm tra kết nối và lưu token thành công. Liên kết thiết lập này đã được vô hiệu hóa.', true)
        close()
      } catch (error) {
        reply(res, error?.status === 413 ? 413 : 400, error?.status === 413
          ? 'Nội dung quá lớn. Hãy chỉ nhập token truy cập cá nhân.'
          : 'Chưa thể kiểm tra hoặc lưu token. Hãy kiểm tra token và kết nối rồi thử lại.')
      } finally {
        token = undefined
        session.busy = false
      }
    }

    const server = createServer({ headersTimeout: 5000, requestTimeout: 10000, maxHeaderSize: 8192 }, (req, res) => {
      handle(req, res).catch(() => reply(res, 400, 'Không thể xử lý yêu cầu. Hãy thử lại.'))
    })
    server.maxConnections = 16
    server.on('error', () => close(true))
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
          server.removeListener('error', reject)
          resolve()
        })
      })
    } catch {
      throw new Error('Không thể mở trang thiết lập trên máy này.')
    }
    server.unref()
    host = `127.0.0.1:${server.address().port}`
    origin = `http://${host}`
    expiresAt = Date.now() + ttlMs
    session.info = { url: `${origin}${path}`, expires_at: new Date(expiresAt).toISOString() }
    active = session
    timer = setTimeout(() => close(true), ttlMs)
    timer.unref()
    return { ...session.info }
  }

  return async function openTokenSetup() {
    if (active && !active.closed && Date.parse(active.info.expires_at) > Date.now()) return { ...active.info }
    if (!opening) opening = start().finally(() => { opening = undefined })
    return opening
  }
}
