#!/usr/bin/env bash
# restic backup: MiniDev -> Dev in T3OS over SFTP (Work only).
# Usage: backup-minidev.sh [--dry-run | --auto]
# --auto is what minidev-backup.timer runs: one successful backup a day (from 03:00), retried until it works.
set -euo pipefail
DRY=0; AUTO=0
case "${1:-}" in --dry-run) DRY=1 ;; --auto) AUTO=1 ;; esac
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"; OUT=$CLOUD/backups; LOG=$CLOUD/logs/backup.log
STATE=$CLOUD/state/backup-last-ok
mkdir -p "$OUT" "$CLOUD/logs" "$CLOUD/state"
set -a; . "$CLOUD/.env"; set +a
DEV_HOST="${BURROW_DEV_T3OS_HOST:-dev-t3os.tailnet.ts.net}"
: "${RESTIC_PASSWORD:?RESTIC_PASSWORD missing in .env}"
RESTIC_REPO="sftp:dev-t3os:/home/dev/backups/restic-minidev"
SFTP_CMD="ssh -F $HOME/.ssh/config -i $HOME/.ssh/id_ed25519_backup -o UserKnownHostsFile=$HOME/.ssh/known_hosts -o BatchMode=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=8 dev-t3os -s sftp"
PATHS=("$CLOUD" /data/coolify/source/.env /data/coolify/ssh /data/coolify/backups)
# The password goes in on stdin: sudo writes preserved environment variables to the journal.
r() { sudo restic -r "$RESTIC_REPO" --password-file /dev/stdin -o "sftp.command=$SFTP_CMD" "$@" <<< "$RESTIC_PASSWORD"; }
log() { echo "$(date -Is) $*" | tee -a "$LOG"; }
last_ok() { cat "$STATE" 2>/dev/null || echo never; }
# Timer skips stay out of the log, so its last line is always the last real result.
skip() { if [ $AUTO = 1 ]; then echo "$*"; else log "$*"; fi; exit 2; }

exec 9>"$CLOUD/state/backup.lock"
flock -n 9 || { echo "another backup is already running; skipping"; exit 2; }

if [ $AUTO = 1 ] && [ -f "$STATE" ]; then
  DUE=$(date -d 'today 03:00' +%s)
  [ "$(date +%s)" -ge "$DUE" ] || DUE=$(date -d 'yesterday 03:00' +%s)
  [ "$(date -d "$(last_ok)" +%s)" -lt "$DUE" ] || { echo "not due: last OK $(last_ok)"; exit 0; }
fi

[ ! -f /tmp/burrow-performance-mode ] || skip "MiniDev is in Performance Mode; skipping backup"
nc -z -w 2 "$DEV_HOST" 22 2>/dev/null || skip "the backup target on Dev (T3OS :22) is closed; skipping backup"

if [ $DRY = 1 ]; then
  r cat config >/dev/null && echo "repo reachable: $RESTIC_REPO" || { echo "repo NOT reachable or not initialised: $RESTIC_REPO"; exit 1; }
  echo "would dump: $OUT/home-postgres.sql $OUT/coolify-db.sql $OUT/cap-mysql.sql"
  printf 'would back up: %s\n' "${PATHS[@]}" "Docker volume cap_cap-minio-data"
  echo "exclude: $CLOUD/logs/*, $CLOUD/control-center/node_modules, $CLOUD/control-center/.next"
  exit 0
fi

renice -n 19 -p $$ >/dev/null; ionice -c 3 -p $$
STEP="Postgres dumps"
failed() { local rc=$?; [ $rc = 0 ] || log "backup FAILED (exit $rc) at $STEP; last OK: $(last_ok)"; }
trap failed EXIT

umask 077
docker exec home-postgres pg_dumpall -U postgres > "$OUT/home-postgres.sql"
COOLIFY_DB_USER=$(sudo grep -m1 '^DB_USERNAME=' /data/coolify/source/.env | cut -d= -f2- || true)
docker exec coolify-db pg_dumpall -U "${COOLIFY_DB_USER:-coolify}" > "$OUT/coolify-db.sql"

# The dump comes before the file copy, so every upload the database knows about is already on disk.
STEP="Cap MySQL dump"
# shellcheck disable=SC2016 # expands inside the container, so the password never leaves it
docker exec cap-mysql-1 sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec nice -n 19 mysqldump -uroot \
  --single-transaction --routines --events --hex-blob --add-drop-database --databases "$MYSQL_DATABASE"' > "$OUT/cap-mysql.sql"
STEP="Cap MinIO volume lookup"
MINIO_DIR=$(docker volume inspect -f '{{.Mountpoint}}' cap_cap-minio-data)

STEP=restic
r cat config --no-lock >/dev/null 2>&1 || r init
r unlock -q # clears the lock left behind when Dev goes away mid-backup
r backup "${PATHS[@]}" "$MINIO_DIR" --exclude="$CLOUD/logs/*" --exclude="$CLOUD/control-center/node_modules" \
  --exclude="$CLOUD/control-center/.next" --exclude="$MINIO_DIR/.minio.sys/tmp" -q
r forget --group-by host --keep-daily 14 --keep-weekly 4 --prune -q
N=$(r snapshots --json | python3 -c 'import json,sys;print(len(json.load(sys.stdin)))')
date -Is > "$STATE"
log "backup OK: $N snapshots in $RESTIC_REPO"
if [ $AUTO = 0 ] && [ -n "${NTFY_TOPIC:-}" ]; then
  curl -fsS -m 10 -o /dev/null -d "MiniDev backup OK ($N snapshots)" "https://ntfy.sh/$NTFY_TOPIC" || true
fi
