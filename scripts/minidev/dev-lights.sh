#!/usr/bin/env bash
# Hardware lighting on Dev: all OpenRGB controllers + NZXT Kraken Elite LCD backlight.
# Runs C:\Users\<user>\burrow-lights.ps1 over Windows SSH (:22) and caches the state in $CLOUD/state/lights-dev,
# so the 15 s dashboard poll reads a file instead of opening SSH.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
DEV_HOST=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
DEV_WIN_USER=$(cfg BURROW_DEV_WIN_USER Dev)
STATE="${BURROW_CLOUD_DIR:-$HOME/cloud}/state"
usage() { echo "Usage: dev-lights.sh <on|off|status>"; }
case "${1:-}" in on|off|status) ;; -h|--help) usage; exit 0 ;; *) usage >&2; exit 1 ;; esac
if [ "$1" = status ]; then
  [ -f "$STATE/lights-dev" ] && cat "$STATE/lights-dev" || echo "off"
  exit 0
fi
if ! nc -z -w 2 "$DEV_HOST" 22 >/dev/null 2>&1; then
  echo "Dev Windows SSH :22 unreachable: Dev is off or in T3OS (Work). Switch it to Performance first." >&2; exit 2
fi
PS1="C:\\Users\\${DEV_WIN_USER}\\burrow-lights.ps1"
out=$(ssh -o BatchMode=yes -o ConnectTimeout=5 dev-win \
  "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $PS1 $1" 2>&1 | tr -d '\r' | grep -v '^#< CLIXML\|^<Objs') || { echo "$out" >&2; exit 1; }
# An older burrow-lights.ps1 on Dev exits 0 after a failure, so its error lines count too.
! grep -q '^OpenRGB error\|^OpenRGB missing\|^Kraken LCD error' <<<"$out" || { echo "$out" >&2; exit 1; }
echo "$out"
mkdir -p "$STATE"
echo "$1" > "$STATE/lights-dev"
