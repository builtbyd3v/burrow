import { bad, json, withAuth } from "@/lib/api";
import { COOLIFY_UUID, coolify, list, message, str } from "@/lib/coolify";

type Ctx = { params: Promise<{ uuid: string; envUuid: string }> };

// Removes the key and its preview twin (Coolify keeps one per key), so no copy of the value stays behind.
export const DELETE = withAuth(async (_req: Request, { params }: Ctx) => {
  const { uuid, envUuid } = await params;
  if (!COOLIFY_UUID.test(uuid) || !COOLIFY_UUID.test(envUuid)) return bad("invalid uuid");
  const envs = await coolify(`/applications/${uuid}/envs`);
  if (!envs.ok) return json({ ok: false, error: message(envs) }, 502);
  const all = list(envs.data);
  const key = all.find((e) => str(e.uuid) === envUuid)?.key;
  if (typeof key !== "string") return json({ ok: false, error: "env var not found" }, 404);
  for (const e of all.filter((e) => e.key === key && COOLIFY_UUID.test(str(e.uuid)))) {
    const r = await coolify(`/applications/${uuid}/envs/${str(e.uuid)}`, "DELETE");
    if (!r.ok) return json({ ok: false, error: message(r) }, 502);
  }
  return json({ ok: true, message: `Removed ${key}` });
});
