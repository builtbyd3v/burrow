# Dev's pump and fans at 100% after every Windows start, until fan modes exist. T3OS does the same with cooling-100.service.
#   run       : (default) set the pump, the radiator fans and the three case fan channels to 100%, then log the readings.
#   install   : register BurrowCooling: as SYSTEM, at every Windows start and 3 min after every sign-in.
#   uninstall : remove the task.
# NZXT CAM owns the cooler while it is open and sets its own profile. It starts at sign-in and BurrowTrayCleanup closes it
# 2 min later, so the second trigger comes after that. run waits up to a minute for CAM to close and never fights it.
# After using CAM by hand, close it and run this again.
# Log: C:\ProgramData\Burrow\cooling.log. Copy with: scp burrow-cooling.ps1 dev-win:burrow-cooling.ps1
param([ValidateSet('run', 'install', 'uninstall')][string]$Action = 'run')
$ErrorActionPreference = 'Stop'
$task = 'BurrowCooling'
$dir = 'C:\ProgramData\Burrow'
$exe = "$dir\liquid\Scripts\liquidctl.exe"
$log = "$dir\cooling.log"
$env:PYTHONIOENCODING = 'utf-8' # as SYSTEM there is no console, and liquidctl fails on its own tree characters

function Write-Log($m) {
  New-Item -ItemType Directory -Force $dir | Out-Null
  Add-Content $log "$(Get-Date -Format s) $m"
  $m
}
# liquidctl writes warnings to stderr, which Stop would turn into an exception: only the exit code counts.
function Invoke-Liquid {
  $ErrorActionPreference = 'Continue'
  $script:said = (& $exe @args 2>&1 | ForEach-Object { "$_" }) -join ' | '
  $LASTEXITCODE -eq 0
}
function Set-Full {
  $kraken = @('--match', 'kraken'); $hub = @('--match', 'RGB & Fan')
  if (-not (Invoke-Liquid @kraken initialize)) { return $false }
  if (-not (Invoke-Liquid @kraken set pump speed 100)) { return $false }
  if (-not (Invoke-Liquid @kraken set fan speed 100)) { return $false }
  if (-not (Invoke-Liquid @hub initialize)) { return $false }
  if (-not (Invoke-Liquid @hub set fan1 speed 100)) { return $false }
  if (-not (Invoke-Liquid @hub set fan2 speed 100)) { return $false }
  # The hub ignores the first command for the third channel, so it gets two.
  Start-Sleep -Seconds 4
  if (-not (Invoke-Liquid @hub set fan3 speed 100)) { return $false }
  Start-Sleep -Seconds 4
  Invoke-Liquid @hub set fan3 speed 100
}

switch ($Action) {
  'install' {
    if (-not (Test-Path $exe)) { Write-Error "Missing $exe"; exit 1 }
    $copy = "$dir\burrow-cooling.ps1"
    Copy-Item $PSCommandPath $copy -Force
    $act = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$copy`""
    $signin = New-ScheduledTaskTrigger -AtLogOn
    $signin.Delay = 'PT3M'
    $trig = @((New-ScheduledTaskTrigger -AtStartup), $signin)
    $who = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $task -Action $act -Trigger $trig -Principal $who -Settings $set -Force | Out-Null
    "Installed $task (at Windows start and 3 min after sign-in, SYSTEM) running $copy"
  }
  'uninstall' {
    Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
    "Removed $task"
  }
  default {
    # USB devices can show up some seconds after the start.
    foreach ($try in 1..6) {
      if (Get-Process -Name 'NZXT CAM' -ErrorAction SilentlyContinue) { $said = 'NZXT CAM is open and owns the cooler, nothing changed' }
      elseif (Set-Full) {
        Start-Sleep -Seconds 5
        Invoke-Liquid status | Out-Null
        Write-Log "pump and fans set to 100% (try $try): $said"
        exit 0
      }
      Write-Log "try $try failed: $said"
      Start-Sleep -Seconds 10
    }
    exit 1
  }
}
