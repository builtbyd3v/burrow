#!/usr/bin/env bash
# Deploy burrow-ci to ~/cloud/burrow-ci: tests, firewall (root unit), dispatcher + weekly image rebuild (user units),
# CLI on PATH, runner image, and the tunnel route for the webhook host. Only reads ~/cloud/.env, never writes or prints it.
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
SRC="$(cd "$(dirname "$0")" && pwd)"
LIVE="$CLOUD/burrow-ci"
ENVF="$CLOUD/.env"
CF=/etc/cloudflared/config.yml
PORT="${BURROW_CI_PORT:-3044}"
val() { sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "$ENVF" 2>/dev/null | head -1; }
DOMAIN="$(val BURROW_DOMAIN)"
HOOK="${BURROW_CI_HOOK_HOST:-$(val BURROW_CI_HOOK_HOST)}"
HOOK="${HOOK:-hooks.${DOMAIN:?BURROW_DOMAIN missing in $ENVF}}"

cd "$SRC"
npm test >/dev/null

# 1. Firewall first: no job container may start before the jail exists.
sudo -n install -m755 firewall.sh /usr/local/sbin/burrow-ci-firewall
sudo -n install -m644 burrow-ci-firewall.service /etc/systemd/system/burrow-ci-firewall.service
sudo -n systemctl daemon-reload
sudo -n systemctl enable burrow-ci-firewall.service >/dev/null
sudo -n systemctl restart burrow-ci-firewall.service
sudo -n /usr/local/sbin/burrow-ci-firewall check >/dev/null

# 2. Code, CLI, units.
mkdir -p "$LIVE" "$CLOUD/state/burrow-ci" "$CLOUD/secrets" ~/.local/bin
chmod 700 "$CLOUD/state/burrow-ci" "$CLOUD/secrets"
rsync -a --delete src/ "$LIVE/src/"
rsync -a --delete bin/ "$LIVE/bin/"
rsync -a --delete runner/ "$LIVE/runner/"
cp package.json "$LIVE/"
ln -sf "$LIVE/bin/burrow-ci" ~/.local/bin/burrow-ci
docker image inspect burrow-ci-runner:latest >/dev/null 2>&1 || "$LIVE/bin/burrow-ci" build
for u in burrow-ci.service burrow-ci-build.service burrow-ci-build.timer; do install -Dm644 "$u" ~/.config/systemd/user/"$u"; done
systemctl --user daemon-reload
systemctl --user enable burrow-ci.service burrow-ci-build.timer >/dev/null
systemctl --user restart burrow-ci.service
systemctl --user start burrow-ci-build.timer

# 3. Tunnel route above the *.<domain> wildcard (backup first, validate before restart).
if ! sudo -n grep -q "hostname: \"$HOOK\"" "$CF"; then
  sudo -n cp "$CF" "$CF.bak-$(date +%Y%m%d-%H%M%S)-burrow-ci"
  tmp=$(mktemp)
  sudo -n awk -v h="$HOOK" -v p="$PORT" '!done && /hostname: "\*\./ { print "  - hostname: \"" h "\""; print "    service: http://127.0.0.1:" p; done=1 } { print }' "$CF" > "$tmp"
  grep -q "hostname: \"$HOOK\"" "$tmp" || { echo "could not place the tunnel route in $CF" >&2; rm -f "$tmp"; exit 1; }
  sudo -n cloudflared tunnel --config "$tmp" ingress validate >/dev/null
  sudo -n install -m644 "$tmp" "$CF"
  rm -f "$tmp"
  sudo -n systemctl restart cloudflared-minidev.service
fi

for _ in $(seq 20); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/health"; then
    for _ in $(seq 20); do
      if curl -fsS -o /dev/null "https://$HOOK/health"; then echo "burrow-ci is up: 127.0.0.1:$PORT and the tunnel answer /health"; exit 0; fi
      sleep 2
    done
    echo "burrow-ci runs locally, but https://<hook host>/health did not answer within 40 s." >&2; exit 1
  fi
  sleep 1
done
echo "burrow-ci did not answer /health within 20 s." >&2; journalctl --user -u burrow-ci -n 20 --no-pager >&2; exit 1
