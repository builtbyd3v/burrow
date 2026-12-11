#!/usr/bin/env bash
# Dev host metrics over Windows SSH (:22, safe in Performance Mode; never starts WSL2).
set -euo pipefail

PS=$(cat <<'EOF'
$ErrorActionPreference = 'Stop'
$os = Get-CimInstance Win32_OperatingSystem
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
$mt = [int64]$os.TotalVisibleMemorySize * 1024
$ma = [int64]$os.FreePhysicalMemory * 1024
$ct = [int64]$disk.Size
$ca = [int64]$disk.FreeSpace
$cu = $ct - $ca
$cp = if ($ct -gt 0) { [int][Math]::Round(($cu * 100.0) / $ct) } else { 0 }
$up = [int]((Get-Date) - $os.LastBootUpTime).TotalSeconds
$gpu = ''
try {
  $gpu = (& nvidia-smi --query-gpu=name,temperature.gpu,memory.used,memory.total --format=csv,noheader,nounits 2>$null | Select-Object -First 1)
} catch {}
$sc = ''
try {
  $sc = if (Get-Process LogonUI -ErrorAction SilentlyContinue) { 'locked' } elseif ((Get-CimInstance Win32_ComputerSystem).UserName) { 'unlocked' } else { 'starting' }
} catch {}
Write-Output "$mt $ma $ct $cu $ca $cp $up"
Write-Output $gpu
Write-Output $sc
EOF
)
ENC=$(printf '%s' "$PS" | iconv -t UTF-16LE | base64 -w0)

out=$(timeout 6 ssh -o BatchMode=yes -o ConnectTimeout=2 dev-win "powershell -NoProfile -NonInteractive -EncodedCommand $ENC" 2>/dev/null | tr -d '\r')
read -r mt ma ct cu ca cp up <<<"$(printf '%s\n' "$out" | sed -n '1p')"
gpu=$(printf '%s\n' "$out" | sed -n '2p')
sc=$(printf '%s\n' "$out" | sed -n '3p')
[ -n "${mt:-}" ] && [ -n "${ct:-}" ] || exit 1
IFS=, read -r gn gt gu gT <<<"${gpu//, /,}"

jq -cn --arg sc "$sc" --argjson mt "$mt" --argjson ma "$ma" --argjson ct "$ct" --argjson cu "$cu" --argjson ca "$ca" --argjson cp "$cp" \
  --arg gn "${gn:-}" --arg gt "${gt:-}" --arg gu "${gu:-}" --arg gT "${gT:-}" --argjson up "${up:-0}" '{
  host: "dev",
  ram: {total: $mt, used: ($mt - $ma), available: $ma},
  diskC: {total: $ct, used: $cu, avail: $ca, pct: $cp},
  gpu: (if $gn == "" then null else {name: $gn, temp: ($gt|tonumber), vram_used_mib: ($gu|tonumber), vram_total_mib: ($gT|tonumber)} end),
  uptimeSec: $up,
  screen: (if $sc == "" then null else $sc end),
  cloudflaredActive: false,
  tailscaleCertExpiry: null,
  collectedAt: (now | todate)}'
