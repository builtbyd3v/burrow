# Set Dev's hardware lighting 1 min after every Windows start, before anyone signs in. Windows is Performance Mode, so
# the lights are on: `burrow-lights.ps1 on` as SYSTEM (OpenRGB profile `test` + the saved Kraken LCD brightness).
#   install [on|off] : register BurrowRgbRestore (default on).  uninstall : remove it.
# Copy with: scp burrow-rgb-restore.ps1 dev-win:burrow-rgb-restore.ps1
param([ValidateSet('install', 'uninstall')][string]$Action = 'install', [ValidateSet('on', 'off')][string]$State = 'on')
$ErrorActionPreference = 'Stop'
$task = 'BurrowRgbRestore'
$lights = 'C:\Users\Dev\burrow-lights.ps1'

if ($Action -eq 'uninstall') { Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue; "Removed $task"; return }
if (-not (Test-Path $lights)) { Write-Error "Missing $lights"; exit 1 }
$act = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$lights`" $State"
$trig = New-ScheduledTaskTrigger -AtStartup
$trig.Delay = 'PT1M'
$who = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $task -Action $act -Trigger $trig -Principal $who -Settings $set -Force | Out-Null
"Installed $task (1 min after boot, SYSTEM) turning Dev lights $State"
