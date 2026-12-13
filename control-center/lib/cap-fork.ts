// Cap 120 fps fork status and build trigger. Only node: imports (gh is injected), so `node lib/cap-fork.test.mts` runs it.
import { readFile } from "node:fs/promises";

export type Gh = (args: string[]) => Promise<{ ok: boolean; output: string }>;
export type CapEnv = { CAP_UPSTREAM_REPO?: string; CAP_FORK_REPO?: string };
export type Release = { tag: string; publishedAt: string; url: string };
export type WorkflowRun = { status: string; conclusion: string; createdAt: string; updatedAt: string; url: string; event: string };
export type MacInstall = { tag: string; version: string; updatedAt: string };
type Part = "upstream" | "release" | "run";
export type CapStatus = {
  upstream: Release | null;
  release: Release | null;
  run: WorkflowRun | null;
  mac: MacInstall | null;
  errors: Partial<Record<Part, string>>;
};

export const WORKFLOW = "build-cap-120fps.yml";
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;

// An override that is set but malformed is an error, never a silent fall back to the default.
export const repos = (env: CapEnv) => {
  const pick = (v: string | undefined, fallback: string) => (REPO.test(v || fallback) ? v || fallback : null);
  return { upstream: pick(env.CAP_UPSTREAM_REPO, "CapSoftware/Cap"), fork: pick(env.CAP_FORK_REPO, "builtbyd3v/Cap") };
};

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const link = (v: unknown) => (str(v).startsWith("https://github.com/") ? str(v) : "");
const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
// gh prints the JSON error body and then "gh: <reason>", often on one line. Keep only the reason.
const reason = (t: string) => (/gh: [^\n]*/.exec(t)?.[0] ?? t.trim().split("\n").pop() ?? "").slice(0, 200) || "gh failed";

const toRelease = (d: unknown): Release | null => {
  const r = rec(d);
  return str(r.tag_name) ? { tag: str(r.tag_name), publishedAt: str(r.published_at), url: link(r.html_url) } : null;
};

const toRun = (d: unknown): WorkflowRun | null => {
  const list = rec(d).workflow_runs;
  const r = rec(Array.isArray(list) ? list[0] : null);
  return str(r.status)
    ? { status: str(r.status), conclusion: str(r.conclusion), createdAt: str(r.created_at), updatedAt: str(r.updated_at), url: link(r.html_url), event: str(r.event) }
    : null;
};

async function readMac(file: string): Promise<MacInstall | null> {
  const m = rec(parse(await readFile(file, "utf8").catch(() => "")));
  return str(m.tag) || str(m.version) ? { tag: str(m.tag), version: str(m.version), updatedAt: str(m.updatedAt) } : null;
}

export async function capStatus(gh: Gh, env: CapEnv, macFile: string): Promise<CapStatus> {
  const { upstream, fork } = repos(env);
  const errors: CapStatus["errors"] = {};
  // 404 means "nothing there yet" (no release, no workflow), so it is null without an error.
  async function get<T>(part: Part, repo: string | null, path: string, to: (d: unknown) => T | null): Promise<T | null> {
    if (!repo) {
      errors[part] = "Invalid repository override";
      return null;
    }
    const r = await gh(["api", `repos/${repo}/${path}`]);
    if (!r.ok) {
      if (!r.output.includes("(HTTP 404)")) errors[part] = reason(r.output);
      return null;
    }
    const data = parse(r.output);
    if (data === null) errors[part] = "Unreadable reply from GitHub";
    return to(data);
  }
  const [up, release, run, mac] = await Promise.all([
    get("upstream", upstream, "releases/latest", toRelease),
    get("release", fork, "releases/latest", toRelease),
    get("run", fork, `actions/workflows/${WORKFLOW}/runs?per_page=1`, toRun),
    readMac(macFile),
  ]);
  return { upstream: up, release, run, mac, errors };
}

// POST body: empty or { force?: boolean }, nothing else. null = reject.
export function parseTrigger(text: string): { force: boolean } | null {
  const b = text.trim() ? parse(text) : {};
  if (typeof b !== "object" || b === null || Array.isArray(b)) return null;
  const { force = false, ...rest } = b as { force?: unknown };
  return typeof force === "boolean" && !Object.keys(rest).length ? { force } : null;
}

export async function triggerBuild(gh: Gh, env: CapEnv, force: boolean): Promise<{ status: number; body: { ok: boolean; message?: string; error?: string } }> {
  const { fork } = repos(env);
  if (!fork) return { status: 500, body: { ok: false, error: "Invalid CAP_FORK_REPO" } };
  const r = await gh(["api", "-X", "POST", `repos/${fork}/actions/workflows/${WORKFLOW}/dispatches`, "-f", "ref=main", ...(force ? ["-f", "inputs[force]=true"] : [])]);
  if (r.ok) return { status: 200, body: { ok: true, message: "Build triggered" } };
  // Never pass gh's 401/403 through: the UI reads 401 as "signed out of Control Center".
  const code = /\(HTTP (404|422)\)/.exec(r.output)?.[1];
  return { status: code ? Number(code) : 502, body: { ok: false, error: reason(r.output) } };
}
