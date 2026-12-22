#!/usr/bin/env bash
# Switch Dev to Performance or Work Mode by running its own C:\Users\<user>\t3-<mode>-mode.ps1 over Windows SSH (:22).
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
DEV_HOST=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
DEV_WIN_USER=$(cfg BURROW_DEV_WIN_USER Dev)
usage() { echo "Usage: dev-mode.sh <performance|work> [--dry-run]"; }
MODE='' DRY=0
for a in "$@"; do case $a in performance|work) MODE=$a ;; --dry-run) DRY=1 ;; -h|--help) usage; exit 0 ;; *) usage >&2; exit 1 ;; esac; done
[ -n "$MODE" ] || { usage >&2; exit 1; }
if ! nc -z -w 2 "$DEV_HOST" 22 >/dev/null 2>&1; then
  echo "Dev Windows SSH :22 unreachable (Dev off?). Run wake-dev.sh first." >&2; exit 2
fi
PS1="C:\\Users\\${DEV_WIN_USER}\\t3-$MODE-mode.ps1"
CMD="powershell -NoProfile -ExecutionPolicy Bypass -File $PS1"
if [ $DRY = 1 ]; then
  ssh -o BatchMode=yes dev-win "if exist $PS1 (echo bridge OK, found $PS1) else (echo MISSING $PS1)"
  echo "[dry-run] would run: ssh dev-win $CMD"; exit 0
fi
ssh -o BatchMode=yes dev-win "$CMD"
STATE="${BURROW_CLOUD_DIR:-$HOME/cloud}/state"
mkdir -p "$STATE"
[ "$MODE" = performance ] && echo on > "$STATE/lights-dev" || echo off > "$STATE/lights-dev"
