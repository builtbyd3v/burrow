#!/usr/bin/env bash
# Deploy this repo to the live MiniDev tree: control-center/ -> ~/cloud/control-center/, scripts/minidev/ -> ~/cloud/scripts/.
# Builds in the repo FIRST: a failed install or build exits before live is touched, so the running service keeps serving.
# Then ships source + node_modules + .next (no live rebuild), restarts home-control-center.service and checks HTTP 200.
# Never touches ~/cloud/.env or the compose stacks.
set -euo pipefail
case "${1:-}" in
  --dry-run) N=-n ;;
  '') N='' ;;
  *) echo "Usage: deploy-control-center.sh [--dry-run]" >&2; exit 1 ;;
esac
REPO="${BURROW_REPO_DIR:-$HOME/code/burrow}"
LIVE="${BURROW_CLOUD_DIR:-$HOME/cloud}"
if [ -z "$N" ]; then
  # Export only non-secret public host/domain keys so Next.js bakes NEXT_PUBLIC_* into the client bundle.
  if [ -f "$LIVE/.env" ]; then
    while IFS='=' read -r k v; do
      v="${v%$'\r'}"; v="${v%\"}"; v="${v#\"}"; v="${v%\'}"; v="${v#\'}"
      export "$k=$v"
    done < <(grep -E '^(NEXT_PUBLIC_[A-Z0-9_]+|BURROW_(DOMAIN|MINIDEV_HOST|DEV_HOST))=' "$LIVE/.env" || true)
  fi
  cd "$REPO/control-center"
  npm ci --no-audit --no-fund
  npm run build
fi
# --delete only inside control-center/; excluded paths (.env*, build cache) are never deleted on the live side.
rsync -ai --no-perms $N --delete --exclude '.env*' --exclude .next/cache --exclude .next/dev --exclude tsconfig.tsbuildinfo \
  "$REPO/control-center/" "$LIVE/control-center/"
rsync -ai --no-perms $N "$REPO/scripts/minidev/" "$LIVE/scripts/"
[ -z "$N" ] || exit 0
sudo systemctl restart home-control-center.service
for _ in $(seq 30); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3030 || true)" = 200 ] && { echo "Control Center is up (HTTP 200)."; exit 0; }
  sleep 1
done
echo "Control Center did not answer HTTP 200 within 30s of restart." >&2; exit 1
