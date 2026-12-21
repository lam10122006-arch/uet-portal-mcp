import assert from 'node:assert/strict'
import test from 'node:test'
import { CanvasError } from '../canvas.mjs'
import { checkEligibility, makePreview, submissionStatus, taskKind } from '../homework-guard.mjs'

const owner = '71'
const day = 86_400_000
const due = Date.parse('2031-03-14T12:00:00Z')
const iso = time => new Date(time).toISOString()
function assignment(changes = {}, submission = {}) {
  return {
    id: '22', course_id: '11', name: 'Bài tập về nhà 1', description: 'Giải phương trình.',
    submission_types: ['online_text_entry', 'online_url'], published: true, locked_for_user: false,
    unlock_at: iso(due - 3 * day), due_at: iso(due), lock_at: null,
    submission: { user_id: owner, assignment_id: '22', workflow_state: 'unsubmitted',
      submitted_at: null, submission_type: null, attempt: null, ...submission },
    ...changes,
  }
}
const allowed = (a, now = due - 60_000) => checkEligibility(a, owner, now)
const preview = (a = assignment(), body = { text: 'Lời giải đã kiểm tra.' }) => makePreview(a, owner, body)
const invalid = operation => assert.throws(operation, error => error instanceof CanvasError && error.code === 'HOMEWORK_INVALID_PREVIEW')

test('đủ 72 giờ được xét, thiếu một mili giây bị loại và hạn khóa không thay hạn nộp', () => {
  assert.equal(allowed(assignment()), null)
  assert.equal(allowed(assignment({ unlock_at: iso(due - 3 * day + 1) })), 'not_long_term')
  assert.equal(allowed(assignment({ unlock_at: iso(due - 7 * day) })), null)
  assert.equal(allowed(assignment({ due_at: null, lock_at: iso(due) })), 'not_long_term')
  for (const value of [null, '', '2031-02-31T12:00:00Z', '2031-03-11', 'bad']) {
    assert.equal(allowed(assignment({ unlock_at: value })), 'not_long_term')
  }
})

test('chỉ xét đúng bài cá nhân đã mở và còn trong hạn', () => {
  for (const [patch, reason] of [
    [{ id: '0' }, 'wrong_target'], [{ course_id: '../11' }, 'wrong_target'],
    [{ peer_reviews: true }, 'not_individual_homework'], [{ grading_type: 'not_graded' }, 'not_individual_homework'],
    [{ in_closed_grading_period: true }, 'not_individual_homework'], [{ allowed_attempts: 0 }, 'unavailable'],
    [{ published: false }, 'unavailable'], [{ locked_for_user: true }, 'unavailable'],
    [{ lock_at: iso(due - 1) }, 'outside_availability'], [{ lock_at: 'bad' }, 'outside_availability'],
    [{ submission_types: ['online_upload'] }, 'unsupported_submission'],
  ]) assert.equal(allowed(assignment(patch)), reason, JSON.stringify(patch))
  assert.equal(allowed(assignment(), due), 'outside_availability')
  assert.equal(allowed(assignment(), due - 3 * day - 1), 'outside_availability')
  assert.equal(allowed(assignment(), NaN), 'outside_availability')
  assert.equal(allowed(assignment({ lock_at: iso(due) })), null)
})

test('bài thi, quiz, nhóm, dự án và tên không rõ không thành BTVN', () => {
  for (const name of ['BTVN 2', 'Homework 1', 'HW3', 'BÀI TẬP Ở NHÀ', 'Take-home assignment']) {
    assert.equal(taskKind(assignment({ name })), 'homework')
  }
  for (const name of ['BTVN kiểm tra', 'Thi cuối kỳ', 'Homework group', 'Lab homework', 'Dự án BTVN', 'BTVN đồ án']) {
    assert.equal(taskKind(assignment({ name })), 'excluded')
  }
  for (const patch of [{ quiz_id: 2 }, { group_category_id: 3 }, { discussion_topic: {} },
    { is_quiz_assignment: true }, { is_group_assignment: true }, { submission_types: ['external_tool'] }]) {
    assert.equal(taskKind(assignment(patch)), 'excluded')
    assert.equal(allowed(assignment(patch)), 'not_individual_homework')
  }
  for (const a of [null, {}, assignment({ name: 'Bài tập chương 1' }), assignment({ submission_types: null })]) {
    assert.equal(taskKind(a), 'other')
  }
})

test('biên nhận, miễn và đã chấm tách riêng, điểm 0 không đồng nghĩa chưa nộp', () => {
  assert.equal(submissionStatus(assignment(), owner), 'unsubmitted')
  assert.equal(submissionStatus(assignment({}, { attempt: 0 }), owner), 'unsubmitted')
  assert.equal(submissionStatus(assignment({}, { submitted_at: iso(due - day), score: 0, grade: '0' }), owner), 'submitted')
  assert.equal(submissionStatus(assignment({}, { excused: true }), owner), 'excused')
  assert.equal(submissionStatus(assignment({}, { workflow_state: 'graded', score: 0 }), owner), 'graded_without_receipt')
  for (const state of [{ workflow_state: 'pending_review' }, { user_id: '99' }, { assignment_id: '33' },
    { submitted_at: undefined }, { submitted_at: 'bad' }, { submission_type: 'online_text_entry' }, { attempt: 1 },
    { body: 'Đã có bài' }, { url: 'https://example.invalid' }, { score: 0 }, { grade: '0' }, { attachments: [{}] }]) {
    assert.equal(submissionStatus(assignment({}, state), owner), 'unknown', JSON.stringify(state))
    assert.equal(allowed(assignment({}, state)), 'not_confirmed_unsubmitted')
  }
  assert.equal(submissionStatus(assignment({ submission: null }), owner), 'unknown')
  assert.equal(submissionStatus(assignment(), Number.MAX_SAFE_INTEGER + 1), 'unknown')
  assert.equal(allowed(assignment({}, { redo_request: true })), 'unavailable')
})

test('bản xem trước giữ nguyên nội dung và tính giờ nộp trước hạn 5 phút', () => {
  const body = { text: '  Bài làm\nĐáp số 0.  ' }
  const result = preview(assignment(), body)
  assert.deepEqual(Object.keys(result).sort(), ['course_id', 'assignment_id', 'name', 'due_at', 'run_at', 'body', 'approval'].sort())
  assert.equal(result.run_at, iso(due - 300_000))
  assert.equal(result.body.text, body.text)
  assert.equal(result.course_id, '11')
  assert.equal(result.assignment_id, '22')
  assert.match(result.approval, /^[a-f0-9]{64}$/)
  assert.deepEqual(preview(assignment(), body), result)
  body.text = 'Đổi nội dung'
  assert.notEqual(result.body.text, body.text)
})

test('mọi thay đổi đích, tài khoản, đề và bản làm đều làm mất hiệu lực mã duyệt', () => {
  const result = preview()
  const variants = [
    assignment({ course_id: '12' }), assignment({ id: '23' }, { assignment_id: '23' }),
    assignment({ name: 'Homework mới' }), assignment({ description: 'Đề mới' }),
    assignment({ due_at: iso(due + day) }), assignment({ unlock_at: iso(due - 4 * day) }),
    assignment({ lock_at: iso(due) }), assignment({ updated_at: iso(due - 20_000) }),
    assignment({ allowed_attempts: 3 }), assignment({ submission_types: ['online_text_entry'] }),
  ]
  for (const a of variants) assert.notEqual(preview(a).approval, result.approval)
  assert.notEqual(makePreview(assignment({}, { user_id: '72' }), '72', result.body).approval, result.approval)
  assert.notEqual(preview(assignment(), { text: 'Bản khác' }).approval, result.approval)
})

test('chỉ nhận một dạng nộp phù hợp và nội dung nằm trong giới hạn của API', () => {
  for (const body of [null, [], {}, { text: '' }, { text: ' ' }, { text: 1 }, { text: 'x', url: 'https://example.invalid' },
    { text: 'x', extra: true }, { text: 'x'.repeat(100_001) }, { url: 'file:///a' }, { url: 'https://x y' },
    { url: 'https://user:secret@example.invalid' }, { url: 'bad' }, { url: 'https://example.invalid/' + 'a'.repeat(10_000) }]) {
    invalid(() => preview(assignment(), body))
  }
  assert.equal(preview(assignment(), { text: 'x'.repeat(100_000) }).body.text.length, 100_000)
  assert.equal(preview(assignment(), { url: 'https://example.invalid/a' }).body.url, 'https://example.invalid/a')
  assert.equal(preview(assignment(), { url: 'http://example.invalid/a' }).body.url, 'http://example.invalid/a')
  invalid(() => preview(assignment({ submission_types: ['online_url'] })))
  invalid(() => preview(assignment({ submission_types: ['online_text_entry'] }), { url: 'https://example.invalid' }))
  invalid(() => preview(assignment({}, { workflow_state: 'graded' })))
})
