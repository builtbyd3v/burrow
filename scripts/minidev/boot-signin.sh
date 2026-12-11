#!/usr/bin/env bash
# Lock or unlock a Windows screen on demand. Unlock types the shared Windows Hello PIN at the lock/logon screen.
#   status <dev|minidev>            : print locked, unlocked, or starting.
#   unlock <dev|minidev> [--dry-run]: sign in now. --dry-run only probes the SSH bridge and the lock state.
#   lock <dev|minidev> [--dry-run]  : lock the signed-in session now. --dry-run only probes.
# The PIN lives in $CLOUD/secrets/win-pin (mode 600). It travels only over ssh stdin, never argv, never logs.
# Uses Windows SSH :22 and scripts/windows/burrow-signin.ps1. Never touches wsl.exe.
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
PIN_FILE="$CLOUD/secrets/win-pin"
PS='powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File burrow-signin.ps1'
usage() { echo "Usage: boot-signin.sh status <dev|minidev> | unlock <dev|minidev> [--dry-run] | lock <dev|minidev> [--dry-run]"; }
need_pin() { [ -s "$PIN_FILE" ] || { echo "Windows PIN secret not configured ($PIN_FILE)." >&2; exit 1; }; }
host_ok() { [ "${1:-}" = dev ] || [ "${1:-}" = minidev ] || { usage >&2; exit 1; }; }
bridge() { [ "$1" = dev ] && echo dev-win || echo minidev-win; }
remote() { ssh -o BatchMode=yes -o ConnectTimeout=5 "$1" "$2" | tr -d '\r'; }
# Prints the screen state. Fails if SSH fails or the answer is empty.
status() { local s; s=$(remote "$(bridge "$1")" "$PS -Action status" 2>/dev/null) && [ -n "$s" ] && echo "$s"; }

case "${1:-}" in
  status) host_ok "${2:-}"; status "$2" ;;
  unlock)
    host_ok "${2:-}"; need_pin; b=$(bridge "$2")
    if [ "${3:-}" = --dry-run ]; then
      s=$(status "$2") || { echo "$b: SSH or burrow-signin.ps1 failed." >&2; exit 1; }
      echo "[dry-run] $b reachable, screen $s. Would pipe $PIN_FILE over stdin to: ssh $b \"$PS -Action unlock\""
      exit 0
    fi
    [ -z "${3:-}" ] || { usage >&2; exit 1; }
    exec 9> "/tmp/burrow-screen-$2.lock"; flock -n 9 || { echo "Another screen action is running for $2." >&2; exit 1; }
    ssh -o BatchMode=yes -o ConnectTimeout=5 "$b" "$PS -Action unlock" < "$PIN_FILE" 2>&1 | tr -d '\r' | grep -v '^#< CLIXML\|^<Objs' || true
    # Exit status comes from the screen itself, not from PowerShell's error stream.
    [ "$(status "$2")" = unlocked ] ;;
  lock)
    host_ok "${2:-}"; b=$(bridge "$2")
    if [ "${3:-}" = --dry-run ]; then
      s=$(status "$2") || { echo "$b: SSH or burrow-signin.ps1 failed." >&2; exit 1; }
      echo "[dry-run] $b reachable, screen $s. Would run: ssh $b \"$PS -Action lock\""
      exit 0
    fi
    [ -z "${3:-}" ] || { usage >&2; exit 1; }
    exec 9> "/tmp/burrow-screen-$2.lock"; flock -n 9 || { echo "Another screen action is running for $2." >&2; exit 1; }
    ssh -o BatchMode=yes -o ConnectTimeout=5 "$b" "$PS -Action lock" 2>&1 | tr -d '\r' | grep -v '^#< CLIXML\|^<Objs' || true
    [ "$(status "$2")" = locked ] ;;
  -h|--help) usage ;;
  *) usage >&2; exit 1 ;;
esac
