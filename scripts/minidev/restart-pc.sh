#!/usr/bin/env bash
# Normal Windows restart of Dev or MiniDev over the Windows SSH bridge. Never forced: shutdown.exe implies /f for any
# /t above 0, so this uses /t 0 and Windows may let an open app block or cancel the restart.
# MiniDev: stop Docker first so Postgres and MinIO flush. A failed stop aborts the restart. A recovery start is
# scheduled before the stop: it dies with WSL when the restart goes through, and fires after $BURROW_RESTART_RECOVER_S
# if MiniDev is still up (restart blocked or cancelled, or this script killed mid-way). If SSH fails, Docker starts now.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
DEV_HOST=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
RECOVER_S=${BURROW_RESTART_RECOVER_S:-300}
usage() { echo "Usage: restart-pc.sh <minidev|dev> [--dry-run]"; }
PC='' DRY=0
for a in "$@"; do case $a in minidev|dev) [ -z "$PC" ] || { usage >&2; exit 1; }; PC=$a ;; --dry-run) DRY=1 ;; -h|--help) usage; exit 0 ;; *) usage >&2; exit 1 ;; esac; done
case $PC in minidev) BRIDGE=minidev-win NAME=MiniDev ;; dev) BRIDGE=dev-win NAME=Dev ;; *) usage >&2; exit 1 ;; esac
[[ "$RECOVER_S" =~ ^[0-9]+$ ]] || { echo "BURROW_RESTART_RECOVER_S must be whole seconds." >&2; exit 1; }
if [ "$PC" = dev ] && ! nc -z -w 2 "$DEV_HOST" 22 >/dev/null 2>&1; then
  echo "Dev Windows SSH :22 unreachable (Dev off?)." >&2; exit 2
fi
CMD='shutdown /r /t 0'
if [ $DRY = 1 ]; then
  ssh -o BatchMode=yes -o ConnectTimeout=5 "$BRIDGE" "whoami /priv" | grep -qi SeShutdownPrivilege || { echo "$BRIDGE lacks SeShutdownPrivilege." >&2; exit 1; }
  echo "[dry-run] would run on $BRIDGE: $CMD"; exit 0
fi
start_docker() { sudo -n systemctl start docker.socket docker.service; }
docker_was_up=0
if [ "$PC" = minidev ] && systemctl is-active --quiet docker.service; then
  docker_was_up=1
  setsid nohup bash -c "sleep $RECOVER_S; sudo -n systemctl start docker.socket docker.service" > /dev/null 2>&1 < /dev/null &
  if ! sudo -n systemctl stop docker.socket docker.service; then
    echo "Could not stop Docker cleanly; restart aborted." >&2
    start_docker || true
    exit 1
  fi
fi
if ! timeout 30 ssh -o BatchMode=yes -o ConnectTimeout=5 "$BRIDGE" "$CMD"; then
  [ $docker_was_up = 0 ] || start_docker
  exit 1
fi
# Dev's boot task turns its lights off, so the cached state follows.
if [ "$PC" = dev ]; then
  STATE="${BURROW_CLOUD_DIR:-$HOME/cloud}/state"
  mkdir -p "$STATE"
  echo off > "$STATE/lights-dev"
fi
echo "Restarting $NAME."
