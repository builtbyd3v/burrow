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
  $gpu = (& nvidia-smi --query-gpu=name,temperature.gpu,memory.used,memory.total,utilization.gpu,power.draw --format=csv,noheader,nounits 2>$null | Select-Object -First 1)
} catch {}
$sc = ''
try {
  $sc = if (Get-Process LogonUI -ErrorAction SilentlyContinue) { 'locked' } elseif ((Get-CimInstance Win32_ComputerSystem).UserName) { 'unlocked' } else { 'starting' }
} catch {}
$net = ''
try {
  $stats = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and -not $_.Virtual } | Get-NetAdapterStatistics)
  if (-not $stats) { $stats = @(Get-NetAdapterStatistics) }
  if ($stats) {
    $rx = ($stats | Measure-Object -Property ReceivedBytes -Sum).Sum
    $tx = ($stats | Measure-Object -Property SentBytes -Sum).Sum
    if ($null -ne $rx -and $null -ne $tx) { $net = "$([int64]$rx) $([int64]$tx)" }
  }
} catch {}
Write-Output "$mt $ma $ct $cu $ca $cp $up"
Write-Output "$gpu"
Write-Output "$sc"
Write-Output "$net"
EOF
)
ENC=$(printf '%s' "$PS" | iconv -t UTF-16LE | base64 -w0)

out=$(timeout 6 ssh -o BatchMode=yes -o ConnectTimeout=2 dev-win "powershell -NoProfile -NonInteractive -EncodedCommand $ENC" 2>/dev/null | tr -d '\r')
read -r mt ma ct cu ca cp up <<<"$(printf '%s\n' "$out" | sed -n '1p')"
gpu=$(printf '%s\n' "$out" | sed -n '2p')
sc=$(printf '%s\n' "$out" | sed -n '3p')
net_line=$(printf '%s\n' "$out" | sed -n '4p')
[ -n "${mt:-}" ] && [ -n "${ct:-}" ] || exit 1
IFS=, read -r gn gt gu gT gutil gpow <<<"${gpu//, /,}"
net_rx=; net_tx=
if [ -n "${net_line:-}" ]; then
  read -r net_rx net_tx <<<"$net_line" || true
fi

jq -cn --arg sc "$sc" --argjson mt "$mt" --argjson ma "$ma" --argjson ct "$ct" --argjson cu "$cu" --argjson ca "$ca" --argjson cp "$cp" \
  --arg gn "${gn:-}" --arg gt "${gt:-}" --arg gu "${gu:-}" --arg gT "${gT:-}" \
  --arg gutil "${gutil:-}" --arg gpow "${gpow:-}" --arg nrx "${net_rx:-}" --arg ntx "${net_tx:-}" \
  --argjson up "${up:-0}" '
  def num: (gsub("^\\s+|\\s+$"; "") | if test("^-?[0-9]+(\\.[0-9]+)?$") then tonumber else null end);
  {
  host: "dev",
  ram: {total: $mt, used: ($mt - $ma), available: $ma},
  diskC: {total: $ct, used: $cu, avail: $ca, pct: $cp},
  gpu: (if $gn == "" then null else {name: $gn, temp: ($gt|tonumber), vram_used_mib: ($gu|tonumber), vram_total_mib: ($gT|tonumber), util_pct: ($gutil|num), power_w: ($gpow|num)} end),
  net: (if ($nrx|num) == null or ($ntx|num) == null then null else {rxBytes: ($nrx|num), txBytes: ($ntx|num)} end),
  uptimeSec: $up,
  screen: (if $sc == "" then null else $sc end),
  cloudflaredActive: false,
  tailscaleCertExpiry: null,
  collectedAt: (now | todate)}'
