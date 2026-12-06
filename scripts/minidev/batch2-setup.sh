#!/usr/bin/env bash
# Batch 2 setup for MiniDev. Idempotent: preserves .env and SearXNG secret_key.
set -euo pipefail
C="${BURROW_CLOUD_DIR:-$HOME/cloud}"
RUN_USER="${USER:-$(id -un)}"
mkdir -p "$C/batch2-sandboxes/searxng" "$C/scripts" "$C/logs"

# .env (secrets stay here, 600)
touch "$C/.env"; chmod 600 "$C/.env"
grep -q '^NTFY_TOPIC=' "$C/.env" || echo "NTFY_TOPIC=\"minidev-$(openssl rand -hex 12)\"" >> "$C/.env"
grep -q '^HEALTHCHECKS_PING_URL=' "$C/.env" || echo 'HEALTHCHECKS_PING_URL=""' >> "$C/.env"

# SearXNG settings, keep existing secret_key
S="$C/batch2-sandboxes/searxng/settings.yml"
KEY=$( [ -f "$S" ] && sed -n 's/^ *secret_key: *"\([0-9a-f]\{64\}\)".*/\1/p' "$S" || true )
[ -n "$KEY" ] || KEY=$(openssl rand -hex 32)
# SearXNG chowns ./searxng to uid 977 on start, so write via sudo and only on change
NEW=$(cat <<EOF
use_default_settings: true
server:
  secret_key: "$KEY"
  limiter: false
  image_proxy: false
search:
  formats:
    - html
    - json
EOF
)
if [ "$(cat "$S" 2>/dev/null)" != "$NEW" ]; then printf '%s\n' "$NEW" | sudo tee "$S" >/dev/null; sudo chmod 644 "$S"; fi

cat > "$C/batch2-sandboxes/docker-compose.yml" <<'EOF'
# Batch 2 sandboxes. Tailscale/LAN only: never route these through cloudflared.
x-logging: &logging
  driver: json-file
  options: { max-size: "10m", max-file: "3" }

services:
  searxng:
    image: searxng/searxng:latest
    container_name: searxng
    restart: unless-stopped
    ports: ["8888:8080"]
    volumes: ["./searxng:/etc/searxng:rw"]
    environment: ["SEARXNG_BASE_URL=http://${BURROW_MINIDEV_HOST:-minidev.tailnet.ts.net}:8888/"]
    mem_limit: 512m
    cpus: 1.0
    logging: *logging

  browserless:
    image: ghcr.io/browserless/chromium:latest
    container_name: browserless
    restart: unless-stopped
    ports: ["3010:3000"]
    shm_size: "2g"
    environment: ["CONCURRENT=3", "QUEUED=5", "TIMEOUT=60000"]
    mem_limit: 2560m
    cpus: 2.0
    logging: *logging

  webtop:
    image: lscr.io/linuxserver/webtop:ubuntu-xfce
    container_name: webtop
    restart: "no"
    profiles: ["on-demand"]
    ports: ["3020:3000"]
    shm_size: "1g"
    environment: ["PUID=1000", "PGID=1000", "TZ=America/New_York"]
    volumes: ["webtop_config:/config"]
    mem_limit: 2048m
    cpus: 2.0
    logging: *logging

volumes:
  webtop_config:
EOF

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
