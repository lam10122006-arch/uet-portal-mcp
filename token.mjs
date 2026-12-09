import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CanvasError } from './canvas.mjs'

export function loadPortalToken() {
  const token = process.env.UET_PORTAL_TOKEN?.trim()
  if (token) return token

  const tokenFile = process.env.UET_PORTAL_TOKEN_FILE
  if (!tokenFile) return ''

  let encrypted
  try {
    encrypted = readFileSync(tokenFile, 'utf8').trim()
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw new CanvasError('TOKEN_FILE_ERROR', 'Không đọc được tệp token Canvas cục bộ.')
  }
  if (process.platform !== 'win32' || !encrypted) {
    throw new CanvasError('TOKEN_FILE_ERROR', 'Tệp token Canvas cần được tạo bằng PowerShell trên Windows.')
  }

  // DPAPI giải mã bằng quyền của tài khoản Windows hiện tại.
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const decryptionScript = [
    '$ErrorActionPreference = "Stop"',
    'Import-Module (Join-Path $PSHOME "Modules/Microsoft.PowerShell.Security")',
    '$secure = ConvertTo-SecureString -String ([Console]::In.ReadToEnd())',
    'try { [Console]::Out.Write([System.Net.NetworkCredential]::new("", $secure).Password) } finally { $secure.Dispose() }',
  ].join('\n')
  const encodedScript = Buffer.from(decryptionScript, 'utf16le').toString('base64')
  const unprotected = spawnSync(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript,
  ], {
    input: encrypted,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
    maxBuffer: 16_384,
  })

  if (unprotected.status !== 0 || !unprotected.stdout?.trim()) {
    throw new CanvasError('TOKEN_FILE_ERROR', 'Không giải mã được token Canvas. Chạy lại set-uet-token.ps1 bằng tài khoản Windows chạy Codex.')
  }
  return unprotected.stdout.trim()
}
