export const PORTAL_ORIGIN = 'https://portal.uet.vnu.edu.vn'

const API_TIMEOUT_MS = 15_000
const MAX_PAGES = 10

const httpErrors = {
  401: ['UNAUTHORIZED', 'UET-LMS từ chối token. Kiểm tra hạn và nơi cấp token.'],
  403: ['FORBIDDEN', 'Token hoặc tài khoản chưa có quyền đọc mục này trên UET-LMS.'],
  404: ['NOT_FOUND', 'UET-LMS không tìm thấy mục được yêu cầu.'],
  429: ['RATE_LIMITED', 'UET-LMS đang giới hạn số lượt truy cập. Thử lại sau.'],
}

export class CanvasError extends Error {
  constructor(code, message, status) {
    super(message)
    this.code = code
    this.status = status
  }
}

export class CanvasApi {
  constructor(loadToken, fetchImpl = globalThis.fetch) {
    this.loadToken = loadToken
    this.fetch = fetchImpl
  }

  #token() {
    const token = this.loadToken().trim()
    if (!token) {
      throw new CanvasError('TOKEN_REQUIRED', 'Thiết lập token Canvas qua open_token_setup trên Windows hoặc biến UET_PORTAL_TOKEN.')
    }
    if (!/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
      throw new CanvasError('INVALID_TOKEN', 'Token Canvas có định dạng không hợp lệ.')
    }
    return token
  }

  async #get(url, token, signal) {
    let response
    try {
      response = await this.fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'application/json+canvas-string-ids',
          Authorization: 'Bearer ' + token,
        },
        signal,
      })
    } catch {
      throw new CanvasError('PORTAL_UNAVAILABLE', 'Không nhận được phản hồi từ UET-LMS trong thời gian cho phép.')
    }

    if (response.status >= 300 && response.status < 400) {
      throw new CanvasError('UNEXPECTED_REDIRECT', 'API UET-LMS trả về chuyển hướng thay cho dữ liệu.', response.status)
    }
    if (!response.ok) {
      const [code, message] = httpErrors[response.status] ?? ['PORTAL_ERROR', 'API UET-LMS trả về lỗi.']
      throw new CanvasError(code, message, response.status)
    }

    let data
    try {
      data = await response.json()
    } catch {
      throw new CanvasError('INVALID_RESPONSE', 'UET-LMS không trả về dữ liệu JSON hợp lệ.')
    }
    return { data, links: response.headers.get('link') }
  }

  async profile() {
    const url = new URL('/api/v1/users/self/profile', PORTAL_ORIGIN)
    const { data } = await this.#get(url, this.#token(), AbortSignal.timeout(API_TIMEOUT_MS))
    if (!data?.id || typeof data.name !== 'string') {
      throw new CanvasError('INVALID_RESPONSE', 'Phản hồi UET-LMS thiếu thông tin tài khoản.')
    }
    return data
  }

  courses(enrollmentState, limit) {
    const filters = enrollmentState ? { enrollment_state: enrollmentState } : {}
    return this.#list('/api/v1/courses', filters, limit)
  }

  assignments(courseId, limit) {
    return this.#list('/api/v1/courses/' + courseId + '/assignments', { 'include[]': 'submission' }, limit)
  }

  discussions(courseId, limit) {
    return this.#list('/api/v1/courses/' + courseId + '/discussion_topics', {}, limit)
  }

  async submitAssignment(courseId, assignmentId, { text, url }) {
    const submissionType = text !== undefined ? 'online_text_entry' : 'online_url'
    const fields = { 'submission[submission_type]': submissionType }
    if (text !== undefined) fields['submission[body]'] = plainTextHtml(text)
    else fields['submission[url]'] = url
    const data = await this.#post('/api/v1/courses/' + courseId + '/assignments/' + assignmentId + '/submissions', fields)
    const assignmentUrl = PORTAL_ORIGIN + '/courses/' + courseId + '/assignments/' + assignmentId
    return {
      confirmed: true,
      course_id: String(courseId),
      assignment_id: String(assignmentId),
      submission_id: String(data.id),
      submission_type: submissionType,
      url: validId(data.user_id) ? assignmentUrl + '/submissions/' + data.user_id : assignmentUrl,
    }
  }

  async postDiscussionReply(courseId, topicId, message) {
    const data = await this.#post('/api/v1/courses/' + courseId + '/discussion_topics/' + topicId + '/entries', {
      message: plainTextHtml(message),
    })
    return {
      confirmed: true,
      course_id: String(courseId),
      topic_id: String(topicId),
      entry_id: String(data.id),
      url: PORTAL_ORIGIN + '/courses/' + courseId + '/discussion_topics/' + topicId,
    }
  }

  async #post(path, fields) {
    const token = this.#token()
    let response
    try {
      response = await this.fetch(new URL(path, PORTAL_ORIGIN), {
        method: 'POST',
        redirect: 'manual',
        headers: {
          Accept: 'application/json+canvas-string-ids',
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: new URLSearchParams(fields).toString(),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      })
    } catch {
      throw unknownWriteOutcome()
    }

    // Sau khi gửi POST, lỗi mạng/chuyển hướng/5xx có thể xảy ra sau khi Canvas đã lưu.
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      throw new CanvasError('WRITE_DENIED', 'UET-LMS từ chối thao tác ghi (HTTP ' + response.status + '). Kiểm tra quyền tài khoản và điều kiện của bài tập hoặc thảo luận.', response.status)
    }
    if (!response.ok) throw unknownWriteOutcome(response.status)

    let data
    try {
      data = await response.json()
    } catch {
      throw unknownWriteOutcome(response.status)
    }
    if (!validId(data?.id)) throw unknownWriteOutcome(response.status)
    return data
  }

  announcements(courseId, days, limit) {
    const end = new Date()
    const start = new Date(end.getTime() - days * 86_400_000)
    return this.#list('/api/v1/announcements', {
      'context_codes[]': 'course_' + courseId,
      start_date: start.toISOString(),
      end_date: end.toISOString(),
      active_only: 'true',
    }, limit)
  }

  async #list(path, filters, limit) {
    const token = this.#token()
    const initial = new URL(path, PORTAL_ORIGIN)
    initial.search = new URLSearchParams({ ...filters, per_page: String(Math.min(limit, 50)) })
    const signal = AbortSignal.timeout(API_TIMEOUT_MS)
    const visited = new Set()
    const items = []
    let next = initial

    while (next && items.length < limit && visited.size < MAX_PAGES) {
      if (visited.has(next.href)) {
        throw new CanvasError('INVALID_PAGINATION', 'UET-LMS gửi liên kết phân trang bị lặp.')
      }
      visited.add(next.href)
      const { data, links } = await this.#get(next, token, signal)
      if (!Array.isArray(data) || data.some((item) => !item || typeof item !== 'object')) {
        throw new CanvasError('INVALID_RESPONSE', 'UET-LMS không trả về danh sách hợp lệ.')
      }
      const remaining = limit - items.length
      items.push(...data.slice(0, remaining))
      if (data.length > remaining) return { items, has_more: true }
      next = nextPage(links, initial)
    }

    return { items, has_more: Boolean(next) }
  }
}

function validId(value) {
  return (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)) ||
    (Number.isSafeInteger(value) && value > 0)
}

function plainTextHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;').replace(/\r\n|\r|\n/g, '<br>\n')
}

function unknownWriteOutcome(status) {
  return new CanvasError('WRITE_OUTCOME_UNKNOWN', 'Chưa xác nhận được kết quả ghi. Thao tác có thể đã được lưu; kiểm tra trực tiếp trên UET-LMS trước khi xin phép gửi lại. Không tự thử lại.', status)
}

function nextPage(links, initial) {
  const match = links?.match(/<([^<>]+)>\s*;\s*rel\s*=\s*"?next"?(?=\s*(?:,|;|$))/i)
  if (!match) return null

  const url = URL.parse(match[1], initial)
  // Giữ token tại đúng máy chủ và endpoint của yêu cầu ban đầu.
  if (url?.origin !== PORTAL_ORIGIN || url.pathname !== initial.pathname ||
      url.username || url.password || url.hash || url.searchParams.has('access_token')) {
    throw new CanvasError('INVALID_PAGINATION', 'UET-LMS gửi liên kết phân trang ngoài API được yêu cầu.')
  }
  return url
}
