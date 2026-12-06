import { bad, withAuth } from "@/lib/api";
import { COOLIFY_UUID, coolify, list, message, rec, str } from "@/lib/coolify";
import { buildHead, buildLines, envSecrets, maskValues } from "@/lib/repo";

type Ctx = { params: Promise<{ uuid: string }> };

const text = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

// The build log when the latest deploy failed (the old container may still run) or nothing runs ("Application is not
// running." hides why). Container logs otherwise.
export const GET = withAuth(async (_req: Request, { params }: Ctx) => {
  const { uuid } = await params;
  if (!COOLIFY_UUID.test(uuid)) return bad("invalid application uuid");
  const [run, dep, envs] = await Promise.all([
    coolify(`/applications/${uuid}/logs?lines=80`),
    coolify(`/deployments/applications/${uuid}?take=1`),
    coolify(`/applications/${uuid}/envs`),
  ]);
  // Fail closed: without the env values we cannot mask them, so show nothing.
  if (!envs.ok) return text(`Could not load env vars to mask the log: ${message(envs)}`, 502);
  const secrets = envSecrets(envs.data);
  if (!secrets) return text("Logs hidden: an env var value is hidden or empty in Coolify, so the log cannot be masked. Read it in the Coolify UI.");
  const mask = (s: string) => maskValues(s, secrets);
  const d = list(rec(dep.data).deployments)[0];
  const head = d ? buildHead(str(d.status), str(d.created_at)) : "";
  const runtime = run.ok ? str(rec(run.data).logs).trim() : "";
  if (runtime && !(d && str(d.status) === "failed")) return text(mask(head ? `${head}\n\n${runtime}` : runtime));
  if (d) return text(mask(`${head}\n\n${buildLines(d.logs).join("\n") || "(no build output yet)"}`));
  return run.ok ? text("(no log lines)") : text(message(run), 502);
});
