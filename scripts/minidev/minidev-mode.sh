#!/usr/bin/env bash
# Switch MiniDev between Work Mode (Docker, Coolify, cloudflared, t3code, Apollo)
# and Performance Mode (stops those services and flushes Linux page cache; keeps Control Center, burrow-mcp, and SSH live).
set -euo pipefail

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=${XDG_RUNTIME_DIR}/bus}"

usage() { echo "Usage: minidev-mode.sh <work|performance|status> [--dry-run]"; }

MODE='' DRY=0
for a in "$@"; do
  case "$a" in
    work|performance|status) [ -z "$MODE" ] || { usage >&2; exit 1; }; MODE="$a" ;;
    --dry-run) DRY=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 1 ;;
  esac
done
[ -n "$MODE" ] || { usage >&2; exit 1; }

is_sys() { systemctl is-active --quiet "$1" 2>/dev/null && echo true || echo false; }
is_usr() { systemctl --user is-active --quiet "$1" 2>/dev/null && echo true || echo false; }
apollo_up() { nc -z -w 1 127.0.0.1 47989 >/dev/null 2>&1 && echo true || echo false; }

if [ "$MODE" = status ]; then
  d=$(is_sys docker.service)
  cf=$(is_sys cloudflared-minidev.service)
  t3=$(is_usr t3code.service)
  ap=$(apollo_up)
  if [ "$d" = true ]; then state=work; else state=performance; fi
  printf '{"state":"%s","docker":%s,"cloudflared":%s,"t3code":%s,"apollo":%s,"checkedAt":"%s"}\n' \
    "$state" "$d" "$cf" "$t3" "$ap" "$(date -u +%FT%TZ)"
  exit 0
fi

wait_apollo() {
  local want=$1 end=$((SECONDS + 10))
  while (( SECONDS < end )); do
    [ "$(apollo_up)" = "$want" ] && return 0
    sleep 1
  done
  return 1
}

apollo_ctl() {
  local verb=$1 flag=${2:-} want=$3
  if ! ssh -o BatchMode=yes -o ConnectTimeout=3 minidev-win \
    "powershell -NoProfile -NonInteractive -Command ${verb}-Service -Name ApolloService -ErrorAction Stop ${flag}" >/dev/null 2>&1; then
    echo "Warning: ApolloService not changed (configure minidev-win elevated SSH :22 to control Apollo)." >&2
    return 0
  fi
  local label
  label=$([ "$want" = true ] && echo "started (:47989 open)" || echo "stopped (:47989 closed)")
  if wait_apollo "$want"; then
    echo "ApolloService: $label."
  else
    echo "Warning: ApolloService ${verb,,} sent, but :47989 did not reach expected state within 10s." >&2
  fi
}

if [ "$DRY" = 1 ]; then
  bridge=missing
  if ssh -o BatchMode=yes -o ConnectTimeout=2 minidev-win "echo ok" >/dev/null 2>&1; then bridge=ok; fi
  if [ "$MODE" = performance ]; then
    echo "[dry-run] would stop: docker.socket, docker.service, cloudflared-minidev.service, ApolloService (minidev-win bridge: $bridge), t3code.service"
    echo "[dry-run] would flush Linux page cache (/proc/sys/vm/drop_caches)"
    echo "[dry-run] stays running: home-control-center.service, burrow-mcp.service, ssh.socket"
  else
    echo "[dry-run] would start: docker.socket, docker.service, cloudflared-minidev.service, t3code.service, ApolloService (minidev-win bridge: $bridge)"
  fi
  exit 0
fi

MARKER=/tmp/burrow-performance-mode

if [ "$MODE" = performance ]; then
  echo "Switching MiniDev to Performance Mode..."
  touch "$MARKER"
  sudo -n systemctl stop docker.socket docker.service
  sudo -n systemctl stop cloudflared-minidev.service
  apollo_ctl Stop -Force false
  sync
  echo 3 | sudo -n tee /proc/sys/vm/drop_caches >/dev/null
  # Stop t3code last so running this script from a T3 session still finishes stopping Docker/Apollo and flushing cache.
  systemctl --user stop t3code.service || true
  echo "MiniDev is in Performance Mode (Control Center, burrow-mcp, and SSH remain active)."
else
  echo "Switching MiniDev to Work Mode..."
  rm -f "$MARKER"
  sudo -n systemctl start docker.socket docker.service
  sudo -n systemctl start cloudflared-minidev.service
  systemctl --user start t3code.service || true
  apollo_ctl Start "" true
  echo "MiniDev is in Work Mode."
fi
