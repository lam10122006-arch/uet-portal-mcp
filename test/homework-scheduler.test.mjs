import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { scheduleWindowsJob } from '../homework-scheduler.mjs'

const source = fileURLToPath(new URL('../homework-scheduler.mjs', import.meta.url))
const psSource = fileURLToPath(new URL('../plugins/uet-portal-mcp/server/schedule-homework.ps1', import.meta.url))
const winOnly = { skip: process.platform !== 'win32' }
const approval = 'a'.repeat(64)
const accountId = '42'
const future = () => new Date(Date.now() + 3600000).toISOString()
function temporaryEnv(t, key, value) {
  const prior = process.env[key]
  process.env[key] = value
  t.after(() => {
    if (prior === undefined) delete process.env[key]
    else process.env[key] = prior
  })
}

test('hẹn giờ từ mã nguồn cần bản đóng gói, không gọi PowerShell', winOnly, async t => {
  const root = await mkdtemp(join(tmpdir(), 'uet-schedule-source-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  temporaryEnv(t, 'LOCALAPPDATA', root)
  const dir = join(root, 'UET Portal MCP', 'homework', accountId)
  await mkdir(dir, { recursive: true })
  t.mock.method(childProcess, 'spawnSync', () => assert.fail('Không được tạo lịch'))
  await assert.rejects(scheduleWindowsJob({ accountId, approval, runAt: future(), dir }), { code: 'HOMEWORK_BUNDLE_REQUIRED' })
})

test('kiểm tra tham số, sao bundle ổn định và xác minh đúng lịch với PowerShell giả', winOnly, async t => {
  const root = await mkdtemp(join(tmpdir(), 'uet-schedule-bundle-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  temporaryEnv(t, 'LOCALAPPDATA', root)
  temporaryEnv(t, 'UET_PORTAL_TOKEN', 'khong-duoc-truyen-token')
  const dir = join(root, 'UET Portal MCP', 'homework', accountId)
  await mkdir(dir, { recursive: true })
  const packageDir = join(root, 'plugin')
  await mkdir(packageDir)
  const outfile = join(packageDir, 'uet-portal-mcp.cjs')
  await build({ entryPoints: [source], bundle: true, platform: 'node', format: 'cjs', target: 'node22', outfile,
    define: { 'import.meta.url': 'uetBundleUrl' },
    banner: { js: "const uetBundleUrl = require('node:url').pathToFileURL(__filename).href" } })
  await copyFile(psSource, join(packageDir, 'schedule-homework.ps1'))
  const schedule = createRequire(import.meta.url)(outfile).scheduleWindowsJob
  let calls = 0
  let argsSeen
  const runAt = future()
  const taskName = 'UET-Homework-' + accountId + '-' + approval
  const fake = t.mock.method(childProcess, 'spawnSync', (exe, args, options) => {
    calls++
    argsSeen = args
    assert.equal(exe.endsWith('powershell.exe'), true)
    assert.equal(options.windowsHide, true)
    assert.equal(options.env.UET_PORTAL_TOKEN, undefined)
    assert.equal(args.includes('khong-duoc-truyen-token'), false)
    assert.equal(args[args.indexOf('-AccountId') + 1], accountId)
    assert.equal(args[args.indexOf('-Node') + 1], process.execPath)
    return { status: 0, stdout: JSON.stringify({ task_name: taskName, run_at: runAt }) }
  })
  const input = { accountId, approval, runAt, dir }
  for (const patch of [{ accountId: 42 }, { accountId: '../42' }, { approval: 'invalid' }, { dir: root },
    { runAt: new Date(0).toISOString() }, { runAt: '2030-01-01' }]) {
    await assert.rejects(schedule({ ...input, ...patch }))
  }
  assert.equal(calls, 0)
  assert.deepEqual(await schedule(input), { task_name: taskName, run_at: runAt })
  const stable = argsSeen[argsSeen.indexOf('-Bundle') + 1]
  assert.equal(stable.startsWith(join(await realpath(dir), 'runtime')), true)
  assert.equal(await readFile(stable, 'utf8'), await readFile(outfile, 'utf8'))
  await schedule(input)
  assert.equal(calls, 2)
  await writeFile(stable, 'sai noi dung')
  await assert.rejects(schedule(input), { code: 'HOMEWORK_SCHEDULE_FAILED' })
  assert.equal(calls, 2)
  await copyFile(outfile, stable)
  fake.mock.mockImplementation(() => ({ status: 0, stdout: '{}' }))
  await assert.rejects(schedule(input), { code: 'HOMEWORK_SCHEDULE_FAILED' })
  fake.mock.mockImplementation(() => ({ status: null, error: new Error('timeout'), stdout: '' }))
  await assert.rejects(schedule(input), { code: 'HOMEWORK_SCHEDULE_FAILED' })
})

test('chấp nhận bí danh của LOCALAPPDATA nhưng chặn chuyển hướng thư mục tài khoản', winOnly, async t => {
  const root = await mkdtemp(join(tmpdir(), 'uet-schedule-alias-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const actual = join(root, 'user profile')
  const alias = join(root, 'profile')
  await mkdir(actual)
  await symlink(actual, alias, 'junction')
  temporaryEnv(t, 'LOCALAPPDATA', alias)
  const dir = join(alias, 'UET Portal MCP', 'homework', accountId)
  await mkdir(dir, { recursive: true })
  await assert.rejects(scheduleWindowsJob({ accountId, approval, runAt: future(), dir }), { code: 'HOMEWORK_BUNDLE_REQUIRED' })
  const another = join(alias, 'UET Portal MCP', 'homework', '43')
  await symlink(join(actual, 'UET Portal MCP', 'homework', accountId), another, 'junction')
  await assert.rejects(scheduleWindowsJob({ accountId:'43', approval, runAt: future(), dir:another }), { code: 'HOMEWORK_SCHEDULE_FAILED' })
})

test('PowerShell dựng mốc một lần và CLI đúng account, không đăng ký khi xem trước', winOnly, async t => {
  const root = await mkdtemp(join(tmpdir(), 'uet-schedule-ps-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bundle = join(root, 'uet-portal-mcp.cjs')
  await writeFile(bundle, '// fixture')
  const ps = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const runAt = future()
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', psSource, '-AccountId', accountId,
    '-Approval', approval, '-When', runAt, '-Node', process.execPath, '-Bundle', bundle, '-Preview']
  const result = childProcess.spawnSync(ps, args, { windowsHide: true, encoding: 'utf8', timeout: 30000 })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const info = JSON.parse(result.stdout.replace(/^\uFEFF/, '').trim())
  assert.equal(info.run_at, runAt)
  assert.equal(info.task_name, 'UET-Homework-' + accountId + '-' + approval)
  assert.equal(info.arguments, '"' + bundle + '" --run-homework ' + accountId + ' ' + approval)
  const oldArgs = [...args]
  oldArgs[oldArgs.indexOf('-When') + 1] = new Date(0).toISOString()
  const expired = childProcess.spawnSync(ps, oldArgs, { windowsHide: true, encoding: 'utf8', timeout: 30000 })
  assert.notEqual(expired.status, 0)
})
