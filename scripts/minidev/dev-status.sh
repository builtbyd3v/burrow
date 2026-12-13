#!/usr/bin/env bash
# Read-only Dev state from TCP probes (:22 Windows sshd, :2222 WSL2 sshd). Never touches wsl.exe.
set -euo pipefail
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
H=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
up() { if nc -z -w 2 "$H" "$1" >/dev/null 2>&1; then echo true; else echo false; fi; }
# Both probes at once: an unreachable Dev costs one 2 s timeout, not two.
exec 3< <(up 22); l=$(up 2222); w=$(cat <&3)
if [ "$l" = true ]; then s=work; elif [ "$w" = true ]; then s=performance; else s=offline; fi
printf '{"state":"%s","win22":%s,"wsl2222":%s,"checkedAt":"%s"}\n' "$s" "$w" "$l" "$(date -u +%FT%TZ)"
