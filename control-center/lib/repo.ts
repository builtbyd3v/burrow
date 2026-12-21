// Pure helpers for /api/deploy and the Coolify log route. No imports, so `node lib/repo.test.mts` runs them directly.

export const ZONE = process.env.NEXT_PUBLIC_BURROW_DOMAIN || process.env.BURROW_DOMAIN || "example.com";
const ZONE_RE = new RegExp(`^https?://([a-z0-9-]+)\\.${ZONE.replace(/\./g, "\\.")}/?$`);

// "https://github.com/Owner/Repo.git", "git@github.com:owner/repo", "owner/repo/" -> "owner/repo"
export const normRepo = (r: string) =>
  r.trim().replace(/^(https?:\/\/github\.com\/|git@github\.com:)/i, "").replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase();

// True when a Coolify fqdn list ("https://a.x,http://b.x/") serves <sub>.<ZONE> over http or https.
export const servesSub = (fqdn: string, sub: string) =>
  fqdn.split(",").map((d) => d.trim().replace(/\/+$/, "")).some((d) => d === `https://${sub}.${ZONE}` || d === `http://${sub}.${ZONE}`);

export type Existing = { uuid: string; repo: string };

// The app already on this subdomain, if any. Same rule as deploy-repo.sh.
export const findExisting = (apps: { uuid: string; fqdn: string; repo: string }[], sub: string): Existing | null =>
  apps.find((a) => servesSub(a.fqdn, sub)) ?? null;

export type EnvEntry = { key: string; value: string };

// .env text -> entries. Errors name the line number only, never its text: a bad line can hold a secret.
export function parseEnv(text: string): { entries: EnvEntry[]; error: string | null } {
  const env = new Map<string, string>();
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().replace(/^export\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    const key = eq < 0 ? "" : line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(key)) return { entries: [], error: `.env line ${i + 1}: expected KEY=value` };
    const raw = line.slice(eq + 1).trim();
    env.set(key, /^(['"])[\s\S]*\1$/.test(raw) ? raw.slice(1, -1) : raw);
  }
  return { entries: [...env].map(([key, value]) => ({ key, value })), error: null };
}

type LogEntry = { output: string; hidden?: unknown };
const isEntry = (e: unknown): e is LogEntry => typeof e === "object" && e !== null && typeof (e as LogEntry).output === "string";

// Coolify stores a deployment's log as a JSON string of { output, hidden } entries. Hidden ones are the debug view
// (build plan, sourced env file), so only visible lines are kept, and `--env 'KEY=value'` values are masked.
export function buildLines(logs: unknown, max = 80): string[] {
  let entries: unknown = logs;
  try {
    if (typeof logs === "string") entries = JSON.parse(logs);
  } catch {
    return [];
  }
  if (!Array.isArray(entries)) return [];
  return entries
    .filter(isEntry)
    .filter((e) => e.hidden !== true)
    .flatMap((e) => e.output.split("\n"))
    .map((l) => l.replace(/--env (['"])([A-Za-z_][\w.]*)=[\s\S]*?\1/g, "--env $1$2=***$1"))
    .slice(-max);
}

// Coolify prints build vars inline in some visible lines (a failed `railpack prepare --env 'K=V'` command, shell-escaped
// inside `bash -c '...'`), in forms no pattern catches. So every env value of 6+ chars is masked wherever it appears;
// shorter ones ("22", "true") would garble the log and are rarely secrets.
export const maskValues = (text: string, values: string[]) =>
  values.filter((v) => v.length >= 6).sort((a, b) => b.length - a.length).reduce((t, v) => t.split(v).join("***"), text);

// Every value and real_value from Coolify's env list, for maskValues. null when masking cannot be trusted: the reply is
// not a list, or a key's value is hidden (is_shown_once) or empty/missing (token without sensitive read).
export function envSecrets(envs: unknown): string[] | null {
  if (!Array.isArray(envs)) return null;
  const out: string[] = [];
  for (const e of envs as ({ key?: unknown; value?: unknown; real_value?: unknown; is_shown_once?: unknown } | null)[]) {
    if (!e?.key) continue;
    if (e.is_shown_once === true || typeof e.value !== "string" || !e.value) return null;
    out.push(e.value);
    if (typeof e.real_value === "string") out.push(e.real_value);
  }
  return out;
}

// "failed", "2026-12-05T21:14:38.000000Z" -> "Build failed (2026-12-05 21:14 UTC)"
export const buildHead = (status: string, createdAt: string) =>
  `Build ${status.replace(/_/g, " ") || "unknown"}${createdAt ? ` (${createdAt.slice(0, 16).replace("T", " ")} UTC)` : ""}`;

// cloudflared routes these above the *.<ZONE> wildcard, so Coolify would never see them.
export const RESERVED = ["n8n", "demo", "www", "mcp", "x", "hooks"];
export const SUBDOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
export const EDIT_BUILD_PACKS = ["railpack", "nixpacks", "dockerfile", "static"];

// First <sub>.<ZONE> in a Coolify fqdn list, over http or https. "" when it serves none.
export const subOf = (fqdn: string) => fqdn.split(",").map((d) => d.trim().match(ZONE_RE)?.[1]).find(Boolean) ?? "";

export type EnvKey = { uuid: string; key: string; is_buildtime: boolean; is_runtime: boolean };
type RawEnv = { uuid?: unknown; key?: unknown; is_buildtime?: unknown; is_runtime?: unknown; is_preview?: unknown } | null;

// Key names only, for the browser: value and real_value never leave the server. Preview twins are dropped.
export const sanitizeEnvList = (envs: unknown): EnvKey[] =>
  Array.isArray(envs)
    ? (envs as RawEnv[])
        .filter((e) => e && e.is_preview !== true && typeof e.uuid === "string" && typeof e.key === "string")
        .map((e) => ({ uuid: String(e!.uuid), key: String(e!.key), is_buildtime: e!.is_buildtime === true, is_runtime: e!.is_runtime === true }))
    : [];

export type AppPatch = Partial<Record<"domains" | "git_branch" | "build_pack" | "ports_exposes" | "base_directory" | "build_command" | "start_command", string | null>>;

// Edit-form body -> Coolify PATCH fields. Only fields present in the body are validated and sent.
export function validateAppPatch(b: Record<string, unknown>): { patch: AppPatch; error: string | null } {
  const patch: AppPatch = {};
  const fail = (error: string) => ({ patch: {}, error });
  if (b.subdomain !== undefined) {
    const sub = typeof b.subdomain === "string" ? b.subdomain.trim().toLowerCase() : "";
    if (!SUBDOMAIN.test(sub)) return fail("subdomain: lowercase letters, digits, inner dashes");
    if (RESERVED.includes(sub)) return fail(`${sub}.${ZONE} is reserved by the tunnel`);
    patch.domains = `https://${sub}.${ZONE}`; // same scheme as /api/deploy; force-HTTPS stays off, so http works too
  }
  if (b.git_branch !== undefined) {
    const br = typeof b.git_branch === "string" ? b.git_branch.trim() : "";
    if (!/^[\w./-]{1,100}$/.test(br) || br.startsWith("-") || br.includes("..")) return fail("invalid git_branch");
    patch.git_branch = br;
  }
  if (b.build_pack !== undefined) {
    if (typeof b.build_pack !== "string" || !EDIT_BUILD_PACKS.includes(b.build_pack)) return fail(`build_pack must be one of ${EDIT_BUILD_PACKS.join(", ")}`);
    patch.build_pack = b.build_pack;
  }
  if (b.ports_exposes !== undefined) {
    const port = String(b.ports_exposes).trim();
    if (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535) return fail("ports_exposes must be a port number (1-65535)");
    patch.ports_exposes = port; // Coolify wants a string
  }
  for (const [k, max] of [["base_directory", 255], ["build_command", 1000], ["start_command", 1000]] as const) {
    const v = b[k];
    if (v === undefined) continue;
    if (v !== null && typeof v !== "string") return fail(`${k} must be text`);
    const t = (v ?? "").trim();
    if (t.length > max) return fail(`${k}: up to ${max} characters`);
    patch[k] = t || (k === "base_directory" ? "/" : null); // empty clears; Coolify's default base is "/"
  }
  return { patch, error: null };
}
