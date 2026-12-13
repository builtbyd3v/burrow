#!/usr/bin/env bash
# One-time Windows sign-in on the next Windows boot of Dev or MiniDev. Off by default.
#   arm <dev|minidev>    : sign in once on the next Windows boot. Records the current Windows boot time as the baseline.
#                          Fails, writing nothing, if the host answers on :22 but its boot time cannot be read.
#                          Exit 4, writing nothing, if a disarm or a newer arm came in while it probed.
#   disarm <dev|minidev> : cancel. Never waits on SSH. Exit 3 if the one sign-in already started: the flag is gone,
#                          but that attempt cannot be stopped.
#   check <dev|minidev>  : act if armed and Windows booted since arming. Prints one outcome word:
#     not-armed | busy | offline | unreachable | same-boot | starting      -> still armed (or never armed), nothing done
#     missed | invalid | clock-anomaly | signed-in | unlocked | unlock-failed -> consumed, flag gone
# Flag: "<armedAt> <baselineBoot> [<firstNewBoot>]". The first verified new boot is pinned into the flag; any other boot
# after that is "missed", so an arm never carries over to a later boot.
# Boot identity is the Windows LastBootUpTime, never WSL's: a WSL, service or Control Center restart is not a boot.
# Locks, per host, in $STATE:
#   .state  : every flag/token read-modify-write. Held for file operations only, never across nc, ssh or boot-signin.sh.
#   .lock   : one check at a time.
#   .signin : taken in the same .state section that consumes the flag, then held by the unlock process tree. disarm
#             tests it without waiting, so it knows when it came too late.
# The token file changes on every arm start and every disarm; a write commits only if the token is unchanged since its
# snapshot, so no slow arm or check can act on an intent that was withdrawn meanwhile.
# Exactly one boot-signin.sh unlock per consumed flag, bounded, no retry. This script never reads the PIN.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
STATE="$CLOUD/state"
LOG="$CLOUD/logs/auto-login.log"
HERE=$(cd "$(dirname "$0")" && pwd)
DEV_HOST=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
T=${BURROW_PROBE_TIMEOUT_S:-20}         # hard cap per probe: ConnectTimeout does not cover a link that drops mid-command
U=${BURROW_UNLOCK_TIMEOUT_S:-60}        # hard cap on the one unlock attempt
KILL_S=5     # SIGKILL grace after a probe or unlock timeout
LOCK_S=5     # max wait for the .state lock
JITTER_S=60  # LastBootUpTime can shift by a few seconds within one boot; a real reboot is never this fast
SKEW_S=60    # tolerated clock difference between MiniDev and Windows; anything later than this is an anomaly
STALE_S=900  # a boot older than this when acted on was missed: never unlock a session the user may have locked
N='(0|[1-9][0-9]{0,11})' NUM="^(0|[1-9][0-9]{0,11})\$"
FLAG_RE="^$N $N( $N)?"$'\n'"?\$" # same rule as isArmed() in control-center/lib/power.ts
usage() { echo "Usage: auto-login.sh arm|disarm|check <dev|minidev>"; }
log() { mkdir -p "$(dirname "$LOG")"; echo "$(date -Is) $H: $*" >> "$LOG"; }
out() { log "$1${2:+ ($2)}"; echo "$1"; }
bridge() { [ "$1" = dev ] && echo dev-win || echo minidev-win; }
# Windows boot time in epoch seconds. Fails on SSH failure, timeout or a malformed answer. Holds no lock fd.
winboot() {
  local b
  b=$(timeout -k "$KILL_S" "$T" ssh -o BatchMode=yes -o ConnectTimeout=5 "$(bridge "$1")" \
    'powershell -NoProfile -NonInteractive -Command "[DateTimeOffset]::new((Get-CimInstance Win32_OperatingSystem).LastBootUpTime).ToUnixTimeSeconds()"' \
    2>/dev/null 8>&- 9>&- | tr -d '\r') || return 1
  [[ "$b" =~ $NUM ]] && echo "$b"
}
# Dev may be off; MiniDev's Windows is always under this WSL.
reachable() { [ "$1" = minidev ] || nc -z -w 2 "$DEV_HOST" 22 >/dev/null 2>&1; }
lock() { mkdir -p "$STATE"; exec 9> "$STATE/auto-login-$H.lock"; flock "$@" 9; }
held() { mkdir -p "$STATE"; exec 8> "$STATE/auto-login-$H.state"; flock -w "$LOCK_S" 8 || { exec 8>&-; return 1; }; }
release() { exec 8>&-; }
# Durable replace: temp file, rename. Caller syncs $STATE.
put() { local t; t=$(mktemp "$1.XXXXXX"); printf '%s\n' "$2" > "$t"; sync "$t"; mv -f "$t" "$1"; }
newtok() { put "$TOK" "$(date +%s%N)-$$-$RANDOM"; cat "$TOK"; }
now_tok() { cat "$TOK" 2>/dev/null || true; }
now_flag() { cur=$(cat "$F" 2>/dev/null; printf x); cur=${cur%x}; } # raw bytes, trailing newlines kept
timeouts_ok() { [[ "$T" =~ ^[1-9][0-9]{0,2}$ && "$U" =~ ^[1-9][0-9]{0,2}$ ]] || { echo "Probe and unlock timeouts must be 1-999 s." >&2; exit 1; }; }

[ $# = 2 ] && { [ "$2" = dev ] || [ "$2" = minidev ]; } || { usage >&2; exit 1; }
H=$2 F="$STATE/auto-login-$2" TOK="$STATE/auto-login-$2.token"

case $1 in
  arm)
    timeouts_ok
    held || { echo "auto-login busy for $H; not armed." >&2; exit 1; }
    mine=$(newtok); sync "$STATE"; release # supersedes any arm still probing
    base=0
    if reachable "$H"; then
      base=$(winboot "$H") || { echo "$H answers but its Windows boot time could not be read; not armed." >&2; exit 1; }
    fi
    (( base <= $(date +%s) + SKEW_S )) || { echo "$H reports a Windows boot time in the future; not armed." >&2; exit 1; }
    held || { echo "auto-login busy for $H; not armed." >&2; exit 1; }
    [ "$(now_tok)" = "$mine" ] || { echo "auto-login for $H was disarmed or re-armed meanwhile; not armed." >&2; exit 4; }
    put "$F" "$(date +%s) $base"; sync "$STATE"; release
    log "armed (baseline boot $base)" ;;
  disarm)
    held || { echo "auto-login busy for $H; not disarmed, try again." >&2; exit 1; }
    rm -f "$F"; newtok > /dev/null; sync "$STATE"
    late=0; flock -n "$STATE/auto-login-$H.signin" true || late=1
    release
    if (( late )); then
      log "disarmed after the sign-in started"
      echo "A sign-in on $H already started and cannot be stopped; auto-login is now off." >&2; exit 3
    fi
    log "disarmed" ;;
  check)
    timeouts_ok
    lock -n || { echo busy; exit 0; }
    held || { echo busy; exit 0; }
    now_flag; flag=$cur tok=$(now_tok); release
    # Re-take .state, then commit only if flag and token are unchanged since the snapshot.
    cas() { held || { echo busy; exit 0; }; now_flag; [ "$cur" = "$flag" ] && [ "$(now_tok)" = "$tok" ] || { release; echo not-armed; exit 0; }; }
    consume() { cas; rm -f "$F"; sync "$STATE"; release; out "$1" "$2"; exit 0; }
    # Not armed, or unreadable content: do nothing, open no connection.
    [[ "$flag" =~ $FLAG_RE ]] || { echo not-armed; exit 0; }
    armed=${BASH_REMATCH[1]} base=${BASH_REMATCH[2]} pin=${BASH_REMATCH[4]}
    # Well-formed but impossible (armed in the future, baseline after arming, pinned boot not new): fail closed.
    (( armed <= $(date +%s) + SKEW_S && base <= armed + SKEW_S )) || consume invalid "flag $flag"
    [ -z "$pin" ] || (( pin > (base > 0 ? base + JITTER_S : armed) )) || consume invalid "flag $flag"
    reachable "$H" || { echo offline; exit 0; }
    boot=$(winboot "$H") || { echo unreachable; exit 0; }
    (( boot <= $(date +%s) + SKEW_S )) || consume clock-anomaly "boot $boot"
    if [ -n "$pin" ]; then
      (( boot >= pin - JITTER_S && boot <= pin + JITTER_S )) || consume missed "boot $boot, first new boot $pin"
      boot=$pin
    # New boot: past the baseline boot by more than the jitter, or, if the host was off at arm time, after arming.
    elif (( base > 0 )); then (( boot > base + JITTER_S )) || { echo same-boot; exit 0; }
    else (( boot > armed )) || { echo same-boot; exit 0; }; fi
    (( $(date +%s) - boot <= STALE_S )) || consume missed "boot $boot"
    if [ -z "$pin" ]; then # pin this boot: the arm now belongs to it alone
      cas; put "$F" "$armed $base $boot"; sync "$STATE"; release; flag="$armed $base $boot"$'\n'
    fi
    s=$(timeout -k "$KILL_S" "$T" "$HERE/boot-signin.sh" status "$H" 2>/dev/null 9>&-) || s=''
    case $s in
      locked) ;;
      unlocked) consume signed-in "boot $boot" ;;
      *) echo starting; exit 0 ;;
    esac
    (( $(date +%s) - boot <= STALE_S )) || consume missed "boot $boot"
    cas
    exec 7> "$STATE/auto-login-$H.signin"
    flock -n 7 || { release; echo busy; exit 0; } # an earlier unlock is still running
    rm -f "$F"; sync "$STATE"; release
    exec 9>&- # flag is gone; other checks may run
    # fd 7 is inherited on purpose: the .signin lock lives exactly as long as the unlock process tree.
    # Only the exit status is kept: the unlock output is not logged.
    if timeout -k "$KILL_S" "$U" "$HERE/boot-signin.sh" unlock "$H" > /dev/null 2>&1; then out unlocked "boot $boot"
    else out unlock-failed "boot $boot, exit $?"; fi ;;
  *) usage >&2; exit 1 ;;
esac
