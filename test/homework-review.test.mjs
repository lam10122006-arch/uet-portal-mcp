import test from 'node:test'
import assert from 'node:assert/strict'
import { checkHomeworkLink, reviewHomework, readHomeworkPdf } from '../homework-review.mjs'
import { CanvasError } from '../canvas.mjs'

const repo = 'https://github.com/example/homework.git'
function sample(overrides = {}) {
  return {
    id: 42, course_id: 9, name: 'BTVN', description: 'Nộp liên kết mã nguồn',
    due_at: '2026-05-06T10:00:00Z', points_possible: 10,
    rubric: [{ id:'part1', description:'Kiểm thử', points:10 }],
    submission_types: ['online_text_entry'],
    submission: {
      id: 16, user_id: 22, assignment_id: 42, attempt: 1,
      submitted_at: '2026-05-05T10:00:00Z', submission_type:'online_text_entry',
      body: '<p>Kho ' + repo + '</p>', ...overrides,
    },
  }
}
const api = a => ({ ownSubmission: async () => a.submission })

test('đọc nhận xét và điểm đã công bố kèm tiêu chí, kiểm tra lại đúng liên kết văn bản', async () => {
  const a = sample({ grade:'8', score:8, posted_at:'2026-05-07T10:00:00Z',
    submission_comments:[{ author_id:33, comment:'Cần thêm kiểm thử' }],
    rubric_assessment:{ part1:{ points:8, comments:'Thiếu một ca' } } })
  const result = await reviewHomework(api(a), '22', a)
  assert.equal(result.feedback.score, 8)
  assert.equal(result.feedback.comments[0].by_student, false)
  assert.equal(result.feedback.rubric[0].points, 8)
  assert.deepEqual(result.links, [repo])
  assert.deepEqual(result.checks, [])
  const calls = []
  const check = await checkHomeworkLink(api(a), '22', a, { url:repo }, async url => {
    calls.push(url)
    return url === repo ? Response.redirect(repo.slice(0, -4)) : new Response(null, { status:403 })
  })
  assert.deepEqual(calls, [repo, repo.slice(0, -4)])
  assert.equal(check.status, 'access_denied')
  assert.equal(check.teacher_access, 'unverified')
  assert.equal(check.scope, 'anonymous')
  assert.ok(Number.isFinite(Date.parse(check.checked_at)))
  a.submission.body = 'Đã thay bài'
  await assert.rejects(checkHomeworkLink(api(a), '22', a, { url:repo }, assert.fail), { code:'LINK_NOT_IN_SUBMISSION' })
})

test('không suy điểm chưa công bố hoặc ghép nhận xét từ lần nộp khác', async () => {
  const a = sample({ grade:'9', score:9, rubric_assessment:{ part1:{ points:9 } } })
  const result = await reviewHomework(api(a), '22', a)
  assert.equal(result.feedback.grade, null)
  assert.equal(result.feedback.score, null)
  assert.equal(result.feedback.rubric[0].points, null)
  for (const other of [{ attempt:2 }, { id:17 }, { user_id:33 }, { assignment_id:43 }]) {
    assert.equal((await reviewHomework(api(sample(other)), '22', a)).feedback.available, false)
  }
  const blocked = { ownSubmission: async () => { throw new CanvasError('FORBIDDEN', 'Chặn') } }
  assert.equal((await reviewHomework(blocked, '22', a)).feedback.available, false)
})

test('không trả lời giải hoặc đọc tệp từ tài khoản khác', async () => {
  const a = sample({ user_id:33, attachments:[{id:5, display_name:'other.pdf'}] })
  const result = await reviewHomework(api(a), '22', a)
  assert.equal(result.status, 'unknown')
  assert.equal(result.body_html, null)
  assert.deepEqual(result.links, [])
  assert.deepEqual(result.attachments, [])
  assert.equal(result.feedback.available, false)
  await assert.rejects(readHomeworkPdf(api(a), '22', a, { file_id:'5' }), { code:'ATTACHMENT_NOT_FOUND' })
})

test('cảnh báo trễ, sai hình thức, tệp rỗng, sai đuôi và nội dung trắng', async () => {
  const a = sample({ submitted_at:'2026-05-07T10:00:00Z', submission_type:'online_upload',
    attachments:[{id:5, display_name:'file.txt', size:0, url:'https://example.invalid/private'}] })
  a.allowed_extensions = ['.PDF']
  const result = await reviewHomework(api(a), '22', a)
  assert.deepEqual(result.checks, ['late','unexpected_submission_type'])
  assert.deepEqual(result.attachments[0].issues, ['empty_file', 'extension_not_allowed'])
  assert.ok(!JSON.stringify(result).includes('private'))
  const blank = sample({body:'<p>&nbsp;</p>'})
  assert.deepEqual((await reviewHomework(api(blank), '22', blank)).checks, ['empty_text'])
})
