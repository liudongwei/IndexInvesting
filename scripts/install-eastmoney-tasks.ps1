<#
.SYNOPSIS
  在当前 Windows 本机注册 3 个错峰东财同步计划任务（按市场分批、低频防封、错过开机自动补跑）。
  - IndexInvesting-Eastmoney-Asia    : 周一至周五 14:45（亚太 3 只）
  - IndexInvesting-Eastmoney-CnHk    : 周一至周五 15:25（A股/港股 20 只，单线程 12~20s 间隔）
  - IndexInvesting-Eastmoney-UsMetal : 周二至周六 06:30（美股/贵金属 3 只）
#>
$ErrorActionPreference = "Stop"

$RepoDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$NodePath = (Get-Command node -ErrorAction Stop).Source
$ScriptPath = Join-Path $RepoDir "scripts\sync-eastmoney-local.js"

$Tasks = @(
  @{
    Name = "IndexInvesting-Eastmoney-Asia"
    Description = "东财亚太指数慢速自动同步 (日经225/台湾加权/韩国综合)"
    Args = "`"$ScriptPath`" --group=asia"
    Days = @("Monday","Tuesday","Wednesday","Thursday","Friday")
    Time = "14:45"
  },
  @{
    Name = "IndexInvesting-Eastmoney-CnHk"
    Description = "东财A股与港股通指数慢速自动同步 (12~20秒拟人间隔)"
    Args = "`"$ScriptPath`" --group=cn_hk"
    Days = @("Monday","Tuesday","Wednesday","Thursday","Friday")
    Time = "15:25"
  },
  @{
    Name = "IndexInvesting-Eastmoney-UsMetal"
    Description = "东财美股与贵金属慢速自动同步 (纳指100/黄金/白银)"
    Args = "`"$ScriptPath`" --group=us_metal"
    Days = @("Tuesday","Wednesday","Thursday","Friday","Saturday")
    Time = "06:30"
  }
)

foreach ($t in $Tasks) {
  $action = New-ScheduledTaskAction -Execute $NodePath -Argument $t.Args -WorkingDirectory $RepoDir
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $t.Days -At $t.Time
  $settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 20) `
    -MultipleInstances IgnoreNew

  Register-ScheduledTask `
    -TaskName $t.Name `
    -Description $t.Description `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Force | Out-Null

  Write-Host "[OK] 已注册计划任务: $($t.Name) ($($t.Time), $($t.Days -join ','))"
}

Write-Host "`n查看任务状态："
Get-ScheduledTask -TaskName "IndexInvesting-Eastmoney-*" | Select-Object TaskName, State | Format-Table -AutoSize
