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
