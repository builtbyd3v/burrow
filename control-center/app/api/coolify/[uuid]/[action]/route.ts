import { bad, json, oneOf, withAuth } from "@/lib/api";
import { COOLIFY_UUID, coolify, message } from "@/lib/coolify";

type Ctx = { params: Promise<{ uuid: string; action: string }> };

export const POST = withAuth(async (_req: Request, { params }: Ctx) => {
  const { uuid, action } = await params;
  if (!COOLIFY_UUID.test(uuid)) return bad("invalid application uuid");
  if (!oneOf(action, ["start", "stop", "restart"] as const)) return bad("action must be start, stop or restart");
  const r = await coolify(`/applications/${uuid}/${action}`, "POST");
  return json({ ok: r.ok, output: message(r) }, r.ok ? 200 : 502);
});
