// Pure decisions for burrow-ci: which jobs we take, when to start a runner, which caches to evict.
// No I/O here, so every rule is unit tested (test/core.test.ts).
import { createHmac, timingSafeEqual } from "node:crypto";

export const RUNNER_LABELS = ["self-hosted", "Linux", "X64", "burrow"];
const ALLOWED = new Set(RUNNER_LABELS.map((l) => l.toLowerCase()));

// A job is ours when it asks for "burrow" and nothing our runner lacks (else the runner would wait forever).
export function wantsBurrow(labels: readonly string[]): boolean {
  const lower = labels.map((l) => l.toLowerCase());
  return lower.includes("burrow") && lower.every((l) => ALLOWED.has(l));
}

export function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const got = Buffer.from(header);
  return got.length === want.length && timingSafeEqual(got, want);
}

export type QueuedJob = { id: number; repo: string; queuedAt: number };
export type RunnerSlot = { repo: string; state: "waiting" | "busy" };

// Oldest job first. A waiting runner of the same repo covers one job; past the cap, jobs wait their turn.
export function planSpawns(queued: readonly QueuedJob[], runners: readonly RunnerSlot[], cap: number): string[] {
  const free = new Map<string, number>();
  for (const r of runners) if (r.state === "waiting") free.set(r.repo, (free.get(r.repo) ?? 0) + 1);
  let total = runners.length;
  const spawns: string[] = [];
  for (const j of [...queued].sort((a, b) => a.queuedAt - b.queuedAt || a.id - b.id)) {
    const f = free.get(j.repo) ?? 0;
    if (f > 0) {
      free.set(j.repo, f - 1);
      continue;
    }
    if (total >= cap) break;
    spawns.push(j.repo);
    total++;
  }
  return spawns;
}

export type CacheVolume = { name: string; bytes: number; lastUsed: number };

// Evict a repo cache that grew past its own cap, then the least recently used ones until the total fits.
// Volumes in use by a running job are never touched.
export function planEvictions(vols: readonly CacheVolume[], inUse: ReadonlySet<string>, perRepoMax: number, totalMax: number): string[] {
  const out: string[] = [];
  const keep: CacheVolume[] = [];
  for (const v of vols) {
    if (!inUse.has(v.name) && v.bytes > perRepoMax) out.push(v.name);
    else keep.push(v);
  }
  let total = keep.reduce((s, v) => s + v.bytes, 0);
  for (const v of [...keep].sort((a, b) => a.lastUsed - b.lastUsed)) {
    if (total <= totalMax) break;
    if (inUse.has(v.name)) continue;
    out.push(v.name);
    total -= v.bytes;
  }
  return out;
}

// Docker prints sizes in decimal units: "0B", "12.5kB", "1.2MB", "3.4GB".
export function parseSize(s: string): number {
  const m = /^([\d.]+)\s*([kMGT]?B)/.exec(s.trim());
  if (!m) return 0;
  const mult: Record<string, number> = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
  return Math.round(Number(m[1]) * (mult[m[2]] ?? 1));
}

const HOSTED = /^(\s*-?\s*runs-on:\s*)(['"]?)(ubuntu-latest|ubuntu-24\.04|ubuntu-22\.04)\2(\s*(#.*)?)$/;

// "burrow-ci enable": move plain Ubuntu jobs onto burrow. Anything else (matrix expressions, macOS, Windows,
// container jobs) is left alone and listed, because those need a human look.
export function rewriteRunsOn(yaml: string): { text: string; changed: number; skipped: string[] } {
  let changed = 0;
  const skipped: string[] = [];
  const lines = yaml.split("\n").map((line) => {
    const m = HOSTED.exec(line);
    if (m) {
      changed++;
      return `${m[1]}[self-hosted, burrow]${m[4]}`;
    }
    const other = /^\s*-?\s*runs-on:\s*(.+)$/.exec(line);
    if (other && !/\bburrow\b/.test(other[1])) skipped.push(other[1].trim());
    return line;
  });
  return { text: lines.join("\n"), changed, skipped };
}

export type ManifestInput = { name: string; owner: string; hookUrl: string; redirectUrl: string };

export function appManifest(i: ManifestInput) {
  return {
    name: i.name,
    url: `https://github.com/${i.owner}`,
    description: "Runs GitHub Actions jobs labeled burrow on a self-hosted machine, one throwaway container per job.",
    hook_attributes: { url: i.hookUrl, active: true },
    redirect_url: i.redirectUrl,
    public: false,
    default_permissions: { administration: "write", actions: "read", metadata: "read" },
    default_events: ["workflow_job", "repository", "public"],
  };
}
