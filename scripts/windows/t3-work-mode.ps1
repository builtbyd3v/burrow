Write-Host "Starting Cloud Coding (WSL2 + T3 Code)..." -ForegroundColor Cyan
Start-ScheduledTask -TaskName "T3Code-WSL-Autostart"
Start-Sleep -Seconds 4
wsl -l -v
& "$PSScriptRoot\burrow-display.ps1" portrait   # vertical screen becomes primary
Write-Host "Done! T3 Code will be reachable in ~15 seconds." -ForegroundColor Green
Start-Sleep -Seconds 2