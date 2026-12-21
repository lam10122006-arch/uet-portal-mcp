import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { CanvasApi, CanvasError, PORTAL_ORIGIN } from './canvas.mjs'
import { loadPortalToken, sealHomework, unsealHomework } from './token.mjs'
import { checkEligibility, makePreview, submissionStatus, taskKind } from './homework-guard.mjs'
import { scheduleWindowsJob } from './homework-scheduler.mjs'
import { checkHomeworkLink, readHomeworkPdf, reviewHomework } from './homework-review.mjs'

const fail = (code, message) => { throw new CanvasError(code, message) }
const validId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)
const active = plan => plan.status === 'scheduled' || plan.status === 'registering'
const neverSent = plan => ['cancelled', 'skipped', 'registration_failed'].includes(plan.status)

function accountStore(dir) {
  const file = join(dir, 'state.json')
  const lock = join(dir, 'state.lock')
  function read() {
    try {
      const state = JSON.parse(readFileSync(file, 'utf8'))
      if (state.version !== 1 || typeof state.enabled !== 'boolean' ||
          !Array.isArray(state.plans) || !Array.isArray(state.receipts)) throw Error()
      return state
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, enabled: false, plans: [], receipts: [] }
      fail('HOMEWORK_STATE_ERROR', 'Không đọc được trạng thái bài tập trên máy.')
    }
  }
  // Không giữ khóa qua mạng. Ghi nguyên tử để hai cửa sổ Codex không cùng đặt hoặc nộp một bài.
  function update(change) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    let fd
    try { fd = openSync(lock, 'wx', 0o600) } catch {
      fail('HOMEWORK_BUSY', 'Chưa thể khóa dữ liệu bài tập trên máy. Hãy kiểm tra trạng thái trước khi tiếp tục.')
    }
    const tmp = join(dir, randomUUID() + '.tmp')
    try {
      const state = read()
      const result = change(state)
      writeFileSync(tmp, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
      renameSync(tmp, file)
      return result
    } finally {
      closeSync(fd)
      rmSync(lock, { force: true })
      rmSync(tmp, { force: true })
    }
  }
  return { read, update }
}

function requireEnabled(state) {
  if (!state.enabled) fail('HOMEWORK_DISABLED', 'Hỗ trợ bài tập về nhà đang tắt. Chỉ bật khi người dùng chọn.')
}

function matches(receipt, a) {
  return receipt.course_id === String(a.course_id) && receipt.assignment_id === String(a.id) &&
    Date.parse(receipt.due_at) === Date.parse(a.due_at)
}

function finish(plan, status) {
  plan.status = status
  delete plan.sealed
}

function publicSettings(state, now) {
  const plans = state.plans.map(({ sealed, ...plan }) => {
    if (active(plan) && Date.parse(plan.due_at) <= now) plan.status = 'missed'
    return plan
  })
  return { enabled: state.enabled, plans }
}

function verifyPlan(plan, approval) {
  if (!plan || plan.approval !== approval) fail('HOMEWORK_CHANGED', 'Đề, hạn hoặc bản làm đã thay đổi. Cần xem và duyệt lại.')
}

export function createHomework({
  api, accountId, root, now = Date.now, schedule = scheduleWindowsJob, seal = sealHomework, unseal = unsealHomework,
}) {
  if (!validId(accountId)) fail('INVALID_ACCOUNT', 'Không xác định được tài khoản UET.')
  const dir = join(root, accountId)
  const store = accountStore(dir)
  const settings = () => publicSettings(store.read(), now())
  function configure(enabled) {
    return store.update(state => {
      if (enabled && !state.enabled) state.generation = randomUUID()
      state.enabled = enabled === true
      if (!state.enabled) {
        state.receipts = []
        for (const plan of state.plans) if (active(plan)) finish(plan, 'cancelled')
      }
      return publicSettings(state, now())
    })
  }

  async function read({ course_id, assignment_id }) {
    requireEnabled(store.read())
    return api.assignment(String(course_id), String(assignment_id))
  }

  function reason(a, state) {
    requireEnabled(state)
    return checkEligibility(a, accountId, now()) ||
      (state.receipts.some(item => matches(item, a)) ? null : 'no_delivery_receipt')
  }

  async function inspect(target) {
    const a = await read(target)
    const blocker = reason(a, store.read())
    const s = a.submission
    const mine = s && String(s.user_id) === accountId && String(s.assignment_id) === String(a.id)
    return {
      course_id: String(a.course_id), assignment_id: String(a.id), name: a.name,
      kind: taskKind(a), status: submissionStatus(a, accountId), eligible: !blocker, reason: blocker,
      due_at: a.due_at ?? null, unlock_at: a.unlock_at ?? null, submitted_at: mine ? s.submitted_at ?? null : null,
      submission_types: a.submission_types ?? [],
      description_html: a.description ?? null,
      body_html: mine && s.submission_type === 'online_text_entry' ? s.body ?? null : null,
      attachment_names: mine && Array.isArray(s.attachments)
        ? s.attachments.map(f => f.display_name ?? f.filename).filter(name => typeof name === 'string') : [],
      url: PORTAL_ORIGIN + '/courses/' + a.course_id + '/assignments/' + a.id,
    }
  }

  async function record(target) {
    const a = await read(target)
    const due = Date.parse(a.due_at)
    if (!/^[a-f0-9]{1,64}$/i.test(target.gmail_id) || due !== Date.parse(target.due_at) ||
        due <= now() || due - now() > 86_400_000 || checkEligibility(a, accountId, now())) {
      fail('INVALID_HOMEWORK_NOTICE', 'Cần thư nhắc đã gửi cho đúng bài và đúng hạn trong 24 giờ cuối.')
    }
    return store.update(state => {
      requireEnabled(state)
      state.receipts = state.receipts.filter(item => Date.parse(item.due_at) > now() && !matches(item, a))
      state.receipts.push({ course_id: String(a.course_id), assignment_id: String(a.id), due_at: a.due_at, gmail_id: target.gmail_id })
      return { recorded: true }
    })
  }

  function checkedPreview(a, body, state = store.read()) {
    if (reason(a, state)) fail('HOMEWORK_NOT_ELIGIBLE', 'Bài chưa đủ điều kiện hoặc chưa xác nhận đã gửi email nhắc hạn.')
    // Mã cũ không được kích hoạt lại khi hủy lịch, kể cả khi duyệt lại nguyên văn bản cũ.
    const revision = state.plans.filter(p => neverSent(p) &&
      p.course_id === String(a.course_id) && p.assignment_id === String(a.id)).length
    return makePreview(a, accountId, body, state.generation + ':' + revision)
  }

  async function preview(target) {
    const a = await read(target)
    return checkedPreview(a, target.text === undefined ? { url: target.url } : { text: target.text })
  }

  async function arm(target) {
    const a = await read(target)
    const proposal = checkedPreview(a, target.text === undefined ? { url: target.url } : { text: target.text })
    verifyPlan(proposal, target.approval)
    const { approval, body, run_at, due_at, course_id, assignment_id } = proposal
    if (Date.parse(run_at) <= now()) fail('HOMEWORK_TOO_LATE', 'Đã vào 5 phút cuối. Hãy tự kiểm tra và nộp trực tiếp.')
    if (schedule === scheduleWindowsJob && (process.env.UET_PORTAL_TOKEN?.trim() || process.env.UET_PORTAL_TOKEN_FILE?.trim())) {
      fail('HOMEWORK_TOKEN_SETUP', 'Lịch Windows cần token DPAPI mặc định của plugin.')
    }
    const sealed = seal(body)
    store.update(state => {
      verifyPlan(checkedPreview(a, body, state), approval)
      if (state.plans.some(p => p.approval === approval ||
          (p.course_id === course_id && p.assignment_id === assignment_id && !neverSent(p)))) {
        fail('HOMEWORK_DUPLICATE', 'Bài đã có lịch hoặc đã thử nộp. Kiểm tra trạng thái trước khi tiếp tục.')
      }
      state.plans.push({ approval, sealed, course_id, assignment_id, run_at, due_at, status: 'registering' })
    })
    try {
      await schedule({ accountId, approval, runAt: run_at, dir })
    } catch (error) {
      store.update(state => {
        const plan = state.plans.find(p => p.approval === approval)
        if (plan?.status === 'registering') finish(plan, 'registration_failed')
      })
      throw error
    }
    return store.update(state => {
      requireEnabled(state)
      const plan = state.plans.find(p => p.approval === approval)
      if (plan?.status !== 'registering') fail('HOMEWORK_INACTIVE', 'Lịch này không còn hiệu lực.')
      plan.status = 'scheduled'
      return { approval, run_at, status: plan.status }
    })
  }

  function cancel(approval) {
    return store.update(state => {
      const plan = state.plans.find(p => p.approval === approval)
      if (!plan || !active(plan)) fail('HOMEWORK_INACTIVE', 'Không có lịch chờ tương ứng. Hãy kiểm tra trực tiếp trạng thái nộp.')
      finish(plan, 'cancelled')
      return { approval, status: plan.status }
    })
  }

  async function run(approval) {
    const initial = store.read()
    const plan = initial.plans.find(p => p.approval === approval)
    if (!initial.enabled || plan?.status !== 'scheduled' || now() < Date.parse(plan.run_at)) return 'inactive'
    let claimed = false
    try {
      if (now() >= Date.parse(plan.due_at)) fail('EXPIRED', 'Đã hết hạn.')
      const body = unseal(plan.sealed)
      const a = await read(plan)
      const next = checkedPreview(a, body)
      verifyPlan(next, approval)
      // Kiểm tra lại sau mọi bước bất đồng bộ và giữ chốt kể cả khi không rõ kết quả gửi.
      store.update(state => {
        const current = state.plans.find(p => p.approval === approval)
        const time = now()
        if (current?.status !== 'scheduled' || reason(a, state) ||
            !(time >= Date.parse(next.run_at) && time < Date.parse(next.due_at))) {
          fail('HOMEWORK_INACTIVE', 'Không còn đủ điều kiện nộp.')
        }
        finish(current, 'verify_on_portal')
      })
      claimed = true
      const result = await api.submitAssignment(next.course_id, next.assignment_id, body)
      const saved = await api.assignment(next.course_id, next.assignment_id)
      if (!result.confirmed || String(saved.submission?.id) !== result.submission_id ||
          submissionStatus(saved, accountId) !== 'submitted') return 'verify_on_portal'
      return store.update(state => {
        const current = state.plans.find(p => p.approval === approval)
        current.status = 'submitted'
        current.submitted_at = saved.submission.submitted_at
        current.submission_id = result.submission_id
        return current.status
      })
    } catch {
      if (claimed) return 'verify_on_portal'
      return store.update(state => {
        const current = state.plans.find(p => p.approval === approval)
        if (current?.status === 'scheduled') finish(current, 'skipped')
        return current?.status ?? 'inactive'
      })
    }
  }
  return {
    settings, configure, inspect, record, preview, arm, cancel, run,
    review: async target => reviewHomework(api, accountId, await read(target)),
    readPdf: async target => readHomeworkPdf(api, accountId, await read(target), target),
    checkLink: async target => checkHomeworkLink(api, accountId, await read(target), target),
  }
}

// Mỗi thao tác giữ nguyên token đã xác thực, kể cả khi người dùng đổi tài khoản ở cửa sổ khác.
export async function openHomework(expectedId) {
  const token = loadPortalToken()
  const api = new CanvasApi(() => token)
  const accountId = String((await api.profile()).id)
  if (expectedId !== undefined && expectedId !== accountId) fail('ACCOUNT_MISMATCH', 'Tài khoản UET đã thay đổi.')
  const root = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'UET Portal MCP', 'homework')
  return createHomework({ api, accountId, root })
}
