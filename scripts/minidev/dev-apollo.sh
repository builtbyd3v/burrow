#!/usr/bin/env bash
# Start, stop or probe Apollo (the Moonlight host) on demand. Dev keeps ApolloService on Manual, so it idles at zero.
# status uses TCP probes only (cheap enough for the 15 s dashboard poll); start/stop use Windows SSH :22. Never touches wsl.exe.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
H=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
usage() { echo "Usage: dev-apollo.sh <start|stop|status> | dev-apollo.sh status minidev | dev-apollo.sh end <dev|minidev>"; }
up() { nc -z -w "${3:-2}" "$1" "$2" >/dev/null 2>&1; }
svc() { ssh -o BatchMode=yes -o ConnectTimeout=5 dev-win "powershell -NoProfile -NonInteractive -Command $1-Service -Name ApolloService -ErrorAction Stop ${2:-}" | tr -d '\r'; }
need_dev() { up "$H" 22 || { echo "Dev Windows SSH :22 unreachable (Dev off?). Wake Dev first." >&2; exit 2; }; }
# Waits until a real 15 s deadline (each probe can itself take 1 s) for :47989 to reach the wanted state (0 = open, 1 = closed).
wait_port() { local end=$((SECONDS + 15)); while (( SECONDS < end )); do if up "$H" 47989 1; then s=0; else s=1; fi; [ "$s" = "$1" ] && return 0; sleep 1; done; return 1; }

case "${1:-} ${2:-}" in
  "status minidev") if up 127.0.0.1 47989 1; then echo running; else echo stopped; fi ;;
  "status "|"status dev")
    if ! up "$H" 22; then echo offline; elif up "$H" 47989; then echo running; else echo stopped; fi ;;
  "start ")
    need_dev; svc Start
    wait_port 0 || { echo "ApolloService started but :47989 is not open after 15s." >&2; exit 1; }
    echo "Apollo on Dev is running (:47989 open)." ;;
  "stop ")
    need_dev; svc Stop -Force
    wait_port 1 || { echo "ApolloService stop sent but :47989 is still open after 15s." >&2; exit 1; }
    echo "Apollo on Dev is stopped (:47989 closed)." ;;
  # End the stream session for good: a restart drops the session and its virtual display; Apollo is back in ~7 s.
  "end dev"|"end minidev")
    if [ "$2" = dev ]; then need_dev; bridge=dev-win; else bridge=minidev-win H=127.0.0.1; fi
    up "$H" 47989 || { echo "Apollo on $2 is not running: no stream to end."; exit 0; }
    ssh -o BatchMode=yes -o ConnectTimeout=5 "$bridge" "powershell -NoProfile -NonInteractive -Command Restart-Service -Name ApolloService -Force -ErrorAction Stop" | tr -d '\r'
    wait_port 0 || { echo "Apollo restarted but :47989 is not open after 15s." >&2; exit 1; }
    echo "Stream on $2 ended (Apollo restarted, ready for a new stream)." ;;
  "-h "|"--help ") usage ;;
  *) usage >&2; exit 1 ;;
esac
