import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CanvasError } from './canvas.mjs'

const hash = data => createHash('sha256').update(data).digest('hex')
const scheduleError = () => new CanvasError('HOMEWORK_SCHEDULE_FAILED', 'Chưa thể xác nhận lịch Windows. Kiểm tra lịch hiện có trước khi thử lại.')

export async function scheduleWindowsJob({ accountId, approval, runAt, dir }) {
  if (process.platform !== 'win32') {
    throw new CanvasError('PLATFORM_UNSUPPORTED', 'Hẹn nộp bài cần gói plugin Windows.')
  }
  if (typeof accountId !== 'string' || !/^[1-9]\d{0,19}$/.test(accountId) ||
      typeof approval !== 'string' || !/^[a-f0-9]{64}$/.test(approval) ||
      typeof runAt !== 'string' || !Number.isFinite(Date.parse(runAt)) ||
      new Date(Date.parse(runAt)).toISOString() !== runAt || Date.parse(runAt) - Date.now() < 1000 ||
      typeof dir !== 'string' || !isAbsolute(dir) || !process.env.LOCALAPPDATA) {
    throw new CanvasError('INVALID_HOMEWORK_SCHEDULE', 'Thông tin hẹn nộp hoặc thời điểm không hợp lệ.')
  }
  try {
    // Windows có thể trả tên 8.3 cho thư mục hồ sơ. Chuẩn hóa gốc trước khi kiểm tra thư mục con.
    const parts = ['UET Portal MCP', 'homework', accountId]
    const expected = resolve(await realpath(process.env.LOCALAPPDATA), ...parts)
    if (resolve(dir).toLowerCase() !== resolve(process.env.LOCALAPPDATA, ...parts).toLowerCase() ||
        (await realpath(dir)).toLowerCase() !== expected.toLowerCase()) throw scheduleError()
    const bundle = fileURLToPath(import.meta.url)
    if (basename(bundle) !== 'uet-portal-mcp.cjs') {
      throw new CanvasError('HOMEWORK_BUNDLE_REQUIRED', 'Hẹn nộp bài cần bản plugin Windows đã đóng gói.')
    }
    const script = join(dirname(bundle), 'schedule-homework.ps1')
    await readFile(script)
    const contents = await readFile(bundle)
    const bundleHash = hash(contents)
    const stableDirectory = join(expected, 'runtime', bundleHash)
    await mkdir(stableDirectory, { recursive: true })
    if ((await realpath(stableDirectory)).toLowerCase() !== stableDirectory.toLowerCase()) throw scheduleError()
    const stableBundle = join(stableDirectory, 'uet-portal-mcp.cjs')
    try {
      await copyFile(bundle, stableBundle, constants.COPYFILE_EXCL)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    if (hash(await readFile(stableBundle)) !== bundleHash) throw scheduleError()
    const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    // Chỉ chuyển môi trường Windows cần thiết, không chuyển token của phiên MCP.
    const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'TEMP', 'TMP', 'PATH']
      .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]))
    const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script,
      '-AccountId', accountId, '-Approval', approval, '-When', runAt, '-Node', process.execPath, '-Bundle', stableBundle],
    { windowsHide: true, timeout: 30000, encoding: 'utf8', maxBuffer: 16384, env })
    if (result.status !== 0 || result.error) throw scheduleError()
    const confirmation = JSON.parse(result.stdout.replace(/^\uFEFF/, '').trim())
    const taskName = 'UET-Homework-' + accountId + '-' + approval
    if (confirmation.task_name !== taskName || confirmation.run_at !== runAt) throw scheduleError()
    return confirmation
  } catch (error) {
    if (error instanceof CanvasError) throw error
    throw scheduleError()
  }
}
