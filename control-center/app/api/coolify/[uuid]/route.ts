import { bad, json, readBody, withAuth } from "@/lib/api";
import { COOLIFY_UUID, coolify, message, rec, setEnvs, str, withErrors } from "@/lib/coolify";
import { parseEnv, sanitizeEnvList, subOf, validateAppPatch } from "@/lib/repo";
import type { AppDetail } from "@/lib/types";

type Ctx = { params: Promise<{ uuid: string }> };

const fail = (error: string, status = 502) => json({ ok: false, error }, status);

// Settings plus env key names. Fields are picked one by one: the Coolify reply also holds webhook secrets.
export const GET = withAuth(async (_req: Request, { params }: Ctx) => {
  const { uuid } = await params;
  if (!COOLIFY_UUID.test(uuid)) return bad("invalid application uuid");
  const [app, envs] = await Promise.all([coolify(`/applications/${uuid}`), coolify(`/applications/${uuid}/envs`)]);
  if (!app.ok) return fail(message(app), app.status === 404 ? 404 : 502);
  if (!envs.ok) return fail(`Could not load env vars: ${message(envs)}`);
  const a = rec(app.data);
  const domains = str(a.fqdn);
  const detail: AppDetail = {
    uuid,
    name: str(a.name),
    subdomain: subOf(domains),
    domains,
    git_repository: str(a.git_repository),
    git_branch: str(a.git_branch),
    build_pack: str(a.build_pack),
    ports_exposes: str(a.ports_exposes),
    base_directory: str(a.base_directory),
    build_command: str(a.build_command),
    start_command: str(a.start_command),
    status: str(a.status),
  };
  return json({ app: detail, envs: sanitizeEnvList(envs.data) });
});

// Settings, then env vars (so a redeploy sees both), then the optional redeploy.
export const PATCH = withAuth(async (req: Request, { params }: Ctx) => {
  const { uuid } = await params;
  if (!COOLIFY_UUID.test(uuid)) return bad("invalid application uuid");
  const b = await readBody(req);
  if (!b) return bad("JSON body required");
  const { patch, error } = validateAppPatch(b);
  if (error) return bad(error);
  const envText = b.envText ?? "";
  if (typeof envText !== "string" || envText.length > 65_536) return bad("envText must be text up to 64 KB");
  const { entries: env, error: envError } = parseEnv(envText);
  if (envError) return bad(envError);
  const redeploy = b.redeploy === true;

  const done: string[] = [];
  if (Object.keys(patch).length) {
    const r = await coolify(`/applications/${uuid}`, "PATCH", patch);
    if (!r.ok) return fail(`Settings not saved: ${withErrors(r)}`, r.status === 422 || r.status === 409 ? 422 : 502);
    done.push("Settings saved");
  }
  const envErr = await setEnvs(uuid, env);
  if (envErr) return fail(done.length ? `Settings saved. ${envErr}` : envErr);
  if (env.length) done.push(`${env.length} env var${env.length === 1 ? "" : "s"} set`);
  if (redeploy) {
    const d = await coolify(`/deploy?uuid=${uuid}`, "POST");
    if (!d.ok) return fail(`${done.length ? `${done.join(", ")}. ` : ""}Redeploy failed: ${message(d)}`);
    done.push("redeploying");
  }
  return json({ ok: true, message: done.length ? `${done.join(", ")}.` : "Nothing to change.", redeployed: redeploy });
});

// Coolify queues the cleanup: container, volumes, proxy config, and unused images (its after-stop cleanup).
export const DELETE = withAuth(async (_req: Request, { params }: Ctx) => {
  const { uuid } = await params;
  if (!COOLIFY_UUID.test(uuid)) return bad("invalid application uuid");
  const r = await coolify(`/applications/${uuid}?delete_configurations=true&delete_volumes=true&docker_cleanup=true`, "DELETE");
  if (!r.ok) return fail(message(r), r.status === 404 ? 404 : 502);
  return json({ ok: true, message: "Deleted" });
});
