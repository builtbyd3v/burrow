#!/usr/bin/env bash
# Dev host metrics over SSH: dev-metrics.sh [performance|work]. performance (default) = Windows, work = T3OS.
# "running" names agents, builds, file copies and games, for the question before a mode switch.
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
$games = @()
try {
  $folder = '\\(?:steamapps\\common|Riot Games|Epic Games|XboxGames)\\(?!Riot Client|Launcher|DirectXRedist|Steamworks Shared|wallpaper_engine)([^\\]+)\\'
  $games = @(Get-Process | Where-Object { $_.Path -match $folder } | ForEach-Object { if ($_.Path -match $folder) { $Matches[1] } } | Sort-Object -Unique)
} catch {}
Write-Output "$net"
Write-Output ($games -join ';')
EOF
)
ENC=$(printf '%s' "$PS" | iconv -t UTF-16LE | base64 -w0)

SH=$(cat <<'EOF'
awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{printf "%.0f %.0f ", t*1024, a*1024}' /proc/meminfo
# The system plus /home, where the work lives. One line per disk, so a /home without its own disk counts once.
df -B1 --output=source,size,used,avail / /home | awk 'NR>1 && !seen[$1]++ {t+=$2; u+=$3; a+=$4} END{printf "%.0f %.0f %.0f %.0f ", t, u, a, u*100/(u+a)}'
awk '{print int($1)}' /proc/uptime
echo "$(timeout 3 nvidia-smi --query-gpu=name,temperature.gpu,memory.used,memory.total,utilization.gpu,power.draw --format=csv,noheader,nounits 2>/dev/null | head -1)"
echo
echo "$(awk 'NR>2{gsub(/:/," "); if($1 ~ /^(eth|en|wl)/){rx+=$2; tx+=$10; n=1}} END{if(n) printf "%.0f %.0f", rx, tx}' /proc/net/dev)"
ps -eo pid=,ppid=,comm= | awk '
  { name[$1]=$3; up[$1]=$2 }
  END {
    n=split("claude codex opencode agy gemini", agent, " "); split("Claude Codex OpenCode Antigravity Gemini", label, " ")
    for(p in name){
      c=name[p]
      if(c != name[up[p]]) count[c]++
      if(c ~ /^(cargo|rustc|make|ninja|docker-buildx)$/) build=1
      if(c ~ /^(rsync|cp|scp|rclone|restic)$/) copy=1
    }
    for(i=1;i<=n;i++) if(count[agent[i]]) out=out ";" label[i] " (" count[agent[i]] ")"
    if(build) out=out ";a build"
    if(copy) out=out ";a file copy"
    print substr(out,2)
  }'
echo "$(fan-mode status --json 2>/dev/null || true)"
EOF
)
case ${1:-performance} in
  performance) CMD=(dev-win "powershell -NoProfile -NonInteractive -EncodedCommand $ENC") ;;
  work) CMD=(dev-t3os "$SH") ;;
  *) echo "Usage: dev-metrics.sh [performance|work]" >&2; exit 1 ;;
esac
out=$(timeout 6 ssh -o BatchMode=yes -o ConnectTimeout=2 "${CMD[@]}" 2>/dev/null | tr -d '\r')
read -r mt ma ct cu ca cp up <<<"$(printf '%s\n' "$out" | sed -n '1p')"
gpu=$(printf '%s\n' "$out" | sed -n '2p')
sc=$(printf '%s\n' "$out" | sed -n '3p')
net_line=$(printf '%s\n' "$out" | sed -n '4p')
running=$(printf '%s\n' "$out" | sed -n '5p')
fan=$(printf '%s\n' "$out" | sed -n '6p')
[ -n "${mt:-}" ] && [ -n "${ct:-}" ] || exit 1
IFS=, read -r gn gt gu gT gutil gpow <<<"${gpu//, /,}"
net_rx=; net_tx=
if [ -n "${net_line:-}" ]; then
  read -r net_rx net_tx <<<"$net_line" || true
fi

jq -cn --arg sc "$sc" --argjson mt "$mt" --argjson ma "$ma" --argjson ct "$ct" --argjson cu "$cu" --argjson ca "$ca" --argjson cp "$cp" \
  --arg gn "${gn:-}" --arg gt "${gt:-}" --arg gu "${gu:-}" --arg gT "${gT:-}" \
  --arg gutil "${gutil:-}" --arg gpow "${gpow:-}" --arg nrx "${net_rx:-}" --arg ntx "${net_tx:-}" \
  --argjson up "${up:-0}" --arg running "$running" --arg fan "$fan" '
  def num: (gsub("^\\s+|\\s+$"; "") | if test("^-?[0-9]+(\\.[0-9]+)?$") then tonumber else null end);
  {
  host: "dev",
  ram: {total: $mt, used: ($mt - $ma), available: $ma},
  diskC: {total: $ct, used: $cu, avail: $ca, pct: $cp},
  gpu: (if $gn == "" then null else {name: $gn, temp: ($gt|tonumber), vram_used_mib: ($gu|tonumber), vram_total_mib: ($gT|tonumber), util_pct: ($gutil|num), power_w: ($gpow|num)} end),
  net: (if ($nrx|num) == null or ($ntx|num) == null then null else {rxBytes: ($nrx|num), txBytes: ($ntx|num)} end),
  uptimeSec: $up,
  running: ($running | split(";") | map(select(. != ""))),
  fan: ($fan | if . == "" then null else (fromjson? // null) end),
  screen: (if $sc == "" then null else $sc end),
  cloudflaredActive: false,
  tailscaleCertExpiry: null,
  collectedAt: (now | todate)}'
