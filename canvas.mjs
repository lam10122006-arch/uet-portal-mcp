export const PORTAL_ORIGIN = 'https://portal.uet.vnu.edu.vn'

const API_TIMEOUT_MS = 15_000
const MAX_PAGES = 10
const MAX_PDF_SIZE = 20 * 1024 * 1024
export const COURSE_ROLES = {
  student: 'Student',
  teacher: 'Teacher',
  supervisor: 'Supervisor',
  'read-only': 'Read-Only',
  ta: 'TA',
  designer: 'Designer',
  observer: 'Observer',
}

function searchKey(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
}

function enrollmentRole(value) {
  if (typeof value !== 'string') return
  const key = value.trim().toLowerCase().replace(/enrollment$/, '')
  return Object.hasOwn(COURSE_ROLES, key) ? key : undefined
}

function memberRoles(member) {
  if (!Array.isArray(member.enrollments)) return []
  return member.enrollments
    .map(enrollment => enrollmentRole(enrollment?.role) ?? enrollmentRole(enrollment?.type))
    .filter(Boolean)
}
const FILE_CDN_ORIGINS = new Set(['https://cdn-files.uet.vnu.edu.vn', 'https://s3.evgcloud.net'])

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

  courses(enrollmentState, limit, query) {
    const filters = enrollmentState ? { enrollment_state: enrollmentState } : {}
    const key = query && searchKey(query)
    const match = key ? course => [course.name, course.course_code].some(
      value => typeof value === 'string' && searchKey(value).includes(key),
    ) : undefined
    return this.#list('/api/v1/courses', filters, limit, match)
  }

  courseFiles(courseId, { query, limit, cursor }) {
    const filters = query === undefined ? {} : { search_term: query }
    return this.#readPage('/api/v1/courses/' + courseId + '/files', filters, {
      limit,
      cursor,
      validItem: validCourseFile,
      invalidResponse: 'UET-LMS không trả về danh sách tệp hợp lệ.',
    })
  }

  async coursePdf(courseId, fileId) {
    const token = this.#token()
    const signal = AbortSignal.timeout(API_TIMEOUT_MS)
    const path = '/api/v1/courses/' + courseId + '/files/' + fileId
    const { data: file } = await this.#get(new URL(path, PORTAL_ORIGIN), token, signal)
    if (!validCourseFile(file) || String(file.id) !== String(fileId)) {
      throw new CanvasError('INVALID_RESPONSE', 'UET-LMS không trả về đúng thông tin tệp.')
    }
    return this.#downloadPdf(courseId, file, token, signal)
  }

  // Caller chỉ truyền tệp đã đối chiếu với submission của chính tài khoản.
  async submissionPdf(courseId, file) {
    if (!validId(courseId) || !validCourseFile(file)) {
      throw new CanvasError('INVALID_RESPONSE', 'Thông tin tệp đã nộp không hợp lệ.')
    }
    const url = typeof file.url === 'string' ? URL.parse(file.url, PORTAL_ORIGIN) : null
    const paths = new Set(['/files/' + file.id + '/download', '/courses/' + courseId + '/files/' + file.id + '/download'])
    if (url?.origin !== PORTAL_ORIGIN || !paths.has(url.pathname)) {
      throw new CanvasError('UNSAFE_FILE_URL', 'Địa chỉ tệp đã nộp không thuộc đường tải được phép của UET-LMS.')
    }
    return this.#downloadPdf(courseId, file, this.#token(), AbortSignal.timeout(API_TIMEOUT_MS))
  }

  async #downloadPdf(courseId, file, token, signal) {
    const fileId = String(file.id)
    if (file.locked_for_user === true || file.hidden_for_user === true) {
      throw new CanvasError('FORBIDDEN', 'Tài khoản chưa có quyền đọc tệp này.', 403)
    }
    const type = file['content-type']?.split(';', 1)[0].trim().toLowerCase()
    if (type !== 'application/pdf' &&
        !((!type || type === 'application/octet-stream') && /\.pdf$/i.test(file.display_name))) {
      throw new CanvasError('UNSUPPORTED_FILE_TYPE', 'Công cụ chỉ đọc tệp PDF.')
    }
    if (file.size > MAX_PDF_SIZE) throw pdfTooLarge()

    let url = typeof file.url === 'string' ? URL.parse(file.url, PORTAL_ORIGIN) : null
    const portalPaths = new Set(['/files/' + fileId + '/download', '/courses/' + courseId + '/files/' + fileId + '/download'])
    for (let i = 0; i < 5; i++) {
      const fromPortal = url?.origin === PORTAL_ORIGIN && portalPaths.has(url.pathname)
      const fromCdn = FILE_CDN_ORIGINS.has(url?.origin) &&
        /^\/uet\/account_\d+\/attachments\/\d+\/.+/.test(url.pathname)
      if (!url || url.username || url.password || url.hash ||
          url.searchParams.has('access_token') || (!fromPortal && !fromCdn)) {
        throw new CanvasError('UNSAFE_FILE_URL', 'Địa chỉ tải tệp nằm ngoài máy chủ tệp được hỗ trợ của UET-LMS.')
      }
      let response
      try {
        // Token Canvas chỉ được gửi tới Portal, kể cả khi Portal chuyển hướng tải tệp.
        response = await this.fetch(url, {
          method: 'GET',
          redirect: 'manual',
          signal,
          headers: fromPortal ? { Authorization: 'Bearer ' + token } : {},
        })
      } catch {
        throw new CanvasError('PORTAL_UNAVAILABLE', 'Không tải được tệp từ UET-LMS trong thời gian cho phép.')
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        await response.body?.cancel().catch(() => {})
        url = location ? URL.parse(location, url) : null
        continue
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        const [code, message] = httpErrors[response.status] ?? ['PORTAL_ERROR', 'Máy chủ tệp UET-LMS trả về lỗi.']
        throw new CanvasError(code, message, response.status)
      }
      return { file, bytes: await readPdfBytes(response) }
    }
    throw new CanvasError('UNSAFE_FILE_URL', 'Máy chủ UET-LMS chuyển hướng tải tệp quá nhiều lần.')
  }

  async courseMembers(courseId, { role, query, limit, cursor, token, signal }) {
    const filters = { 'include[]': 'enrollments' }
    if (role === 'supervisor' || role === 'read-only') {
      filters['enrollment_role[]'] = COURSE_ROLES[role]
    } else if (role) {
      filters['enrollment_type[]'] = role
    }
    // UET từ chối search_term chỉ có một ký tự. Lọc tên trong từng trang đã được phép xem.
    const localQuery = query && [...query].length === 1 ? searchKey(query) : null
    if (query && !localQuery) filters.search_term = query
    const page = await this.#readPage('/api/v1/courses/' + courseId + '/users', filters, {
      limit, cursor, token, signal,
      validItem: (member) => validId(member.id) && typeof member.name === 'string' && member.name.trim().length > 0,
      invalidResponse: 'UET-LMS không trả về danh sách thành viên lớp hợp lệ.',
    })
    if (localQuery) page.items = page.items.filter(member => searchKey(member.name).includes(localQuery))
    // Bộ lọc theo loại ghi danh có thể trả cả vai trò con. Ưu tiên nhãn cụ thể nếu Canvas cung cấp.
    if (role) {
      page.items = page.items.filter(member => {
        const roles = memberRoles(member)
        return !roles.length || roles.includes(role)
      })
    }
    return page
  }

  async courseRoles(courseId, query) {
    const token = this.#token()
    const signal = AbortSignal.timeout(API_TIMEOUT_MS)
    const visited = new Set()
    const members = new Map()
    let cursor
    do {
      if (visited.has(cursor)) throw new CanvasError('INVALID_PAGINATION', 'UET-LMS gửi lại trang thành viên đã đọc.')
      visited.add(cursor)
      const page = await this.courseMembers(courseId, { query, limit: 50, cursor, token, signal })
      for (const member of page.items) {
        const id = String(member.id)
        if (!members.has(id)) members.set(id, new Set())
        for (const role of memberRoles(member)) members.get(id).add(role)
      }
      cursor = page.next_cursor
    } while (cursor)

    const counts = new Map(Object.keys(COURSE_ROLES).map(role => [role, 0]))
    let unclassified = 0
    for (const roles of members.values()) {
      if (!roles.size) unclassified++
      for (const role of roles) counts.set(role, counts.get(role) + 1)
    }
    return {
      course_id: String(courseId),
      total: members.size,
      roles: Array.from(counts, ([role, count]) => ({ role, label: COURSE_ROLES[role], count })),
      unclassified,
    }
  }

  assignments(courseId, limit) {
    return this.#list('/api/v1/courses/' + courseId + '/assignments', { 'include[]': 'submission' }, limit)
  }

  async assignment(courseId, assignmentId) {
    if (!validId(courseId) || !validId(assignmentId)) {
      throw new CanvasError('INVALID_TARGET', 'Cần đúng mã môn và mã bài tập.')
    }
    const url = new URL('/api/v1/courses/' + courseId + '/assignments/' + assignmentId, PORTAL_ORIGIN)
    url.searchParams.set('include[]', 'submission')
    const { data } = await this.#get(url, this.#token(), AbortSignal.timeout(API_TIMEOUT_MS))
    if (String(data?.id) !== String(assignmentId) || String(data?.course_id) !== String(courseId)) {
      throw new CanvasError('INVALID_RESPONSE', 'UET-LMS trả về bài tập không khớp yêu cầu.')
    }
    return data
  }

  async ownSubmission(courseId, assignmentId) {
    if (!validId(courseId) || !validId(assignmentId)) {
      throw new CanvasError('INVALID_TARGET', 'Cần đúng mã môn và mã bài tập.')
    }
    const url = new URL('/api/v1/courses/' + courseId + '/assignments/' + assignmentId + '/submissions/self', PORTAL_ORIGIN)
    url.searchParams.append('include[]', 'submission_comments')
    url.searchParams.append('include[]', 'rubric_assessment')
    const { data } = await this.#get(url, this.#token(), AbortSignal.timeout(API_TIMEOUT_MS))
    return data
  }

  async upcomingAssignments({ courseId, startAt, endAt, limit, cursor }) {
    const filters = { start_date: startAt, end_date: endAt, filter: 'incomplete_items', order: 'asc' }
    if (courseId !== null) filters['context_codes[]'] = 'course_' + courseId
    const start = Date.parse(startAt)
    const end = Date.parse(endAt)
    const token = this.#token()
    const signal = AbortSignal.timeout(API_TIMEOUT_MS)
    const visited = new Set()
    let nextCursor = cursor
    let items

    // Planner có thể chứa cả trang thông báo, sự kiện và các mục khác.
    do {
      visited.add(nextCursor)
      const page = await this.#readPage('/api/v1/planner/items', filters, {
        limit,
        cursor: nextCursor,
        token,
        signal,
        invalidResponse: 'UET-LMS không trả về danh sách Planner hợp lệ.',
      })
      if (page.next_cursor !== null && visited.has(page.next_cursor)) {
        throw new CanvasError('INVALID_PAGINATION', 'UET-LMS gửi mã phân trang bị lặp.')
      }
      nextCursor = page.next_cursor ?? undefined
      items = page.items.flatMap((item) => {
        const assignment = upcomingAssignment(item, courseId, start, end)
        return assignment ? [assignment] : []
      })
    } while (nextCursor && !items.length && visited.size < MAX_PAGES)

    return {
      items: items.sort((first, second) => first.due_at.localeCompare(second.due_at)),
      next_cursor: nextCursor ?? null,
    }
  }

  discussions(courseId, limit) {
    return this.#list('/api/v1/courses/' + courseId + '/discussion_topics', {}, limit)
  }

  inboxConversations(scope, limit, cursor) {
    const filters = scope === 'inbox' ? {} : { scope }
    return this.#readPage('/api/v1/conversations', filters, {
      limit,
      cursor,
      validItem: (conversation) => validId(conversation.id),
      invalidResponse: 'UET-LMS không trả về danh sách cuộc hội thoại hợp lệ.',
    })
  }

  async inboxConversation(conversationId) {
    const url = new URL('/api/v1/conversations/' + conversationId, PORTAL_ORIGIN)
    // Canvas mặc định đánh dấu đã đọc khi mở cuộc hội thoại qua API.
    url.searchParams.set('auto_mark_as_read', 'false')
    const { data } = await this.#get(url, this.#token(), AbortSignal.timeout(API_TIMEOUT_MS))
    if (!validId(data?.id) || String(data.id) !== String(conversationId) ||
        !Array.isArray(data.messages) || data.messages.some((message) => !validId(message?.id))) {
      throw new CanvasError('INVALID_RESPONSE', 'UET-LMS không trả về đúng cuộc hội thoại và danh sách tin nhắn được yêu cầu.')
    }
    return data
  }

  async searchInboxRecipients(query, courseId, limit) {
    const filters = { search: query, type: 'user' }
    if (courseId !== undefined) filters.context = 'course_' + courseId
    const { items, has_more } = await this.#list('/api/v1/search/recipients', filters, limit)
    return {
      items: items.filter((recipient) => validId(recipient.id) &&
        (typeof recipient.full_name === 'string' || typeof recipient.name === 'string')),
      has_more,
    }
  }

  async sendInboxMessage(recipientId, courseId, subject, message) {
    const fields = {
      'recipients[]': String(recipientId),
      subject,
      body: message,
      force_new: 'true',
      mode: 'sync',
      group_conversation: 'false',
    }
    if (courseId !== undefined) fields.context_code = 'course_' + courseId
    const [conversation] = await this.#write('POST', '/api/v1/conversations', fields, {
      validate: (result) => {
        const item = Array.isArray(result) && result.length === 1 ? result[0] : null
        return validId(item?.id) && item.subject === subject &&
          Array.isArray(item.audience) && item.audience.length === 1 &&
          validId(item.audience[0]) && String(item.audience[0]) === String(recipientId)
      },
    })
    const conversationId = String(conversation.id)
    return {
      confirmed: true,
      ...(courseId === undefined ? {} : { course_id: String(courseId) }),
      recipient_id: String(recipientId),
      conversation_id: conversationId,
      url: inboxConversationUrl(conversationId, 'sent'),
    }
  }

  discussionEntries(courseId, topicId, { rootEntryId, limit, cursor }) {
    const path = '/api/v1/courses/' + courseId + '/discussion_topics/' + topicId + '/entries' +
      (rootEntryId === undefined ? '' : '/' + rootEntryId + '/replies')
    return this.#readPage(path, {}, {
      limit,
      cursor,
      validItem: (entry) => validId(entry.id),
      invalidResponse: 'UET-LMS không trả về danh sách bài thảo luận hợp lệ.',
    })
  }

  async submitAssignment(courseId, assignmentId, { text, url }) {
    const submissionType = text !== undefined ? 'online_text_entry' : 'online_url'
    const fields = { 'submission[submission_type]': submissionType }
    if (text !== undefined) fields['submission[body]'] = plainTextHtml(text)
    else fields['submission[url]'] = url
    const data = await this.#write('POST', '/api/v1/courses/' + courseId + '/assignments/' + assignmentId + '/submissions', fields)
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

  async postDiscussionReply(courseId, topicId, message, parentEntryId) {
    const path = '/api/v1/courses/' + courseId + '/discussion_topics/' + topicId + '/entries' +
      (parentEntryId === undefined ? '' : '/' + parentEntryId + '/replies')
    const data = await this.#write('POST', path, {
      message: plainTextHtml(message),
    })
    return {
      confirmed: true,
      course_id: String(courseId),
      topic_id: String(topicId),
      entry_id: String(data.id),
      ...(parentEntryId === undefined ? {} : { parent_entry_id: String(parentEntryId) }),
      url: PORTAL_ORIGIN + '/courses/' + courseId + '/discussion_topics/' + topicId,
    }
  }

  async updateDiscussionEntry(courseId, topicId, entryId, message) {
    const topicPath = '/api/v1/courses/' + courseId + '/discussion_topics/' + topicId
    const entryListUrl = new URL(topicPath + '/entry_list', PORTAL_ORIGIN)
    entryListUrl.searchParams.set('ids[]', String(entryId))
    const token = this.#token()
    const { data } = await this.#get(entryListUrl, token, AbortSignal.timeout(API_TIMEOUT_MS))
    if (!Array.isArray(data) || data.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))) {
      throw new CanvasError('INVALID_RESPONSE', 'UET-LMS không trả về thông tin bài thảo luận hợp lệ.')
    }
    const entry = data.find((item) => validId(item.id) && String(item.id) === String(entryId))
    if (!entry || entry.deleted === true) {
      throw new CanvasError('NOT_FOUND', 'UET-LMS không tìm thấy bài thảo luận còn tồn tại được yêu cầu.')
    }
    // Canvas có thể xóa tệp cũ khi PUT chỉ gửi message; yêu cầu sửa trực tiếp để giữ tệp.
    if (entry.attachment != null || (Array.isArray(entry.attachments) ? entry.attachments.length > 0 : entry.attachments != null)) {
      throw new CanvasError('ENTRY_HAS_ATTACHMENT', 'Bài thảo luận có tệp đính kèm. Hãy sửa trực tiếp trên UET-LMS để giữ nguyên tệp.')
    }
    await this.#write('PUT', topicPath + '/entries/' + entryId, { message: plainTextHtml(message) }, {
      token,
      validate: (result) => validId(result?.id) && String(result.id) === String(entryId),
    })
    return {
      confirmed: true,
      course_id: String(courseId),
      topic_id: String(topicId),
      entry_id: String(entryId),
      url: PORTAL_ORIGIN + '/courses/' + courseId + '/discussion_topics/' + topicId,
    }
  }

  async deleteDiscussionEntry(courseId, topicId, entryId) {
    await this.#write('DELETE', '/api/v1/courses/' + courseId + '/discussion_topics/' + topicId + '/entries/' + entryId)
    return {
      confirmed: true,
      deleted: true,
      course_id: String(courseId),
      topic_id: String(topicId),
      entry_id: String(entryId),
      url: PORTAL_ORIGIN + '/courses/' + courseId + '/discussion_topics/' + topicId,
    }
  }

  async #write(method, path, fields, { validate = (result) => validId(result?.id), token = this.#token() } = {}) {
    let response
    try {
      response = await this.fetch(new URL(path, PORTAL_ORIGIN), {
        method,
        redirect: 'manual',
        headers: {
          Accept: 'application/json+canvas-string-ids',
          Authorization: 'Bearer ' + token,
          ...(fields === undefined ? {} : { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }),
        },
        ...(fields === undefined ? {} : { body: new URLSearchParams(fields).toString() }),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      })
    } catch {
      throw unknownWriteOutcome()
    }

    // Sau khi gửi thao tác ghi, lỗi mạng/chuyển hướng/5xx có thể xảy ra sau khi Canvas đã lưu.
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      throw new CanvasError('WRITE_DENIED', 'UET-LMS từ chối thao tác ghi (HTTP ' + response.status + '). Kiểm tra quyền tài khoản và điều kiện của bài tập hoặc thảo luận.', response.status)
    }
    if (!response.ok) throw unknownWriteOutcome(response.status)
    if (method === 'DELETE') {
      if (response.status !== 204) throw unknownWriteOutcome(response.status)
      return
    }

    let data
    try {
      data = await response.json()
    } catch {
      throw unknownWriteOutcome(response.status)
    }
    if (!validate(data)) {
      throw unknownWriteOutcome(response.status)
    }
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

  async #readPage(path, filters, {
    limit, cursor, validItem = () => true, invalidResponse, token = this.#token(), signal = AbortSignal.timeout(API_TIMEOUT_MS),
  }) {
    const url = new URL(path, PORTAL_ORIGIN)
    url.search = new URLSearchParams({ ...filters, per_page: String(limit) })
    if (cursor !== undefined) url.searchParams.set('page', cursor)
    const { data, links } = await this.#get(url, token, signal)
    if (!Array.isArray(data) || data.some((item) => !item || typeof item !== 'object' || Array.isArray(item) || !validItem(item))) {
      throw new CanvasError('INVALID_RESPONSE', invalidResponse)
    }
    const next = nextPage(links, url)
    const nextCursor = next?.searchParams.get('page') ?? null
    if (next && (!nextCursor || nextCursor.length > 1024 || nextCursor === cursor)) {
      throw new CanvasError('INVALID_PAGINATION', 'UET-LMS gửi mã phân trang không hợp lệ hoặc bị lặp.')
    }
    // Chỉ trả mã trang để lần gọi sau giữ nguyên các bộ lọc ban đầu.
    return { items: data, has_more: Boolean(next), next_cursor: nextCursor }
  }

  async #list(path, filters, limit, match) {
    const token = this.#token()
    const initial = new URL(path, PORTAL_ORIGIN)
    initial.search = new URLSearchParams({ ...filters, per_page: String(match ? 50 : Math.min(limit, 50)) })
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
      const matches = match ? data.filter(match) : data
      items.push(...matches.slice(0, remaining))
      if (matches.length > remaining) return { items, has_more: true }
      next = nextPage(links, initial)
    }

    return { items, has_more: Boolean(next) }
  }
}

function validId(value) {
  return (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)) ||
    (Number.isSafeInteger(value) && value > 0)
}

function validCourseFile(file) {
  return validId(file?.id) && typeof file.display_name === 'string' && file.display_name.trim().length > 0 &&
    (file['content-type'] == null || typeof file['content-type'] === 'string')
}

function pdfTooLarge() {
  return new CanvasError('FILE_TOO_LARGE', 'PDF vượt giới hạn 20 MiB mỗi lần đọc.')
}

async function readPdfBytes(response) {
  if (Number(response.headers.get('content-length')) > MAX_PDF_SIZE) {
    await response.body?.cancel().catch(() => {})
    throw pdfTooLarge()
  }
  const reader = response.body?.getReader()
  if (!reader) throw new CanvasError('INVALID_PDF', 'Máy chủ không trả về dữ liệu PDF.')
  let length = 0
  const chunks = []
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.length
      if (length > MAX_PDF_SIZE) throw pdfTooLarge()
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    if (error instanceof CanvasError) throw error
    throw new CanvasError('PORTAL_UNAVAILABLE', 'Không nhận đủ dữ liệu PDF từ UET-LMS.')
  } finally {
    reader.releaseLock()
  }
  const bytes = Buffer.concat(chunks, length)
  if (!bytes.subarray(0, 1024).includes('%PDF-')) {
    throw new CanvasError('INVALID_PDF', 'Máy chủ không trả về dữ liệu PDF hợp lệ.')
  }
  return bytes
}

export function inboxConversationUrl(conversationId, scope = 'inbox') {
  const url = new URL('/conversations', PORTAL_ORIGIN)
  if (scope !== 'inbox') url.searchParams.set('scope', scope)
  url.searchParams.set('id', conversationId)
  return url.href
}

function upcomingAssignment(item, requestedCourse, start, end) {
  const { course_id, plannable_id, plannable, plannable_date, submissions, planner_override } = item
  if (item.plannable_type !== 'assignment' || !validId(course_id) || !validId(plannable_id) ||
      typeof plannable?.title !== 'string' || !plannable.title.trim() ||
      (requestedCourse !== null && String(course_id) !== requestedCourse) ||
      submissions?.excused === true || planner_override?.marked_complete === true ||
      (submissions?.submitted === true && submissions.redo_request !== true)) {
    return null
  }

  // Ngày Planner đã tính hạn nộp riêng của người học nếu có.
  const due = typeof plannable_date === 'string' ? Date.parse(plannable_date) : NaN
  if (!Number.isFinite(due) || due < start || due > end) return null

  return {
    id: String(plannable_id),
    course_id: String(course_id),
    course_name: typeof item.context_name === 'string' && item.context_name.trim() ? item.context_name : null,
    name: plannable.title,
    due_at: new Date(due).toISOString(),
    url: PORTAL_ORIGIN + '/courses/' + course_id + '/assignments/' + plannable_id,
  }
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
