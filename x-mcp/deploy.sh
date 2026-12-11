#!/usr/bin/env bash
# Deploy x-mcp/ to ~/cloud/x-mcp/src, (re)start the x-mcp user service, and wait for /health on 127.0.0.1:3043.
# The Cloudflare Tunnel routes https://x.<BURROW_DOMAIN> to 127.0.0.1:3043 (/etc/cloudflared/config.yml).
# Needs X_CLIENT_ID (and X_CLIENT_SECRET for a confidential client) in ~/cloud/.env. Adds X_MCP_TOKEN there if missing,
# without printing it. tokens.json and ledger.db in ~/cloud/x-mcp are left alone.
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIVE="$CLOUD/x-mcp"
ENVF="$CLOUD/.env"
cd "$REPO"
npm test >/dev/null
if ! grep -q '^X_CLIENT_ID=' "$ENVF"; then
  echo "X_CLIENT_ID is missing: add the OAuth 2.0 Client ID from the X developer console to $ENVF, then rerun." >&2
  exit 1
fi
if ! grep -q '^X_MCP_TOKEN=' "$ENVF"; then
  printf 'X_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)" >>"$ENVF"
  echo "Added X_MCP_TOKEN to $ENVF (not printed)."
fi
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
