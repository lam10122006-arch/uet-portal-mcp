import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { CanvasError } from './canvas.mjs'

function tokenFilePath() {
  const configured = process.env.UET_PORTAL_TOKEN_FILE?.trim()
  if (configured) return resolve(configured)
  if (process.platform !== 'win32') return undefined
  const dataDirectory = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  return join(dataDirectory, 'UET Portal MCP', 'uet-portal.token')
}

export function hasStoredPortalToken() {
  const tokenFile = tokenFilePath()
  return Boolean(tokenFile && existsSync(tokenFile))
}

function runDpapi(input, operation, maxBuffer = 16_384) {
  // Chỉ truyền token qua stdin của tiến trình PowerShell.
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$PSModuleAutoLoadingPreference = "None"',
    'Import-Module ($PSHOME + "/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1")',
    '$value = [Console]::In.ReadToEnd()',
    ...operation,
  ].join('\n')
  const encodedScript = Buffer.from(script, 'utf16le').toString('base64')
  const result = spawnSync(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedScript,
  ], {
    input,
    encoding: 'utf8',
    windowsHide: true,
    // Lần khởi động PowerShell đầu tiên trên runner Windows có thể mất hơn 5 giây.
    timeout: 10_000,
    maxBuffer,
  })
  return result.status === 0 ? result.stdout.trim() : ''
}

// Bản đã duyệt có thể dài hơn giới hạn SecureString. Truyền byte qua stdin dưới dạng Base64.
function transformDraft(data, operation) {
  if (process.platform !== 'win32') throw new CanvasError('PLATFORM_UNSUPPORTED', 'Hẹn nộp cần Windows.')
  const value = runDpapi(data, [
    '[void][Reflection.Assembly]::Load("System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a")',
    '$bytes = [Convert]::FromBase64String($value)',
    '$result = [Security.Cryptography.ProtectedData]::' + operation + '($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ], 2_000_000)
  if (!value) throw new CanvasError('DRAFT_ERROR', 'Không xử lý được bản đã duyệt bằng Windows DPAPI.')
  return value
}

export function sealHomework(body) {
  return transformDraft(Buffer.from(JSON.stringify(body)).toString('base64'), 'Protect')
}

export function unsealHomework(data) {
  return JSON.parse(Buffer.from(transformDraft(data, 'Unprotect'), 'base64').toString('utf8'))
}

export function loadPortalToken() {
  const token = process.env.UET_PORTAL_TOKEN?.trim()
  if (token) return token

  const tokenFile = tokenFilePath()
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

  const decrypted = runDpapi(encrypted, [
    '$secure = ConvertTo-SecureString -String $value',
    'try { [Console]::Out.Write([System.Net.NetworkCredential]::new("", $secure).Password) } finally { $secure.Dispose() }',
  ])
  if (!decrypted) {
    throw new CanvasError('TOKEN_FILE_ERROR', 'Không giải mã được token Canvas. Thiết lập lại token bằng tài khoản Windows chạy Codex.')
  }
  return decrypted
}

export function storePortalToken(token) {
  if (process.platform !== 'win32') {
    throw new CanvasError('PLATFORM_UNSUPPORTED', 'Trang nhập token hỗ trợ Windows. Cấu hình UET_PORTAL_TOKEN trên hệ điều hành này.')
  }
  const encrypted = runDpapi(token, [
    '$secure = ConvertTo-SecureString -String $value -AsPlainText -Force',
    'try { [Console]::Out.Write((ConvertFrom-SecureString -SecureString $secure)) } finally { $secure.Dispose() }',
  ])
  if (!encrypted) {
    throw new CanvasError('TOKEN_FILE_ERROR', 'Không mã hóa được token Canvas cho tài khoản Windows này.')
  }

  const tokenFile = tokenFilePath()
  const directory = dirname(tokenFile)
  const temporaryFile = join(directory, 'uet-portal-' + randomUUID() + '.tmp')
  try {
    mkdirSync(directory, { recursive: true })
    writeFileSync(temporaryFile, encrypted, { encoding: 'ascii', flag: 'wx', mode: 0o600 })
    renameSync(temporaryFile, tokenFile)
  } catch {
    try { rmSync(temporaryFile, { force: true }) } catch {}
    throw new CanvasError('TOKEN_FILE_ERROR', 'Không lưu được token Canvas cục bộ.')
  }
}
