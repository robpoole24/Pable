# Pable overnight tests: unit tests, a check of the live site, and the event choice for 40 days not looked at yet.
#
# One-time setup (asks for the admin key once, keeps it encrypted for your Windows account only, and schedules the run):
#   powershell -ExecutionPolicy Bypass -File scripts\overnight.ps1 -Setup               tonight at 3:30 AM, once
#   powershell -ExecutionPolicy Bypass -File scripts\overnight.ps1 -Setup -Daily        every night at 3:30 AM
#   powershell -ExecutionPolicy Bypass -File scripts\overnight.ps1 -Setup -At 04:00     another time
# Run it now instead:
#   powershell -ExecutionPolicy Bypass -File scripts\overnight.ps1
# Stop the nightly runs:
#   Unregister-ScheduledTask -TaskName "Pable overnight tests" -Confirm:$false
#
# Results go to overnight\YYYY-MM-DD\ in this folder; summary.txt is the one to open first.
# The computer has to be on and you signed in (locked is fine). 3:30 AM leaves the 2 AM build time to finish; if it is
# still running, the preview waits for it.
param(
  [switch]$Setup,
  [switch]$Daily,
  [string]$At = '03:30',
  [int]$Days = 40
)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$keyDir = Join-Path $env:LOCALAPPDATA 'Pable'
$keyFile = Join-Path $keyDir 'admin-key.xml'     # outside the project folder, so it can never be committed
$taskName = 'Pable overnight tests'

if ($Setup) {
  New-Item -ItemType Directory -Force -Path $keyDir | Out-Null
  # Export-Clixml encrypts a SecureString with Windows DPAPI: only your Windows account on this computer can read it back
  Read-Host 'Admin key' -AsSecureString | Export-Clixml -Path $keyFile
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Days $Days" -WorkingDirectory $root
  if ($Daily) { $trigger = New-ScheduledTaskTrigger -Daily -At $At }
  else {
    $when = [datetime]::Today.Add([timespan]::Parse($At)); if ($when -lt (Get-Date)) { $when = $when.AddDays(1) }
    $trigger = New-ScheduledTaskTrigger -Once -At $when
  }
  $settings = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 4)
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  $next = (Get-ScheduledTask -TaskName $taskName | Get-ScheduledTaskInfo).NextRunTime
  Write-Host "Scheduled '$taskName' - next run $next. Results will be in $root\overnight\"
  exit 0
}

if (-not (Test-Path $keyFile)) { Write-Host "No saved admin key. Run this once first:  powershell -ExecutionPolicy Bypass -File scripts\overnight.ps1 -Setup"; exit 1 }
Set-Location $root
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8   # node prints UTF-8 (quotes, dashes); read it as such
$env:PABLE_ADMIN_KEY = [System.Net.NetworkCredential]::new('', (Import-Clixml -Path $keyFile)).Password
$out = Join-Path $root ('overnight\' + (Get-Date -Format 'yyyy-MM-dd'))
New-Item -ItemType Directory -Force -Path $out | Out-Null
$started = Get-Date

function Step($name, $file, [scriptblock]$cmd) {
  $t = Get-Date
  & $cmd 2>&1 | ForEach-Object { "$_" } | Out-File -FilePath (Join-Path $out $file) -Encoding utf8
  $code = $LASTEXITCODE
  [pscustomobject]@{ Name = $name; File = $file; Code = $code; Minutes = [math]::Round(((Get-Date) - $t).TotalMinutes, 1) }
}

$steps = @()
$steps += Step 'Unit tests (npm test)' 'npm-test.txt' { npm.cmd test }
$steps += Step 'Live site check (today)' 'test-live.txt' { node scripts\check-live.js }
$steps += Step "Event choice, $Days new days" 'preview-events.txt' { node scripts\preview-days.js --events --fresh --random $Days }
if (Test-Path 'preview-events-flags.txt') { Copy-Item 'preview-events-flags.txt' (Join-Path $out 'flags.txt') -Force }
Remove-Item Env:PABLE_ADMIN_KEY

# summary.txt: what passed, how many flags, which days failed
$test = Get-Content (Join-Path $out 'npm-test.txt') -ErrorAction SilentlyContinue
$pass = ($test | Select-String '^# pass (\d+)').Matches.Groups[1].Value
$fail = ($test | Select-String '^# fail (\d+)').Matches.Groups[1].Value
$prev = Get-Content (Join-Path $out 'preview-events.txt') -ErrorAction SilentlyContinue
$flagLine = ($prev | Select-String 'Flagged across all days \((\d+)\)').Matches.Groups[1].Value
$failedDays = ($prev | Select-String '^\s+(\d\d-\d\d): failed') | ForEach-Object { $_.Matches.Groups[1].Value } | Sort-Object -Unique
$dayCount = ($prev | Select-String '^Preview \d\d-\d\d').Count
$lines = @(
  "Pable overnight tests - $($started.ToString('ddd MMM d, h:mm tt')) to $((Get-Date).ToString('h:mm tt'))",
  '',
  "Unit tests:   $pass passed, $fail failed",
  "Live check:   $(if ($steps[1].Code -eq 0) { 'ok' } else { 'problems - see test-live.txt' })",
  "Event choice: $dayCount days checked, $(if ($flagLine) { $flagLine } else { 0 }) things flagged$(if ($failedDays) { ", failed: $($failedDays -join ', ')" })",
  '',
  'Files:'
) + ($steps | ForEach-Object { "  $($_.File.PadRight(20)) $($_.Name) - exit $($_.Code), $($_.Minutes) min" }) + @('  flags.txt            every flagged event, one per line')
$lines | Out-File -FilePath (Join-Path $out 'summary.txt') -Encoding utf8
$lines | Write-Host
