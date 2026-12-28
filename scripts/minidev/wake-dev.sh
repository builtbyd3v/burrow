#!/usr/bin/env bash
# Wake Dev via MiniDev Windows physical NIC (avoids WSL2 mirrored-network broadcast drops).
set -euo pipefail

cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
MAC=$(cfg BURROW_DEV_MAC AA:BB:CC:DD:EE:02)
LAN_PREFIX=$(cfg BURROW_LAN_PREFIX '192.168.1.*')
BROADCAST=$(cfg BURROW_LAN_BROADCAST 192.168.1.255)

case "${1:-}" in
  --dry-run) DRY=1 ;;
  '') DRY=0 ;;
  -h|--help) echo "Usage: wake-dev.sh [--dry-run]"; exit 0 ;;
  *) echo "Usage: wake-dev.sh [--dry-run]" >&2; exit 1 ;;
esac

[[ $MAC =~ ^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$ ]] || { echo "wake-dev.sh: invalid BURROW_DEV_MAC: $MAC" >&2; exit 1; }
MAC_BYTES="0x${MAC//:/,0x}"

if (( DRY )); then
  echo "[dry-run] would send 102-byte magic packet for $MAC via MiniDev Windows NIC ($LAN_PREFIX) to $BROADCAST:9, 255.255.255.255:9, $BROADCAST:7"
  exit 0
fi

cd /mnt/c # a Windows program does not start from a Linux folder ("Invalid argument")
/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -NonInteractive -Command "
\$ErrorActionPreference = 'Stop'
\$mac = [byte[]]($MAC_BYTES)
\$packet = [byte[]](,0xFF * 6) + (\$mac * 16)
\$localIp = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { \$_.IPAddress -like '$LAN_PREFIX' } | Select-Object -First 1 -ExpandProperty IPAddress)
if (-not \$localIp) { \$localIp = '0.0.0.0' }
\$udp = New-Object System.Net.Sockets.UdpClient([System.Net.IPEndPoint]::new([System.Net.IPAddress]::Parse(\$localIp), 0))
try {
  \$udp.EnableBroadcast = \$true
  \$targets = @(
    @('$BROADCAST', 9),
    @('255.255.255.255', 9),
    @('$BROADCAST', 7)
  )
  foreach (\$t in \$targets) {
    [void]\$udp.Send(\$packet, \$packet.Length, \$t[0], \$t[1])
  }
  Write-Output ('sent {0}-byte magic packet for $MAC from {1} via Windows NIC to $BROADCAST:9, 255.255.255.255:9, $BROADCAST:7' -f \$packet.Length, \$localIp)
} finally {
  \$udp.Close()
}
" | tr -d '\r'
