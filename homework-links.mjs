const maxLinks = 20
const maxUrl = 4096
const maxBytes = 2 * 1024 * 1024
const timeoutMs = 8000
const secretName = /(?:token|password|passwd|secret|signature|credential|authorization|api[_-]?key|resourcekey|^key$|^auth$)/i

function decodeEntities(value) {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#(?:x[0-9a-f]+|\d+));/gi, entity => {
    const names = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' }
    if (entity[1] !== '#') return names[entity.toLowerCase()] ?? entity
    const code = entity[2].toLowerCase() === 'x' ? parseInt(entity.slice(3, -1), 16) : Number(entity.slice(2, -1))
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })
}

function safeUrl(value) {
  if (typeof value !== 'string' || value.length > maxUrl || /[\u0000-\u0020\u007f]/u.test(value)) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        [...url.searchParams.keys()].some(key => secretName.test(key)) ||
        /(?:access_token|id_token|password|secret|signature|api[_-]?key)=/i.test(url.hash)) return null
    return url
  } catch { return null }
}

// Chỉ trích liên kết. Nội dung bài và địa chỉ lạ không trở thành chỉ dẫn gọi mạng.
export function extractSubmissionLinks({ url, body_html } = {}) {
  const found = new Set()
  function add(value) {
    if (found.size >= maxLinks) return
    const parsed = safeUrl(decodeEntities(value))
    if (parsed) found.add(parsed.href)
  }
  if (typeof url === 'string') add(url)
  if (typeof body_html === 'string') {
    const source = body_html.slice(0, 200000).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    for (const match of source.matchAll(/<a\s+[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      add(match[1] ?? match[2] ?? match[3])
    }
    const text = decodeEntities(source.replace(/<[^>]*>/g, ' '))
    for (const match of text.matchAll(/https:\/\/[^\s<>"']+/gi)) add(match[0].replace(/[.,;!?\])}]+$/g, ''))
  }
  return [...found]
}

function targetFor(value) {
  const url = safeUrl(value)
  if (!url) return null
  const path = url.pathname
  const keys = [...url.searchParams.keys()]
  if (url.hostname === 'drive.google.com' &&
      /^\/file\/d\/[a-zA-Z0-9_-]{8,}(?:\/(?:view|preview))?\/?$/.test(path) &&
      keys.every(key => ['usp', 'preview', 'pli'].includes(key))) return { url, provider: 'google_drive' }
  if (url.hostname === 'docs.google.com' &&
      /^\/(?:document|spreadsheets|presentation)\/d\/(?:e\/)?[a-zA-Z0-9_-]{8,}(?:\/(?:edit|view|preview|pub|pubhtml|embed))?\/?$/.test(path) &&
      keys.every(key => ['usp', 'tab', 'gid', 'single', 'widget', 'headers', 'embedded', 'rm', 'slide'].includes(key))) return { url, provider: 'google_docs' }
  if (url.hostname === 'github.com' && keys.length === 0 &&
      /^\/[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})\/[a-zA-Z0-9_.-]+(?:\/(?:blob|tree)\/[a-zA-Z0-9_./-]+)?\/?$/.test(path) &&
      !/\/(?:settings|delete|new|import|pulls|issues|actions|login|logout|join|notifications|sessions)(?:\/|$)/i.test(path)) {
    return { url, provider: 'github' }
  }
  return null
}

function resourceKey({ provider, url }) {
  const path = url.pathname.replace(/\/$/, '')
  if (provider === 'github') {
    const [, owner, repo, ...rest] = path.split('/')
    return [owner.toLowerCase(), repo.toLowerCase().replace(/\.git$/, ''), ...rest].join('/')
  }
  return path.replace(/\/(?:view|preview|edit|pub|pubhtml|embed)$/, '')
}

async function readLimited(response, signal) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  const abort = () => { reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) { await reader.cancel(); return null }
      chunks.push(value)
    }
    if (signal.aborted) return null
    const data = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length }
    return data
  } finally { signal.removeEventListener('abort', abort) }
}

function htmlEvidence(html, provider, path) {
  // Nội dung README hay bài nộp có thể tự chứa các câu như "Access denied".
  if (provider === 'github' &&
      /<meta\s+name=["']octolytics-dimension-repository_public["']\s+content=["']true["']/i.test(html) &&
      /<meta\s+name=["']octolytics-dimension-repository_id["']\s+content=["']\d+["']/i.test(html)) {
    if (/\/(?:blob|tree)\//.test(path)) {
      return ['unknown', 'Kho công khai nhưng chưa xác minh được đúng tệp hoặc thư mục được liên kết.']
    }
    return ['public_readable', 'GitHub trả thông tin kho công khai cho yêu cầu ẩn danh.']
  }
  if (/<(?:title|h1)[^>]*>\s*(?:sign[ -]?in|log[ -]?in|đăng nhập)/i.test(html) ||
      /<form\b[^>]*(?:accounts\.google\.com|\/session\b)/i.test(html)) {
    return ['sign_in_required', 'Trang yêu cầu đăng nhập.']
  }
  if (/<(?:title|h1|button)\b[^>]*>\s*(?:you need access|request access|you need permission|access denied|bạn cần quyền truy cập|yêu cầu quyền truy cập)/i.test(html)) {
    return ['access_denied', 'Trang báo cần quyền truy cập.']
  }
  if (/(?:<title[^>]*>[^<]*(?:page not found|file not found|không tìm thấy)|the file you have requested does not exist)/i.test(html)) {
    return ['not_found', 'Trang báo không tìm thấy tệp.']
  }
  if (provider === 'google_docs' &&
      ((/<(?:script|div)\b[^>]*(?:DOCS_modelChunk|kix-appview-editor)/i.test(html) && /DOCS_modelChunk\s*=\s*\[\s*\[/.test(html)) ||
       (/\/(?:pub|pubhtml)\/?$/.test(path) && /<(?:div|table)\b[^>]*(?:id=["']contents["']|class=["'][^"']*waffle)/i.test(html)))) {
    return ['public_readable', 'Trang Google trả nội dung tài liệu cho yêu cầu ẩn danh.']
  }
  return ['unknown', 'Chỉ thấy trang xem hoặc chưa đủ bằng chứng nội dung được đọc ẩn danh.']
}

// GET ẩn danh, không dùng cookie hay token. Không đổi quyền chia sẻ và không kết luận quyền theo email giảng viên.
export async function probeHomeworkLink(value, fetchImpl = globalThis.fetch) {
  const initial = targetFor(value)
  if (!initial) return { status: 'unsupported', provider: null, reason: 'Liên kết nằm ngoài loại trang xem HTTPS được hỗ trợ hoặc chứa tham số nhạy cảm.' }
  const provider = initial.provider
  const result = (status, reason) => ({ status, provider, reason })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let current = initial
  const visited = new Set()
  try {
    for (let hop = 0; hop < 4; hop++) {
      if (visited.has(current.url.href)) return result('unknown', 'Liên kết chuyển hướng lặp.')
      visited.add(current.url.href)
      const response = await fetchImpl(current.url.href, {
        method: 'GET', redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { Accept: 'text/html,application/pdf;q=0.9' }, signal: controller.signal,
      })
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        await response.body?.cancel().catch(() => {})
        let redirect
        try { redirect = new URL(location, current.url) } catch { return result('unknown', 'Chuyển hướng không hợp lệ.') }
        if (redirect.hostname === 'accounts.google.com' || (redirect.hostname === 'github.com' && /^\/(?:login|session)(?:\/|$)/.test(redirect.pathname))) {
          return result('sign_in_required', 'Liên kết chuyển đến bước đăng nhập.')
        }
        const next = targetFor(redirect.href)
        if (!next || next.provider !== provider) return result('unknown', 'Chuyển hướng ra ngoài trang xem được hỗ trợ.')
        if (resourceKey(next) !== resourceKey(initial)) return result('unknown', 'Liên kết chuyển tới tài nguyên khác.')
        current = next
        continue
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {})
        if (response.status === 401) return result('sign_in_required', 'Máy chủ yêu cầu đăng nhập.')
        if (response.status === 403) return result('access_denied', 'Máy chủ từ chối yêu cầu ẩn danh.')
        if (response.status === 404 || response.status === 410) return result('not_found', 'Không tìm thấy tài nguyên khi truy cập ẩn danh.')
        return result('unknown', 'Máy chủ chưa trả nội dung có thể kiểm tra.')
      }
      const bytes = await readLimited(response, controller.signal)
      if (!bytes) return result('unknown', 'Nội dung vượt giới hạn kiểm tra hoặc hết thời gian.')
      const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      const text = new TextDecoder().decode(bytes)
      if (type === 'application/pdf' && text.startsWith('%PDF-')) return result('public_readable', 'Máy chủ trả tệp PDF cho yêu cầu ẩn danh.')
      if (!['text/html', 'application/xhtml+xml'].includes(type)) return result('unknown', 'Chưa xác minh được định dạng nội dung trang xem.')
      return result(...htmlEvidence(text, provider, current.url.pathname))
    }
    return result('unknown', 'Trang chuyển hướng quá nhiều lần.')
  } catch {
    return result('unknown', 'Không kiểm tra được liên kết trong thời gian cho phép.')
  } finally { clearTimeout(timer) }
}
