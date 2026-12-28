#!/usr/bin/env bash
# restic backup: Dev in T3OS -> MiniDev (~/backups/restic-dev). MiniDev pulls one tar stream, so Dev holds no key or password.
# Leaves out what can be made again: caches, toolchains, worktrees, node_modules, build output.
# Capy keeps its drive and artifacts folders itself. With --auto: once a day, skips when the last good one is under 20 hours old.
# Restore: restic -r ~/backups/restic-dev dump latest /dev-t3os.tar | tar x -C <folder> [path]
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"; export RESTIC_REPOSITORY="$HOME/backups/restic-dev"
RESTIC_PASSWORD=$(set -a; . "$CLOUD/.env"; printf %s "$RESTIC_PASSWORD"); export RESTIC_PASSWORD
: "${RESTIC_PASSWORD:?RESTIC_PASSWORD missing in .env}"
OK="$CLOUD/state/backup-dev-last-ok"
if [ "${1:-}" = --auto ] && [ -n "$(find "$OK" -mmin -1200 2>/dev/null)" ]; then echo "not due"; exit 0; fi
exec 9>"$CLOUD/state/backup-dev.lock"; flock -n 9 || { echo "already running"; exit 2; }
S="ssh -n -o BatchMode=yes -o ConnectTimeout=8 -o ServerAliveInterval=15 dev-t3os"
$S true 2>/dev/null || { echo "Dev is off or in Windows; skipping"; exit 2; }
umask 077; mkdir -p "$RESTIC_REPOSITORY"
restic cat config >/dev/null 2>&1 || restic init
# A live SQLite file can be copied half written, so each one gets a clean copy first.
$S 'rm -rf ~/.local/state/backup-sqlite; mkdir -p -m 700 ~/.local/state/backup-sqlite; cd ~/.t3/userdata && find . -xdev -name "*.sqlite" -size +0 | while read -r f; do o=$(echo "${f#./}" | tr / _); python3 -c "import sqlite3,sys; s=sqlite3.connect(\"file:\"+sys.argv[1]+\"?mode=ro\",uri=True); d=sqlite3.connect(sys.argv[2]); s.backup(d); print(sys.argv[1], d.execute(\"pragma quick_check\").fetchone()[0])" "$f" ~/.local/state/backup-sqlite/"$o"; done'
# tar exits 1 when a file changes while it is read; that is fine here, 2 and more is a real error.
nice -n 19 $S 'cd / && sudo nice -n 19 tar cf - --warning=no-file-changed --warning=no-file-removed --exclude=home/dev/.cache --exclude=home/dev/.cargo/registry --exclude=home/dev/.cargo/git --exclude=home/dev/.rustup --exclude=home/dev/.npm --exclude=home/dev/.bun --exclude=home/dev/backups --exclude=home/dev/.capy/worktrees --exclude=home/dev/.capy/dock-install --exclude=home/dev/.capy/drive --exclude=home/dev/.capy/artifacts --exclude=node_modules --exclude=target --exclude=.next --exclude="*.sock" home/dev etc usr/local root; r=$?; [ $r -le 1 ]' \
  | restic backup --stdin --stdin-filename dev-t3os.tar --host dev-t3os --tag unchecked -q || { echo "backup FAILED: Dev could not be read in full; last good one: $(cat "$OK" 2>/dev/null || echo none)"; exit 1; }
# Only a full read loses the tag, and only full ones count when old ones are removed.
restic tag --host dev-t3os --tag unchecked --set full -q latest
restic forget --host dev-t3os --tag unchecked --keep-last 1 -q
restic forget --host dev-t3os --tag full --group-by host --keep-daily 7 --keep-weekly 4 --prune -q
date -Is > "$OK"
echo "Dev backup OK: $(restic snapshots --json | jq length) snapshots, $(du -sh "$RESTIC_REPOSITORY" | cut -f1)"
