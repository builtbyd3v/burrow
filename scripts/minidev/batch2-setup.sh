#!/usr/bin/env bash
# Bootstrap for MiniDev: .env alert keys, cleanup and health scripts, systemd timers. Idempotent.
set -euo pipefail
C="${BURROW_CLOUD_DIR:-$HOME/cloud}"
RUN_USER="${USER:-$(id -un)}"
mkdir -p "$C/scripts" "$C/logs"

# .env (secrets stay here, 600)
touch "$C/.env"; chmod 600 "$C/.env"
grep -q '^NTFY_TOPIC=' "$C/.env" || echo "NTFY_TOPIC=\"minidev-$(openssl rand -hex 12)\"" >> "$C/.env"
grep -q '^HEALTHCHECKS_PING_URL=' "$C/.env" || echo 'HEALTHCHECKS_PING_URL=""' >> "$C/.env"

cat > "$C/scripts/docker-weekly-cleanup.sh" <<'EOF'
#!/usr/bin/env bash
# Weekly prune of images and build cache older than 7 days. Never touches volumes or containers.
set -euo pipefail
LOG="${BURROW_CLOUD_DIR:-$HOME/cloud}/logs/cleanup.log"
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1
{
  echo "=== $(date -Is) cleanup start (dry-run=$DRY)"
  df -h / /mnt/c
  if [ "$DRY" = 1 ]; then
    echo "would run: docker image prune -af --filter until=168h; docker builder prune -af --filter until=168h"
  else
    docker image prune -af --filter "until=168h"
    docker builder prune -af --filter "until=168h"
  fi
  echo "--- after"
  df -h / /mnt/c
} >> "$LOG" 2>&1
[ "$DRY" = 1 ] && tail -n 20 "$LOG" || true
EOF

cat > "$C/scripts/health-alert.sh" <<'EOF'
#!/usr/bin/env bash
# Silent-failure alerts: Windows SSD >= 85% and cloudflared-minidev down. Never print the topic.
set -euo pipefail
set -a; . "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env"; set +a
: "${NTFY_TOPIC:?NTFY_TOPIC missing in .env}"
URL="https://ntfy.sh/$NTFY_TOPIC"
THRESH=85; LIMIT=43200

send() { # title, message, priority -> prints HTTP code
  curl -sS -m 10 -o /dev/null -w '%{http_code}' -H "Title: $1" -H "Priority: $3" -H "Tags: warning" -d "$2" "$URL" || echo 000
}
alert() { # stamp, title, message
  local stamp="/tmp/home-cloud-alert-$1.stamp" now; now=$(date +%s)
  if [ -f "$stamp" ] && [ $(( now - $(cat "$stamp") )) -lt $LIMIT ]; then echo "$1: rate-limited"; return; fi
  if [ "$(send "$2" "$3" high)" = 200 ]; then echo "$now" > "$stamp"; echo "$1: alert sent"; else echo "$1: alert send FAILED" >&2; fi
}

disk=$(df -P /mnt/c | awk 'NR==2 {gsub("%",""); print $5}')
root=$(df -P / | awk 'NR==2 {gsub("%",""); print $5}')
if systemctl is-active --quiet cloudflared-minidev; then tunnel=active; else tunnel=inactive; fi

case "${1:-}" in
  --dry-run)
    echo "/mnt/c (Windows SSD): ${disk}% (alert at ${THRESH}%)"
    echo "/ (WSL2): ${root}%"
    echo "cloudflared-minidev: $tunnel"
    echo "healthchecks ping: $([ -n "${HEALTHCHECKS_PING_URL:-}" ] && echo configured || echo not set)"
    exit 0 ;;
  --test)
    code=$(send "MiniDev alerts armed" "MiniDev alerts armed" default)
    echo "ntfy test HTTP $code"; [ "$code" = 200 ]; exit ;;
esac

[ "$disk" -ge "$THRESH" ] && alert disk "MiniDev disk ${disk}%" "Windows SSD /mnt/c is at ${disk}% (WSL2 / at ${root}%)."
[ "$tunnel" = active ] || alert tunnel "MiniDev tunnel down" "cloudflared-minidev is $tunnel: *.${BURROW_DOMAIN:-example.com} is offline."
if [ -n "${HEALTHCHECKS_PING_URL:-}" ]; then curl -fsS -m 5 -o /dev/null "$HEALTHCHECKS_PING_URL" || echo "healthchecks ping failed" >&2; fi
echo "ok: disk ${disk}%, tunnel $tunnel"
EOF
chmod +x "$C/scripts/"*.sh

# systemd units
U=/etc/systemd/system
sudo tee "$U/home-cloud-cleanup.service" >/dev/null <<EOF
[Unit]
Description=Home cloud weekly Docker image/build-cache prune
Wants=docker.service
After=docker.service

[Service]
Type=oneshot
User=$RUN_USER
ExecStart=$C/scripts/docker-weekly-cleanup.sh
EOF
sudo tee "$U/home-cloud-cleanup.timer" >/dev/null <<'EOF'
[Unit]
Description=Weekly home cloud Docker cleanup

[Timer]
OnCalendar=Sun *-*-* 04:00:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
sudo tee "$U/home-cloud-health.service" >/dev/null <<EOF
[Unit]
Description=Home cloud silent-failure alerts (ntfy)
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=$RUN_USER
ExecStart=$C/scripts/health-alert.sh
EOF
sudo tee "$U/home-cloud-health.timer" >/dev/null <<'EOF'
[Unit]
Description=Home cloud health check every 15 min

[Timer]
OnBootSec=5min
OnUnitActiveSec=15min
Persistent=true

[Install]
WantedBy=timers.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now home-cloud-cleanup.timer home-cloud-health.timer
echo SETUP_DONE
