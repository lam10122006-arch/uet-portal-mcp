$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'set-uet-token.ps1')

function Get-UetCodexCommand {
    foreach ($name in @('codex.exe', 'codex.cmd')) {
        $command = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($command) { return $command.Source }
    }
    throw 'Chưa tìm thấy Codex CLI. Cài Codex CLI rồi mở lại cửa sổ này.'
}

function Read-UetCodexResponse {
    param([Diagnostics.Process] $Process, [int] $Id)
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    while ([DateTime]::UtcNow -lt $deadline) {
        $pending = $Process.StandardOutput.ReadLineAsync()
        $remaining = [Math]::Max(1, [int] ($deadline - [DateTime]::UtcNow).TotalMilliseconds)
        if (-not $pending.Wait($remaining)) { throw 'Codex CLI không phản hồi. Hãy cập nhật Codex CLI rồi thử lại.' }
        $line = $pending.Result
        if ($null -eq $line) { throw 'Codex CLI đã dừng trước khi lưu cấu hình.' }
        try { $response = ConvertFrom-Json $line } catch { throw 'Codex CLI trả về phản hồi không hợp lệ.' }
        if ($null -ne $response.id -and $response.id -eq $Id) {
            if ($response.error) { throw 'Codex từ chối cập nhật cấu hình. Kiểm tra quyền ghi hoặc cú pháp config.toml rồi thử lại.' }
            return $response.result
        }
    }
    throw 'Codex CLI không phản hồi. Hãy cập nhật Codex CLI rồi thử lại.'
}

function Register-UetPortalCodex {
    param(
        [Parameter(Mandatory)] [string] $NodeCommand,
        [Parameter(Mandatory)] [string] $BundlePath,
        [Parameter(Mandatory)] [string] $TokenFile,
        [string] $ConfigFile,
        [string] $CodexCommand = (Get-UetCodexCommand)
    )
    $startInfo = [Diagnostics.ProcessStartInfo]::new()
    if ([IO.Path]::GetExtension($CodexCommand) -ieq '.cmd') {
        $startInfo.FileName = $env:ComSpec
        $startInfo.Arguments = '/d /s /c ""' + $CodexCommand + '" app-server"'
    } else {
        $startInfo.FileName = $CodexCommand
        $startInfo.Arguments = 'app-server'
    }
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardInput = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $startInfo.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
    $startInfo.StandardErrorEncoding = [Text.UTF8Encoding]::new($false)
    # Cấu hình đích riêng dùng một Codex home riêng trong đúng tiến trình con.
    if ($ConfigFile) { $startInfo.EnvironmentVariables['CODEX_HOME'] = [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($ConfigFile)) }
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $startInfo
    $started = $false
    $inputWriter = $null
    try {
        try { $started = $process.Start() } catch { throw 'Không khởi chạy được Codex CLI. Cài lại hoặc cập nhật Codex CLI rồi thử lại.' }
        # PowerShell 5.1 dùng bảng mã OEM cho stdin mặc định; JSON phải giữ nguyên đường dẫn Unicode.
        $inputWriter = [IO.StreamWriter]::new($process.StandardInput.BaseStream, [Text.UTF8Encoding]::new($false), 1024, $true)
        # Đọc stderr song song để tiến trình không bị kẹt; không hiển thị log nội bộ.
        $stderr = $process.StandardError.ReadToEndAsync()
        $initialize = @{ id = 1; method = 'initialize'; params = @{ clientInfo = @{ name = 'uet-portal-setup'; version = '1.0.0' } } }
        $inputWriter.WriteLine(($initialize | ConvertTo-Json -Depth 10 -Compress))
        $inputWriter.Flush()
        $null = Read-UetCodexResponse -Process $process -Id 1
        $inputWriter.WriteLine('{"method":"initialized"}')
        $server = @{
            command = $NodeCommand
            args = @($BundlePath)
            env = @{ UET_PORTAL_TOKEN_FILE = $TokenFile }
            tool_timeout_sec = 25
            tools = @{
                submit_assignment = @{ approval_mode = 'prompt' }
                post_discussion_reply = @{ approval_mode = 'prompt' }
                update_discussion_entry = @{ approval_mode = 'prompt' }
                delete_discussion_entry = @{ approval_mode = 'prompt' }
                send_inbox_message = @{ approval_mode = 'prompt' }
            }
        }
        # Giao dịch chỉ thay server UET, kể cả khi cấu hình trước đó dùng HTTP.
        $params = @{ edits = @(@{ keyPath = 'mcp_servers.uet_portal'; value = $server; mergeStrategy = 'replace' }); reloadUserConfig = $true }
        if ($ConfigFile) { $params.filePath = [IO.Path]::GetFullPath($ConfigFile) }
        $write = @{ id = 2; method = 'config/batchWrite'; params = $params }
        $inputWriter.WriteLine(($write | ConvertTo-Json -Depth 15 -Compress))
        $inputWriter.Flush()
        $null = Read-UetCodexResponse -Process $process -Id 2
    } finally {
        if ($started) {
            if ($inputWriter) { $inputWriter.Dispose() }
            $process.StandardInput.Close()
            if (-not $process.WaitForExit(2000)) { $process.Kill(); $process.WaitForExit() }
        }
        $process.Dispose()
    }
}

function Install-UetPortalConnection {
    param(
        [Parameter(Mandatory)] [Security.SecureString] $Secret,
        [string] $BundleRoot = $PSScriptRoot,
        [string] $InstallRoot = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'UET Portal MCP'),
        [string] $ConfigFile
    )
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node) { throw 'Chưa tìm thấy Node.js. Cài Node.js 22.1 trở lên rồi mở lại cửa sổ này.' }
    $nodeVersion = & $node.Source --version
    if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.(\d+)\.') { throw 'Không kiểm tra được phiên bản Node.js.' }
    if ([int] $Matches[1] -lt 22 -or ([int] $Matches[1] -eq 22 -and [int] $Matches[2] -lt 1)) { throw 'Cần Node.js 22.1 trở lên.' }
    $codex = Get-UetCodexCommand
    $bundle = Join-Path $BundleRoot 'uet-portal-mcp.cjs'
    if (-not [IO.File]::Exists($bundle)) { $bundle = Join-Path $BundleRoot 'dist/uet-portal-mcp.cjs' }
    if (-not [IO.File]::Exists($bundle)) { throw 'Thiếu uet-portal-mcp.cjs. Giải nén lại bộ cài hoặc chạy npm run build trong repo.' }
    $destination = [IO.Path]::GetFullPath($InstallRoot)
    $tokenFile = Join-Path $destination 'uet-portal.token'
    Save-UetPortalToken -Secret $Secret -TokenFile $tokenFile
    foreach ($source in @($bundle, (Join-Path $BundleRoot 'set-uet-token.ps1'), (Join-Path $BundleRoot 'connect-uet-portal.ps1'), (Join-Path $BundleRoot 'Connect-UET-Portal.cmd'))) {
        $target = Join-Path $destination ([IO.Path]::GetFileName($source))
        if ([IO.Path]::GetFullPath($source) -ieq $target) { continue }
        $staged = Join-Path $destination ([guid]::NewGuid().ToString() + '.tmp')
        try {
            [IO.File]::Copy($source, $staged)
            if ([IO.File]::Exists($target)) { [IO.File]::Replace($staged, $target, [NullString]::Value) } else { [IO.File]::Move($staged, $target) }
        } finally { if ([IO.File]::Exists($staged)) { [IO.File]::Delete($staged) } }
    }
    Register-UetPortalCodex -NodeCommand $node.Source -BundlePath (Join-Path $destination 'uet-portal-mcp.cjs') -TokenFile $tokenFile -ConfigFile $ConfigFile -CodexCommand $codex
}

function New-UetPortalConnectionForm {
    param(
        [string] $BundleRoot = $PSScriptRoot,
        [string] $InstallRoot = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'UET Portal MCP'),
        [string] $ConfigFile
    )
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $form = [Windows.Forms.Form]::new()
    $form.Text = 'Kết nối UET Portal'
    $form.ClientSize = [Drawing.Size]::new(600, 375)
    $form.StartPosition = 'CenterScreen'
    $form.FormBorderStyle = 'FixedDialog'
    $form.MaximizeBox = $false
    $form.Font = [Drawing.Font]::new('Segoe UI', 10)
    $heading = [Windows.Forms.Label]::new()
    $heading.Text = 'Kết nối tài khoản UET-LMS với Codex'
    $heading.Font = [Drawing.Font]::new('Segoe UI', 14, [Drawing.FontStyle]::Bold)
    $heading.SetBounds(24, 22, 550, 32)
    $form.Controls.Add($heading)
    $help = [Windows.Forms.Label]::new()
    $help.Text = "1. Mở UET-LMS, vào Cài đặt tài khoản → Approved Integrations.`n2. Tạo token Canvas cho tài khoản của bạn rồi dán vào ô bên dưới."
    $help.SetBounds(24, 68, 550, 54)
    $form.Controls.Add($help)
    $portal = [Windows.Forms.LinkLabel]::new()
    $portal.Text = 'Mở UET-LMS'
    $portal.SetBounds(24, 129, 140, 25)
    $portal.Add_LinkClicked({ Start-Process 'https://portal.uet.vnu.edu.vn/profile/settings' })
    $form.Controls.Add($portal)
    $guide = [Windows.Forms.LinkLabel]::new()
    $guide.Text = 'Hướng dẫn tạo token Canvas'
    $guide.SetBounds(190, 129, 290, 25)
    $guide.Add_LinkClicked({ Start-Process 'https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth#manual-token-generation' })
    $form.Controls.Add($guide)
    $label = [Windows.Forms.Label]::new()
    $label.Text = 'Token Canvas'
    $label.SetBounds(24, 168, 550, 24)
    $form.Controls.Add($label)
    $tokenBox = [Windows.Forms.TextBox]::new()
    $tokenBox.Name = 'CanvasToken'
    $tokenBox.UseSystemPasswordChar = $true
    $tokenBox.SetBounds(24, 196, 550, 30)
    $form.Controls.Add($tokenBox)
    $status = [Windows.Forms.Label]::new()
    $status.Name = 'ConnectionStatus'
    $status.Text = 'Token được mã hóa theo tài khoản Windows và lưu trên máy này.'
    $status.SetBounds(24, 239, 550, 49)
    $form.Controls.Add($status)
    $button = [Windows.Forms.Button]::new()
    $button.Name = 'SaveAndConnect'
    $button.Text = 'Lưu và kết nối'
    $button.SetBounds(374, 305, 200, 42)
    $form.Controls.Add($button)
    $form.AcceptButton = $button
    $button.Add_Click({
        if ([string]::IsNullOrWhiteSpace($tokenBox.Text)) { $status.Text = 'Hãy nhập token Canvas.'; return }
        $button.Enabled = $false
        $form.ControlBox = $false
        $status.Text = 'Đang xác thực với UET-LMS và kết nối Codex...'
        $status.Refresh()
        $secret = $null
        try {
            $secret = ConvertTo-SecureString $tokenBox.Text -AsPlainText -Force
            Install-UetPortalConnection -Secret $secret -BundleRoot $BundleRoot -InstallRoot $InstallRoot -ConfigFile $ConfigFile
            $tokenBox.Clear()
            $status.Text = 'Đã kết nối. Khởi động lại Codex, rồi gõ /mcp để kiểm tra UET Portal.'
        } catch { $status.Text = $_.Exception.Message } finally {
            if ($secret) { $secret.Dispose() }
            $button.Enabled = $true
            $form.ControlBox = $true
        }
    }.GetNewClosure())
    $form.Add_FormClosed({ $tokenBox.Clear() }.GetNewClosure())
    return $form
}

if ($MyInvocation.InvocationName -ne '.') {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.Application]::EnableVisualStyles()
    $form = New-UetPortalConnectionForm
    try { [void] $form.ShowDialog() } finally { $form.Dispose() }
}
