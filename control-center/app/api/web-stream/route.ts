import { readFile } from "node:fs/promises";
import { json, withAuth } from "@/lib/api";
import { CLOUD } from "@/lib/run";

// Stream targets for the side-by-side view: each paired PC's "Desktop" app on the moonlight-web bridge (127.0.0.1:3051).
// Host and app ids change on re-pair, so they are looked up, not hardcoded. Logs in with the bridge admin from ~/cloud/secrets.
const BRIDGE = "http://127.0.0.1:3051/api";
type Target = { host: "dev" | "minidev"; hostId: number; appId: number | null; online: boolean };

async function bridge(path: string, init?: RequestInit) {
  return fetch(`${BRIDGE}${path}`, { ...init, signal: AbortSignal.timeout(5_000) });
}

export const GET = withAuth(async () => {
  try {
    const [name, password] = await Promise.all(["apollo-user", "web-pass"].map((f) => readFile(`${CLOUD}/secrets/${f}`, "utf8")));
    const login = await bridge("/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password }) });
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    if (!login.ok || !cookie) return json({ ok: false, error: `bridge login failed (${login.status})`, targets: [] });
    const headers = { cookie };
    // /api/hosts streams the cached list ({hosts: [...]}) on line 1, then one refreshed host object per line.
    type Host = { host_id: number; name: string; server_state: string | null };
    const [first, ...updates] = (await (await bridge("/hosts", { headers })).text()).trim().split("\n").map((l) => JSON.parse(l) as unknown);
    const byId = new Map(((first as { hosts?: Host[] })?.hosts ?? []).map((h) => [h.host_id, h]));
    for (const u of updates as Host[]) if (u?.host_id) byId.set(u.host_id, u);
    const list = [...byId.values()];
    const targets: Target[] = await Promise.all(
      list.map(async (h) => {
        const apps = (await (await bridge(`/apps?host_id=${h.host_id}`, { headers })).json().catch(() => ({}))) as { apps?: { app_id: number; title: string }[] };
        const desktop = apps.apps?.find((a) => a.title === "Desktop") ?? apps.apps?.[0];
        return { host: h.name === "MINIDEV" ? "minidev" : "dev", hostId: h.host_id, appId: desktop?.app_id ?? null, online: h.server_state !== null };
      }),
    );
    targets.sort((a, b) => a.host.localeCompare(b.host)).reverse(); // MiniDev left, Dev right, like the PC cards
    return json({ ok: true, targets });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : String(e), targets: [] });
  }
});
