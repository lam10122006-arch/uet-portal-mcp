$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$repoRoot = Split-Path $PSScriptRoot
if (-not (Test-Path (Join-Path $repoRoot 'connect-uet-portal.ps1'))) { throw 'Thiếu màn hình kết nối Windows.' }
. (Join-Path $repoRoot 'connect-uet-portal.ps1')
function Assert-True($Condition, [string] $Message) { if (-not $Condition) { throw $Message } }
function Read-TestTomlPath([string] $Literal) {
    if ($Literal.StartsWith("'") -and $Literal.EndsWith("'")) { return $Literal.Substring(1, $Literal.Length - 2) }
    return ConvertFrom-Json $Literal
}
$testRoot = Join-Path $repoRoot ('.test uet setup ' + [guid]::NewGuid())
[void] [IO.Directory]::CreateDirectory($testRoot)
try {
    $tokenPath = Join-Path $testRoot 'secret folder/uet-portal.token'
    $script:requestCount = 0
    function Invoke-RestMethod {
        param($Uri, $Method, $UseBasicParsing, $Headers, $MaximumRedirection, $TimeoutSec)
        $script:requestCount++
        Assert-True ($Uri -eq 'https://portal.uet.vnu.edu.vn/api/v1/users/self/profile') 'Sai đích xác thực.'
        Assert-True ($Method -eq 'Get' -and $MaximumRedirection -eq 0) 'Xác thực phải chỉ đọc và không chuyển hướng.'
        Assert-True ($Headers.Authorization -eq 'Bearer test-token') 'Token không được truyền đúng qua HTTPS header.'
        if ($script:rejectProfile) { throw 'Lỗi mạng có dữ liệu nhạy cảm test-token' }
        return @{ id = '42'; name = 'Tài khoản kiểm thử' }
    }
    $secret = ConvertTo-SecureString 'test-token' -AsPlainText -Force
    $launchRejected = $false
    try {
        Register-UetPortalCodex -NodeCommand 'node.exe' -BundlePath 'C:/unused/bundle.cjs' -TokenFile 'C:/unused/token' -CodexCommand (Join-Path $testRoot 'missing-codex.exe') -ConfigFile (Join-Path $testRoot 'unused/config.toml')
    } catch {
        $launchRejected = $true
        Assert-True ($_.Exception.Message -eq 'Không khởi chạy được Codex CLI. Cài lại hoặc cập nhật Codex CLI rồi thử lại.') 'Lỗi khởi chạy Codex CLI bị che bởi bước dọn tiến trình.'
    }
    Assert-True $launchRejected 'Thiếu Codex CLI phải được báo lỗi.'
    Save-UetPortalToken -Secret $secret -TokenFile $tokenPath
    $encrypted = [IO.File]::ReadAllText($tokenPath)
    Assert-True (-not $encrypted.Contains('test-token')) 'Tệp token chứa bản rõ.'
    $decrypted = ConvertTo-SecureString $encrypted
    Assert-True (([Net.NetworkCredential]::new('', $decrypted)).Password -eq 'test-token') 'Không giải mã được bằng DPAPI.'
    $decrypted.Dispose()
    $script:rejectProfile = $true
    $rejected = $false
    try { Save-UetPortalToken -Secret $secret -TokenFile $tokenPath } catch {
        $rejected = $true
        Assert-True (-not $_.Exception.Message.Contains('test-token')) 'Lỗi lộ token.'
    }
    Assert-True $rejected 'Phải từ chối lỗi xác thực.'
    Assert-True ([IO.File]::ReadAllText($tokenPath) -eq $encrypted) 'Xác thực lỗi đã làm hỏng token cũ.'
    $script:rejectProfile = $false
    $badSecret = ConvertTo-SecureString 'bad token' -AsPlainText -Force
    $before = $script:requestCount
    $rejected = $false
    try { Save-UetPortalToken -Secret $badSecret -TokenFile $tokenPath } catch { $rejected = $true }
    Assert-True $rejected 'Phải từ chối token sai định dạng.'
    Assert-True ($script:requestCount -eq $before) 'Token sai định dạng đã ra mạng.'
    $badSecret.Dispose()

    $bundleRoot = Join-Path $testRoot 'zip extracted'
    [void] [IO.Directory]::CreateDirectory($bundleRoot)
    [IO.File]::WriteAllText((Join-Path $bundleRoot 'uet-portal-mcp.cjs'), 'process.stdin.resume()')
    foreach ($name in @('set-uet-token.ps1', 'connect-uet-portal.ps1', 'Connect-UET-Portal.cmd')) { Copy-Item -LiteralPath (Join-Path $repoRoot $name) -Destination $bundleRoot }
    $installRoot = Join-Path $testRoot 'Người dùng Việt/Ứng dụng UET Portal MCP'
    $configFile = Join-Path $testRoot 'Cấu hình Codex riêng/config.toml'
    [void] [IO.Directory]::CreateDirectory((Split-Path $configFile))
    # Chỉ kiểm thử đăng ký MCP; tắt đồng bộ plugin nền trong Codex home tạm để tránh khóa tệp khi dọn.
    [IO.File]::WriteAllText($configFile, "# giu chu thich`nmodel = 'gpt-6.1-sol'`n[features]`nplugins = false`n[mcp_servers.other]`ncommand = 'other-tool'`n[mcp_servers.uet_portal]`nurl = 'https://old.invalid/mcp'`nbearer_token_env_var = 'OLD_TOKEN'`n")
    Add-Type -AssemblyName System.Windows.Forms
    $form = New-UetPortalConnectionForm -BundleRoot $bundleRoot -InstallRoot $installRoot -ConfigFile $configFile
    Assert-True ($form.Controls.Find('CanvasToken', $true)[0].UseSystemPasswordChar) 'Ô token không được che.'
    Assert-True (-not (Test-Path $installRoot)) 'Mở màn hình đã cài trước khi bấm nút.'
    Assert-True ([IO.File]::ReadAllText($configFile).Contains('old.invalid')) 'Mở màn hình đã đăng ký trước khi bấm nút.'
    $form.Controls.Find('CanvasToken', $true)[0].Text = 'test-token'
    $button = $form.Controls.Find('SaveAndConnect', $true)[0]
    $onClick = $button.GetType().GetMethod('OnClick', [Reflection.BindingFlags] 'Instance,NonPublic')
    $null = $onClick.Invoke($button, @([EventArgs]::Empty))
    $status = $form.Controls.Find('ConnectionStatus', $true)[0].Text
    Assert-True ($status.StartsWith('Đã kết nối.')) "Nút kết nối không hoàn tất: $status"
    Assert-True ($form.Controls.Find('CanvasToken', $true)[0].Text -eq '') 'Ô token chưa được xóa sau kết nối.'
    $form.Dispose()
    $config = [IO.File]::ReadAllText($configFile)
    $bundleArgument = Read-TestTomlPath ([regex]::Match($config, '(?m)^args = \[([^\r\n]+)\]\r?$').Groups[1].Value)
    $tokenSetting = Read-TestTomlPath ([regex]::Match($config, '(?m)^UET_PORTAL_TOKEN_FILE = ([^\r\n]+)\r?$').Groups[1].Value)
    Assert-True ($bundleArgument -ceq (Join-Path $installRoot 'uet-portal-mcp.cjs')) 'Đường dẫn bundle tiếng Việt không giữ nguyên sau đăng ký.'
    Assert-True ($tokenSetting -ceq (Join-Path $installRoot 'uet-portal.token')) 'Đường dẫn token tiếng Việt không giữ nguyên sau đăng ký.'
    Assert-True ($config.Contains("model = 'gpt-6.1-sol'") -and $config.Contains('other-tool') -and $config.Contains('# giu chu thich')) 'Đã thay cấu hình khác.'
    Assert-True (-not $config.Contains('old.invalid') -and -not $config.Contains('OLD_TOKEN')) 'Chưa thay transport HTTP cũ.'
    Assert-True (-not $config.Contains('test-token')) 'Config chứa token.'
    Assert-True ($config.Contains('UET_PORTAL_TOKEN_FILE') -and $config.Contains('uet-portal-mcp.cjs')) 'Thiếu cấu hình stdio/token file.'
    foreach ($tool in @('submit_assignment', 'post_discussion_reply', 'update_discussion_entry', 'delete_discussion_entry', 'send_inbox_message')) {
        Assert-True ([regex]::IsMatch($config, '(?m)^\[mcp_servers\.uet_portal\.tools\.' + [regex]::Escape($tool) + '\]\r?\napproval_mode = "prompt"\r?$')) "Thao tác $tool chưa yêu cầu phê duyệt riêng."
    }
    Assert-True (([regex]::Matches($config, 'approval_mode = "prompt"')).Count -eq 5) 'Cấu hình phải yêu cầu phê duyệt đúng năm thao tác ghi.'
    foreach ($name in @('uet-portal-mcp.cjs', 'uet-portal.token', 'Connect-UET-Portal.cmd', 'connect-uet-portal.ps1', 'set-uet-token.ps1')) { Assert-True (Test-Path (Join-Path $installRoot $name)) "Thiếu tệp cài: $name" }
    $distRoot = Join-Path $bundleRoot 'dist'
    [void] [IO.Directory]::CreateDirectory($distRoot)
    [IO.File]::Move((Join-Path $bundleRoot 'uet-portal-mcp.cjs'), (Join-Path $distRoot 'uet-portal-mcp.cjs'))
    [IO.File]::WriteAllText((Join-Path $distRoot 'uet-portal-mcp.cjs'), 'process.exitCode = 0')
    Install-UetPortalConnection -Secret $secret -BundleRoot $bundleRoot -InstallRoot $installRoot -ConfigFile $configFile
    Assert-True ([IO.File]::ReadAllText((Join-Path $installRoot 'uet-portal-mcp.cjs')) -eq 'process.exitCode = 0') 'Không cập nhật được bundle từ dist trong repo.'
    Install-UetPortalConnection -Secret $secret -BundleRoot $installRoot -InstallRoot $installRoot -ConfigFile $configFile
    Assert-True ([IO.File]::ReadAllText((Join-Path $installRoot 'uet-portal-mcp.cjs')) -eq 'process.exitCode = 0') 'Chạy lại từ thư mục cài làm hỏng bundle.'
    $shimRoot = Join-Path $testRoot 'Codex CLI'
    [void] [IO.Directory]::CreateDirectory($shimRoot)
    $shim = Join-Path $shimRoot 'codex.cmd'
    [IO.File]::WriteAllText($shim, ('@echo off' + "`r`n" + '"' + (Get-UetCodexCommand) + '" %*' + "`r`n"))
    Register-UetPortalCodex -NodeCommand 'node.exe' -BundlePath (Join-Path $installRoot 'uet-portal-mcp.cjs') -TokenFile (Join-Path $installRoot 'uet-portal.token') -ConfigFile $configFile -CodexCommand $shim
    Assert-True ([IO.File]::ReadAllText($configFile).Contains('command = "node.exe"')) 'Không đăng ký được qua Codex .cmd ở đường dẫn chứa dấu cách.'
    $secret.Dispose()
    Write-Output 'PASS setup-windows'
} finally {
    $resolvedRoot = [IO.Path]::GetFullPath($testRoot)
    $workspaceRoot = [IO.Path]::GetFullPath($repoRoot).TrimEnd('\') + '\'
    if ($resolvedRoot.StartsWith($workspaceRoot, [StringComparison]::OrdinalIgnoreCase)) { Remove-Item -LiteralPath $resolvedRoot -Recurse -Force }
}
