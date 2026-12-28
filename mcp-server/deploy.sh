#!/usr/bin/env bash
# Deploy mcp-server/ to ~/cloud/burrow-mcp, (re)start the burrow-mcp user service, and expose it on Tailscale :3040.
# The Cloudflare Tunnel also routes https://mcp.<BURROW_DOMAIN> to 127.0.0.1:3041 (/etc/cloudflared/config.yml).
# Needs BURROW_MCP_TOKEN in ~/cloud/.env. Only reads that file, never writes it or prints a value.
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
REPO="${BURROW_REPO_DIR:-$HOME/code/burrow}/mcp-server"
LIVE="$CLOUD/burrow-mcp"
ENVF="$CLOUD/.env"
MINIDEV_HOST="${BURROW_MINIDEV_HOST:-$(sed -n "s/^BURROW_MINIDEV_HOST=['\"]*\([^'\"]*\)['\"]*$/\1/p" "$ENVF" 2>/dev/null | head -1)}"
MINIDEV_HOST="${MINIDEV_HOST:-minidev.tailnet.ts.net}"
cd "$REPO"
npm test >/dev/null
if ! grep -q '^BURROW_MCP_TOKEN=' "$ENVF"; then
  echo "BURROW_MCP_TOKEN is missing: add it to $ENVF by hand (32 random bytes as hex), then rerun." >&2
  exit 1
fi
mkdir -p "$LIVE"
rsync -a --delete src/ "$LIVE/src/"
cp package.json "$LIVE/"
install -Dm644 burrow-mcp.service ~/.config/systemd/user/burrow-mcp.service
systemctl --user daemon-reload
systemctl --user enable burrow-mcp.service >/dev/null
systemctl --user restart burrow-mcp.service
for _ in $(seq 15); do
  if curl -fsS -o /dev/null http://127.0.0.1:3041/health; then
    (cd /mnt/c && tailscale serve --bg --https=3040 http://127.0.0.1:3041 >/dev/null)
    echo "burrow-mcp is up: http://127.0.0.1:3041/health -> 200, Tailscale https://${MINIDEV_HOST}:3040/mcp"; exit 0
  fi
  sleep 1
done
echo "burrow-mcp did not answer /health within 15s." >&2; journalctl --user -u burrow-mcp -n 20 --no-pager >&2; exit 1
