#!/usr/bin/env bash
# deploy-repo: deploy a private GitHub repo to https://<subdomain>.<BURROW_DOMAIN> through Coolify (GitHub App source).
# Same subdomain again = redeploy, never a duplicate. Reads COOLIFY_API_TOKEN from ~/cloud/.env and never prints it.
set -euo pipefail
CLOUD="${BURROW_CLOUD_DIR:-$HOME/cloud}"
ENVF="$CLOUD/.env" API=http://127.0.0.1:8000/api/v1
cfg() { local v; v=$(sed -n "s/^$1=['\"]*\([^'\"]*\)['\"]*$/\1/p" "$ENVF" 2>/dev/null | head -1); echo "${!1:-${v:-$2}}"; }
ZONE=$(cfg BURROW_DOMAIN example.com)
MINIDEV_HOST=$(cfg BURROW_MINIDEV_HOST minidev.tailnet.ts.net)
DEFAULT_PROJECT=$(cfg BURROW_COOLIFY_PROJECT default)
SOURCES_URL="http://${MINIDEV_HOST}:8000/sources"

usage() {
  cat <<USAGE
Usage: deploy-repo <owner/repo> <subdomain> [--branch main] [--port 3000] [--project $DEFAULT_PROJECT]
                   [--build-pack railpack|nixpacks|dockerfile] [--env-file <path|->] [--dry-run]
       deploy-repo --list     Coolify apps: name, domain, status, repo
       deploy-repo --check    Coolify API, coolify-proxy, GitHub App install
Creates the app at https://<subdomain>.${ZONE} and deploys it. If that domain already
belongs to a Coolify app for the same repo, it redeploys that app; a different repo exits 1.
--env-file: KEY=value lines (- = stdin) set as build and runtime env vars before the deploy. Values are never printed.
Exit 2: no GitHub App installed yet.
USAGE
}
die() { echo "deploy-repo: $1" >&2; exit "${2:-1}"; }
no_app() {
  echo "deploy-repo: no GitHub App is installed in Coolify, so private repos cannot be cloned." >&2
  echo "Set it up once: $SOURCES_URL -> Add -> GitHub App -> Register Now (then install it on your repos)." >&2
  exit 2
}

MODE=deploy REPO="" SUB="" BRANCH=main PORT=3000 PROJECT="$DEFAULT_PROJECT" PACK=railpack DRY=0 ENV_FILE="" ENVS="" ENV_KEYS=""
while (( $# )); do
  case "$1" in
    --list) MODE=list ;;
    --check) MODE=check ;;
    --dry-run) DRY=1 ;;
    --branch|--port|--project|--build-pack|--env-file)
      [[ $# -ge 2 ]] || die "$1 needs a value"
      case "$1" in --branch) BRANCH=$2 ;; --port) PORT=$2 ;; --project) PROJECT=$2 ;; --build-pack) PACK=$2 ;; --env-file) ENV_FILE=$2 ;; esac
      shift ;;
    -h|--help) usage; exit 0 ;;
    -*) usage >&2; die "unknown option: $1" ;;
    *) if [[ -z $REPO ]]; then REPO=$1; elif [[ -z $SUB ]]; then SUB=$1; else usage >&2; die "too many arguments"; fi ;;
  esac
  shift
done

if [[ $MODE == deploy ]]; then
  [[ -n $REPO && -n $SUB ]] || { usage >&2; die "need <owner/repo> and <subdomain>"; }
  [[ $REPO =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "bad repo '$REPO': use owner/repo"
  [[ $SUB =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] || die "bad subdomain '$SUB': lowercase letters, digits, inner dashes"
  # cloudflared routes these above the *.<ZONE> wildcard, so Coolify would never see them.
  [[ $SUB =~ ^(n8n|demo|www|mcp|x|hooks)$ ]] && die "$SUB.$ZONE is reserved by the tunnel"
  [[ $BRANCH =~ ^[A-Za-z0-9._/-]+$ && $BRANCH != -* && $BRANCH != *..* ]] || die "bad branch '$BRANCH'"
  [[ $PORT =~ ^[0-9]{1,5}$ ]] && (( 10#$PORT >= 1 && 10#$PORT <= 65535 )) || die "bad port '$PORT': 1..65535"
  PORT=$((10#$PORT))
  [[ $PROJECT =~ ^[A-Za-z0-9_.-]+$ ]] || die "bad project '$PROJECT'"
  [[ $PACK =~ ^(railpack|nixpacks|dockerfile)$ ]] || die "bad build pack '$PACK': railpack, nixpacks or dockerfile"
  if [[ -n $ENV_FILE ]]; then
    [[ $ENV_FILE == - || -f $ENV_FILE ]] || die "env file not found: $ENV_FILE"
    [[ $ENV_FILE == - ]] && ENV_FILE=/dev/stdin
    # Same rules as the Control Center parser. The values stay in this variable and reach curl on stdin, never argv.
    ENVS=$(python3 -c '
import json, re, sys
env = {}
for i, line in enumerate(sys.stdin.read().split("\n"), 1):
    line = re.sub(r"^export\s+", "", line.strip())
    if not line or line.startswith("#"):
        continue
    key, eq, value = line.partition("=")
    key, value = key.strip(), value.strip()
    if not eq or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_.]*", key):
        sys.exit(f"deploy-repo: env file line {i}: expected KEY=value")
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\x27\"":
        value = value[1:-1]
    env[key] = value
flags = dict(is_buildtime=True, is_runtime=True, is_preview=False, is_literal=True, is_multiline=False, is_shown_once=False, comment=None)
json.dump({"data": [dict(key=k, value=v, **flags) for k, v in env.items()]}, sys.stdout)
' < "$ENV_FILE") || exit 1
    ENV_KEYS=$(jq -r '[.data[].key] | join(", ")' <<<"$ENVS")
  fi
fi

TOKEN=$(sed -n "s/^COOLIFY_API_TOKEN='\(.*\)'$/\1/p" "$ENVF")
[[ -n $TOKEN ]] || die "COOLIFY_API_TOKEN missing in $ENVF (run coolify-token.sh)"
# The token goes to curl through a file descriptor, so it never shows in argv or ps.
api() { # api METHOD PATH [curl args...]
  local m=$1 p=$2 out; shift 2
  out=$(curl -sS -m 60 --fail-with-body -X "$m" -H @<(printf 'Authorization: Bearer %s\n' "$TOKEN") \
    -H 'Accept: application/json' "$@" "$API$p") || { echo "$out" >&2; die "Coolify API $m $p failed"; }
  echo "$out"
}
env_then_deploy() { # env_then_deploy UUID: bulk-set --env-file vars (reply discarded: it holds the values), then deploy
  if [[ -n $ENV_KEYS ]]; then
    api PATCH "/applications/$1/envs/bulk" -H 'Content-Type: application/json' --data-binary @- <<<"$ENVS" >/dev/null
    echo "Set env vars: $ENV_KEYS"
  fi
  api POST "/deploy?uuid=$1" | jq -r '.deployments[]? | "Deploying \(.resource_uuid): deployment \(.deployment_uuid)"'
}
github_app() { # newest installed, non-public GitHub App uuid, or empty
  api GET /github-apps | jq -r '[.[] | select(.is_public == false and .installation_id != null)] | sort_by(.id) | last | .uuid // empty'
}

case $MODE in
  list)
    api GET /applications | jq -r '["NAME","DOMAIN","STATUS","REPO"], (.[] | [.name, (.fqdn // "-"), .status, (.git_repository // "-")]) | @tsv' | column -t -s $'\t'
    exit 0 ;;
  check)
    ver=$(api GET /version); echo "Coolify API: ok ($ver)"
    state=$(docker inspect -f '{{.State.Status}}' coolify-proxy 2>/dev/null || echo missing)
    ping=$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:80/ping || true)
    echo "coolify-proxy: $state, http://127.0.0.1:80/ping -> $ping"
    [[ $state == running && $ping == 200 ]] || die "coolify-proxy is not serving :80 (see docs/services.md)"
    app=$(github_app); [[ -n $app ]] || no_app
    echo "GitHub App: installed ($app)"
    exit 0 ;;
esac

FQDN="https://$SUB.$ZONE"
# "https://github.com/Owner/Repo.git" and "owner/repo" compare equal.
norm() { local r=${1,,}; r=${r#https://github.com/}; r=${r#http://github.com/}; r=${r#git@github.com:}; r=${r%/}; echo "${r%.git}"; }
apps=$(api GET /applications)  # fail closed: no app list, no create
match=$(jq -r --arg d "$FQDN" --arg h "http://$SUB.$ZONE" \
  'first(.[] | select((.fqdn // "") | split(",") | map(rtrimstr("/")) | (index($d) or index($h)))) // empty | [.uuid, (.git_repository // "")] | @tsv' <<<"$apps")
existing=${match%%$'\t'*} existing_repo=${match#*$'\t'}
if [[ -n $existing ]]; then
  [[ "$(norm "$existing_repo")" == "$(norm "$REPO")" ]] \
    || die "$FQDN already serves ${existing_repo:-another app} (app $existing), not $REPO. Pick another subdomain."
  if (( DRY )); then echo "[dry-run] $FQDN exists (app $existing, $existing_repo): would set env [${ENV_KEYS:-none}], then POST /deploy?uuid=$existing"; exit 0; fi
  env_then_deploy "$existing"
  echo "Watch: http://${MINIDEV_HOST}:8000 -> $FQDN"
  exit 0
fi

server=$(api GET /servers | jq -r '.[] | select(.name == "localhost") | .uuid')
project=$(api GET /projects | jq -r --arg p "$PROJECT" '.[] | select(.name == $p) | .uuid')
[[ -n $server ]] || die "Coolify server 'localhost' not found"
[[ -n $project ]] || die "Coolify project '$PROJECT' not found"
api GET "/projects/$project" | jq -e '.environments[]? | select(.name == "production")' >/dev/null \
  || die "project '$PROJECT' has no 'production' environment"
app=$(github_app)

# is_force_https_enabled=false: the tunnel reaches Traefik over http://localhost:80, so a forced
# HTTPS redirect would loop (TOO_MANY_REDIRECTS). Cloudflare still serves HTTPS to visitors.
payload=$(jq -n --arg project "$project" --arg server "$server" --arg app "${app:-<none installed>}" \
  --arg repo "$REPO" --arg branch "$BRANCH" --arg port "$PORT" --arg pack "$PACK" --arg name "$SUB" --arg fqdn "$FQDN" \
  '{project_uuid: $project, server_uuid: $server, environment_name: "production", github_app_uuid: $app,
    git_repository: $repo, git_branch: $branch, ports_exposes: $port, build_pack: $pack, name: $name,
    domains: $fqdn, is_force_https_enabled: false, instant_deploy: false}')

if (( DRY )); then
  echo "[dry-run] would POST /applications/private-github-app:"; echo "$payload"
  echo "[dry-run] then set env [${ENV_KEYS:-none}] and POST /deploy"
  [[ -n $app ]] || no_app
  exit 0
fi
[[ -n $app ]] || no_app
# instant_deploy=false above: the env vars must land before the first build.
uuid=$(api POST /applications/private-github-app -H 'Content-Type: application/json' --data-binary "$payload" | jq -r '.uuid // empty')
[[ $uuid =~ ^[a-z0-9]{8,40}$ ]] || die "Coolify did not return an app uuid"
echo "Created app $uuid for $FQDN"
env_then_deploy "$uuid"
echo "Watch: http://${MINIDEV_HOST}:8000 (first build takes a few minutes)"
