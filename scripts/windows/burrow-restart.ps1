# Restart Dev from Windows into T3OS (Work) or back into Windows, with the firmware's one-time boot choice.
#   burrow-restart.ps1 t3os|windows [-Check]    -Check sets the choice, reads it back, removes it and restarts nothing.
# T3OS is normally first in the firmware order. The one-time choice also works after Windows Update changed that order,
# and it is the only way to come back to Windows. Changes nothing unless the firmware entry is found and reads back.
# t3os closes every program (/f), because the switch said so. windows does not: an open app may still stop it.
# Run elevated (the dev-win SSH session is). Copy with: scp burrow-restart.ps1 dev-win:burrow-restart.ps1
param([Parameter(Mandatory)][ValidateSet('t3os', 'windows')][string]$Target, [switch]$Check)
$ErrorActionPreference = 'Stop'

function Get-T3osEntry {
  $id = $null
  foreach ($line in (bcdedit /enum firmware)) {
    if ($line -match '^\S+\s+(\{[0-9a-f-]{36}\})\s*$') { $id = $Matches[1] }
    elseif ($line -match '^\S+\s+\{') { $id = $null }
    elseif ($id -and $line -match '\\EFI\\ubuntu\\') { return $id }
  }
}

$entry = if ($Target -eq 'windows') { '{bootmgr}' } else { Get-T3osEntry }
if (-not $entry) { Write-Output 'No T3OS entry in the firmware, nothing done.'; exit 1 }
bcdedit /set '{fwbootmgr}' bootsequence $entry | Out-Null
$set = (bcdedit /enum '{fwbootmgr}') -match "^bootsequence\s+$([regex]::Escape($entry))\s*$"
if (-not $set) { Write-Output 'The firmware did not take the one-time choice, nothing restarted.'; exit 1 }
if ($Check) {
  bcdedit /deletevalue '{fwbootmgr}' bootsequence | Out-Null
  Write-Output "check only: the one-time choice $entry works and is removed again, nothing restarts"
  exit 0
}
if ($Target -eq 'windows') { Write-Output 'Restarting into Windows.'; shutdown /r /t 0 }
else { Write-Output 'Restarting into T3OS.'; shutdown /r /f /t 0 }
exit $LASTEXITCODE
