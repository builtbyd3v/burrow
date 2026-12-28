#!/usr/bin/env bash
# Private mode on Dev or MiniDev: monitors blank and physical keyboard/mouse off while you are away.
# Runs burrow-private.ps1 over the elevated Windows SSH bridge and caches the state in $CLOUD/state/private-<host>,
# so the 15 s dashboard poll reads a file instead of opening SSH.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
DEV_HOST=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
STATE="${BURROW_CLOUD_DIR:-$HOME/cloud}/state"
usage() { echo "Usage: private-mode.sh <dev|minidev> <on|off|status>"; }
case "${1:-}" in dev) BRIDGE=dev-win ;; minidev) BRIDGE=minidev-win ;; -h|--help) usage; exit 0 ;; *) usage >&2; exit 1 ;; esac
case "${2:-}" in on|off|status) ;; *) usage >&2; exit 1 ;; esac
if [ "$1" = dev ] && ! nc -z -w 2 "$DEV_HOST" 22 >/dev/null 2>&1; then
  echo "Dev Windows SSH :22 unreachable: Dev is off or in T3OS (Work). Switch it to Performance first." >&2; exit 2
fi
out=$(ssh -o BatchMode=yes -o ConnectTimeout=5 "$BRIDGE" \
  "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File burrow-private.ps1 $2" 2>&1 | tr -d '\r' | grep -v '^#< CLIXML\|^<Objs') || { echo "$out" >&2; exit 1; }
echo "$out"
mkdir -p "$STATE"
if [ "$2" = status ]; then state=$(echo "$out" | tail -1); else state=$2; fi
[ "$state" = on ] || [ "$state" = off ] && echo "$state" > "$STATE/private-$1"
