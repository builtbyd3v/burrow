#!/usr/bin/env bash
# Start, stop or probe Apollo (the Moonlight host) on demand. Dev keeps ApolloService on Manual, so it idles at zero.
# status: TCP probes, then one short HTTPS call to Apollo's admin API (cached login) to tell streaming from idle.
# start/stop use Windows SSH :22. Never touches wsl.exe.
# Apollo login: $CLOUD/secrets/apollo-user and apollo-pass (mode 600, same on both PCs). Apollo keeps one admin session
# for 15 days, so the cookie is cached per host and status re-logs in at most every 10 min (else it kicks you out of the web UI).
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
H=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
usage() { echo "Usage: dev-apollo.sh <start|stop|status> | status minidev | launch|end <dev|minidev> | pin <dev|minidev> <PIN> <name>"; }
up() { nc -z -w "${3:-2}" "$1" "$2" >/dev/null 2>&1; }
svc() { ssh -o BatchMode=yes -o ConnectTimeout=5 dev-win "powershell -NoProfile -NonInteractive -Command $1-Service -Name ApolloService -ErrorAction Stop ${2:-}" | tr -d '\r'; }
need_dev() { up "$H" 22 || { echo "Dev Windows SSH :22 unreachable: Dev is off or in T3OS (Work). Switch it to Performance first." >&2; exit 2; }; }
# Waits until a real 15 s deadline (each probe can itself take 1 s) for :47989 to reach the wanted state (0 = open, 1 = closed).
# api <ip> <GET|POST> <path> [json]: prints the body, fails on non-2xx. Logs in on 401 (status: at most every 10 min).
api() {
  local ip=$1 jar="$CLOUD/state/apollo-$1.jar" stamp="$CLOUD/state/apollo-$1.login" code out
  out=$(mktemp); trap 'rm -f "$out"' RETURN
  for try in 1 2; do
    code=$(curl -sk -m 3 -o "$out" -w '%{http_code}' -b "$jar" -X "$2" -H 'Content-Type: application/json' ${4:+--data "$4"} "https://$ip:47990$3") || code=000
    [ "$code" = 401 ] && [ "$try" = 1 ] || break
    [ "${QUIET_LOGIN:-}" = 1 ] && [ -n "$(find "$stamp" -mmin -10 2>/dev/null)" ] && break
    touch "$stamp"; (umask 077; jq -n --rawfile u "$CLOUD/secrets/apollo-user" --rawfile p "$CLOUD/secrets/apollo-pass" '{username:$u,password:$p}' |
      curl -sk -m 5 -o /dev/null -c "$jar" -H 'Content-Type: application/json' --data @- "https://$ip:47990/api/login") || break
  done
  [[ "$code" == 2* ]] && cat "$out"
}
# running + an app open = streaming (also true after Moonlight quits without ending: that session keeps the virtual display).
streaming() { [ -n "$(QUIET_LOGIN=1 api "$1" GET /api/apps 2>/dev/null | jq -r '.current_app // empty' 2>/dev/null)" ]; }
wait_port() { local end=$((SECONDS + 15)); while (( SECONDS < end )); do if up "$H" 47989 1; then s=0; else s=1; fi; [ "$s" = "$1" ] && return 0; sleep 1; done; return 1; }

case "${1:-} ${2:-}" in
  "status minidev") if ! up 127.0.0.1 47989 1; then echo stopped; elif streaming 127.0.0.1; then echo streaming; else echo running; fi ;;
  "status "|"status dev")
    if ! up "$H" 22; then echo offline; elif ! up "$H" 47989; then echo stopped; elif streaming "$H"; then echo streaming; else echo running; fi ;;
  "start ")
    need_dev; svc Start
    wait_port 0 || { echo "ApolloService started but :47989 is not open after 15s." >&2; exit 1; }
    echo "Apollo on Dev is running (:47989 open)." ;;
  "stop ")
    need_dev; svc Stop -Force
    wait_port 1 || { echo "ApolloService stop sent but :47989 is still open after 15s." >&2; exit 1; }
    echo "Apollo on Dev is stopped (:47989 closed)." ;;
  # End the stream session for good. Closing the app lets Apollo restore the physical monitors itself; a service
  # restart is the fallback. Then wake the monitors, which can stay asleep after the virtual display goes away.
  "end dev"|"end minidev")
    if [ "$2" = dev ]; then need_dev; bridge=dev-win; else bridge=minidev-win H=127.0.0.1; fi
    up "$H" 47989 || { echo "Apollo on $2 is not running: no stream to end."; exit 0; }
    if api "$H" POST /api/apps/close '{}' >/dev/null; then how="app closed"
    else
      ssh -o BatchMode=yes -o ConnectTimeout=5 "$bridge" "powershell -NoProfile -NonInteractive -Command Restart-Service -Name ApolloService -Force -ErrorAction Stop" | tr -d '\r'
      wait_port 0 || { echo "Apollo restarted but :47989 is not open after 15s." >&2; exit 1; }
      how="Apollo restarted"
    fi
    sleep 2
    ssh -o BatchMode=yes -o ConnectTimeout=5 "$bridge" "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File burrow-private.ps1 wake" 2>/dev/null | tr -d '\r' | grep -v '^#< CLIXML\|^<Objs' || true
    echo "Stream on $2 ended ($how)." ;;
  # Start the Desktop session before a web view joins it, so the page never waits on a cold boot.
  "launch dev"|"launch minidev")
    if [ "$2" = dev ]; then
      need_dev
      up "$H" 47989 || { svc Start; wait_port 0 || { echo "ApolloService started but :47989 is not open after 15s." >&2; exit 1; }; }
    else
      H=127.0.0.1; up "$H" 47989 || { echo "Apollo on minidev is not running." >&2; exit 1; }
    fi
    streaming "$H" && { echo "$2 is already streaming."; exit 0; }
    uuid=$(api "$H" GET /api/apps | jq -r '.apps[] | select(.name == "Desktop") | .uuid' | head -1)
    [ -n "$uuid" ] || { echo "No Desktop app on $2 (or Apollo login failed)." >&2; exit 1; }
    api "$H" POST /api/apps/launch "$(jq -nc --arg u "$uuid" '{uuid: $u}')" >/dev/null || { echo "Apollo on $2 refused the launch." >&2; exit 1; }
    for _ in $(seq 10); do streaming "$H" && { echo "Stream on $2 started."; exit 0; }; sleep 1; done
    echo "Launch sent but $2 is not streaming after 10 s." >&2; exit 1 ;;
  # Enter a Moonlight pairing PIN on Apollo (what the :47990 PIN page does).
  "pin dev"|"pin minidev")
    [ "$2" = dev ] || H=127.0.0.1
    [[ "${3:-}" =~ ^[0-9]{4}$ ]] || { usage >&2; exit 1; }
    r=$(api "$H" POST /api/pin "$(jq -nc --arg p "$3" --arg n "${4:-Burrow}" '{pin:$p,name:$n}')") || { echo "Apollo on $2 refused the PIN request." >&2; exit 1; }
    [ "$(echo "$r" | jq -r .status)" = true ] || { echo "Apollo on $2 did not accept PIN: $r" >&2; exit 1; }
    echo "PIN accepted on $2." ;;
  "-h "|"--help ") usage ;;
  *) usage >&2; exit 1 ;;
esac
