#!/usr/bin/env bash
# Silent-failure alerts: Windows SSD >= 85% and cloudflared-minidev down. Never print the topic.
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
set -a; . "$CLOUD/.env"; set +a
DOMAIN="${BURROW_DOMAIN:-example.com}"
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
if [ -f /tmp/burrow-performance-mode ]; then mode=performance; else mode=work; fi
if systemctl is-active --quiet cloudflared-minidev; then tunnel=active; else tunnel=inactive; fi

case "${1:-}" in
  --dry-run)
    echo "/mnt/c (Windows SSD): ${disk}% (alert at ${THRESH}%)"
    echo "/ (WSL2): ${root}%"
    echo "minidev mode: $mode"
    echo "cloudflared-minidev: $tunnel"
    echo "healthchecks ping: $([ -n "${HEALTHCHECKS_PING_URL:-}" ] && echo configured || echo not set)"
    exit 0 ;;
  --test)
    code=$(send "MiniDev alerts armed" "MiniDev alerts armed" default)
    echo "ntfy test HTTP $code"; [ "$code" = 200 ]; exit ;;
esac

[ "$disk" -ge "$THRESH" ] && alert disk "MiniDev disk ${disk}%" "Windows SSD /mnt/c is at ${disk}% (WSL2 / at ${root}%)."
if [ "$mode" = work ]; then
  [ "$tunnel" = active ] || alert tunnel "MiniDev tunnel down" "cloudflared-minidev is $tunnel: *.${DOMAIN} is offline."
fi
if [ -n "${HEALTHCHECKS_PING_URL:-}" ]; then curl -fsS -m 5 -o /dev/null "$HEALTHCHECKS_PING_URL" || echo "healthchecks ping failed" >&2; fi
echo "ok: mode $mode, disk ${disk}%, tunnel $tunnel"
