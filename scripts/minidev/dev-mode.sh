#!/usr/bin/env bash
# Switch Dev by restarting it into the other system. Performance = Windows, Work = T3OS. Everything running on it ends.
#   dev-mode.sh <performance|work> [--dry-run]   --dry-run only says what would end and what runs there now.
# T3OS side: /usr/local/bin/to-windows (scripts/t3os/to-windows). Windows side: burrow-restart.ps1 in the home folder.
# Exit 0 = restart started, or that mode is already on. 2 = Dev does not answer. 3 = a switch is still in progress.
set -euo pipefail
usage() { echo "Usage: dev-mode.sh <performance|work> [--dry-run]"; }
MODE='' DRY=0
for a in "$@"; do case $a in performance|work) MODE=$a ;; --dry-run) DRY=1 ;; -h|--help) usage; exit 0 ;; *) usage >&2; exit 1 ;; esac; done
[ -n "$MODE" ] || { usage >&2; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
STATE="${BURROW_CLOUD_DIR:-$HOME/cloud}/state"
mkdir -p "$STATE"
exec 9> "$STATE/dev-switch.lock"; flock -n 9 || { echo "Another switch of Dev is starting." >&2; exit 3; }
if [ "$MODE" = performance ]; then OS=Windows FROM=T3OS; else OS=T3OS FROM=Windows; fi
now=$("$HERE/dev-status.sh" | jq -r .state)
case $now in
  "$MODE") echo "Dev already runs $OS. Nothing to do."; exit 0 ;;
  restarting) echo "Dev is already restarting. Wait until it answers." >&2; exit 3 ;;
  offline) echo "Dev is off or unreachable. Wake it first." >&2; exit 2 ;;
esac
if [ $DRY = 1 ]; then
  echo "Restarts Dev from $FROM into $OS. Everything running on it ends."
  if m=$("$HERE/dev-metrics.sh" "$now" 9>&-); then
    jq -r 'if (.running | length) > 0 then "Running now: " + (.running | join(", ")) + "." else "No agent, build or game seen." end' <<< "$m"
  else echo "Could not check what is running."; fi
  exit 0
fi
echo "$MODE $(date +%s)" > "$STATE/dev-switch"
if [ "$MODE" = performance ]; then CMD=(dev-t3os "to-windows")
else CMD=(dev-win "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File burrow-restart.ps1 t3os"); fi
rc=0; out=$(timeout 40 ssh -o BatchMode=yes -o ConnectTimeout=5 "${CMD[@]}" 2>&1 9>&- | tr -d '\r') || rc=$?
# The restart can cut the connection before ssh ends cleanly, so its own last line counts, not only the exit code.
if [ $rc != 0 ] && ! grep -q "^Restarting into $OS" <<< "$out"; then
  rm -f "$STATE/dev-switch"
  echo "Dev did not restart: ${out:-no answer over SSH}" >&2; exit 1
fi
# The Windows start task turns the hardware lights on, so the cached state follows.
[ "$MODE" = work ] || echo on > "$STATE/lights-dev"
echo "Restarting Dev into $OS. This takes about 1 to 3 minutes."
