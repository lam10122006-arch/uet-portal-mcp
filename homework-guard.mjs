import { createHash } from 'node:crypto'
import { CanvasError } from './canvas.mjs'

const minimumDurationMs = 3 * 24 * 60 * 60_000
const leadTimeMs = 5 * 60_000

function validId(value) {
  return (typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d{0,19}$/.test(String(value))
}

function timestamp(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN
  const date = new Date(value.slice(0, 10) + 'T00:00:00Z')
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.slice(0, 10)) return NaN
  return Date.parse(value)
}

// Chỉ kết luận chưa nộp khi đúng bài, đúng tài khoản và không có dấu vết của lần nộp trước.
export function submissionStatus(assignment, accountId) {
  const submission = assignment?.submission
  if (!validId(accountId) || !validId(assignment?.id) || !submission ||
      !validId(submission.user_id) || !validId(submission.assignment_id) ||
      String(submission.user_id) !== String(accountId) ||
      String(submission.assignment_id) !== String(assignment.id)) return 'unknown'
  if (submission.excused === true) return 'excused'
  if (Number.isFinite(timestamp(submission.submitted_at))) return 'submitted'
  if (submission.workflow_state === 'graded') return 'graded_without_receipt'
  if (submission.workflow_state !== 'unsubmitted' || submission.submitted_at !== null ||
      submission.submission_type !== null || (submission.attempt !== null && submission.attempt !== 0) ||
      submission.score != null || submission.grade != null || submission.graded_at != null ||
      submission.attachments?.length || submission.body || submission.url) return 'unknown'
  return 'unsubmitted'
}

export function taskKind(assignment) {
  if (!assignment || typeof assignment.name !== 'string' || !Array.isArray(assignment.submission_types) ||
      assignment.submission_types.some(type => typeof type !== 'string')) return 'other'
  const text = assignment.name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
  if (assignment.quiz_id != null || assignment.discussion_topic != null || assignment.group_category_id != null ||
      assignment.is_quiz_assignment === true || assignment.is_group_assignment === true ||
      assignment.submission_types.some(type =>
        ['online_quiz', 'external_tool', 'discussion_topic', 'not_graded', 'none', 'on_paper'].includes(type)) ||
      /\b(quiz|test|exam|thi|kiem tra|kiemtra|giua ky|cuoi ky|project|du an|nhom|group|do an|thuc hanh|lab|khao sat|diem danh)\b/.test(text)) return 'excluded'
  return /\b(bai tap (ve nha|o nha)|btvn|homework|home work|take.home assignment|hw)\d*\b/.test(text)
    ? 'homework' : 'other'
}

export function checkEligibility(assignment, accountId, now) {
  if (!validId(accountId) || !validId(assignment?.id) || !validId(assignment?.course_id)) return 'wrong_target'
  if (taskKind(assignment) !== 'homework' || assignment.peer_reviews === true ||
      assignment.grading_type === 'not_graded' || assignment.in_closed_grading_period === true) return 'not_individual_homework'
  if (submissionStatus(assignment, accountId) !== 'unsubmitted') return 'not_confirmed_unsubmitted'
  if (assignment.published !== true || assignment.locked_for_user !== false || assignment.allowed_attempts === 0 ||
      assignment.submission.redo_request === true) return 'unavailable'
  const start = timestamp(assignment.unlock_at)
  const deadline = timestamp(assignment.due_at)
  if (!Number.isFinite(start) || !Number.isFinite(deadline) || deadline - start < minimumDurationMs) return 'not_long_term'
  if (!Number.isFinite(now) || start > now || now >= deadline ||
      (assignment.lock_at != null && !(timestamp(assignment.lock_at) >= deadline))) return 'outside_availability'
  if (!assignment.submission_types.some(type => ['online_text_entry', 'online_url'].includes(type))) return 'unsupported_submission'
  return null
}

function invalidPreview() {
  return new CanvasError('HOMEWORK_INVALID_PREVIEW', 'Bài tập hoặc nội dung xem trước không hợp lệ.')
}

function normalizedBody(assignment, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1) throw invalidPreview()
  if (Object.hasOwn(body, 'text') && typeof body.text === 'string' && body.text.trim() &&
      body.text.length <= 100_000 && assignment.submission_types.includes('online_text_entry')) return { text: body.text }
  if (Object.hasOwn(body, 'url') && typeof body.url === 'string' && body.url.length <= 10_000 &&
      !/\s/.test(body.url) && /^https?:\/\//i.test(body.url) && assignment.submission_types.includes('online_url')) {
    let parsed
    try { parsed = new URL(body.url) } catch { throw invalidPreview() }
    if (['http:', 'https:'].includes(parsed.protocol) && parsed.hostname && !parsed.username && !parsed.password) return { url: body.url }
  }
  throw invalidPreview()
}

// Caller kiểm tra lại khả năng nộp theo giờ hiện tại trước khi xem trước và trước mỗi lần gửi.
export function makePreview(assignment, accountId, body, approvalScope = '') {
  if (checkEligibility(assignment, accountId, timestamp(assignment?.unlock_at))) throw invalidPreview()
  const cleanBody = normalizedBody(assignment, body)
  const course_id = String(assignment.course_id)
  const assignment_id = String(assignment.id)
  const details = {
    account_id: String(accountId), course_id, assignment_id, name: assignment.name, approvalScope,
    due_at: assignment.due_at, unlock_at: assignment.unlock_at, lock_at: assignment.lock_at ?? null,
    updated_at: assignment.updated_at ?? null, description: assignment.description ?? null,
    submission_types: assignment.submission_types, allowed_extensions: assignment.allowed_extensions ?? null,
    allowed_attempts: assignment.allowed_attempts ?? null, body: cleanBody,
  }
  const approval = createHash('sha256').update(JSON.stringify(details)).digest('hex')
  return { course_id, assignment_id, name: assignment.name, due_at: assignment.due_at,
    run_at: new Date(timestamp(assignment.due_at) - leadTimeMs).toISOString(), body: cleanBody, approval }
}
