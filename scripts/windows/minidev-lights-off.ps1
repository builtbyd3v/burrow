# Keep every OpenRGB-controlled light on MiniDev dark after any boot or power cut, before anyone signs in.
# Registers the SYSTEM task `RGB Lights Off`, 1 min after boot. It runs OpenRGB.exe as a client of the OpenRGB service
# (LocalSystem, SDK server :6742), so only the service touches SMBus. Settings per device:
#   RAM (devices 0, 1, Corsair Vengeance RGB Pro): Color Shift with two black colors. This mode auto-saves to the DIMMs.
#   GPU (EVGA RTX 3060 Ti FTW3): Off. Also saved to the card's firmware once, so it stays off before Windows starts.
#   Board (B550I AORUS PRO AX, incl. the D_LED ARGB header): Static black. No save on this controller, so the task is needed.
#   install : register the task.  uninstall : remove it.
# Copy with: scp minidev-lights-off.ps1 minidev-win:minidev-lights-off.ps1
param([ValidateSet('install', 'uninstall')][string]$Action = 'install')
$ErrorActionPreference = 'Stop'
$task = 'RGB Lights Off'
$exe = 'C:\Program Files\OpenRGB\OpenRGB.exe'

if ($Action -eq 'uninstall') { Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue; "Removed $task"; return }
$dram = '--mode "Color Shift" --color 000000,000000'
$cli = "--device 0 $dram --device 1 $dram --device `"GeForce`" --mode off --device `"B550I AORUS`" --mode static --color 000000"
$act = New-ScheduledTaskAction -Execute $exe -Argument $cli
$trig = New-ScheduledTaskTrigger -AtStartup
$trig.Delay = 'PT1M'
$who = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $task -Action $act -Trigger $trig -Principal $who -Settings $set -Force | Out-Null
"Installed $task (1 min after boot, SYSTEM) via the OpenRGB service"
