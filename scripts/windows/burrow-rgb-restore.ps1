# Keep Dev hardware lighting off 1 min after every boot, before anyone signs in, since Dev boots into Work Mode.
# Runs `C:\Users\Dev\burrow-lights.ps1 off` as SYSTEM (covers all OpenRGB controllers via the OpenRGB service on
# :6742 and sets the NZXT Kraken Elite LCD brightness to 0%). Switching to Performance Mode restores lighting via
# `burrow-lights.ps1 on` (OpenRGB profile `test` + saved Kraken brightness).
#   install : register BurrowRgbRestore.  uninstall : remove it.
# Copy with: scp burrow-rgb-restore.ps1 dev-win:burrow-rgb-restore.ps1
param([ValidateSet('install', 'uninstall')][string]$Action = 'install')
$ErrorActionPreference = 'Stop'
$task = 'BurrowRgbRestore'
$lights = 'C:\Users\Dev\burrow-lights.ps1'

if ($Action -eq 'uninstall') { Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue; "Removed $task"; return }
if (-not (Test-Path $lights)) { Write-Error "Missing $lights"; exit 1 }
$act = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$lights`" off"
$trig = New-ScheduledTaskTrigger -AtStartup
$trig.Delay = 'PT1M'
$who = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $task -Action $act -Trigger $trig -Principal $who -Settings $set -Force | Out-Null
"Installed $task (1 min after boot, SYSTEM) turning Dev lights off for Work Mode"
