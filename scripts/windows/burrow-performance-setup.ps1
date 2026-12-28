# Make Windows on Dev Performance only: no WSL at start, cooling at 100%, lights on, the 1440p screen primary.
#   status : (default) show what starts today. Changes nothing.
#   apply  : save the current settings once, then change them. Needs burrow-cooling.ps1, burrow-rgb-restore.ps1,
#            burrow-lights.ps1 and burrow-display.ps1 beside this file. A WSL that runs now ends with the next restart.
#   undo   : put the saved settings back.
# Deletes no WSL data and removes no WSL feature: the WSL start task is only disabled.
# Stays as it is, for gaming and remote use: sshd, Tailscale, Synergy, OpenRGB, ApolloService (Manual),
# NZXT CAM at sign-in (it pushes the picture to the Kraken LCD) and BurrowTrayCleanup (it closes CAM again).
# Run elevated (the dev-win SSH session is). Copy with: scp burrow-performance-setup.ps1 dev-win:
param([ValidateSet('status', 'apply', 'undo')][string]$Action = 'status')
$ErrorActionPreference = 'Stop'
$wslTask = 'T3Code-WSL-Autostart'
$saved = 'C:\ProgramData\Burrow\performance-setup.json'

function Get-Wsl { $t = Get-ScheduledTask -TaskName $wslTask -ErrorAction SilentlyContinue; if ($t) { "$($t.State)" } else { 'missing' } }
function Get-Lights {
  $t = Get-ScheduledTask -TaskName 'BurrowRgbRestore' -ErrorAction SilentlyContinue
  if (-not $t) { 'none' } elseif ("$($t.Actions[0].Arguments)" -match ' on$') { 'on' } else { 'off' }
}
function Show-Status {
  "WSL start task ($wslTask): $(Get-Wsl)"
  "WSL running now: $([bool](Get-Process -Name vmmemWSL -ErrorAction SilentlyContinue))"
  "Lights at start: $(Get-Lights)"
  "Cooling task: $([bool](Get-ScheduledTask -TaskName 'BurrowCooling' -ErrorAction SilentlyContinue))"
  $os = Get-CimInstance Win32_OperatingSystem
  "Memory free: $([math]::Round($os.FreePhysicalMemory / 1MB, 1)) of $([math]::Round($os.TotalVisibleMemorySize / 1MB, 1)) GB"
}

switch ($Action) {
  'apply' {
    foreach ($f in 'cooling', 'rgb-restore', 'lights', 'display') {
      if (-not (Test-Path "$PSScriptRoot\burrow-$f.ps1")) { Write-Error "Missing burrow-$f.ps1"; exit 1 }
    }
    # Only the first apply sees the old settings.
    if (-not (Test-Path $saved)) { @{ wsl = Get-Wsl; lights = Get-Lights } | ConvertTo-Json | Set-Content $saved -Encoding ASCII }
    if ((Get-Wsl) -ne 'missing') { Disable-ScheduledTask -TaskName $wslTask | Out-Null }
    & "$PSScriptRoot\burrow-cooling.ps1" install
    & "$PSScriptRoot\burrow-rgb-restore.ps1" install on
    & "$PSScriptRoot\burrow-display.ps1" landscape
    Show-Status
  }
  'undo' {
    if (-not (Test-Path $saved)) { 'Nothing to undo: apply never ran.'; exit 0 }
    $was = Get-Content $saved -Raw | ConvertFrom-Json
    if ($was.wsl -notin 'missing', 'Disabled') { Enable-ScheduledTask -TaskName $wslTask | Out-Null }
    & "$PSScriptRoot\burrow-cooling.ps1" uninstall
    if ($was.lights -eq 'none') { & "$PSScriptRoot\burrow-rgb-restore.ps1" uninstall } else { & "$PSScriptRoot\burrow-rgb-restore.ps1" install $was.lights }
    Remove-Item $saved
    Show-Status
  }
  default { Show-Status }
}
