#!/usr/bin/env bash
# Read-only Dev state as JSON, from the SSH greeting each system sends on :22. No login, no wsl.exe.
#   state: performance (Windows answers) | work (T3OS answers) | restarting | offline (off or unreachable)
#   os: what answers right now. switchTo, switchSec, switchFailed: the switch dev-mode.sh asked for, until the wanted
#   system answers. It only explains a restart: what answers always wins over what was asked.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
SWITCH="${BURROW_CLOUD_DIR:-$HOME/cloud}/state/dev-switch" # "<performance|work> <epoch>"
STOP_S=180   # the old system still answers after this long: the restart did not happen
BACK_S=300   # nothing answers after this long: it did not come back
FORGET_S=1800
greeting() {
  local l=''
  read -r -t 2 l < <(nc -w 2 "$1" 22 < /dev/null 2>/dev/null) || true
  case $l in SSH-*Windows*) echo performance ;; SSH-*Ubuntu*) echo work ;; esac
}
# Both addresses at once: an unreachable Dev costs one 2 s timeout, not two.
exec 3< <(greeting "$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)")
b=$(greeting "$(cfg BURROW_DEV_T3OS_HOST dev-t3os.tailnet.ts.net)"); a=$(cat <&3)
now=${a:-$b} state=${a:-${b:-offline}} to='' sec=0 failed=false
if asked=$(cat "$SWITCH" 2>/dev/null) && [[ $asked =~ ^(performance|work)\ ([1-9][0-9]{0,11})$ ]]; then
  to=${BASH_REMATCH[1]} sec=$(( $(date +%s) - BASH_REMATCH[2] ))
  if [ "$now" = "$to" ]; then
    [ "$(cat "$SWITCH" 2>/dev/null)" != "$asked" ] || rm -f "$SWITCH"
    to=''
  elif (( sec < 0 || sec > FORGET_S )); then to=''
  elif (( sec < (${#now} ? STOP_S : BACK_S) )); then state=restarting
  else failed=true; fi
fi
case $now in performance) os=windows ;; work) os=t3os ;; *) os='' ;; esac
q() { [ -n "$1" ] && echo "\"$1\"" || echo null; }
printf '{"state":"%s","os":%s,"switchTo":%s,"switchSec":%s,"switchFailed":%s,"checkedAt":"%s"}\n' \
  "$state" "$(q "$os")" "$(q "$to")" "$([ -n "$to" ] && echo "$sec" || echo null)" "$failed" "$(date -u +%FT%TZ)"
