# Wait for ApolloService to bind its ports before starting WSL2 (mirrored networking).
# Prevents Windows HNS from assigning WSL2 an ephemeral port block that overlaps 47984-48010.
$svc = Get-Service -Name ApolloService -ErrorAction SilentlyContinue
if ($svc -and $svc.StartType -eq 'Automatic') {
  $deadline = (Get-Date).AddSeconds(45)
  while ((Get-Date) -lt $deadline) {
    $ports = @(
      Get-NetTCPConnection -LocalPort 47989, 48010 -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty LocalPort -Unique
    )
    if ($ports.Count -ge 2) {
      break
    }
    Start-Sleep -Seconds 1
  }
}

& C:\Windows\System32\wsl.exe -d Ubuntu-24.04 --exec /usr/bin/sleep infinity
