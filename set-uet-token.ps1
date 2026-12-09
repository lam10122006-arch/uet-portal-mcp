param(
    [string] $TokenFile = (Join-Path $PSScriptRoot '.codex/uet-portal.token')
)

$ErrorActionPreference = 'Stop'
$tokenPath = [System.IO.Path]::GetFullPath($TokenFile)
$secret = Read-Host 'Nhập token Canvas được cấp cho UET-LMS' -AsSecureString
$temporaryPath = $null
try {
    $token = [System.Net.NetworkCredential]::new('', $secret).Password.Trim()
    if ($token -cnotmatch '^[A-Za-z0-9._~+/-]+=*$') {
        throw 'Token Canvas có định dạng không hợp lệ.'
    }

    $request = @{
        Uri = 'https://portal.uet.vnu.edu.vn/api/v1/users/self/profile'
        Method = 'Get'
        UseBasicParsing = $true
        Headers = @{ Authorization = "Bearer $token"; Accept = 'application/json+canvas-string-ids' }
        MaximumRedirection = 0
        TimeoutSec = 15
    }
    try {
        $profile = Invoke-RestMethod @request
    } catch {
        if ($null -ne $_.Exception.Response) {
            $httpStatus = [int] $_.Exception.Response.StatusCode
            throw "Không xác thực được token với UET-LMS (HTTP $httpStatus)."
        }
        throw 'Không xác thực được token với UET-LMS. Kiểm tra kết nối mạng hoặc quyền đọc hồ sơ của token.'
    } finally {
        $request.Headers.Clear()
    }
    if (-not $profile.id -or -not ($profile.name -is [string])) {
        throw 'Phản hồi từ UET-LMS thiếu thông tin tài khoản.'
    }

    # DPAPI bảo vệ token theo tài khoản Windows. Ghi tệp mới sau khi xác thực thành công.
    $normalizedSecret = ConvertTo-SecureString -String $token -AsPlainText -Force
    try {
        $encrypted = ConvertFrom-SecureString -SecureString $normalizedSecret
    } finally {
        $normalizedSecret.Dispose()
    }
    $tokenDirectory = [System.IO.Path]::GetDirectoryName($tokenPath)
    [void] [System.IO.Directory]::CreateDirectory($tokenDirectory)
    $temporaryPath = Join-Path $tokenDirectory ("uet-portal-" + [guid]::NewGuid() + '.tmp')
    [System.IO.File]::WriteAllText($temporaryPath, $encrypted)
    if ([System.IO.File]::Exists($tokenPath)) {
        [System.IO.File]::Replace($temporaryPath, $tokenPath, [NullString]::Value)
    } else {
        [System.IO.File]::Move($temporaryPath, $tokenPath)
    }
    Write-Output 'UET-LMS đã chấp nhận token. Token đã được mã hóa và lưu trên máy.'
} finally {
    $token = $null
    $secret.Dispose()
    if ($temporaryPath -and [System.IO.File]::Exists($temporaryPath)) {
        [System.IO.File]::Delete($temporaryPath)
    }
}
