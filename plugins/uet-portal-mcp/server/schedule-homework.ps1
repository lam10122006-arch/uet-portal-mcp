param(
    [Parameter(Mandatory)][ValidatePattern('^[1-9][0-9]{0,19}$')][string]$AccountId,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Approval,
    [Parameter(Mandatory)][DateTimeOffset]$When,
    [Parameter(Mandatory)][string]$Node,
    [Parameter(Mandatory)][string]$Bundle,
    [switch]$Preview
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
if ($When -le [DateTimeOffset]::UtcNow.AddSeconds(1)) { throw 'Thời điểm nộp phải ở tương lai.' }
$nodePath = (Resolve-Path -LiteralPath $Node).Path
$bundlePath = (Resolve-Path -LiteralPath $Bundle).Path
if ([IO.Path]::GetFileName($bundlePath) -cne 'uet-portal-mcp.cjs' -or $bundlePath.Contains('"')) { throw 'Bản chạy không hợp lệ.' }
$taskName = 'UET-Homework-' + $AccountId + '-' + $Approval
$arguments = '"' + $bundlePath + '" --run-homework ' + $AccountId + ' ' + $Approval
$trigger = New-ScheduledTaskTrigger -Once -At $When.LocalDateTime
$action = New-ScheduledTaskAction -Execute $nodePath -Argument $arguments -WorkingDirectory ([IO.Path]::GetDirectoryName($bundlePath))
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
if ($Preview) {
    [PSCustomObject]@{ task_name = $taskName; run_at = $When.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ'); arguments = $arguments; trigger = $trigger.StartBoundary } | ConvertTo-Json -Compress
    exit 0
}
# Không ghi đè tác vụ đã tồn tại, và không tự thử lại khi chưa rõ kết quả.
Register-ScheduledTask -TaskName $taskName -Trigger $trigger -Action $action -Settings $settings -Principal $principal -Description 'Nộp bài UET đã được duyệt trước hạn 5 phút.' | Out-Null
$saved = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
if ($saved.State -eq 'Disabled' -or $saved.Actions.Execute -cne $nodePath -or $saved.Actions.Arguments -cne $arguments) { throw 'Không xác nhận được lịch.' }
[PSCustomObject]@{ task_name = $taskName; run_at = $When.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ') } | ConvertTo-Json -Compress
