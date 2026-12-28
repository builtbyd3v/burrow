#!/usr/bin/env bash
# Runs inside the container started by backup.sh. Never run it on a real machine.
# shellcheck disable=SC2016 # single quotes expand inside the database containers
set -euo pipefail
[ "$(hostname)" = minidev ] && [ -f /.dockerenv ] || { echo "run test/backup.sh instead" >&2; exit 1; }
C=$HOME/cloud; LOG=$C/logs/backup.log; STATE=$C/state/backup-last-ok; S=$C/scripts/backup-minidev.sh
ok() { echo "PASS $*"; }
fail() { echo "FAIL $*"; tail -n 20 "$LOG" 2>/dev/null; journalctl --user -u minidev-backup -n 30 --no-pager 2>/dev/null; exit 1; }
run() { set +e; OUTPUT=$("$S" "$@" 2>&1); RC=$?; set -e; }
my() { docker exec -i cap-mysql-1 sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot -N cap'; }
mc() { docker exec -i cap-minio-1 mc "$@"; }
alias_mc() { mc alias set t http://127.0.0.1:9000 test-admin test-password-123 >/dev/null; }
wait_cap() {
  for _ in $(seq 90); do
    docker exec cap-mysql-1 sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqladmin -uroot -h127.0.0.1 ping' >/dev/null 2>&1 \
      && alias_mc 2>/dev/null && return 0
    sleep 2
  done
  fail "Cap containers never became ready"
}
objects() { mc ls -r t/cap | awk '{print $NF}' | sort | while read -r k; do echo "$(mc cat "t/cap/$k" </dev/null | sha256sum | cut -d' ' -f1) $k"; done; }

# ---- fake MiniDev ----
mkdir -p "$C"/{scripts,cap,logs} ~/.ssh ~/.config/systemd/user
cp /opt/scripts/backup-minidev.sh /opt/scripts/backup-dev-t3os.sh "$C/scripts/"; chmod 755 "$S" "$C/scripts/backup-dev-t3os.sh"
cp /opt/scripts/minidev-backup.{service,timer} ~/.config/systemd/user/
printf 'RESTIC_PASSWORD=throwaway-test\nBURROW_DEV_T3OS_HOST=127.0.0.1\n' > "$C/.env"
head -c 200M /dev/urandom > "$C/ballast.bin"
sudo install -d /data/coolify/{source,ssh,backups}
echo 'DB_USERNAME=coolify' | sudo tee /data/coolify/source/.env >/dev/null
echo 'fake key' | sudo tee /data/coolify/ssh/key >/dev/null; sudo chmod 600 /data/coolify/ssh/key

# ---- fake Dev: sshd on :22 ----
ssh-keygen -q -t ed25519 -N '' -f ~/.ssh/id_ed25519_backup; cp ~/.ssh/id_ed25519_backup.pub ~/.ssh/authorized_keys; touch ~/.ssh/known_hosts
printf 'Host dev-t3os\n HostName 127.0.0.1\n Port 22\n User user\n IdentityFile %s/.ssh/id_ed25519_backup\n StrictHostKeyChecking no\n UserKnownHostsFile %s/.ssh/known_hosts\n LogLevel ERROR\n' "$HOME" "$HOME" > ~/.ssh/config
sudo install -d -o user /home/dev/backups
sudo systemctl disable -q --now ssh.socket; echo 'Port 22' | sudo tee /etc/ssh/sshd_config.d/port.conf >/dev/null
sudo ssh-keygen -A >/dev/null
dev_open() { sudo systemctl restart ssh; for _ in $(seq 20); do nc -z 127.0.0.1 22 && return; sleep 0.5; done; fail "sshd"; }
dev_close() { sudo systemctl stop ssh; }

# ---- throwaway databases and object store ----
cat > "$C/cap/docker-compose.yml" <<'YML'
services:
  mysql:
    image: mysql:8.0
    environment: { MYSQL_ROOT_PASSWORD: test-root, MYSQL_DATABASE: cap }
    volumes: [cap-mysql-data:/var/lib/mysql]
  minio:
    image: pgsty/minio:RELEASE.2026-08-04T00-00-00Z
    command: server /data
    environment: { MINIO_ROOT_USER: test-admin, MINIO_ROOT_PASSWORD: test-password-123 }
    volumes: [cap-minio-data:/data]
volumes: { cap-mysql-data: {}, cap-minio-data: {} }
YML
(cd "$C/cap" && docker compose up -d --quiet-pull 2>&1 | tail -n 3)
for n in home-postgres coolify-db; do
  u=postgres; [ $n = coolify-db ] && u=coolify
  docker run -d -q --name $n -e POSTGRES_USER=$u -e POSTGRES_PASSWORD=test postgres:17-alpine >/dev/null
  for _ in $(seq 60); do docker exec $n pg_isready -q -h 127.0.0.1 -U $u && break; sleep 2; done
  echo "create table t as select g, md5(g::text) from generate_series(1,100) g;" | docker exec -i $n psql -q -U $u
done
wait_cap
mc mb -q t/cap >/dev/null
echo 'create table uploads (k varchar(190) primary key, sha char(64), note text, raw varbinary(64)) charset=utf8mb4;' | my
upload() { # key, bytes: object first, then the row that points at it (the order Cap writes in)
  local f sha; f=$(mktemp); head -c "$2" /dev/urandom > "$f"; sha=$(sha256sum "$f" | cut -d' ' -f1)
  mc pipe -q "t/cap/$1" < "$f" >/dev/null; rm "$f"
  echo "insert into uploads values ('$1','$sha','café ✓ \"quoted\"',unhex('00ff10'));" | my
}
upload u1/small.bin 900
upload u1/video/result.mp4 40000000
for i in $(seq 1 20); do upload "u2/seg-$i.ts" 300000; done
ok "setup: MySQL, MinIO (volume cap_cap-minio-data), 2 Postgres, fake Dev"

# ---- port closed ----
dev_close
run --auto; [ $RC = 2 ] && [ ! -e "$LOG" ] || fail "closed --auto: rc=$RC $OUTPUT"
ok "port closed, --auto: exit 2, nothing logged ($OUTPUT)"
run; [ $RC = 2 ] && grep -q 'skipping backup' "$LOG" || fail "closed manual: rc=$RC"
ok "port closed, manual: exit 2, logged: $(tail -n1 "$LOG" | cut -d' ' -f2-)"

# ---- the real timer: fires while closed, then succeeds once Dev opens ----
mkdir -p ~/.config/systemd/user/minidev-backup.timer.d
printf '[Timer]\nOnCalendar=\nOnCalendar=*:*:0/10\nAccuracySec=1s\n' > ~/.config/systemd/user/minidev-backup.timer.d/test.conf
systemd-analyze --user verify ~/.config/systemd/user/minidev-backup.{service,timer} || fail "unit verify"
systemctl --user daemon-reload; systemctl --user enable -q --now minidev-backup.timer
for _ in $(seq 40); do journalctl --user -u minidev-backup --no-pager | grep 'skipping backup' >/dev/null && break; sleep 1; done
sleep 1
[ "$(systemctl --user show -P Result minidev-backup.service)" = success ] && [ "$(systemctl --user show -P ExecMainStatus minidev-backup.service)" = 2 ] \
  || fail "closed timer run should be a clean skip"
ok "timer fired with port closed: unit Result=success, ExecMainStatus=2"

# writes keep going while the first backup runs
STARTED=$(docker inspect -f '{{.State.StartedAt}}' cap-mysql-1 cap-minio-1)
( i=0; while [ ! -e /tmp/stop ]; do i=$((i + 1)); upload "live/$i.bin" 200000 || echo x >> /tmp/write-errors; echo $i > /tmp/written; sleep 0.3; done ) &
WRITER=$!
for _ in $(seq 20); do [ -s /tmp/written ] && break; sleep 0.5; done
dev_open
PRIO=""; DURING=0; BEFORE=0
for _ in $(seq 1200); do
  P=$(pgrep -nx restic || true)
  if [ -n "$P" ]; then
    [ "$BEFORE" != 0 ] || BEFORE=$(cat /tmp/written)
    [ -n "$PRIO" ] || PRIO="nice=$(ps -o ni= -p "$P" | tr -d ' ') io=$(sudo ionice -p "$P")"
  fi
  [ -s "$STATE" ] && break
  sleep 0.1
done
DURING=$(( $(cat /tmp/written) - BEFORE )); touch /tmp/stop; wait $WRITER
[ -s "$STATE" ] && grep -q 'backup OK: 1 snapshots' "$LOG" || fail "timer backup"
ok "timer retried after port opened: $(tail -n1 "$LOG" | cut -d' ' -f2-)"
RESTIC_PASSWORD=throwaway-test
r() { sudo restic -r sftp:dev-t3os:/home/dev/backups/restic-minidev --password-file /dev/stdin -o "sftp.command=ssh -F $HOME/.ssh/config -i $HOME/.ssh/id_ed25519_backup -o UserKnownHostsFile=$HOME/.ssh/known_hosts -o BatchMode=yes dev-t3os -s sftp" "$@" <<< "$RESTIC_PASSWORD"; }
FIRST=$(r snapshots --json | python3 -c 'import json,sys;print(json.load(sys.stdin)[0]["short_id"])')
case $PRIO in "nice=19 io=idle"*) ok "restic priority: $PRIO" ;; *) fail "priority: $PRIO" ;; esac
[ ! -e /tmp/write-errors ] && [ "$DURING" -gt 0 ] && [ "$STARTED" = "$(docker inspect -f '{{.State.StartedAt}}' cap-mysql-1 cap-minio-1)" ] \
  || fail "downtime: during=$DURING"
ok "no downtime: $DURING uploads+inserts completed during the backup, 0 errors, no container restart"
sleep 12
[ "$(grep -c 'backup OK' "$LOG")" = 1 ] && journalctl --user -u minidev-backup --no-pager | grep 'not due: last OK' >/dev/null || fail "due check"
ok "later timer runs the same day: not due, no second backup"
systemctl --user disable -q --now minidev-backup.timer
while [ "$(systemctl --user is-active minidev-backup.service)" = activating ]; do sleep 1; done
date -d '2 days ago' -Is > "$STATE"
run --auto; [ $RC = 0 ] && [ "$(grep -c 'backup OK' "$LOG")" = 2 ] || fail "catch-up: $OUTPUT"
ok "stale last-OK (2 days old): --auto backs up again"

# ---- snapshot taken under live writes restores consistently ----
R=/var/tmp/restore

# ---- overlap lock ----
head -c 100M /dev/urandom > "$C/ballast2.bin"
"$S" > /tmp/a.log 2>&1 & A=$!
sleep 1; run
[ $RC = 2 ] && [[ $OUTPUT == *"already running"* ]] || fail "overlap: rc=$RC $OUTPUT"
wait $A || fail "first run of the overlap pair: $(cat /tmp/a.log)"
ok "overlap: second run exit 2 ($OUTPUT), first finished OK"
rm "$C/ballast2.bin"

# ---- Performance Mode, failure record, stale restic lock ----
touch /tmp/burrow-performance-mode; run; [ $RC = 2 ] || fail "performance mode rc=$RC"; rm /tmp/burrow-performance-mode
ok "Performance Mode marker: clean skip"
LAST=$(cat "$STATE"); docker stop cap-mysql-1 >/dev/null
run; [ $RC != 0 ] && [ $RC != 2 ] && [ "$(cat "$STATE")" = "$LAST" ] && tail -n1 "$LOG" | grep "FAILED .*Cap MySQL dump; last OK: $LAST" >/dev/null || fail "failure record: $OUTPUT"
cp "$LOG" /tmp/failed.log
ok "MySQL down: $(tail -n1 "$LOG" | cut -d' ' -f2-)"
docker start cap-mysql-1 >/dev/null; wait_cap
printf '%s\n' "$RESTIC_PASSWORD" > /tmp/pw
sleep 30 | sudo restic -r sftp:dev-t3os:/home/dev/backups/restic-minidev --password-file /tmp/pw -o "sftp.command=ssh -F $HOME/.ssh/config -i $HOME/.ssh/id_ed25519_backup -o UserKnownHostsFile=$HOME/.ssh/known_hosts -o BatchMode=yes dev-t3os -s sftp" backup --stdin -q & sleep 6
sudo pkill -9 -x restic; wait || true
[ "$(r list locks --no-lock | wc -l)" -ge 1 ] || fail "no stale lock made"
run; [ $RC = 0 ] && [ "$(r list locks --no-lock | wc -l)" = 0 ] || fail "stale lock: $OUTPUT"
ok "restic killed mid-backup left a lock; next run cleared it and succeeded"

# ---- restore, following docs/services.md ----
run; [ $RC = 0 ] || fail "final backup: $OUTPUT"
echo 'select * from uploads order by k;' | my | sha256sum > /tmp/want.db
echo 'checksum table uploads;' | my >> /tmp/want.db
objects > /tmp/want.obj
[ "$(wc -l < /tmp/want.obj)" = "$(echo 'select count(*) from uploads;' | my)" ] || fail "object listing is incomplete"
sudo cat "$C/backups/home-postgres.sql" | grep -v '^\\\(un\)\?restrict' > /tmp/want.pg
cp "$C/.env" /tmp/want.env; sha256sum "$C/ballast.bin" "$C/cap/docker-compose.yml" /data/coolify/source/.env > /tmp/want.files
sudo sha256sum /data/coolify/ssh/key | tee -a /tmp/want.files >/dev/null

(cd "$C/cap" && docker compose down -v 2>/dev/null)
docker volume ls -q | grep '^cap_' >/dev/null && fail "volumes survived"
rm -rf "$C/ballast.bin" "$C/backups" "$C/.env"; sudo rm -rf /data/coolify/source/.env /data/coolify/ssh/key
cp /tmp/want.env "$C/.env" # on a real rebuild: the password comes from the Mac copy

r restore latest --target $R -q
sudo rsync -a "$R$C/" "$C/"
sudo rsync -a $R/data/coolify/ /data/coolify/
(cd "$C/cap" && docker compose create >/dev/null 2>&1)
sudo rsync -a --delete $R/var/lib/docker/volumes/cap_cap-minio-data/_data/ "$(docker volume inspect -f '{{.Mountpoint}}' cap_cap-minio-data)/"
(cd "$C/cap" && docker compose start mysql minio >/dev/null 2>&1)
wait_cap
sudo cat "$R$C/backups/cap-mysql.sql" | docker exec -i cap-mysql-1 sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot'

{ echo 'select * from uploads order by k;' | my | sha256sum; echo 'checksum table uploads;' | my; } | diff /tmp/want.db - || fail "MySQL differs"
ok "restore: MySQL $(echo 'select count(*) from uploads;' | my) rows, row dump hash and CHECKSUM TABLE identical"
objects | diff /tmp/want.obj - || fail "MinIO differs"
ok "restore: $(wc -l < /tmp/want.obj) MinIO objects read back through the S3 API with identical sha256"
sudo sha256sum -c --quiet /tmp/want.files || fail "files differ"
grep -v '^\\\(un\)\?restrict' "$C/backups/home-postgres.sql" | diff -q /tmp/want.pg - >/dev/null || fail "pg dump differs"
docker rm -fv home-postgres >/dev/null
docker run -d -q --name home-postgres -e POSTGRES_PASSWORD=test postgres:17-alpine >/dev/null
for _ in $(seq 60); do docker exec home-postgres pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 2; done
sudo cat "$R$C/backups/home-postgres.sql" | docker exec -i home-postgres psql -q -U postgres >/dev/null 2>&1
[ "$(echo 'select count(*) from t;' | docker exec -i home-postgres psql -tA -U postgres)" = 100 ] || fail "pg restore"
ok "restore: cloud and Coolify files identical, Postgres loads into an empty server with 100/100 rows"

# every row in the snapshot taken under load has its object
sudo rm -rf $R; r restore "$FIRST" --target $R -q
(cd "$C/cap" && docker compose stop minio >/dev/null 2>&1)
sudo rsync -a --delete $R/var/lib/docker/volumes/cap_cap-minio-data/_data/ "$(docker volume inspect -f '{{.Mountpoint}}' cap_cap-minio-data)/"
(cd "$C/cap" && docker compose start minio >/dev/null 2>&1); wait_cap
sudo cat "$R$C/backups/cap-mysql.sql" | docker exec -i cap-mysql-1 sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot'
ROWS=0; BAD=0
while read -r k sha; do
  ROWS=$((ROWS + 1)); [ "$(mc cat "t/cap/$k" </dev/null | sha256sum | cut -d' ' -f1)" = "$sha" ] || BAD=$((BAD + 1))
done < <(echo 'select k, sha from uploads;' | my)
[ "$BAD" = 0 ] && [ "$ROWS" -gt 22 ] || fail "live snapshot: $BAD of $ROWS rows have no matching object"
ok "snapshot taken under live writes: $ROWS/$ROWS rows have their object, sha256 matches"

# ---- bounded retention ----
echo x > /tmp/x
for d in $(seq 1 60); do r backup -q --time "$(date -d "$d days ago" '+%F %T')" /tmp/x; done
BEFORE=$(r snapshots --json | python3 -c 'import json,sys;print(len(json.load(sys.stdin)))')
run; [ $RC = 0 ] || fail "retention run: $OUTPUT"
AFTER=$(r snapshots --json | python3 -c 'import json,sys;print(len(json.load(sys.stdin)))')
[ "$AFTER" -le 19 ] || fail "retention: $AFTER snapshots"
ok "retention: $BEFORE snapshots (old and new path sets) pruned to $AFTER (14 daily + 4 weekly, plus the oldest)"
r check -q && ok "restic check: repo healthy"
N=$(sudo journalctl --no-pager | grep -c 'RESTIC_PASSWORD=' || true); [ "$N" = 0 ] || fail "password logged $N times"
ok "journal holds no RESTIC_PASSWORD"
run --dry-run; [ $RC = 0 ] || fail "dry run: $OUTPUT"; ok "dry run: $(head -n1 <<< "$OUTPUT")"
echo "--- log lines for the status reader"; tail -n 1 "$LOG"; grep FAILED /tmp/failed.log | tail -n 1

# ---- backup-dev-t3os.sh: fake ssh and restic (no real Dev or restic) ----
bash /opt/scripts/test/backup-dev.sh /opt/scripts/backup-dev-t3os.sh
ok "backup-dev-t3os.sh: success, Dev off, broken read, --auto not due"
echo ALL_PASSED
