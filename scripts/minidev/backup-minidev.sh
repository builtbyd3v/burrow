#!/usr/bin/env bash
# Manual restic backup: MiniDev -> Dev D:\restic-minidev over SFTP (:2222, Work Mode only).
# Usage: backup-minidev.sh [--dry-run]. No cron/timer on purpose.
set -euo pipefail
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"; OUT=$CLOUD/backups; LOG=$CLOUD/logs/backup.log
set -a; . "$CLOUD/.env"; set +a
DEV_HOST="${BURROW_DEV_HOST:-dev.tailnet.ts.net}"
: "${RESTIC_PASSWORD:?RESTIC_PASSWORD missing in .env}"
export RESTIC_PASSWORD
RESTIC_REPO="sftp:dev-d:/mnt/d/restic-minidev"
SFTP_CMD="ssh -F $HOME/.ssh/config -o BatchMode=yes dev-d -s sftp"
PATHS=("$CLOUD" /data/coolify/source/.env /data/coolify/ssh /data/coolify/backups)
r() { sudo --preserve-env=RESTIC_PASSWORD restic -r "$RESTIC_REPO" -o "sftp.command=$SFTP_CMD" "$@"; }
log() { echo "$(date -Is) $*" | tee -a "$LOG"; }

if ! nc -z -w 2 "$DEV_HOST" 2222 2>/dev/null; then
  log "Dev is offline or in Performance Mode (:2222 closed); skipping backup"; exit 2
fi

if [ $DRY = 1 ]; then
  r cat config >/dev/null && echo "repo reachable: $RESTIC_REPO" || { echo "repo NOT reachable or not initialised: $RESTIC_REPO"; exit 1; }
  echo "would dump: $OUT/home-postgres.sql $OUT/coolify-db.sql"
  printf 'would back up: %s\n' "${PATHS[@]}"; echo "exclude: $CLOUD/logs/*, $CLOUD/control-center/node_modules, $CLOUD/control-center/.next"
  exit 0
fi

umask 077
docker exec home-postgres pg_dumpall -U postgres > "$OUT/home-postgres.sql"
COOLIFY_DB_USER=$(sudo grep -m1 '^DB_USERNAME=' /data/coolify/source/.env | cut -d= -f2- || true)
docker exec coolify-db pg_dumpall -U "${COOLIFY_DB_USER:-coolify}" > "$OUT/coolify-db.sql"

r snapshots >/dev/null 2>&1 || r init
r backup "${PATHS[@]}" --exclude="$CLOUD/logs/*" --exclude="$CLOUD/control-center/node_modules" --exclude="$CLOUD/control-center/.next" -q
r forget --keep-last 14 --keep-weekly 4 --prune -q
N=$(r snapshots --json | python3 -c 'import json,sys;print(len(json.load(sys.stdin)))')
log "backup OK: $N snapshots in $RESTIC_REPO"
[ -n "${NTFY_TOPIC:-}" ] && curl -fsS -m 10 -o /dev/null -d "MiniDev backup OK ($N snapshots)" "https://ntfy.sh/$NTFY_TOPIC" || true
