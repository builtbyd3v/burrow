#!/usr/bin/env bash
# Clean shutdown of Dev (Windows or T3OS) or MiniDev over SSH.
# The 5 s delay lets Control Center answer the request before MiniDev's WSL2 stops.
set -euo pipefail
usage() { echo "Usage: shutdown-pc.sh <minidev|dev> [--dry-run]"; }
PC='' DRY=0
for a in "$@"; do case $a in minidev|dev) [ -z "$PC" ] || { usage >&2; exit 1; }; PC=$a ;; --dry-run) DRY=1 ;; -h|--help) usage; exit 0 ;; *) usage >&2; exit 1 ;; esac; done
case $PC in minidev) BRIDGE=minidev-win NAME=MiniDev ;; dev) NAME=Dev ;; *) usage >&2; exit 1 ;; esac
CMD='shutdown /s /t 5'
if [ "$PC" = dev ]; then
  case $("$(dirname "$0")/dev-status.sh" | jq -r .state) in
    performance) BRIDGE=dev-win ;;
    # to-windows exists only on Dev: a wrong ssh alias never stops another machine.
    work) BRIDGE=dev-t3os CMD='command -v to-windows > /dev/null && sudo -n systemctl poweroff' ;;
    *) echo "Dev is off, unreachable or restarting." >&2; exit 2 ;;
  esac
fi
if [ $DRY = 1 ]; then
  [ $BRIDGE = dev-t3os ] || ssh -o BatchMode=yes -o ConnectTimeout=5 "$BRIDGE" "whoami /priv" | grep -qi SeShutdownPrivilege || { echo "$BRIDGE lacks SeShutdownPrivilege." >&2; exit 1; }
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
echo "Shutting down $NAME in 5 s."
