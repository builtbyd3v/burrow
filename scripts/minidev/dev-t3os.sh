#!/usr/bin/env bash
# T3OS actions on Dev over SSH: fan mode and lights off.
#   dev-t3os.sh fan <auto|full|quiet>   set the fan mode (fan-mode on T3OS)
#   dev-t3os.sh lights-off              turn off all hardware lights (lights-off.service)
# Exit 0 = done. 2 = Dev T3OS does not answer. 1 = the command failed.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
DEV_HOST=$(cfg BURROW_DEV_T3OS_HOST dev-t3os.tailnet.ts.net)
usage() { echo "Usage: dev-t3os.sh fan <auto|full|quiet> | lights-off"; }
case "${1:-}" in
  fan) case "${2:-}" in auto|full|quiet) MODE=$2 ;; *) usage >&2; exit 1 ;; esac ;;
  lights-off) ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 1 ;;
esac
if ! nc -z -w 2 "$DEV_HOST" 22 >/dev/null 2>&1; then
  echo "Dev T3OS SSH :22 unreachable: Dev is off or in Windows (Performance). Switch it to Work first." >&2; exit 2
fi
if [ "${1:-}" = fan ]; then
  rc=0; out=$(timeout 20 ssh -o BatchMode=yes -o ConnectTimeout=5 dev-t3os "sudo fan-mode $MODE" 2>&1 | tr -d '\r') || rc=$?
  [ $rc = 0 ] || { echo "${out:-fan-mode failed}" >&2; exit 1; }
  echo "$out"
else
  rc=0; out=$(timeout 30 ssh -o BatchMode=yes -o ConnectTimeout=5 dev-t3os "sudo systemctl start --no-block lights-off.service" 2>&1 | tr -d '\r') || rc=$?
  [ $rc = 0 ] || { echo "${out:-lights-off failed}" >&2; exit 1; }
  echo "Lights off started."
fi
