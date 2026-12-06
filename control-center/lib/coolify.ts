const BASE = "http://127.0.0.1:8000/api/v1";

export const COOLIFY_UUID = /^[a-z0-9]{8,40}$/;

export type CoolifyResponse = { ok: boolean; status: number; data: unknown };

// Never throws: a down or slow Coolify becomes { ok: false } so one call cannot break a page.
export async function coolify(path: string, method = "GET", body?: unknown): Promise<CoolifyResponse> {
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        Authorization: `Bearer ${process.env.COOLIFY_API_TOKEN ?? ""}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const text = await res.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {}
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 502, data: { message: e instanceof Error ? e.message : "Coolify unreachable" } };
  }
}

export const rec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
export const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
export const list = (v: unknown) => (Array.isArray(v) ? v.map(rec) : []);
export const message = (r: CoolifyResponse) => str(rec(r.data).message) || `Coolify returned ${r.status}`;
// "Validation failed." plus the per-field reasons. Only for calls whose body holds no secrets.
export const withErrors = (r: CoolifyResponse) =>
  [message(r), ...Object.values(rec(rec(r.data).errors)).flat().map(str)].filter(Boolean).join(" ");

// Upserts env vars by key, at build and runtime. Never echo the reply: it carries the values.
export async function setEnvs(uuid: string, env: { key: string; value: string }[]): Promise<string | null> {
  if (!env.length) return null;
  const data = env.map(({ key, value }) => ({ key, value, is_buildtime: true, is_runtime: true, is_preview: false, is_literal: true, is_multiline: false, is_shown_once: false, comment: null }));
  const r = await coolify(`/applications/${uuid}/envs/bulk`, "PATCH", { data });
  return r.ok ? null : `Could not set env vars: ${message(r)}`;
}

export type GithubApp = { id: string; uuid: string; name: string };

// Newest installed, non-public GitHub App (same pick as deploy-repo.sh). app = null when none is installed.
export async function githubApp(): Promise<{ res: CoolifyResponse; app: GithubApp | null }> {
  const res = await coolify("/github-apps");
  const a = list(res.data)
    .filter((g) => g.is_public === false && g.installation_id != null)
    .sort((x, y) => Number(x.id) - Number(y.id))
    .at(-1);
  return { res, app: a ? { id: str(a.id), uuid: str(a.uuid), name: str(a.name) } : null };
}
