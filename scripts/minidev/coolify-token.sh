#!/usr/bin/env bash
# Token holds '|', so it is stored single-quoted (safe for bash 'source' and compose --env-file).
# Enable the Coolify API and store a scoped token + Control Center password in ~/cloud/.env. Prints no secrets.
set -euo pipefail
ENVF="${BURROW_CLOUD_DIR:-$HOME/cloud}/.env" API=http://127.0.0.1:8000/api/v1
umask 077
before=$(cut -d= -f1 "$ENVF" | sort)
setkey() { # setkey KEY VALUE: replace or append, keep every other line
  local tmp; tmp=$(mktemp "$ENVF.XXXX")
  awk -v k="$1" -v v="$2" -F= '$1==k{print k"="v; f=1; next} {print} END{if(!f) print k"="v}' "$ENVF" > "$tmp"
  chmod 600 "$tmp"; mv "$tmp" "$ENVF"
}
tinker() { docker exec coolify php artisan tinker --execute="$1"; }

tinker '$s = App\Models\InstanceSettings::get(); $s->is_api_enabled = true; $s->save(); echo "api_enabled=" . var_export($s->fresh()->is_api_enabled, true) . PHP_EOL;'

tok=$(sed -n "s/^COOLIFY_API_TOKEN='\\(.*\\)'$/\\1/p" "$ENVF")
if [ -n "$tok" ] && [ "$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $tok" $API/version)" = 200 ]; then
  echo "COOLIFY_API_TOKEN: existing token valid, kept"
else
  tok=$(tinker '$u = App\Models\User::find(0); $u->tokens()->where("name", "control-center")->delete(); echo $u->createToken("control-center", ["read", "read:sensitive", "write", "deploy"], null, 0)->plainTextToken;' | tail -1)
  [[ $tok =~ ^[0-9]+\|.+ ]] || { echo "token creation failed" >&2; exit 1; }
  setkey COOLIFY_API_TOKEN "'$tok'"; echo "COOLIFY_API_TOKEN: stored"
fi
if grep -q '^CONTROL_CENTER_PASSWORD=' "$ENVF"; then echo "CONTROL_CENTER_PASSWORD: exists, kept"
else setkey CONTROL_CENTER_PASSWORD "$(openssl rand -hex 12)"; echo "CONTROL_CENTER_PASSWORD: stored"; fi

after=$(cut -d= -f1 "$ENVF" | sort)
echo "keys removed: $(comm -23 <(echo "$before") <(echo "$after") | xargs echo)"
echo "keys added:   $(comm -13 <(echo "$before") <(echo "$after") | xargs echo)"
stat -c "env mode: %a" "$ENVF"
