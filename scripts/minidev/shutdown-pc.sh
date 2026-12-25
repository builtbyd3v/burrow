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
  ssh -o BatchMode=yes -o ConnectTimeout=5 "$BRIDGE" "whoami /priv" | grep -qi SeShutdownPrivilege || { echo "$BRIDGE lacks SeShutdownPrivilege." >&2; exit 1; }
  echo "[dry-run] would run on $BRIDGE: $CMD"; exit 0
fi
docker_was_up=0
if [ "$PC" = minidev ]; then
  # Stop Docker before powering off so Postgres and MinIO flush cleanly; Control Center stays up on systemd.
  systemctl is-active --quiet docker.service && docker_was_up=1
  sudo -n systemctl stop docker.socket docker.service 2>/dev/null || true
fi
if ! ssh -o BatchMode=yes -o ConnectTimeout=5 "$BRIDGE" "$CMD"; then
  # No power-off is coming, so MiniDev must not stay up with Docker stopped.
  [ $docker_was_up = 0 ] || sudo -n systemctl start docker.socket docker.service
  exit 1
fi
# Dev's boot task turns its lights off, so the cached state follows.
if [ "$PC" = dev ]; then
  STATE="${BURROW_CLOUD_DIR:-$HOME/cloud}/state"
  mkdir -p "$STATE"
  echo off > "$STATE/lights-dev"
fi
echo "Shutting down $NAME in 5 s."
