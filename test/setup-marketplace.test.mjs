import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('../', import.meta.url))
const launcher = join(root, 'Install-UET-Portal.cmd')
const installUrl = 'codex://plugins/install/uet-portal-mcp?marketplace=uet-portal'
const windowsOnly = { skip: process.platform !== 'win32', timeout: 30000 }

function runLauncher(t, { codexKind = 'cmd', codexExit = 0, node = true, nodeVersion, git = true } = {}) {
  assert.ok(existsSync(launcher), 'Thiếu bộ cài độc lập Install-UET-Portal.cmd')
  const directory = mkdtempSync(join(tmpdir(), 'uet marketplace '))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const bin = join(directory, 'bin')
  const home = join(directory, 'home')
  mkdirSync(bin)
  mkdirSync(home)
  const script = join(directory, 'Install-UET-Portal.cmd')
  copyFileSync(launcher, script)
  const log = join(directory, 'codex-calls.txt')
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(path|node_options|codex_home|appdata|localappdata|userprofile|home)$/i.test(key)) delete env[key]
  }
  Object.assign(env, {
    CODEX_HOME: join(home, '.codex'), APPDATA: home, LOCALAPPDATA: home,
    USERPROFILE: home, HOME: home, UET_TEST_LOG: log,
    UET_TEST_CODEX_EXIT: String(codexExit),
  })
  const paths = [bin]
  if (node) copyFileSync(process.execPath, join(bin, 'node.exe'))
  if (git) {
    const whereGit = spawnSync(join(process.env.SystemRoot, 'System32', 'where.exe'), ['git.exe'], { encoding: 'utf8', windowsHide: true })
    assert.equal(whereGit.status, 0, 'Cần Git thật để chạy kiểm thử Windows')
    paths.push(dirname(whereGit.stdout.trim().split(/\r?\n/)[0]))
  }
  paths.push(join(process.env.SystemRoot, 'System32'), process.env.SystemRoot,
    join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0'))
  env.PATH = paths.join(';')
  const preload = join(directory, 'record-codex.cjs')
  writeFileSync(preload, `if (require('node:path').basename(process.execPath).toLowerCase() === 'codex.exe') {
  require('node:fs').appendFileSync(process.env.UET_TEST_LOG, process.report.getReport().header.commandLine.slice(1).join(' ') + '\\n');
  process.exit(Number(process.env.UET_TEST_CODEX_EXIT));
}
${nodeVersion ? `Object.defineProperty(process, 'version', { value: 'v${nodeVersion}' });
Object.defineProperty(process.versions, 'node', { value: '${nodeVersion}' });` : ''}\n`)
  env.NODE_OPTIONS = `--require "${preload.replaceAll('\\', '/')}"`
  if (codexKind === 'cmd') {
    writeFileSync(join(bin, 'codex.cmd'), '@echo off\r\n>>"%UET_TEST_LOG%" echo %*\r\nexit /b %UET_TEST_CODEX_EXIT%\r\n')
  } else if (codexKind === 'exe') {
    copyFileSync(process.execPath, join(bin, 'codex.exe'))
  } else if (codexKind === 'desktop') {
    const desktopBin = join(home, 'Programs', 'OpenAI', 'Codex', 'bin')
    mkdirSync(desktopBin, { recursive: true })
    copyFileSync(process.execPath, join(desktopBin, 'codex.exe'))
  }
  const result = spawnSync(process.env.ComSpec || join(process.env.SystemRoot, 'System32', 'cmd.exe'),
    ['/d', '/s', '/c', `""${script}" --no-open"`], {
      cwd: directory, env, encoding: 'utf8', timeout: 20000, windowsHide: true, windowsVerbatimArguments: true,
    })
  assert.ifError(result.error)
  return {
    ...result,
    output: result.stdout + result.stderr,
    calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean) : [],
  }
}

function assertMarketplaceCall(calls) {
  assert.equal(calls.length, 1, `Chỉ được gọi Codex một lần: ${JSON.stringify(calls)}`)
  const args = calls[0].trim().split(/\s+/)
  if (args.at(-1) === '--json') args.pop()
  assert.deepEqual(args, ['plugin', 'marketplace', 'add', 'lam10122006-arch/uet-portal-mcp', '--ref', 'main'])
}

for (const [codexKind, label] of [['cmd', '.cmd trên PATH'], ['exe', '.exe trên PATH'], ['desktop', 'trong thư mục desktop đã biết']]) {
  test(`bộ cài độc lập dùng Codex ${label} và in liên kết cài native`, windowsOnly, (t) => {
    const result = runLauncher(t, { codexKind })
    assert.equal(result.status, 0, result.output)
    assertMarketplaceCall(result.calls)
    assert.ok(result.stdout.includes(installUrl), result.output)
  })
}

test('lỗi thêm marketplace trả mã lỗi và không in liên kết cài', windowsOnly, (t) => {
  const result = runLauncher(t, { codexExit: 37 })
  assert.notEqual(result.status, 0, result.output)
  assertMarketplaceCall(result.calls)
  assert.ok(!result.output.includes(installUrl), result.output)
})

for (const missing of ['codex', 'node', 'git']) {
  test(`thiếu ${missing} dừng trước khi đăng ký marketplace`, windowsOnly, (t) => {
    const result = runLauncher(t, { codexKind: missing === 'codex' ? 'missing' : 'cmd', node: missing !== 'node', git: missing !== 'git' })
    assert.notEqual(result.status, 0, result.output)
    assert.deepEqual(result.calls, [])
    assert.ok(!result.output.includes(installUrl), result.output)
  })
}

test('Node 22.0 bị từ chối trước khi đăng ký marketplace', windowsOnly, (t) => {
  const result = runLauncher(t, { nodeVersion: '22.0.0' })
  assert.notEqual(result.status, 0, result.output)
  assert.deepEqual(result.calls, [])
  assert.ok(!result.output.includes(installUrl), result.output)
})

test('Node 22.1 đạt phiên bản tối thiểu để đăng ký marketplace', windowsOnly, (t) => {
  const result = runLauncher(t, { nodeVersion: '22.1.0' })
  assert.equal(result.status, 0, result.output)
  assertMarketplaceCall(result.calls)
  assert.ok(result.stdout.includes(installUrl), result.output)
})

test('gói plugin trỏ tới skill có thật và bộ cài không thu thập token', () => {
  const pluginRoot = join(root, 'plugins', 'uet-portal-mcp')
  const manifestPath = join(pluginRoot, '.codex-plugin', 'plugin.json')
  assert.ok(existsSync(manifestPath), 'Thiếu manifest plugin Codex')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  assert.equal(manifest.onboardingSkill, './skills/ket-noi-uet-portal/SKILL.md', 'Manifest phải khai báo skill kết nối UET')
  assert.ok(existsSync(join(pluginRoot, manifest.onboardingSkill)))
  const source = readFileSync(launcher, 'utf8')
  assert.doesNotMatch(source, /(^|[^\r])\n/, 'Bộ cài Windows phải giữ CRLF để cmd.exe đọc đúng sau chcp')
  assert.doesNotMatch(source, /(?:set\s*\/p[^\r\n]*token|Read-Host[^\r\n]*token|UET_API_TOKEN\s*=|\/api\/auth\/verify-token|setup-windows\.ps1)/i)
})
