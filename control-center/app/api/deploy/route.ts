import { bad, json, matches, oneOf, readBody, withAuth } from "@/lib/api";
import { COOLIFY_UUID, coolify, githubApp, list, message, rec, setEnvs, str } from "@/lib/coolify";
import { type EnvEntry, RESERVED, ZONE, findExisting, normRepo, parseEnv } from "@/lib/repo";

const BUILD_PACKS = ["railpack", "nixpacks", "static", "dockerfile", "dockercompose"] as const;
const SOURCES = ["github-app", "public"] as const;
const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PUBLIC_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?$/;

// Env vars first, so the build sees them, then deploy.
async function envsThenDeploy(uuid: string, env: EnvEntry[]): Promise<string | null> {
  const err = await setEnvs(uuid, env);
  if (err) return err;
  const d = await coolify(`/deploy?uuid=${uuid}`, "POST");
  return d.ok ? null : message(d);
}

export const POST = withAuth(async (req: Request) => {
  const b = await readBody(req);
  if (!b) return bad("JSON body required");
  const { gitRepository, gitBranch, subdomain, buildPack, projectUuid, serverUuid } = b;
  const port = b.portsExposes ?? "3000";
  const source = b.source ?? (matches(gitRepository, SLUG) ? "github-app" : "public");
  if (!oneOf(source, SOURCES)) return bad(`source must be one of ${SOURCES.join(", ")}`);
  if (!matches(gitRepository, source === "public" ? PUBLIC_URL : SLUG))
    return bad(source === "public" ? "gitRepository must be https://github.com/<owner>/<repo>" : "gitRepository must be owner/repo");
  if (!matches(gitBranch, /^[\w./-]{1,100}$/) || gitBranch.startsWith("-") || gitBranch.includes("..")) return bad("invalid gitBranch");
  if (!matches(subdomain, /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/) || subdomain.length > 63) return bad("subdomain: lowercase letters, digits, inner dashes");
  if (RESERVED.includes(subdomain)) return bad(`${subdomain}.${ZONE} is reserved by the tunnel`);
  if (!oneOf(buildPack, BUILD_PACKS)) return bad(`buildPack must be one of ${BUILD_PACKS.join(", ")}`);
  if (!matches(projectUuid, COOLIFY_UUID) || !matches(serverUuid, COOLIFY_UUID)) return bad("invalid projectUuid or serverUuid");
  if (!matches(port, /^\d{1,5}$/) || +port < 1 || +port > 65535) return bad("portsExposes must be a port number (1-65535)");
  const envText = b.envText ?? "";
  if (typeof envText !== "string" || envText.length > 65_536) return bad("envText must be text up to 64 KB");
  const { entries: env, error: envError } = parseEnv(envText);
  if (envError) return bad(envError);
  const withEnv = env.length ? ` with ${env.length} env var${env.length === 1 ? "" : "s"}` : "";

  const url = `https://${subdomain}.${ZONE}`;
  // Fail closed: if we cannot list apps we cannot rule out a duplicate, so never create blind.
  const apps = await coolify("/applications");
  if (!apps.ok) return json({ ok: false, error: `Could not list Coolify apps: ${message(apps)}` }, 502);
  const existing = findExisting(list(apps.data).map((a) => ({ uuid: str(a.uuid), fqdn: str(a.fqdn), repo: str(a.git_repository) })), subdomain);
  if (existing) {
    if (normRepo(existing.repo) !== normRepo(gitRepository))
      return json({ ok: false, error: `${subdomain}.${ZONE} already serves ${existing.repo || "another app"}. Pick another subdomain.` }, 409);
    if (!COOLIFY_UUID.test(existing.uuid)) return json({ ok: false, error: "Coolify returned an invalid app uuid" }, 502);
    const err = await envsThenDeploy(existing.uuid, env);
    if (err) return json({ ok: false, error: err }, 502);
    return json({ ok: true, redeployed: true, uuid: existing.uuid, url, envKeys: env.length, output: `Redeploying ${url}${withEnv}` });
  }

  const common = {
    project_uuid: projectUuid,
    server_uuid: serverUuid,
    environment_name: "production",
    git_repository: gitRepository,
    git_branch: gitBranch,
    build_pack: buildPack,
    ports_exposes: port,
    name: subdomain,
    domains: url,
    // The tunnel reaches Traefik over http://localhost:80, so a forced HTTPS redirect would loop. Cloudflare serves HTTPS.
    is_force_https_enabled: false,
    // Deploy after the env vars land, so the first build already has them.
    instant_deploy: false,
  };
  let created;
  if (source === "github-app") {
    const { res, app } = await githubApp();
    if (!res.ok) return json({ ok: false, error: `Could not list GitHub Apps: ${message(res)}` }, 502);
    if (!app) return json({ ok: false, error: "No GitHub App installed in Coolify (Sources -> Add -> GitHub App)." }, 422);
    created = await coolify("/applications/private-github-app", "POST", { ...common, github_app_uuid: app.uuid });
  } else {
    created = await coolify("/applications/public", "POST", common);
  }
  const uuid = str(rec(created.data).uuid);
  if (!created.ok || !COOLIFY_UUID.test(uuid)) return json({ ok: false, error: message(created), detail: created.data }, created.status === 502 ? 502 : 422);
  const err = await envsThenDeploy(uuid, env);
  if (err) return json({ ok: false, uuid, error: `Created ${uuid}, not deployed: ${err}` }, 502);
  return json({ ok: true, redeployed: false, uuid, url, envKeys: env.length, output: `Created ${uuid}, deploying ${url}${withEnv}` });
});
