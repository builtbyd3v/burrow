# Close tray apps once they have applied their settings (RGB, fan curves), the same as choosing Exit in the tray.
#   run       : (default) close every target running in a signed-in session. Services (session 0) are never touched.
#   dry-run   : list what run would close.
#   install   : register the BurrowTrayCleanup task: run as SYSTEM 2 min after any sign-in.
#   uninstall : remove the task.
# Log: C:\ProgramData\Burrow\tray-cleanup.log. Copy with: scp burrow-tray-cleanup.ps1 dev-win:burrow-tray-cleanup.ps1
param([ValidateSet('run', 'dry-run', 'install', 'uninstall')][string]$Action = 'run')
$ErrorActionPreference = 'Stop'
$task = 'BurrowTrayCleanup'
$dir = 'C:\ProgramData\Burrow'
$log = "$dir\tray-cleanup.log"

# Full exe paths, so a same-named exe from another vendor never matches.
$targets = [ordered]@{
  'NZXT CAM'           = 'C:\Program Files\NZXT CAM\NZXT CAM.exe'
  'Riot Vanguard tray' = 'C:\Program Files\Riot Vanguard\vgtray.exe'
}

function Write-Log($m) {
  New-Item -ItemType Directory -Force $dir | Out-Null
  Add-Content $log "$(Get-Date -Format s) $m"
  $m
}

switch ($Action) {
  'install' {
    $copy = "$dir\burrow-tray-cleanup.ps1"
    New-Item -ItemType Directory -Force $dir | Out-Null
    Copy-Item $PSCommandPath $copy -Force
    $act = New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$copy`""
    $trig = New-ScheduledTaskTrigger -AtLogOn
    $trig.Delay = 'PT2M'
    $who = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $task -Action $act -Trigger $trig -Principal $who -Settings $set -Force | Out-Null
    "Installed $task (2 min after sign-in) running $copy"
  }
  'uninstall' {
    Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
    "Removed $task"
  }
  default {
    $paths = @($targets.Values)
    $hits = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -ne 0 -and $_.Path -and $paths -contains $_.Path })
    if (-not $hits) { if ($Action -eq 'dry-run') { 'nothing to close' } else { Write-Log 'nothing to close' }; return }
    foreach ($name in $targets.Keys) {
      $mine = @($hits | Where-Object Path -eq $targets[$name])
      if (-not $mine) { continue }
      if ($Action -eq 'dry-run') { "would close $name (pid $($mine.Id -join ','))"; continue }
      $mine | Stop-Process -Force -ErrorAction SilentlyContinue
      Write-Log "closed $name (pid $($mine.Id -join ','))"
      if ($name -eq 'NZXT CAM' -and (Get-Process -Name vmmemWSL -ErrorAction SilentlyContinue) -and (Test-Path 'C:\Users\Dev\burrow-lights.ps1')) {
        & 'C:\Users\Dev\burrow-lights.ps1' off | Out-Null
      }
    }
  }
}
