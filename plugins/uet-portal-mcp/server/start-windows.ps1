$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Test-RuntimeHash($Path, $Sha256) {
    if (-not [IO.File]::Exists($Path)) { return $false }
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        $stream = $null
        $algorithm = $null
        try {
            $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
            $algorithm = [Security.Cryptography.SHA256]::Create()
            $actualHash = [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '')
            return $actualHash -eq $Sha256
        } catch [IO.FileNotFoundException] {
            return $false
        } catch [IO.IOException] {
            # Windows có thể khóa executable ngắn hạn trong lúc phiên MCP khác khởi chạy.
            $errorCode = $_.Exception.HResult -band 65535
            if ($errorCode -notin @(32, 33) -or $attempt -eq 19) { throw }
            Start-Sleep -Milliseconds 100
        } finally {
            if ($algorithm) { $algorithm.Dispose() }
            if ($stream) { $stream.Dispose() }
        }
    }
}

try {
    # Codex có thể lọc các biến môi trường báo kiến trúc trước khi khởi chạy MCP.
    $arch = switch ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()) {
        'X64' { 'x64' }
        'Arm64' { 'arm64' }
        default { throw 'Gói UET Portal yêu cầu Windows x64 hoặc ARM64.' }
    }

    $runtimeRoot = Join-Path $PSScriptRoot 'runtime'
    $runtime = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $runtimeRoot 'runtime.json') | ConvertFrom-Json
    $version = [string]$runtime.version
    $sha256 = [string]$runtime.sha256.$arch
    if ($version -notmatch '^v\d+\.\d+\.\d+$' -or $sha256 -notmatch '^[0-9a-f]{64}$') {
        throw 'Thông tin bản Node.js đi kèm không hợp lệ.'
    }

    $dataRoot = $env:LOCALAPPDATA
    if (-not $dataRoot) { $dataRoot = [Environment]::GetFolderPath('LocalApplicationData') }
    $cache = Join-Path $dataRoot "UET Portal MCP/runtime/$version-win-$arch"
    $node = Join-Path $cache 'node.exe'
    if (-not (Test-RuntimeHash $node $sha256)) {
        [void][IO.Directory]::CreateDirectory($cache)
        $staged = Join-Path $cache ('.node-' + [Guid]::NewGuid().ToString('N') + '.tmp')
        try {
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $zip = [IO.Compression.ZipFile]::OpenRead((Join-Path $runtimeRoot "node-$version-win-$arch.zip"))
            try {
                $nodeEntry = $zip.GetEntry('node.exe')
                if ($null -eq $nodeEntry) { throw 'Thiếu node.exe trong gói UET Portal.' }
                [IO.Compression.ZipFileExtensions]::ExtractToFile($nodeEntry, $staged, $false)
            } finally {
                $zip.Dispose()
            }
            if (-not (Test-RuntimeHash $staged $sha256)) { throw 'Mã kiểm tra Node.js đi kèm không khớp.' }

            # Chỉ công bố tệp đã xác minh để các phiên Codex có thể khởi tạo đồng thời.
            try {
                if (-not [IO.File]::Exists($node)) {
                    [IO.File]::Move($staged, $node)
                } elseif (-not (Test-RuntimeHash $node $sha256)) {
                    # Một phiên khác có thể vừa giải nén và bắt đầu chạy đúng bản Node.js.
                    [IO.File]::Replace($staged, $node, [System.Management.Automation.Language.NullString]::Value)
                }
            } catch [IO.IOException] {
                if (-not (Test-RuntimeHash $node $sha256)) { throw }
            }
        } finally {
            if ([IO.File]::Exists($staged)) { [IO.File]::Delete($staged) }
        }
    }

    & $node (Join-Path $PSScriptRoot 'uet-portal-mcp.cjs')
    exit $LASTEXITCODE
} catch {
    [Console]::Error.WriteLine('Không khởi chạy được UET Portal MCP. ' + $_.Exception.Message)
    exit 1
}
