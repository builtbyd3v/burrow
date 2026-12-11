#!/usr/bin/env bash
# One-shot Windows sign-in after a remote boot: type the shared Windows Hello PIN at the lock/logon screen.
#   arm <dev|minidev> [ttl_seconds]: arm a sign-in for the next boot of that PC (flag in $STATE_DIR).
#                                   ttl_seconds overrides how long the flag stays valid.
#   clear <dev|minidev>           : disarm.
#   unlock <dev|minidev> [--dry-run]: sign in now. --dry-run only probes the SSH bridge and the lock state.
#   wait-dev                      : after a Dev wake: wait for Windows SSH, then unlock if armed (consumes the flag).
#   check-minidev                 : at MiniDev boot: unlock MiniDev Windows if armed (consumes the flag).
# The PIN lives in $CLOUD/secrets/win-pin (mode 600). It travels only over ssh stdin, never argv, never logs.
# Uses Windows SSH :22 and scripts/windows/burrow-signin.ps1. Never touches wsl.exe.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
PIN_FILE="$CLOUD/secrets/win-pin"
STATE_DIR="$CLOUD/state"
LOG_FILE="$CLOUD/logs/boot-signin.log"
DEV_HOST=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
PS='powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File burrow-signin.ps1'
usage() { echo "Usage: boot-signin.sh arm <dev|minidev> [ttl_seconds] | clear <dev|minidev> | unlock <dev|minidev> [--dry-run] | wait-dev | check-minidev"; }
log() { mkdir -p "$(dirname "$LOG_FILE")"; echo "$(date -Is) $*" >> "$LOG_FILE"; echo "$*"; }
need_pin() { [ -s "$PIN_FILE" ] || { echo "Windows PIN secret not configured ($PIN_FILE)." >&2; exit 1; }; }
host_ok() { [ "${1:-}" = dev ] || [ "${1:-}" = minidev ] || { usage >&2; exit 1; }; }
bridge() { [ "$1" = dev ] && echo dev-win || echo minidev-win; }
remote() { ssh -o BatchMode=yes -o ConnectTimeout=5 "$1" "$2" | tr -d '\r'; }
status() { remote "$(bridge "$1")" "$PS -Action status" 2>/dev/null; }
# Reads and removes a flag in one step, so two runs never both act on it. Prints "<armed_at> <age> [ttl]" in seconds.
take_flag() {
  local f="$STATE_DIR/boot-signin-$1" t="$STATE_DIR/boot-signin-$1.taken.$$" ts='' ttl=''
  mv "$f" "$t" 2>/dev/null || return 1
  read -r ts ttl < "$t" || true; rm -f "$t"
  [[ "$ts" =~ ^[0-9]+$ && "$ttl" =~ ^([1-9][0-9]*)?$ ]] || return 1
  echo "$ts $(( $(date +%s) - ts ))${ttl:+ $ttl}"
}
probe_dev() { nc -z -w 2 "$DEV_HOST" 22 >/dev/null 2>&1; }
probe_minidev() { status minidev >/dev/null; }
# Waits for the lock screen, then unlocks with one retry. $1 host, $2 probe function for Windows :22, $3 seconds for :22.
boot_unlock() {
  local h=$1 s end
  end=$((SECONDS + $3)); until "$2"; do (( SECONDS < end )) || { log "$h: Windows SSH :22 not up after $3 s, gave up."; return 1; }; sleep 3; done
  end=$((SECONDS + 60))
  while :; do
    s=$(status "$h" || true)
    [ "$s" = locked ] && break
    if [ "$s" = unlocked ]; then log "$h: already signed in, nothing to do."; return 0; fi
    (( SECONDS < end )) || { log "$h: lock screen not seen in 60 s (status '${s:-no answer}'), gave up."; return 1; }
    sleep 2
  done
  for try in 1 2; do
    if out=$("$0" unlock "$h" 2>&1); then log "$h: $out"; return 0; fi
    log "$h: unlock try $try failed: $out"
    sleep 5
  done
  return 1
}

case "${1:-}" in
  arm)
    host_ok "${2:-}"; need_pin
    if (( $# > 2 )) && ! [[ "$3" =~ ^[1-9][0-9]*$ ]]; then echo "ttl_seconds must be a positive integer, got '$3'." >&2; exit 1; fi
    mkdir -p "$STATE_DIR"; (umask 077; echo "$(date +%s)${3:+ $3}" > "$STATE_DIR/boot-signin-$2")
    # Flush now: a smart-plug power cut seconds later must not lose the flag.
    sync "$STATE_DIR/boot-signin-$2" "$STATE_DIR" 2>/dev/null || sync
    echo "Armed one-shot boot sign-in for $2." ;;
  clear) host_ok "${2:-}"; rm -f "$STATE_DIR/boot-signin-$2" ;;
  unlock)
    host_ok "${2:-}"; need_pin; b=$(bridge "$2")
    if [ "${3:-}" = --dry-run ]; then
      s=$(status "$2") || { echo "$b: SSH or burrow-signin.ps1 failed." >&2; exit 1; }
      echo "[dry-run] $b reachable, screen $s. Would pipe $PIN_FILE over stdin to: ssh $b \"$PS -Action unlock\""
      exit 0
    fi
    [ -z "${3:-}" ] || { usage >&2; exit 1; }
    ssh -o BatchMode=yes -o ConnectTimeout=5 "$b" "$PS -Action unlock" < "$PIN_FILE" 2>&1 | tr -d '\r' | grep -v '^#< CLIXML\|^<Objs' || true
    # Exit status comes from the screen itself, not from PowerShell's error stream.
    [ "$(status "$2")" = unlocked ] ;;
  wait-dev)
    mkdir -p "$STATE_DIR"
    exec 9> "$STATE_DIR/boot-signin-dev.lock"
    flock -n 9 || { echo "Another wait-dev is running."; exit 0; }
    flag=$(take_flag dev) || { echo "Boot sign-in for dev not armed."; exit 0; }
    read -r _ts age ttl <<< "$flag"
    (( age <= ${ttl:-360} )) || { log "dev: armed flag expired (${age} s old), skipped."; exit 0; }
    boot_unlock dev probe_dev 180 ;;
  check-minidev)
    flag=$(take_flag minidev) || exit 0
    read -r ts age ttl <<< "$flag"
    # A Control Center restart without a reboot (aborted shutdown, deploy) must not unlock.
    btime="${BURROW_BOOT_TIME:-$(awk '/^btime / {print $2}' /proc/stat)}"
    if [[ "$btime" =~ ^[0-9]+$ ]] && (( btime <= ts )); then log "minidev: no reboot since arm (boot $btime <= armed $ts), skipped."; exit 0; fi
    (( age <= ${ttl:-600} )) || { log "minidev: armed flag expired (${age} s old), skipped."; exit 0; }
    boot_unlock minidev probe_minidev 60 ;;
  -h|--help) usage ;;
  *) usage >&2; exit 1 ;;
esac
