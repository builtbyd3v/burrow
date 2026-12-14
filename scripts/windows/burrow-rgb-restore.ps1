# Reapply an OpenRGB profile 1 min after every boot, before anyone signs in, so a power cut or hard reset
# does not leave the GPU, NZXT and board lighting on the hardware default rainbow.
# The OpenRGB service (LocalSystem, SDK server on :6742) owns the hardware; `OpenRGB.exe --profile <name>` connects
# to it, applies the profile from the user's %APPDATA%\OpenRGB, and exits. The task runs as that user via S4U
# (no stored password), so the profile is read from the same folder the OpenRGB window saves to.
#   install [-Name <name>] : register BurrowRgbRestore (default profile: test).  uninstall : remove it.
# Copy with: scp burrow-rgb-restore.ps1 dev-win:burrow-rgb-restore.ps1
param([ValidateSet('install', 'uninstall')][string]$Action = 'install', [string]$Name = 'test')
$ErrorActionPreference = 'Stop'
$task = 'BurrowRgbRestore'
$exe = 'C:\Program Files\OpenRGB\OpenRGB.exe'

if ($Action -eq 'uninstall') { Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue; "Removed $task"; return }
if (-not (Test-Path "$env:APPDATA\OpenRGB\$Name.orp")) { Write-Error "No OpenRGB profile '$Name' in $env:APPDATA\OpenRGB"; exit 1 }
$act = New-ScheduledTaskAction -Execute $exe -Argument "--profile `"$Name`""
$trig = New-ScheduledTaskTrigger -AtStartup
$trig.Delay = 'PT1M'
$who = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $task -Action $act -Trigger $trig -Principal $who -Settings $set -Force | Out-Null
"Installed $task (1 min after boot) applying OpenRGB profile '$Name' as $env:USERNAME"
