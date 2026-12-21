import { CanvasError, PORTAL_ORIGIN } from './canvas.mjs'
import { taskKind, submissionStatus } from './homework-guard.mjs'
import { extractSubmissionLinks, probeHomeworkLink } from './homework-links.mjs'
import { readPdfPages, renderPdfPage } from './pdf.mjs'

function owned(s, a, accountId) {
  return s && String(s.user_id) === accountId && String(s.assignment_id) === String(a.id)
}

function ownFiles(s) {
  return Array.isArray(s?.attachments)
    ? s.attachments.filter(f => /^[1-9]\d{0,19}$/.test(String(f?.id)) && typeof f.display_name === 'string') : []
}

function linksOf(s) {
  return extractSubmissionLinks({
    url: s?.submission_type === 'online_url' ? s.url : null,
    body_html: s?.submission_type === 'online_text_entry' ? s.body : null,
  })
}

function feedbackOf(a, s) {
  if (!s) return { available: false, comments: [] }
  const posted = Boolean(s.posted_at && Number.isFinite(Date.parse(s.posted_at)))
  const comments = Array.isArray(s.submission_comments) ? s.submission_comments : []
  return {
    available: true,
    grade: posted ? s.grade ?? null : null,
    score: posted ? s.score ?? null : null,
    points_possible: a.points_possible ?? null,
    comments: comments.filter(c => typeof c?.comment === 'string').slice(-30).map(c => ({
      text: c.comment.slice(0, 5000), created_at: c.created_at ?? null,
      by_student: c.author_id == null ? null : String(c.author_id) === String(s.user_id),
    })),
    comments_truncated: comments.length > 30 || comments.some(c => c?.comment?.length > 5000),
    rubric: Array.isArray(a.rubric) ? a.rubric.slice(0, 100).map(criterion => {
      const mark = posted ? s.rubric_assessment?.[criterion.id] : null
      return { criterion: criterion.description, description: criterion.long_description ?? null,
        possible: criterion.points, points: mark?.points ?? null, comment: mark?.comments ?? null }
    }) : [],
  }
}

export async function reviewHomework(api, accountId, a) {
  const s = owned(a.submission, a, accountId) ? a.submission : null
  let feedback = null
  try {
    const detail = await api.ownSubmission(String(a.course_id), String(a.id))
    if (s && owned(detail, a, accountId) &&
        (!s.id || !detail.id || String(s.id) === String(detail.id)) &&
        (s.attempt == null || detail.attempt == null || s.attempt === detail.attempt)) feedback = detail
  } catch (error) {
    if (!(error instanceof CanvasError)) throw error
    // Một số môn không cho xem nhận xét. Vẫn hiển thị đề và bài đã nộp nhưng không suy đoán điểm.
  }
  const files = ownFiles(s)
  const links = linksOf(s)
  const allowed = Array.isArray(a.allowed_extensions) ? a.allowed_extensions.map(ext => String(ext).toLowerCase().replace(/^\./, '')) : []
  const checks = []
  const status = submissionStatus(a, accountId)
  if (!a.description?.trim()) checks.push('missing_prompt')
  if (status === 'submitted') {
    if (s.late === true || Date.parse(s.submitted_at) > Date.parse(a.due_at)) checks.push('late')
    if (s.submission_type === 'online_url' && !links.length) checks.push('missing_or_unsafe_link')
    if (s.submission_type === 'online_upload' && !files.length) checks.push('no_readable_attachment')
    if (s.submission_type === 'online_text_entry' && !links.length &&
        !s.body?.replace(/<[^>]*>|&nbsp;/gi,'').trim()) checks.push('empty_text')
    if (a.submission_types?.length && !a.submission_types.includes(s.submission_type)) checks.push('unexpected_submission_type')
  }
  const attachments = files.map(f => {
    const extension = f.display_name.split('.').pop().toLowerCase()
    const issues = []
    if (f.size === 0) issues.push('empty_file')
    if (allowed.length && (!f.display_name.includes('.') || !allowed.includes(extension))) issues.push('extension_not_allowed')
    return { id: String(f.id), name: f.display_name, type: f['content-type'] ?? null, size: f.size ?? null, issues }
  })
  return {
    course_id: String(a.course_id), assignment_id: String(a.id), name: a.name,
    url: PORTAL_ORIGIN + '/courses/' + a.course_id + '/assignments/' + a.id,
    status, kind: taskKind(a), description_html: a.description ?? null, allowed_extensions: allowed,
    submission_types: a.submission_types ?? [], due_at: a.due_at ?? null, lock_at: a.lock_at ?? null,
    submitted_at: s?.submitted_at ?? null, attempt: s?.attempt ?? null, submission_type: s?.submission_type ?? null,
    body_html: s?.submission_type === 'online_text_entry' ? s.body ?? null : null,
    links, attachments, checks, feedback: feedbackOf(a, feedback),
  }
}

export async function readHomeworkPdf(api, accountId, a, { file_id, start_page = 1, max_pages = 3, image = false }) {
  const files = owned(a.submission, a, accountId) ? ownFiles(a.submission) : []
  const file = files.find(f => String(f.id) === String(file_id))
  if (!file) throw new CanvasError('ATTACHMENT_NOT_FOUND', 'Không có tệp này trong bài nộp của tài khoản hiện tại.')
  const { bytes } = await api.submissionPdf(String(a.course_id), file)
  const metadata = { file_id: String(file.id), name: file.display_name }
  if (image) return { ...metadata, ...await renderPdfPage(bytes, start_page) }
  const result = await readPdfPages(bytes, start_page, max_pages, { includeLinks:true })
  for (const page of result.pages) {
    const found = new Set(extractSubmissionLinks({ body_html:page.text }))
    for (const url of page.links) for (const safe of extractSubmissionLinks({ url })) found.add(safe)
    page.links = [...found]
  }
  return { ...metadata, ...result }
}

// Không biến công cụ thành trình tải URL tùy ý. Đọc lại đúng bài, kể cả khi người dùng đã xem trước.
export async function checkHomeworkLink(api, accountId, a, target, fetchImpl) {
  let links
  if (target.file_id != null) {
    const pdf = await readHomeworkPdf(api, accountId, a, { ...target, image:false })
    links = pdf.pages.flatMap(page => page.links)
  } else {
    links = owned(a.submission, a, accountId) ? linksOf(a.submission) : []
  }
  if (!links.includes(target.url)) throw new CanvasError('LINK_NOT_IN_SUBMISSION', 'Chỉ kiểm tra liên kết trong đúng bài đã nộp hoặc trang PDF đã chọn.')
  const result = await probeHomeworkLink(target.url, fetchImpl)
  return { ...result, checked_at:new Date().toISOString(), scope:'anonymous', teacher_access:'unverified' }
}
