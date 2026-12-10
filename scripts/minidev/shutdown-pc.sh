#!/usr/bin/env bash
# Clean Windows shutdown of Dev or MiniDev over the Windows SSH bridge.
# The 5 s delay lets Control Center answer the request before MiniDev's WSL2 stops.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
DEV_HOST=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
usage() { echo "Usage: shutdown-pc.sh <minidev|dev> [--dry-run]"; }
PC='' DRY=0
for a in "$@"; do case $a in minidev|dev) [ -z "$PC" ] || { usage >&2; exit 1; }; PC=$a ;; --dry-run) DRY=1 ;; -h|--help) usage; exit 0 ;; *) usage >&2; exit 1 ;; esac; done
case $PC in minidev) BRIDGE=minidev-win NAME=MiniDev ;; dev) BRIDGE=dev-win NAME=Dev ;; *) usage >&2; exit 1 ;; esac
if [ "$PC" = dev ] && ! nc -z -w 2 "$DEV_HOST" 22 >/dev/null 2>&1; then
  echo "Dev Windows SSH :22 unreachable (Dev already off?)." >&2; exit 2
fi
CMD='shutdown /s /t 5'
if [ $DRY = 1 ]; then
  ssh -o BatchMode=yes -o ConnectTimeout=5 "$BRIDGE" "whoami /priv" | grep -qi SeShutdownPrivilege
  echo "[dry-run] would run on $BRIDGE: $CMD"; exit 0
fi
if [ "$PC" = minidev ]; then
  # Stop Docker before powering off so Postgres, Redis and MinIO flush cleanly; Control Center stays up on systemd.
  sudo -n systemctl stop docker.socket docker.service 2>/dev/null || true
elif nc -z -w 2 "$DEV_HOST" 2222 >/dev/null 2>&1; then
  # Dev is in Work Mode (:2222 open): stop WSL2 cleanly before powering off; never touch wsl.exe in Performance Mode.
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$BRIDGE" "wsl --shutdown" || true
fi
ssh -o BatchMode=yes -o ConnectTimeout=5 "$BRIDGE" "$CMD"
echo "Shutting down $NAME in 5 s."
