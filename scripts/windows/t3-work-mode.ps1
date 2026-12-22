Write-Host "Starting Cloud Coding (WSL2 + T3 Code)..." -ForegroundColor Cyan
Start-ScheduledTask -TaskName "T3Code-WSL-Autostart"
Start-Sleep -Seconds 4
wsl -l -v
# OpenBot runs on Dev only in Work Mode (a second server for when MiniDev is busy). The task shows it on the desktop, also when started over SSH.
if (-not (Get-ScheduledTask -TaskName "Burrow-OpenBot" -ErrorAction SilentlyContinue)) {
    Register-ScheduledTask -TaskName "Burrow-OpenBot" -Action (New-ScheduledTaskAction -Execute "$env:LOCALAPPDATA\Programs\OpenBot\OpenBot.exe") -Principal (New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive) | Out-Null
}
Start-ScheduledTask -TaskName "Burrow-OpenBot"
& "$PSScriptRoot\burrow-display.ps1" portrait   # vertical screen becomes primary
& "$PSScriptRoot\burrow-lights.ps1" off         # all hardware RGB + Kraken LCD off for overnight work
Write-Host "Done! T3 Code will be reachable in ~15 seconds." -ForegroundColor Green
Start-Sleep -Seconds 2