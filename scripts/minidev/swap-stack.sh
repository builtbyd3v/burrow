#!/usr/bin/env bash
# Move a compose stack between MiniDev (~/cloud/<stack>) and Dev WSL2 (~/cloud/<stack>).
# Bind-mounted dirs inside the stack folder travel; named volumes do not. ~/cloud/.env never leaves MiniDev.
# Down covers every profile; up -d starts only default-profile services.
# Exit 2: Dev :2222 closed (off or Performance Mode).
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "$CLOUD/.env" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
DEV_HOST=$(cfg BURROW_DEV_HOST dev.tailnet.ts.net)
DEV_USER=$(cfg BURROW_DEV_USER dev)
usage() { echo "Usage: swap-stack.sh <stack> <to-dev|to-minidev> [--dry-run]"; }
STACK='' DIR='' DRY=0
for a in "$@"; do case $a in --dry-run) DRY=1 ;; -h|--help) usage; exit 0 ;; to-dev|to-minidev) DIR=$a ;; -*) usage >&2; exit 1 ;; *) STACK=$a ;; esac; done
[[ -n $DIR && $STACK =~ ^[A-Za-z0-9_-][A-Za-z0-9._-]*$ ]] || { usage >&2; exit 1; }
if ! nc -z -w 2 "$DEV_HOST" 2222 >/dev/null 2>&1; then
  echo "Dev :2222 closed (off or Performance Mode); not swapping." >&2; exit 2
fi
L="$CLOUD/$STACK" R="/home/$DEV_USER/cloud/$STACK"
RSH="ssh -p 2222 -i $HOME/.ssh/id_ed25519_backup -o IdentitiesOnly=yes -o BatchMode=yes -o UserKnownHostsFile=$HOME/.ssh/known_hosts"
REMOTE="${DEV_USER}@${DEV_HOST}"
lenv=(--env-file "$CLOUD/.env"); [ -f "$L/.env" ] && lenv+=(--env-file "$L/.env")
ldc() { (cd "$L" && docker compose "${lenv[@]}" "$@"); }
rdc() { $RSH $REMOTE "cd $R && docker compose $*"; }
rs() { sudo rsync -a --delete --mkpath --rsync-path="sudo rsync" -e "$RSH" "$@"; }
if [ $DIR = to-dev ]; then SRC=$L/ DST=$REMOTE:$R/; down() { ldc --profile '*' down; }; up() { rdc up -d; }; undo() { ldc up -d; }
else SRC=$REMOTE:$R/ DST=$L/; down() { rdc "--profile '*' down"; }; up() { ldc up -d; }; undo() { rdc up -d; }; fi

# Preflight (read-only)
if [ $DIR = to-dev ]; then [ -d "$L" ] || { echo "No $L on MiniDev; nothing to move." >&2; exit 1; }; ldc config -q; vols=$(ldc --profile '*' config --volumes); else $RSH $REMOTE "test -d $R" || { echo "No $R on Dev; nothing to move." >&2; exit 1; }; vols=$(rdc "--profile '*' config --volumes"); fi
$RSH $REMOTE "docker compose version" >/dev/null
[ -n "$vols" ] && echo "WARNING: named volumes stay behind: $(echo $vols)"
if [ $DRY = 1 ]; then
  echo "[dry-run] $STACK $DIR: rsync changes ($SRC -> $DST):"
  rs -n -i "$SRC" "$DST" | sed 's/^/  /'
  echo "[dry-run] would: compose down on source, rsync, compose up -d on target (source restarts if that fails)"
  exit 0
fi
down
if rs "$SRC" "$DST" && up; then echo "swapped $STACK $DIR"; else echo "swap failed; restarting source" >&2; undo; exit 1; fi
