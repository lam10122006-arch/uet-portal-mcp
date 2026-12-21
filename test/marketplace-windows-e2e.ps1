param(
    [Parameter(Mandatory)] [string] $CodexPath,
    [Parameter(Mandatory)] [string] $MarketplaceSource,
    [string] $WorkingRoot = (Join-Path $env:TEMP ('uet-marketplace-e2e-' + [guid]::NewGuid().ToString('N'))),
    [string] $ResultPath,
    [int] $TimeoutSeconds = 120,
    [switch] $RequireNoSystemNode,
    [switch] $UseInstalledMcpCommand,
    [switch] $RunMcpTests
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$utf8 = [Text.UTF8Encoding]::new($false)
$CodexPath = (Resolve-Path -LiteralPath $CodexPath).Path
if ([IO.Path]::GetExtension($CodexPath) -ine '.exe') { throw 'Cần Codex CLI native .exe, không dùng npm shim.' }
if (Test-Path -LiteralPath $MarketplaceSource) { $MarketplaceSource = (Resolve-Path -LiteralPath $MarketplaceSource).Path }
if ($RequireNoSystemNode) {
    foreach ($name in @('node.exe', 'npm.cmd', 'npx.cmd')) {
        if (Get-Command $name -ErrorAction SilentlyContinue) { throw "Trước khi cài plugin, hệ thống đã có $name." }
    }
    $programRoots = @($env:ProgramFiles, ${env:ProgramFiles(x86)})
    if ($env:LOCALAPPDATA) { $programRoots += Join-Path $env:LOCALAPPDATA 'Programs' }
    foreach ($root in $programRoots) {
        if ($root -and (Test-Path -LiteralPath (Join-Path $root 'nodejs'))) { throw "Hệ thống đã có thư mục Node.js trong $root." }
    }
    $nodeInstallations = @(Get-ItemProperty 'HKLM:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*',
        'HKLM:/Software/WOW6432Node/Microsoft/Windows/CurrentVersion/Uninstall/*',
        'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*' -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like 'Node.js*' })
    if ($nodeInstallations.Count -gt 0) { throw 'Windows đã đăng ký bản cài Node.js.' }
    [Console]::Error.WriteLine('Windows trước khi cài plugin: không tìm thấy Node.js trên PATH, thư mục cài đặt hoặc registry.')
}
$WorkingRoot = [IO.Path]::GetFullPath($WorkingRoot)
if (Test-Path -LiteralPath $WorkingRoot) { throw 'WorkingRoot phải chưa tồn tại để bảo đảm môi trường kiểm thử sạch.' }
[void] [IO.Directory]::CreateDirectory($WorkingRoot)
$codexHome = Join-Path $WorkingRoot 'codex-home'
$localData = Join-Path $WorkingRoot 'local-app-data'
$workDirectory = Join-Path $WorkingRoot 'workspace'
foreach ($directory in @($codexHome, $localData, $workDirectory, (Join-Path $WorkingRoot 'temp'))) { [void] [IO.Directory]::CreateDirectory($directory) }
[IO.File]::WriteAllText((Join-Path $codexHome 'config.toml'), "[features]`nplugins = true`n", $utf8)

# Chỉ kế thừa biến hệ thống cần thiết; không truyền token, đăng nhập hoặc cấu hình MCP thật.
$childEnvironment = @{}
foreach ($key in @('SystemRoot', 'WINDIR', 'ComSpec', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ALLUSERSPROFILE', 'PROGRAMDATA', 'PATHEXT')) {
    $value = [Environment]::GetEnvironmentVariable($key)
    if ($value) { $childEnvironment[$key] = $value }
}
$paths = @((Join-Path $env:SystemRoot 'System32'), $env:SystemRoot, (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0'))
$git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($git) { $paths += Split-Path $git.Source }
foreach ($pathEntry in $paths) {
    foreach ($name in @('node.exe', 'npm', 'npm.cmd', 'npm.exe', 'npx.cmd')) {
        if (Test-Path -LiteralPath (Join-Path $pathEntry $name)) { throw "PATH kiểm thử vẫn chứa $name tại $pathEntry" }
    }
}
$childEnvironment['PATH'] = $paths -join ';'
$childEnvironment['CODEX_HOME'] = $codexHome
$childEnvironment['LOCALAPPDATA'] = $localData
$childEnvironment['APPDATA'] = Join-Path $WorkingRoot 'app-data'
$childEnvironment['USERPROFILE'] = Join-Path $WorkingRoot 'user'
$childEnvironment['HOME'] = $childEnvironment['USERPROFILE']
$childEnvironment['TEMP'] = Join-Path $WorkingRoot 'temp'
$childEnvironment['TMP'] = $childEnvironment['TEMP']
$childEnvironment['GIT_TERMINAL_PROMPT'] = '0'
$childEnvironment['GIT_CONFIG_NOSYSTEM'] = '1'
$childEnvironment['GIT_CONFIG_GLOBAL'] = Join-Path $WorkingRoot 'empty-git-config'
$childEnvironment['GIT_CONFIG_COUNT'] = '1'
$childEnvironment['GIT_CONFIG_KEY_0'] = 'credential.helper'
$childEnvironment['GIT_CONFIG_VALUE_0'] = ''

function ConvertTo-NativeArgument([string] $Value) {
    # Quy tắc trích dẫn argv của Windows, kể cả dấu gạch chéo cuối đường dẫn.
    return '"' + [regex]::Replace([regex]::Replace($Value, '(\\*)"', '$1$1\"'), '(\\+)$', '$1$1') + '"'
}
function New-TestProcess([string[]] $Arguments, [string] $Executable = $CodexPath) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $Executable
    $info.Arguments = (($Arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' ')
    $info.WorkingDirectory = $workDirectory
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = $utf8
    $info.StandardErrorEncoding = $utf8
    $info.EnvironmentVariables.Clear()
    foreach ($key in $childEnvironment.Keys) { $info.EnvironmentVariables[$key] = $childEnvironment[$key] }
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $info
    [void] $process.Start()
    return $process
}
function Invoke-TestProgram([string[]] $Arguments, [string] $LogName, [string] $Executable = $CodexPath) {
    $process = New-TestProcess $Arguments $Executable
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        $process.StandardInput.Close()
        if (-not $process.WaitForExit($TimeoutSeconds * 1000)) { $process.Kill(); throw "Kiểm thử hết thời gian ở $LogName." }
        $output = $stdout.Result
        [IO.File]::WriteAllText((Join-Path $WorkingRoot ($LogName + '.stdout.log')), $output, $utf8)
        [IO.File]::WriteAllText((Join-Path $WorkingRoot ($LogName + '.stderr.log')), $stderr.Result, $utf8)
        if ($process.ExitCode -ne 0) { throw "Kiểm thử lỗi ở $LogName (exit $($process.ExitCode)): $output $($stderr.Result)" }
        return $output
    } finally { $process.Dispose() }
}

$version = (Invoke-TestProgram -Arguments @('--version') -LogName 'version').Trim()
if ($version -ne 'codex-cli 0.144.4') { throw "Cần Codex CLI 0.144.4, thực tế: $version" }
$null = Invoke-TestProgram -Arguments @('plugin', 'marketplace', 'add', $MarketplaceSource, '--json') -LogName 'marketplace-add'
$installation = (Invoke-TestProgram -Arguments @('plugin', 'add', 'uet-portal-mcp@uet-portal', '--json') -LogName 'plugin-add') | ConvertFrom-Json
if (-not $installation.installedPath) { throw 'Codex CLI không trả đường dẫn plugin đã cài.' }

if ($UseInstalledMcpCommand) {
    # Trình kiểm thử dùng Node lấy từ gói vừa cài. MCP vẫn được mở qua manifest của plugin.
    $pluginRoot = $installation.installedPath
    $runtimeRoot = Join-Path $pluginRoot 'server/runtime'
    $manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $runtimeRoot 'runtime.json') | ConvertFrom-Json
    $arch = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
    $runtimeName = "$($manifest.version)-win-$arch"
    $expectedHash = $manifest.sha256.$arch
    $driver = Join-Path $WorkingRoot 'node.exe'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead((Join-Path $runtimeRoot "node-$runtimeName.zip"))
    try {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry('node.exe'), $driver, $false)
    } finally { $archive.Dispose() }
    if ((Get-FileHash -LiteralPath $driver -Algorithm SHA256).Hash -ne $expectedHash) {
        throw 'Node dùng để kiểm thử không khớp gói đã cài.'
    }
    [Console]::Error.WriteLine('Codex Marketplace đã cài UET Portal ' + $installation.version + '. Đang gọi manifest MCP đã cài.')
    $childEnvironment['UET_MCP_TEST_PLUGIN_ROOT'] = $pluginRoot
    $null = $childEnvironment.Remove('PROCESSOR_ARCHITECTURE')
    $testOutput = Invoke-TestProgram -Executable $driver -Arguments @('--test', (Join-Path $PSScriptRoot 'stdio.test.mjs'), (Join-Path $PSScriptRoot 'course-files.test.mjs')) -LogName 'mcp-e2e'
    [Console]::Error.WriteLine($testOutput.TrimEnd())
    $node = Join-Path $localData "UET Portal MCP/runtime/$runtimeName/node.exe"
    if ((Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ne $expectedHash) {
        throw 'Lệnh MCP đã cài chưa tạo đúng Node.js từ gói plugin.'
    }
    [pscustomobject]@{ passed = $true; codexVersion = $version; pluginVersion = $installation.version; nodePath = $node; protocol = 'mcp-stdio' } | ConvertTo-Json
    return
}
$process = New-TestProcess @('app-server')
$stderrTask = $process.StandardError.ReadToEndAsync()
$writer = [IO.StreamWriter]::new($process.StandardInput.BaseStream, $utf8, 1024, $true)
$script:requestId = 0
$script:pendingLine = $null
function Invoke-AppServer([string] $Method, [hashtable] $Params) {
    $script:requestId++
    $id = $script:requestId
    $request = @{ id = $id; method = $Method; params = $Params } | ConvertTo-Json -Depth 30 -Compress
    $writer.WriteLine($request)
    $writer.Flush()
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (-not $script:pendingLine) { $script:pendingLine = $process.StandardOutput.ReadLineAsync() }
        $remaining = [Math]::Max(1, [int] ($deadline - [DateTime]::UtcNow).TotalMilliseconds)
        if (-not $script:pendingLine.Wait($remaining)) { throw "app-server hết thời gian ở $Method" }
        $line = $script:pendingLine.Result
        $script:pendingLine = $null
        if ($null -eq $line) { throw "app-server đã dừng ở $Method" }
        [IO.File]::AppendAllText((Join-Path $WorkingRoot 'app-server.jsonl'), $line + "`n", $utf8)
        $response = ConvertFrom-Json $line
        if ($null -ne $response.id -and $response.id -eq $id) {
            if ($response.error) { throw ($Method + ': ' + ($response.error | ConvertTo-Json -Depth 15 -Compress)) }
            return $response.result
        }
        if ($response.method -and $null -ne $response.id) { throw "app-server yêu cầu tương tác ngoài dự kiến: $($response.method)" }
    }
    throw "app-server hết thời gian ở $Method"
}
try {
    $null = Invoke-AppServer 'initialize' @{ clientInfo = @{ name = 'uet-marketplace-e2e'; version = '1.0.0' }; capabilities = @{ experimentalApi = $true } }
    $writer.WriteLine('{"method":"initialized"}')
    $writer.Flush()
    $servers = @()
    $cursor = $null
    do {
        $params = @{ limit = 100; detail = 'toolsAndAuthOnly' }
        if ($cursor) { $params.cursor = $cursor }
        $page = Invoke-AppServer 'mcpServerStatus/list' $params
        $servers += @($page.data)
        $cursor = $page.nextCursor
    } while ($cursor)
    $uetServers = @($servers | Where-Object { $_.name -eq 'uet_portal' -or $_.name -match '(^|[/:._-])uet_portal$' })
    if ($uetServers.Count -ne 1) { throw "Cần đúng một server UET; thực tế: $($servers.name -join ', ')" }
    if ($servers.Count -ne 1) { throw 'Codex home cô lập vẫn nạp MCP ngoài UET.' }
    $tools = @($uetServers[0].tools.PSObject.Properties.Value | ForEach-Object { $_.name })
    foreach ($tool in @('open_token_setup', 'check_connection', 'list_upcoming_assignments', 'list_course_files', 'read_course_pdf', 'read_course_pdf_page', 'list_course_roles')) {
        if ($tools -notcontains $tool) { throw "MCP không khởi tạo đủ công cụ: thiếu $tool; có $($tools -join ', ')" }
    }
    $cacheRoot = Join-Path $codexHome 'plugins/cache'
    $bundles = @(Get-ChildItem -LiteralPath $cacheRoot -Recurse -File -Filter 'uet-portal-mcp.cjs' | Where-Object { $_.Directory.Name -eq 'server' })
    if ($bundles.Count -ne 1) { throw 'Không xác định được duy nhất bundle trong plugin cache.' }
    $pluginRoot = Split-Path $bundles[0].Directory.FullName
    if ($pluginRoot -ine $installation.installedPath) { throw 'Bundle không thuộc plugin cache do CLI vừa cài.' }
    $runtimeRoot = Join-Path $localData 'UET Portal MCP/runtime'
    $runtimes = @(Get-ChildItem -LiteralPath $runtimeRoot -Recurse -File -Filter node.exe)
    if ($runtimes.Count -ne 1) { throw 'Không xác định được duy nhất Node runtime đã giải nén.' }
    if ($runtimes[0].Directory.Name -notmatch '^v22\.24\.0-win-(x64|arm64)$') { throw 'Runtime không đúng phiên bản hoặc kiến trúc Windows đã ghim.' }
    # Đối chiếu đường dẫn executable thực sự, không chỉ sự tồn tại của tệp runtime.
    $loaded = @(Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.Path -ieq $runtimes[0].FullName })
    if ($loaded.Count -eq 0) { throw 'Không có tiến trình MCP dùng Node runtime trong LOCALAPPDATA cô lập.' }
    if ($RunMcpTests) {
        $childEnvironment['UET_MCP_TEST_PLUGIN_ROOT'] = $pluginRoot
        $testOutput = Invoke-TestProgram -Executable $runtimes[0].FullName -Arguments @('--test', (Join-Path $PSScriptRoot 'stdio.test.mjs'), (Join-Path $PSScriptRoot 'course-files.test.mjs')) -LogName 'mcp-e2e'
        [Console]::Error.WriteLine($testOutput.TrimEnd())
    }
    $result = [ordered]@{
        passed = $true; codexVersion = $version; workingRoot = $WorkingRoot; codexHome = $codexHome
        localAppData = $localData; pluginRoot = $pluginRoot; serverPath = $bundles[0].FullName
        nodePath = $runtimes[0].FullName; nodeProcessIds = @($loaded.Id); serverName = $uetServers[0].name
        tools = $tools; pathWithoutNode = $childEnvironment['PATH']
    }
    $json = $result | ConvertTo-Json -Depth 15
    if (-not $ResultPath) { $ResultPath = Join-Path $WorkingRoot 'result.json' }
    [IO.File]::WriteAllText([IO.Path]::GetFullPath($ResultPath), $json, $utf8)
    Write-Output $json
} finally {
    $writer.Dispose()
    $process.StandardInput.Close()
    if (-not $process.WaitForExit(5000)) { $process.Kill(); $process.WaitForExit() }
    [IO.File]::WriteAllText((Join-Path $WorkingRoot 'app-server.stderr.log'), $stderrTask.Result, $utf8)
    $process.Dispose()
}
