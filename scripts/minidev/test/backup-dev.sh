#!/usr/bin/env bash
# Fake ssh and restic tests for backup-dev-t3os.sh: no Docker, no real Dev, no real restic.
# Usage: test/backup-dev.sh [path/to/backup-dev-t3os.sh]
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT=${1:-$HERE/../backup-dev-t3os.sh}
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export HOME="$T/home" BURROW_CLOUD_DIR="$T/home/cloud"
mkdir -p "$HOME/cloud/state" "$HOME/backups" "$T/bin"
printf 'RESTIC_PASSWORD=throwaway-test\n' > "$HOME/cloud/.env"

cat > "$T/bin/ssh" <<'SH'
#!/usr/bin/env bash
# Fake ssh: the last argument is the remote command. FAKE_SSH_MODE=up|off|broken.
set -euo pipefail
echo "ssh $*" >> "${FAKE_SSH_LOG:-/dev/null}"
mode=${FAKE_SSH_MODE:-up}
cmd=${@: -1}
case "$cmd" in
  true) [ "$mode" = off ] && exit 255; exit 0 ;;
esac
[ "$mode" = off ] && exit 255
case "$cmd" in
  *"tar cf -"*)
    if [ "$mode" = broken ]; then printf 'partial-tar-stream'; exit 2; fi
    printf 'fake-tar-stream'; exit 0 ;;
esac
exit 0
SH

cat > "$T/bin/restic" <<'SH'
#!/usr/bin/env bash
# Fake restic: one TSV row per snapshot (id, host, tag) under $RESTIC_REPOSITORY.
set -euo pipefail
STATE="$RESTIC_REPOSITORY/snapshots.tsv"
echo "restic $*" >> "${FAKE_RESTIC_LOG:-/dev/null}"
cmd=${1:-}; shift || true
case "$cmd" in
  cat)
    [ "${1:-}" = config ] || exit 1
    [ -f "$STATE" ] || exit 1
    echo '{"version":2}' ;;
  init)
    mkdir -p "$RESTIC_REPOSITORY"
    : > "$STATE" ;;
  backup)
    host=dev-t3os; tag=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --host) host=$2; shift 2 ;;
        --tag) tag=$2; shift 2 ;;
        --stdin-filename) shift 2 ;;
        --stdin|-q) shift ;;
        *) shift ;;
      esac
    done
    cat >/dev/null
    id=$(date +%s%N | sha256sum | cut -c1-8)
    printf '%s\t%s\t%s\n' "$id" "$host" "$tag" >> "$STATE" ;;
  tag)
    host=""; tag=""; set_to=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --host) host=$2; shift 2 ;;
        --tag) tag=$2; shift 2 ;;
        --set) set_to=$2; shift 2 ;;
        -q) shift ;;
        *) shift ;;
      esac
    done
    python3 - "$STATE" "$host" "$tag" "$set_to" <<'PY'
import sys
state, host, tag, set_to = sys.argv[1:5]
lines = open(state).read().splitlines()
out = []
matched = False
for line in reversed(lines):
    parts = line.split("\t")
    if not matched and parts[1] == host and parts[2] == tag:
        parts[2] = set_to
        matched = True
    out.append("\t".join(parts))
if not matched:
    sys.exit(1)
open(state, "w").write("\n".join(reversed(out)) + "\n")
PY
    ;;
  forget) ;;
  snapshots)
    python3 - "$STATE" <<'PY'
import json, sys
rows = []
try:
    for line in open(sys.argv[1]).read().splitlines():
        if not line: continue
        i, h, t = line.split("\t")
        rows.append({"id": i, "hostname": h, "tags": [t] if t else []})
except FileNotFoundError:
    pass
print(json.dumps(rows))
PY
    ;;
  *) echo "fake restic: unsupported $cmd" >&2; exit 1 ;;
esac
SH
chmod +x "$T/bin/ssh" "$T/bin/restic"
export PATH="$T/bin:$PATH"
export FAKE_SSH_LOG="$T/ssh.log" FAKE_RESTIC_LOG="$T/restic.log"
: > "$FAKE_SSH_LOG"; : > "$FAKE_RESTIC_LOG"
OK="$HOME/cloud/state/backup-dev-last-ok"
run() { set +e; OUT=$("$SCRIPT" "$@" 2>&1); RC=$?; set -e; }
fail() { echo "FAIL $*"; exit 1; }
ok() { echo "PASS $*"; }

# --auto not due: a last good backup under 20 hours old skips before touching ssh or restic.
date -Is > "$OK"
: > "$FAKE_SSH_LOG"; : > "$FAKE_RESTIC_LOG"
run --auto
[ "$RC" = 0 ] && [ "$OUT" = "not due" ] || fail "--auto not due: rc=$RC out=$OUT"
[ ! -s "$FAKE_SSH_LOG" ] && [ ! -s "$FAKE_RESTIC_LOG" ] || fail "--auto not due called ssh/restic"
ok "--auto not due: exit 0, no ssh or restic call"

# Dev off: ssh true fails, so the run skips with exit 2 before restic.
rm -f "$OK"
export FAKE_SSH_MODE=off
: > "$FAKE_SSH_LOG"; : > "$FAKE_RESTIC_LOG"
run --auto
[ "$RC" = 2 ] && [[ "$OUT" == *"Dev is off or in Windows; skipping"* ]] || fail "Dev off: rc=$RC out=$OUT"
[ ! -e "$OK" ] || fail "Dev off wrote last-ok"
[ ! -s "$FAKE_RESTIC_LOG" ] || fail "Dev off called restic"
ok "Dev off: exit 2, no restic call, no last-ok"

# Success: an old last-ok is due; the stream is backed up, tagged full, and last-ok updated.
export FAKE_SSH_MODE=up
date -d '2 days ago' -Is > "$OK"; touch -d '2 days ago' "$OK"
OLD=$(cat "$OK")
: > "$FAKE_SSH_LOG"; : > "$FAKE_RESTIC_LOG"
run --auto
[ "$RC" = 0 ] || fail "success: rc=$RC out=$OUT"
[[ "$OUT" == "Dev backup OK: 1 snapshots,"* ]] || fail "success output: $OUT"
[ -s "$OK" ] && [ "$(cat "$OK")" != "$OLD" ] || fail "success did not update last-ok"
grep -q $'\tdev-t3os\tfull$' "$HOME/backups/restic-dev/snapshots.tsv" || fail "snapshot not tagged full"
grep -q 'tar cf -' "$FAKE_SSH_LOG" || fail "tar not streamed"
grep -q 'restic backup' "$FAKE_RESTIC_LOG" || fail "restic backup not called"
grep -q 'restic tag .*--set full' "$FAKE_RESTIC_LOG" || fail "restic tag not called"
ok "success: exit 0, snapshot tagged full, last-ok updated ($OUT)"

# Broken read: ssh exits 2 after partial output; the snapshot stays unchecked and last-ok is unchanged.
OLD=$(cat "$OK")
export FAKE_SSH_MODE=broken
: > "$FAKE_SSH_LOG"; : > "$FAKE_RESTIC_LOG"
run
[ "$RC" = 1 ] || fail "broken read: rc=$RC out=$OUT"
[[ "$OUT" == *"backup FAILED: Dev could not be read in full; last good one: $OLD"* ]] || fail "broken read output: $OUT"
[ "$(cat "$OK")" = "$OLD" ] || fail "broken read changed last-ok"
[ "$(grep -c $'\tdev-t3os\tunchecked$' "$HOME/backups/restic-dev/snapshots.tsv")" -ge 1 ] || fail "broken read snapshot not unchecked"
[ "$(grep -c $'\tdev-t3os\tfull$' "$HOME/backups/restic-dev/snapshots.tsv")" = 1 ] || fail "broken read changed the full snapshot"
! grep -q 'restic tag' "$FAKE_RESTIC_LOG" || fail "broken read tagged snapshot full"
! grep -q 'restic forget' "$FAKE_RESTIC_LOG" || fail "broken read ran forget"
ok "broken read: exit 1, snapshot stays unchecked, last-ok unchanged"
echo ALL_PASSED
