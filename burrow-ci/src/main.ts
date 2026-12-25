// burrow-ci dispatcher: GitHub App webhook in, one ephemeral JIT runner container per "burrow" job out.
// Listens on 127.0.0.1 only; cloudflared forwards the public hook hostname here. Every webhook is HMAC checked.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { CLOUD, CREDS_FILE, HISTORY_FILE, LOG_DIR, SETUP_TOKEN_FILE, STATE_DIR, STATE_FILE, config, loadCreds } from "./config.ts";
import { RUNNER_LABELS, appManifest, planSpawns, verifySignature, wantsBurrow } from "./core.ts";
import { buildImage, ensureNetwork, followLogs, imageExists, listRunners, startRunner, stop } from "./docker.ts";
import { App, convertManifest, type Repo, type WorkflowJob } from "./github.ts";
import { checkIsolation, type Isolation } from "./isolation.ts";

const MIN = 60_000;
const IDLE_STOP_MS = 15 * MIN;
const WAIT_MAX_MS = 60 * MIN;
const JOB_MAX_MS = 6 * 60 * MIN;
const RECONCILE_MS = 10 * MIN;
const POLICY_TTL_MS = 6 * 60 * MIN;
const ISOLATION_TTL_MS = 10 * MIN;

type Job = { id: number; repo: string; repoId: number; inst: number; isPrivate: boolean; name: string; url: string; queuedAt: number };
type Runner = {
  name: string; repo: string; repoId: number; inst: number; runnerId?: number; state: "waiting" | "busy";
  startedAt: number; jobId?: number; jobName?: string; jobUrl?: string; conclusion?: string; stopReason?: string;
  checkedAt?: number;
};

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);
const queued = new Map<number, Job>();
const runners = new Map<string, Runner>();
const pending: string[] = [];
const backoff = new Map<string, number>();
const policyAt = new Map<string, number>();
let app: App | null = null;
let isolation: Isolation | null = null;
let building = false;
let lastReconcile = 0;
let reconcileTry = 0;
let reconciling = false;

function loadApp() {
  const c = loadCreds();
  app = c ? new App(c) : null;
}

// ---------- state for the CLI and MCP tool ----------
let stateTimer: NodeJS.Timeout | null = null;
function saveState() {
  if (stateTimer) return;
  stateTimer = setTimeout(() => {
    stateTimer = null;
    const s = {
      updatedAt: new Date().toISOString(), pid: process.pid, app: app ? app.creds.slug : null, maxJobs: config.maxJobs,
      building, isolation, lastReconcile: lastReconcile ? new Date(lastReconcile).toISOString() : null,
      runners: [...runners.values()], pending: [...pending], queued: [...queued.values()],
    };
    writeFileSync(STATE_FILE, JSON.stringify(s, null, 2), { mode: 0o600 });
  }, 500);
}

// The runners saved before a restart, with their ids and states. sync() drops those whose container is gone.
function loadState() {
  try {
    for (const r of (JSON.parse(readFileSync(STATE_FILE, "utf8")) as { runners: Runner[] }).runners) runners.set(r.name, r);
  } catch {}
}

function history(r: Runner) {
  const rec = {
    at: new Date().toISOString(), runner: r.name, repo: r.repo, jobId: r.jobId ?? null, job: r.jobName ?? null, url: r.jobUrl ?? null,
    conclusion: r.conclusion ?? (r.jobId ? "unknown" : "no job"), stopReason: r.stopReason ?? null,
    seconds: Math.round((Date.now() - r.startedAt) / 1000),
  };
  appendFileSync(HISTORY_FILE, JSON.stringify(rec) + "\n", { mode: 0o600 });
}

// ---------- webhook ----------
function ours(repo: { owner?: { login?: string } } | undefined) {
  return repo?.owner?.login?.toLowerCase() === config.owner.toLowerCase();
}

type Payload = {
  action?: string; installation?: { id: number; account?: { login?: string } }; repository?: Repo;
  workflow_job?: WorkflowJob; repositories_added?: Array<{ full_name: string; private: boolean }>;
};

function onEvent(event: string, p: Payload) {
  const inst = p.installation?.id;
  if (!inst) return;
  if (p.repository && !ours(p.repository)) return log("ignored event from another owner");
  if (event === "workflow_job" && p.workflow_job && p.repository) return onJob(p.action ?? "", p.workflow_job, p.repository, inst);
  if (event === "installation" && p.installation?.account?.login?.toLowerCase() === config.owner.toLowerCase()) {
    reconcileTry = 0;
    return;
  }
  if (event === "installation_repositories") for (const r of p.repositories_added ?? []) if (!r.private) void ensurePolicy(inst, r.full_name);
  if ((event === "repository" || event === "public") && p.repository && !p.repository.private) void ensurePolicy(inst, p.repository.full_name);
}

function onJob(action: string, wj: WorkflowJob, repo: Repo, inst: number) {
  const r = wj.runner_name ? runners.get(wj.runner_name) : undefined;
  if (action === "queued") {
    if (!wantsBurrow(wj.labels) || queued.has(wj.id)) return;
    queued.set(wj.id, { id: wj.id, repo: repo.full_name, repoId: repo.id, inst, isPrivate: repo.private, name: wj.name, url: wj.html_url, queuedAt: Date.now() });
    log(`queued job ${wj.id} (${repo.full_name})`);
  } else if (action === "in_progress") {
    queued.delete(wj.id);
    if (r) Object.assign(r, { state: "busy", jobId: wj.id, jobName: wj.name, jobUrl: wj.html_url });
  } else if (action === "completed") {
    queued.delete(wj.id);
    if (r) Object.assign(r, { jobId: wj.id, jobName: wj.name, jobUrl: wj.html_url, conclusion: wj.conclusion ?? "unknown" });
  }
  saveState();
  void schedule();
}

// ---------- guards before a job may run ----------
async function ensurePolicy(inst: number, repo: string): Promise<boolean> {
  if (!app) return false;
  if (Date.now() - (policyAt.get(repo) ?? 0) < POLICY_TTL_MS) return true;
  try {
    const r = await app.ensureForkApproval(inst, repo);
    if (r === "set") log(`fork PR approval set to all outside contributors on ${repo}`);
    policyAt.set(repo, Date.now());
    return true;
  } catch (e) {
    log(`fork approval policy failed on ${repo}: ${String(e)}`);
    return false;
  }
}

async function isolated(): Promise<boolean> {
  const ttl = isolation?.ok ? ISOLATION_TTL_MS : MIN;
  if (isolation && Date.now() - isolation.at < ttl) return isolation.ok;
  isolation = await checkIsolation();
  if (!isolation.ok) log(`ISOLATION CHECK FAILED, no jobs start: ${JSON.stringify(isolation)}`);
  saveState();
  return isolation.ok;
}

async function imageReady(): Promise<boolean> {
  if (building) return false;
  if (await imageExists()) return true;
  building = true;
  saveState();
  log("runner image missing, building");
  void buildImage(`${CLOUD}/burrow-ci/runner`).then((r) => {
    building = false;
    log(r.ok ? "runner image built" : `runner image build failed: ${r.out.slice(-500)}`);
    void schedule();
  });
  return false;
}

// ---------- scheduling ----------
let scheduling = false;
let again = false;
async function schedule(): Promise<void> {
  if (!app) return;
  if (scheduling) {
    again = true;
    return;
  }
  scheduling = true;
  again = false;
  try {
    const now = Date.now();
    const jobs = [...queued.values()].filter((j) => (backoff.get(j.repo) ?? 0) <= now);
    const slots = [...[...runners.values()].map((r) => ({ repo: r.repo, state: r.state })), ...pending.map((repo) => ({ repo, state: "waiting" as const }))];
    for (const repo of planSpawns(jobs, slots, config.maxJobs)) {
      const job = jobs.find((j) => j.repo === repo);
      if (job) await spawn(job);
    }
  } finally {
    scheduling = false;
  }
  if (again) return schedule();
}

async function spawn(job: Job) {
  if (!app) return;
  pending.push(job.repo);
  const name = `burrow-${randomBytes(5).toString("hex")}`;
  let runnerId: number | undefined;
  try {
    if (!(await imageReady()) || !(await isolated())) return;
    if (!job.isPrivate && !(await ensurePolicy(job.inst, job.repo))) throw new Error("public repo without the fork approval policy");
    const jit = await app.jitConfig(job.inst, job.repo, name, RUNNER_LABELS);
    runnerId = jit.runner.id;
    const r = await startRunner(name, job.repoId, job.repo, jit.encoded_jit_config);
    if (!r.ok) throw new Error(`docker run failed: ${r.out.slice(-300)}`);
    runners.set(name, { name, repo: job.repo, repoId: job.repoId, inst: job.inst, runnerId, state: "waiting", startedAt: Date.now() });
    followLogs(name, `${LOG_DIR}/${name}.log`);
    log(`started ${name} for ${job.repo}`);
  } catch (e) {
    log(`spawn for ${job.repo} failed: ${String(e)}`);
    backoff.set(job.repo, Date.now() + MIN);
    if (runnerId) await app.deleteRunner(job.inst, job.repo, runnerId).catch(() => {});
  } finally {
    pending.splice(pending.indexOf(job.repo), 1);
    saveState();
  }
}

async function retire(r: Runner, reason: string) {
  r.stopReason = reason;
  log(`stopping ${r.name} (${reason})`);
  await stop(r.name);
  if (app && r.runnerId) await app.deleteRunner(r.inst, r.repo, r.runnerId).catch(() => {});
}

// The in_progress webhook can be lost, so GitHub decides whether an idle-looking runner is really idle. Only a clear
// "not busy" stops it; anything else keeps it, up to the 6 h cap. Deregistering comes before stopping: GitHub refuses
// it for a runner that picked up a job in the meantime.
async function idleStop(r: Runner) {
  if (!app || !r.runnerId || Date.now() - (r.checkedAt ?? 0) < MIN) return;
  r.checkedAt = Date.now();
  try {
    const { busy } = await app.runner(r.inst, r.repo, r.runnerId);
    if (busy === true) {
      r.state = "busy";
      log(`${r.name} is busy on GitHub, its in_progress webhook was missed`);
      return saveState();
    }
    if (busy !== false) return log(`kept ${r.name}: GitHub did not say whether it is busy`);
    await app.deleteRunner(r.inst, r.repo, r.runnerId);
  } catch (e) {
    return log(`kept ${r.name}: ${String(e)}`);
  }
  r.stopReason = "no job picked up";
  log(`stopping ${r.name} (${r.stopReason})`);
  await stop(r.name);
}

// Docker is the truth for which runners exist; a vanished container means the job (or the runner) is done.
// Every job write lands in the container's writable layer (no volumes), so its --size is the job's whole disk use.
const DISK_CHECK_MS = 15_000;
let lastDiskCheck = 0;
async function sync() {
  const now = Date.now();
  const withSize = runners.size > 0 && now - lastDiskCheck > DISK_CHECK_MS;
  const live = await listRunners(withSize);
  if (!live) return;
  if (withSize) lastDiskCheck = now;
  const names = new Set(live.map((c) => c.name));
  let finished = false;
  for (const r of runners.values()) {
    if (names.has(r.name)) continue;
    runners.delete(r.name);
    history(r);
    log(`${r.name} finished: ${r.conclusion ?? "no job"}`);
    finished = true;
  }
  for (const c of live) {
    const r = runners.get(c.name);
    if (!r) {
      // No saved record (the dispatcher died before writing it): let it finish its job, the 6 h cap still applies.
      runners.set(c.name, { name: c.name, repo: c.repo, repoId: c.repoId, inst: 0, state: "busy", startedAt: now });
      continue;
    }
    const age = now - r.startedAt;
    const repoQueued = [...queued.values()].some((j) => j.repo === r.repo);
    if (withSize && c.bytes > config.jobDiskBytes) await retire(r, `disk: ${(c.bytes / 1e9).toFixed(1)} GB written`);
    else if (age > JOB_MAX_MS) await retire(r, "ran past 6 h");
    else if (r.state === "waiting" && ((age > IDLE_STOP_MS && !repoQueued) || age > WAIT_MAX_MS)) {
      // stopReason on a waiting runner: already deregistered, only the stop is left to retry.
      if (r.stopReason) await stop(r.name);
      else void idleStop(r);
    }
  }
  if (finished) void schedule();
  saveState();
}

// Webhooks can be missed (restart, outage). Sweep every repo for queued burrow jobs and drop stale ones.
async function reconcile() {
  if (!app || reconciling) return;
  reconciling = true;
  const start = Date.now();
  reconcileTry = start;
  const seen = new Set<number>();
  try {
    for (const inst of await app.installations()) {
      if (inst.account.login.toLowerCase() !== config.owner.toLowerCase()) continue;
      for (const repo of await app.repos(inst.id)) {
        if (repo.archived || !ours(repo)) continue;
        if (!repo.private) await ensurePolicy(inst.id, repo.full_name);
        for (const status of ["queued", "in_progress"]) {
          const runs = await app.as<{ workflow_runs: Array<{ id: number }> }>(inst.id, "GET", `/repos/${repo.full_name}/actions/runs?status=${status}&per_page=30`);
          for (const run of runs.workflow_runs) {
            const jobs = await app.as<{ jobs: WorkflowJob[] }>(inst.id, "GET", `/repos/${repo.full_name}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
            for (const j of jobs.jobs) {
              if (j.status !== "queued" || !wantsBurrow(j.labels)) continue;
              seen.add(j.id);
              if (!queued.has(j.id)) {
                queued.set(j.id, { id: j.id, repo: repo.full_name, repoId: repo.id, inst: inst.id, isPrivate: repo.private, name: j.name, url: j.html_url, queuedAt: Date.parse(j.created_at) || start });
                log(`reconcile found queued job ${j.id} (${repo.full_name})`);
              }
            }
          }
        }
      }
    }
    for (const j of queued.values()) if (!seen.has(j.id) && j.queuedAt < start) queued.delete(j.id);
    lastReconcile = Date.now();
  } catch (e) {
    log(`reconcile failed: ${String(e)}`);
  } finally {
    reconciling = false;
  }
  saveState();
  void schedule();
}

// ---------- one-time App creation (manifest flow) ----------
function setupToken(): string | null {
  try {
    const t = JSON.parse(readFileSync(SETUP_TOKEN_FILE, "utf8")) as { token: string; expires: number };
    return Date.now() < t.expires ? t.token : null;
  } catch {
    return null;
  }
}

function sameToken(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function page(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>burrow-ci setup</title><body style="font:16px system-ui;max-width:40em;margin:3em auto">${body}</body>`);
}

async function setup(req: IncomingMessage, res: ServerResponse, url: URL) {
  const [, , token, step] = url.pathname.split("/");
  const want = setupToken();
  if (app || !want || !token || !sameToken(token, want)) return page(res, 404, "Not found.");
  const base = `https://${config.hookHost}`;
  if (!step) {
    const manifest = appManifest({
      name: url.searchParams.get("name") || "burrow-ci",
      owner: config.owner,
      hookUrl: `${base}/webhook`,
      redirectUrl: `${base}/setup/${token}/done`,
    });
    return page(res, 200, `<h1>Create the burrow-ci GitHub App</h1><p>Click the button, then click <b>Create GitHub App</b> on GitHub.</p>
<form method="post" action="https://github.com/settings/apps/new?state=${esc(token)}"><input type="hidden" name="manifest" value="${esc(JSON.stringify(manifest))}"><button style="font-size:1.2em;padding:.5em 1em">Create on GitHub</button></form>`);
  }
  if (step !== "done") return page(res, 404, "Not found.");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  if (!code || !sameToken(state, want)) return page(res, 400, "Missing code or wrong state.");
  try {
    const r = await convertManifest(code);
    if (r.owner.login.toLowerCase() !== config.owner.toLowerCase()) return page(res, 403, "This App belongs to another account. Nothing was saved.");
    const creds = { id: r.id, slug: r.slug, clientId: r.client_id, webhookSecret: r.webhook_secret, pem: r.pem, owner: r.owner.login };
    writeFileSync(CREDS_FILE, JSON.stringify(creds), { mode: 0o600 });
    rmSync(SETUP_TOKEN_FILE, { force: true });
    loadApp();
    log(`GitHub App ${r.slug} created and saved`);
    const install = `https://github.com/apps/${encodeURIComponent(r.slug)}/installations/new`;
    page(res, 200, `<h1>App created</h1><p>Last step: install it on <b>All repositories</b>.</p><p><a style="font-size:1.2em" href="${esc(install)}">Install ${esc(r.slug)}</a></p>`);
  } catch (e) {
    log(`manifest conversion failed: ${String(e)}`);
    page(res, 502, "GitHub did not accept the code (it expires after 1 hour). Run burrow-ci setup again.");
  }
}

// ---------- HTTP ----------
const MAX_BODY = 2 * 1024 * 1024;
// A replayed signed body is dropped. Keyed on the body's hash: the HMAC covers the body, not the delivery id header.
const seenBodies = new Set<string>();
const server = createServer((req, res) => {
  // A malformed target such as "//" makes new URL throw; on a public tunnel that must be a 400, not a crash.
  const url = URL.parse(req.url ?? "/", "http://localhost");
  if (!url) return void res.writeHead(400).end();
  if (req.method === "GET" && url.pathname === "/health") return void res.writeHead(200).end("ok");
  if (req.method === "GET" && url.pathname.startsWith("/setup/")) return void setup(req, res, url);
  if (req.method !== "POST" || url.pathname !== "/webhook") return void res.writeHead(404).end();
  const chunks: Buffer[] = [];
  let size = 0;
  req.on("data", (c: Buffer) => {
    size += c.length;
    if (size > MAX_BODY) req.destroy();
    else chunks.push(c);
  });
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    if (!app) return void res.writeHead(503).end();
    if (!verifySignature(app.creds.webhookSecret, body, req.headers["x-hub-signature-256"] as string | undefined)) return void res.writeHead(401).end();
    if (!req.headers["x-github-delivery"]) return void res.writeHead(400).end();
    const digest = createHash("sha256").update(body).digest("base64");
    if (seenBodies.has(digest)) return void res.writeHead(202).end();
    seenBodies.add(digest);
    if (seenBodies.size > 1000) seenBodies.delete(seenBodies.values().next().value!);
    res.writeHead(202).end();
    try {
      onEvent(String(req.headers["x-github-event"] ?? ""), JSON.parse(body.toString("utf8")) as Payload);
    } catch (e) {
      log(`bad webhook payload: ${String(e)}`);
    }
  });
});

function housekeeping() {
  const cutoff = Date.now() - 14 * 24 * 60 * MIN;
  for (const f of readdirSync(LOG_DIR)) {
    const p = `${LOG_DIR}/${f}`;
    if (statSync(p).mtimeMs < cutoff) rmSync(p, { force: true });
  }
  try {
    const lines = readFileSync(HISTORY_FILE, "utf8").split("\n").filter(Boolean);
    if (lines.length > 2000) writeFileSync(HISTORY_FILE, lines.slice(-1000).join("\n") + "\n", { mode: 0o600 });
  } catch {}
}

async function start() {
  mkdirSync(LOG_DIR, { recursive: true, mode: 0o700 });
  mkdirSync(CREDS_FILE.replace(/\/[^/]+$/, ""), { recursive: true, mode: 0o700 });
  loadApp();
  loadState();
  housekeeping();
  await ensureNetwork().catch((e) => log(String(e)));
  await sync();
  server.listen(config.port, "127.0.0.1", () => log(`burrow-ci listening on 127.0.0.1:${config.port}, app ${app ? app.creds.slug : "not set up"}, cap ${config.maxJobs}`));
  setInterval(() => void sync().catch((e) => log(`sync: ${String(e)}`)), 10_000);
  setInterval(() => {
    if (!app) loadApp();
    if (Date.now() - reconcileTry > RECONCILE_MS) void reconcile();
    void schedule();
  }, 30_000);
  setInterval(housekeeping, 6 * 60 * MIN);
  void reconcile();
  saveState();
}

void start();
