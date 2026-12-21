import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHomework } from '../homework.mjs'
import { sealHomework, unsealHomework } from '../token.mjs'

const course_id = '12', assignment_id = '34', accountId = '56'
const due = Date.parse('2031-09-10T12:00:00Z')
const runAt = due - 5 * 60_000
const due_at = new Date(due).toISOString()
const target = { course_id, assignment_id }
const draft = { ...target, text: 'Đáp án mẫu' }
const notice = { ...target, due_at, gmail_id: 'abc123456789abcd' }

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'uet-hw-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const a = {
    course_id, id: assignment_id, name: 'BTVN 1', description: 'Tính kết quả',
    submission_types: ['online_text_entry'], group_category_id: null, quiz_id: null, allowed_attempts: -1,
    published: true, locked_for_user: false, due_at, unlock_at: new Date(due - 72 * 3600000).toISOString(),
    lock_at: null, submission: { user_id: accountId, assignment_id, submitted_at: null,
      workflow_state: 'unsubmitted', submission_type: null, attempt: null },
  }
  const calls = []
  const scheduled = []
  let time = due - 3600000
  const api = {
    assignment: async () => structuredClone(a),
    async submitAssignment(c, i, body) {
      calls.push([c, i, body])
      a.submission = { ...a.submission, id:'789', submitted_at:new Date(time).toISOString(), workflow_state:'submitted' }
      return { confirmed:true, submission_id:'789', course_id:c, assignment_id:i }
    },
  }
  const deps = { accountId, root, api, now: () => time, schedule: async args => scheduled.push(args),
    seal: body => Buffer.from(JSON.stringify(body)).toString('base64'),
    unseal: data => JSON.parse(Buffer.from(data, 'base64').toString()) }
  const service = createHomework(deps)
  async function ready() {
    service.configure(true)
    await service.record(notice)
    const { approval } = await service.preview(draft)
    await service.arm({ ...draft, approval })
    return approval
  }
  return { ...service, ready, deps, api, a, calls, scheduled, set: value => { time = value } }
}

test('đúng mốc 5 phút, hai lượt chạy cùng lúc chỉ có một lần gửi và phải có biên nhận', async t => {
  const h = fixture(t)
  const key = await h.ready()
  assert.equal(h.scheduled.length, 1)
  assert.equal(h.scheduled[0].runAt, new Date(runAt).toISOString())
  assert.ok(!JSON.stringify(h.scheduled).includes(draft.text))
  assert.ok(!readFileSync(join(h.deps.root, accountId, 'state.json'), 'utf8').includes(draft.text))
  assert.ok(!('sealed' in h.settings().plans[0]))
  h.set(runAt - 1)
  assert.equal(await h.run(key), 'inactive')
  h.set(runAt)
  await Promise.all([h.run(key), createHomework(h.deps).run(key)])
  assert.deepEqual(h.calls, [[course_id, assignment_id, { text:draft.text }]])
  assert.equal(h.settings().plans[0].status, 'submitted')
  assert.equal(h.settings().plans[0].submission_id, '789')
  assert.equal(await h.run(key), 'inactive')
})

test('chuyển tài khoản, tắt và bật lại không kích hoạt lịch cũ hoặc dùng lại xác nhận Gmail', async t => {
  const h = fixture(t)
  const key = await h.ready()
  const other = createHomework({ ...h.deps, accountId:'57' })
  assert.deepEqual(other.settings(), { enabled:false, plans:[] })
  assert.equal(await other.run(key), 'inactive')
  h.configure(false)
  h.configure(true)
  assert.equal((await h.inspect(target)).eligible, false)
  assert.equal(h.settings().plans[0].status, 'cancelled')
  h.set(runAt)
  assert.equal(await h.run(key), 'inactive')
  assert.equal(h.calls.length, 0)
})

test('hủy rồi duyệt lại cùng nội dung cấp mã mới, lịch cũ không thể nộp', async t => {
  const h = fixture(t)
  const old = await h.ready()
  h.cancel(old)
  await assert.rejects(h.arm({ ...draft, approval:old }), { code:'HOMEWORK_CHANGED' })
  const { approval } = await h.preview(draft)
  assert.notEqual(approval, old)
  await h.arm({ ...draft, approval })
  h.set(runAt)
  assert.equal(await h.run(old), 'inactive')
  assert.equal(await h.run(approval), 'submitted')
  assert.equal(h.calls.length, 1)
})

test('tắt rồi bật lại bắt buộc nhận lại thư và duyệt mới ngay cả khi chưa tạo lịch', async t => {
  const h = fixture(t)
  h.configure(true)
  await h.record(notice)
  const { approval } = await h.preview(draft)
  h.configure(false)
  h.configure(true)
  await h.record(notice)
  await assert.rejects(h.arm({ ...draft, approval }), { code:'HOMEWORK_CHANGED' })
  assert.equal(h.scheduled.length, 0)
})

test('người dùng hủy trong khi đang kiểm tra Portal', async t => {
  const h = fixture(t)
  const key = await h.ready()
  h.set(runAt)
  h.api.assignment = async () => {
    h.cancel(key)
    return h.a
  }
  assert.equal(await h.run(key), 'cancelled')
  assert.equal(h.calls.length, 0)
})

for (const [label, change] of [
  ['đã nộp', h => { h.a.submission.submitted_at = new Date(runAt - 1000).toISOString() }],
  ['đổi đề', h => { h.a.description = 'Đề khác' }],
  ['đổi hạn', h => { h.a.due_at = new Date(due + 1000).toISOString() }],
  ['đã hết hạn', h => { h.set(due) }],
  ['đổi tài khoản', h => { h.a.submission.user_id = '88' }],
  ['mất kết nối trước khi ghi', h => { h.api.assignment = async () => { throw Error() } }],
]) {
  test('không nộp khi ' + label, async t => {
    const h = fixture(t)
    const key = await h.ready()
    h.set(runAt)
    change(h)
    assert.equal(await h.run(key), 'skipped')
    assert.equal(h.calls.length, 0)
  })
}

test('không tự gửi lại khi mạng lỗi sau thao tác ghi', async t => {
  const h = fixture(t)
  const key = await h.ready()
  h.set(runAt)
  h.api.submitAssignment = async () => { h.calls.push(1); throw Error() }
  assert.equal(await h.run(key), 'verify_on_portal')
  assert.equal(await h.run(key), 'inactive')
  assert.equal(h.calls.length, 1)
})

test('không hẹn lại cùng bài, đổi nội dung, hoặc tạo lịch trong 5 phút cuối', async t => {
  const h = fixture(t)
  const key = await h.ready()
  await assert.rejects(h.arm({ ...draft, approval:key }), { code:'HOMEWORK_DUPLICATE' })
  await assert.rejects(h.arm({ ...draft, text:'bản khác', approval:key }), { code:'HOMEWORK_CHANGED' })
  h.set(runAt)
  await assert.rejects(h.arm({ ...draft, approval:key }), { code:'HOMEWORK_TOO_LATE' })
  assert.equal(h.scheduled.length, 1)
})

test('không kích hoạt khi Windows không xác nhận lịch', async t => {
  const h=fixture(t)
  const service=createHomework({ ...h.deps, schedule:async () => { throw Error('Lỗi giả lập') } })
  service.configure(true)
  await service.record(notice)
  const { approval }=await service.preview(draft)
  await assert.rejects(service.arm({ ...draft, approval }))
  h.set(runAt)
  assert.equal(await service.run(approval), 'inactive')
  assert.equal(service.settings().plans[0].status, 'registration_failed')
  h.set(runAt - 60000)
  const renewed = await h.preview(draft)
  assert.notEqual(renewed.approval, approval)
  assert.equal((await h.arm({ ...draft, approval:renewed.approval })).status, 'scheduled')
})

test('Windows DPAPI khôi phục nguyên văn bản tiếng Việt dài', { skip:process.platform !== 'win32' }, () => {
  const body = { text:'Bài tập '.repeat(9000) }
  const encrypted = sealHomework(body)
  assert.ok(!encrypted.includes('Bài tập'))
  assert.deepEqual(unsealHomework(encrypted), body)
})
