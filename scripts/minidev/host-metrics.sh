#!/usr/bin/env bash
# MiniDev host metrics as one JSON object. uptimeSec is the WSL2 VM uptime.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
TS=$(cfg BURROW_MINIDEV_HOST minidev.tailnet.ts.net)
read -r mt ma < <(awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{print t*1024, a*1024}' /proc/meminfo)
read -r ct cu ca cp < <(df -B1 --output=size,used,avail,pcent /mnt/c | awk 'NR==2{sub("%","",$4); print $1, $2, $3, $4}')
rp=$(df --output=pcent / | awk 'NR==2{sub("%","",$1); print $1}')
gpu=$(timeout 5 /usr/lib/wsl/lib/nvidia-smi --query-gpu=name,temperature.gpu,memory.used,memory.total --format=csv,noheader,nounits 2>/dev/null | head -1 || true)
IFS=, read -r gn gt gu gT <<<"${gpu//, /,}"
cf=false; systemctl is-active --quiet cloudflared-minidev && cf=true
# Tailscale Serve ports (Control Center :443, Webtop :3021) are not reachable from inside WSL2,
# so read the cert tailscaled serves on every port straight from its Windows cert store.
crt=/mnt/c/ProgramData/Tailscale/certs/$TS.crt
exp=$(openssl x509 -in "$crt" -noout -enddate 2>/dev/null | sed -n "s/^notAfter=//p" || true)
[ -n "$exp" ] && exp=$(date -u -d "$exp" +%FT%TZ)
# Windows lock state with zero SSH: LogonUI.exe runs only on the lock/logon screen. Empty = tasklist failed.
sc=
if tl=$(timeout 3 /mnt/c/Windows/System32/tasklist.exe /FO CSV /NH 2>/dev/null); then
  sc=$(printf '%s\n' "$tl" | tr -d '\r' | awk '{n++; $0=tolower($0)} /"logonui\.exe"/{l=1} /"explorer\.exe"/{e=1} END{ if (n==0) exit; print (l ? "locked" : e ? "unlocked" : "starting") }' || true)
fi
jq -cn --arg sc "$sc" --argjson mt "$mt" --argjson ma "$ma" --argjson ct "$ct" --argjson cu "$cu" --argjson ca "$ca" --argjson cp "$cp" \
  --argjson rp "$rp" --arg gn "${gn:-}" --arg gt "${gt:-}" --arg gu "${gu:-}" --arg gT "${gT:-}" \
  --argjson up "$(awk '{print int($1)}' /proc/uptime)" --argjson cf "$cf" --arg exp "$exp" '{
  host: "minidev",
  ram: {total: $mt, used: ($mt - $ma), available: $ma},
  diskC: {total: $ct, used: $cu, avail: $ca, pct: $cp},
  wslRootPct: $rp,
  gpu: (if $gn == "" then null else {name: $gn, temp: ($gt|tonumber), vram_used_mib: ($gu|tonumber), vram_total_mib: ($gT|tonumber)} end),
  uptimeSec: $up,
  screen: (if $sc == "" then null else $sc end),
  cloudflaredActive: $cf,
  tailscaleCertExpiry: (if $exp == "" then null else $exp end),
  collectedAt: (now | todate)}'
