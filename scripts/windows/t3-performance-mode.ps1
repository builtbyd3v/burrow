Write-Host "Stopping Cloud Coding (WSL2 + T3 Code), OpenBot and Apollo for Performance Mode..." -ForegroundColor Yellow
Stop-ScheduledTask -TaskName "T3Code-WSL-Autostart" -ErrorAction SilentlyContinue
Stop-Process -Name OpenBot -Force -ErrorAction SilentlyContinue   # OpenBot runs only in Work Mode
Stop-Service -Name ApolloService -Force -ErrorAction SilentlyContinue
wsl --shutdown
& "$PSScriptRoot\burrow-display.ps1" landscape   # 1440p screen becomes primary
& "$PSScriptRoot\burrow-lights.ps1" on           # restore OpenRGB profile + Kraken LCD brightness
Start-Sleep -Seconds 2
Write-Host "Done! WSL2, Apollo and OpenBot are stopped (0% CPU/RAM/GPU overhead)." -ForegroundColor Green
Start-Sleep -Seconds 2
