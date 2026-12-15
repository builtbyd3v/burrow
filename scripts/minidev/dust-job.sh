#!/usr/bin/env bash
# One make_3d_model job for burrow-mcp. Sends ~/cloud/dust/<id>/prompt.txt over stdin to `dust job` on Dev (or the Mac),
# copies model.glb, program.py and receipt.json back, then writes result.json: {"ok":true,"host":...} or {"ok":false,"error":...}.
# Usage: dust-job.sh <uuid> dev|mac (burrow-mcp starts it with systemd-run). Job folders older than 7 days are deleted.
set -uo pipefail
id=${1:-} host=${2:-}
root="${BURROW_CLOUD_DIR:-$HOME/cloud}/dust" out="$root/${1:-x}"
[[ $id =~ ^[0-9a-f-]{36}$ && -f $out/prompt.txt ]] || { echo "usage: dust-job.sh <uuid> dev|mac (needs $out/prompt.txt)" >&2; exit 2; }
case $host in
  dev) remote=dev-d cmd=dust ;;
  mac) remote=mac cmd='~/.local/bin/dust' ;;
  *) echo "host must be dev or mac" >&2; exit 2 ;;
esac
finish() {
  python3 -c 'import json, sys; json.dump({"ok": sys.argv[1] == "ok", "host": sys.argv[2], "error": sys.argv[3]}, sys.stdout)' \
    "$1" "$host" "${2:-}" >"$out/result.json.tmp" && mv "$out/result.json.tmp" "$out/result.json"
}
ssh=(ssh -o BatchMode=yes -o ConnectTimeout=10 "$remote")
tmp="/tmp/dust-$id"
if ! log=$(timeout 1200 "${ssh[@]}" "$cmd job $tmp" <"$out/prompt.txt" 2>&1); then
  finish fail "Dust on $host failed: ${log: -1500}"; exit 1
fi
if ! scp -q -o BatchMode=yes "$remote:$tmp/model.glb" "$remote:$tmp/program.py" "$remote:$tmp/receipt.json" "$out/"; then
  finish fail "Copying the model back from $host failed."; exit 1
fi
"${ssh[@]}" "rm -rf $tmp"
finish ok
find "$root" -mindepth 1 -maxdepth 1 -type d -mtime +7 -exec rm -rf {} +
