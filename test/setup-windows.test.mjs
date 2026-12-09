import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

test('bộ cài Windows xác thực, mã hóa DPAPI và chỉ thay cấu hình UET trong thư mục tạm', { skip: process.platform !== 'win32', timeout: 90000 }, () => {
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('./setup-windows.ps1', import.meta.url))], { encoding: 'utf8', timeout: 85000, windowsHide: true })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /PASS setup-windows/)
})
