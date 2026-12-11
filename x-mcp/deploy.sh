#!/usr/bin/env bash
# Deploy x-mcp/ to ~/cloud/x-mcp/src, (re)start the x-mcp user service, and wait for /health on 127.0.0.1:3043.
# The Cloudflare Tunnel routes https://x.<BURROW_DOMAIN> to 127.0.0.1:3043 (/etc/cloudflared/config.yml).
# Needs X_MCP_TOKEN (32 random bytes as hex) in ~/cloud/.env; X tools also need X_CLIENT_ID (plus X_CLIENT_SECRET for a confidential client).
# Only reads that file, never writes it or prints a value. tokens.json and ledger.db in ~/cloud/x-mcp are left alone.
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIVE="$CLOUD/x-mcp"
ENVF="$CLOUD/.env"
cd "$REPO"
npm test >/dev/null
if ! grep -q '^X_MCP_TOKEN=.' "$ENVF"; then
  echo "X_MCP_TOKEN is missing in $ENVF: add it by hand (32 random bytes as hex), then rerun." >&2
  exit 1
fi
grep -q '^X_CLIENT_ID=.' "$ENVF" || echo "Note: X_CLIENT_ID is missing in $ENVF; X tools fail until it is added and npm run login is done." >&2
install -d -m 700 "$LIVE"
rsync -a --delete src/ "$LIVE/src/"
cp package.json "$LIVE/"
install -Dm644 x-mcp.service ~/.config/systemd/user/x-mcp.service
systemctl --user daemon-reload
systemctl --user enable x-mcp.service >/dev/null
systemctl --user restart x-mcp.service
for _ in $(seq 15); do
  if curl -fsS -o /dev/null http://127.0.0.1:3043/health; then
    echo "x-mcp is up: http://127.0.0.1:3043/health -> 200"; exit 0
  fi
  sleep 1
done
echo "x-mcp did not answer /health within 15s." >&2; journalctl --user -u x-mcp -n 20 --no-pager >&2; exit 1
