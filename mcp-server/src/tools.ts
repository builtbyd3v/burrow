// The allowlisted Burrow tools. Each one runs a fixed binary with validated args (execFile, no shell),
// the same scripts and docker calls the Control Center API routes use.
import { randomUUID } from "node:crypto";

export const CLOUD = process.env.BURROW_CLOUD_DIR || `${process.env.HOME || "/opt/burrow"}/cloud`;
export const SCRIPTS = `${CLOUD}/scripts`;
export const BACKUP_LOG = `${CLOUD}/logs/backup.log`;
export const DUST_DIR = `${CLOUD}/dust`;
export const CI = `${CLOUD}/burrow-ci/bin/burrow-ci`;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DEV = process.env.BURROW_DEV_HOST || "dev.tailnet.ts.net";
const MINIDEV = process.env.BURROW_MINIDEV_HOST || "minidev.tailnet.ts.net";
// MCP clients often give up on a tool call after 60 s, so a Dust call waits at most this long, then hands back its job id.
const DUST_WAIT_MS = 40_000;
const DUST_POLL_MS = 2_000;
export const OWNER = process.env.BURROW_GITHUB_OWNER || "your-github-user";
const ZONE = process.env.BURROW_DOMAIN || "example.com";
// cloudflared routes these above the *.<ZONE> wildcard, so Coolify would never see them.
const RESERVED = ["n8n", "demo", "www", "mcp", "x", "hooks"];
// Non-critical containers: never Coolify core, Postgres, or anything outside Docker (t3code is a systemd unit).
export const RESTARTABLE = ["home-n8n", "home-redis", "home-s3", "home-mailpit", "home-ollama", "home-litellm", "browserless", "searxng", "webtop"];
const LOGGABLE = [...RESTARTABLE, "home-postgres", "coolify", "coolify-proxy"];
const MAX_LOG_LINES = 200;

export type RunResult = { ok: boolean; exitCode: number; output: string };
export type Deps = {
  exec: (file: string, args: string[], timeoutMs: number) => Promise<RunResult>;
  probe: (host: string, port: number) => Promise<boolean>;
  readText: (path: string) => Promise<string>;
  readBytes: (path: string) => Promise<Buffer>;
  writeText: (path: string, text: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
};
type Args = Record<string, unknown>;
type Tool = { name: string; description: string; inputSchema: object; run: (a: Args, d: Deps) => Promise<RunResult> };

export class InputError extends Error {}

function oneOf<T extends string>(a: Args, key: string, allowed: readonly T[]): T {
  const v = a[key];
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T;
  throw new InputError(`${key} must be one of: ${allowed.join(", ")}`);
}

function text(a: Args, key: string, re: RegExp, hint: string, fallback?: string): string {
  const v = a[key] ?? fallback;
  if (typeof v === "string" && re.test(v)) return v;
  throw new InputError(`${key}: ${hint}`);
}

const ok = (output: string): RunResult => ({ ok: true, exitCode: 0, output });
const enumSchema = (key: string, values: readonly string[], extra: object = {}) => ({
  type: "object",
  properties: { [key]: { type: "string", enum: values }, ...extra },
  required: [key],
  additionalProperties: false,
});

function parse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

// A Dust job lives in DUST_DIR/<id>/: prompt.txt (written here), then model.glb, program.py, receipt.json and
// result.json from scripts/minidev/dust-job.sh. Waits up to waitMs for result.json.
async function dustResult(id: string, d: Deps, waitMs: number): Promise<RunResult> {
  const dir = `${DUST_DIR}/${id}`;
  for (let waited = 0; ; waited += DUST_POLL_MS) {
    const raw = await d.readText(`${dir}/result.json`).catch(() => null);
    if (raw !== null) {
      const res = parse(raw) as { ok?: unknown; host?: unknown; error?: unknown };
      if (res.ok !== true) return { ok: false, exitCode: 1, output: `Dust job ${id} failed: ${String(res.error)}` };
      const program = await d.readText(`${dir}/program.py`).catch(() => "(program.py missing)");
      const receipt = parse(await d.readText(`${dir}/receipt.json`).catch(() => "{}")) as { seconds?: unknown };
      const url = `https://${MINIDEV}:3040/dust/${id}/model.glb`;
      return ok(
        [`GLB (tailnet only): ${url}`, `Save it: curl -fsSLo model.glb ${url}`, `On MiniDev itself (its own tailnet name does not loop back): http://127.0.0.1:3041/dust/${id}/model.glb`, `Made on ${String(res.host)} in ${String(receipt.seconds)} s.`, "", "Sand3D program that built it:", program].join("\n"),
      );
    }
    if (waited >= waitMs) break;
    await d.sleep(DUST_POLL_MS);
  }
  if (!(await d.readText(`${dir}/prompt.txt`).then(() => true, () => false))) {
    return { ok: false, exitCode: 2, output: `Unknown or expired job id ${id} (jobs are kept 7 days).` };
  }
  return ok(`Still running. Call get_3d_model with id "${id}" in about 30 s (MacBook jobs take about 5 min).`);
}

async function dockerPs(d: Deps) {
  const r = await d.exec("docker", ["ps", "-a", "--format", "{{.Names}}\t{{.State}}\t{{.Status}}"], 10_000);
  if (!r.ok) return r.output;
  return r.output
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [name, state, status] = l.split("\t");
      return { name, state, status };
    });
}

export const TOOLS: Tool[] = [
  {
    name: "burrow_status",
    description:
      "Read-only live status: MiniDev host metrics, mode (work | performance) and Apollo, Dev state (offline | performance = Windows :22 only | work = WSL2 :2222 open) and Dev Apollo, plus every Docker container on MiniDev.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run(_a, d) {
      const hostP = d.exec(`${SCRIPTS}/host-metrics.sh`, [], 15_000);
      const devP = d.exec(`${SCRIPTS}/dev-status.sh`, [], 10_000);
      const devApolloP = d.exec(`${SCRIPTS}/dev-apollo.sh`, ["status"], 6_000);
      const miniApolloP = d.exec(`${SCRIPTS}/dev-apollo.sh`, ["status", "minidev"], 3_000);
      const miniMode = await d.exec(`${SCRIPTS}/minidev-mode.sh`, ["status"], 5_000);
      const parsedMode = miniMode.ok ? parse(miniMode.output) : null;
      const performance = typeof parsedMode === "object" && parsedMode !== null && (parsedMode as { state?: unknown }).state === "performance";
      const [host, dev, devApollo, miniApollo, containers] = await Promise.all([
        hostP,
        devP,
        devApolloP,
        miniApolloP,
        performance ? Promise.resolve([]) : dockerPs(d),
      ]);
      const status = {
        minidev: { host: host.ok ? parse(host.output) : null, mode: parsedMode, apollo: miniApollo.output || "stopped" },
        dev: { ...(dev.ok ? (parse(dev.output) as object) : { state: "unknown" }), apollo: devApollo.output || "offline" },
        containers,
      };
      return ok(JSON.stringify(status, null, 2));
    },
  },
  {
    name: "wake_dev",
    description: "Send Wake-on-LAN to Dev from MiniDev. Dev boots to Windows; check burrow_status after about 90 s.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: (_a, d) => d.exec(`${SCRIPTS}/wake-dev.sh`, [], 30_000),
  },
  {
    name: "dev_mode",
    description:
      "Switch Dev between Performance Mode (shuts down WSL2: Docker, builds and agents on Dev stop) and Work Mode (starts WSL2). Needs Dev awake (Windows SSH :22).",
    inputSchema: enumSchema("mode", ["performance", "work"]),
    run: (a, d) => d.exec(`${SCRIPTS}/dev-mode.sh`, [oneOf(a, "mode", ["performance", "work"] as const)], 180_000),
  },
  {
    name: "minidev_mode",
    description:
      "Switch MiniDev between Performance Mode (stops Docker, Coolify, cloudflared, t3code and Apollo and flushes page cache; keeps Control Center, burrow-mcp and SSH live) and Work Mode (restarts them).",
    inputSchema: enumSchema("mode", ["work", "performance"]),
    run: (a, d) => d.exec(`${SCRIPTS}/minidev-mode.sh`, [oneOf(a, "mode", ["work", "performance"] as const)], 120_000),
  },
  {
    name: "dev_apollo",
    description: "Status, start or stop ApolloService (the Moonlight host) on Dev. Start/stop need Dev awake.",
    inputSchema: enumSchema("action", ["status", "start", "stop"]),
    run(a, d) {
      const action = oneOf(a, "action", ["status", "start", "stop"] as const);
      return d.exec(`${SCRIPTS}/dev-apollo.sh`, [action], action === "status" ? 6_000 : 60_000);
    },
  },
  {
    name: "end_stream",
    description: "End the Moonlight stream session on a PC for good by restarting its Apollo (about 7 s). Quitting Moonlight alone leaves the session running for a fast resume.",
    inputSchema: enumSchema("host", ["dev", "minidev"]),
    run: (a, d) => d.exec(`${SCRIPTS}/dev-apollo.sh`, ["end", oneOf(a, "host", ["dev", "minidev"] as const)], 60_000),
  },
  {
    name: "deploy_repo",
    description: `Coolify deploys: list apps, check readiness, or deploy a ${OWNER} GitHub repo to https://<subdomain>.${ZONE}. Same subdomain again redeploys.`,
    inputSchema: enumSchema("action", ["list", "check", "deploy"], {
      repo: { type: "string", description: `Repo name under ${OWNER} (e.g. "my-app" or "${OWNER}/my-app"). Deploy only.` },
      subdomain: { type: "string", description: "DNS label: lowercase letters, digits, inner dashes. Deploy only." },
      branch: { type: "string", description: "Default main." },
      port: { type: "integer", minimum: 1, maximum: 65535, description: "Port the app listens on. Default 3000." },
    }),
    run(a, d) {
      const action = oneOf(a, "action", ["list", "check", "deploy"] as const);
      if (action !== "deploy") return d.exec(`${SCRIPTS}/deploy-repo.sh`, [`--${action}`], 60_000);
      const name = text(a, "repo", new RegExp(`^(${OWNER}/)?[A-Za-z0-9_.-]{1,100}$`), `a repo under ${OWNER}`).replace(`${OWNER}/`, "");
      if (/^\.+$/.test(name)) throw new InputError(`repo: a repo under ${OWNER}`);
      const sub = text(a, "subdomain", /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, "lowercase letters, digits, inner dashes");
      if (RESERVED.includes(sub)) throw new InputError(`subdomain: ${sub}.${ZONE} is reserved by the tunnel`);
      const branch = text(a, "branch", /^[\w./-]{1,100}$/, "letters, digits, . _ / -", "main");
      if (branch.startsWith("-") || branch.includes("..")) throw new InputError("branch: invalid");
      const port = a.port ?? 3000;
      if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535) throw new InputError("port: integer 1-65535");
      return d.exec(`${SCRIPTS}/deploy-repo.sh`, [`${OWNER}/${name}`, sub, "--branch", branch, "--port", String(port)], 180_000);
    },
  },
  {
    name: "containers",
    description: `MiniDev Docker: list all containers, tail logs (max ${MAX_LOG_LINES} lines), or restart a non-critical one (${RESTARTABLE.join(", ")}).`,
    inputSchema: enumSchema("action", ["list", "logs", "restart"], {
      name: { type: "string", description: "Container name (logs, restart)." },
      lines: { type: "integer", minimum: 1, maximum: MAX_LOG_LINES, description: "Log lines, default 80." },
    }),
    async run(a, d) {
      const action = oneOf(a, "action", ["list", "logs", "restart"] as const);
      if (action === "list") return ok(JSON.stringify(await dockerPs(d), null, 2));
      if (action === "restart") return d.exec("docker", ["restart", oneOf(a, "name", RESTARTABLE)], 60_000);
      const name = oneOf(a, "name", LOGGABLE);
      const lines = a.lines ?? 80;
      if (!Number.isInteger(lines) || (lines as number) < 1) throw new InputError("lines: positive integer");
      const r = await d.exec("docker", ["logs", "--tail", String(Math.min(lines as number, MAX_LOG_LINES)), name], 10_000);
      return { ...r, output: r.output.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "") };
    },
  },
  {
    name: "backup",
    description: "MiniDev restic backup to Dev D:. status = last backup log lines. run = start a backup in the background (needs Dev in Work Mode, :2222 open).",
    inputSchema: enumSchema("action", ["status", "run"]),
    async run(a, d) {
      const action = oneOf(a, "action", ["status", "run"] as const);
      if (action === "status") {
        const log = await d.readText(BACKUP_LOG).catch(() => "");
        return ok(log.trimEnd().split("\n").slice(-5).join("\n") || "No backups logged yet.");
      }
      // Guardrail: SFTP to Dev D: needs WSL2. Performance Mode or off = :2222 closed, so refuse instead of waking anything.
      if (!(await d.probe(DEV, 2222))) return { ok: false, exitCode: 2, output: "Dev :2222 is closed (off or Performance Mode). Switch Dev to Work Mode first." };
      // Own transient unit: outside this service's cgroup and MemoryMax, survives a burrow-mcp restart,
      // and a second run fails fast while the first one is still going.
      const r = await d.exec("systemd-run", ["--user", "--unit=burrow-backup", "--collect", "--quiet", `${SCRIPTS}/backup-minidev.sh`], 10_000);
      return r.ok ? ok("Backup started as burrow-backup.service. Check progress with backup status in a few minutes.") : r;
    },
  },
  {
    name: "make_3d_model",
    description:
      "Make a 3D model (GLB file) of one object from a text description with Dust (a 3D-as-code model) on Dev's GPU. " +
      "Waits up to 40 s; if it is not done, it returns a job id for get_3d_model. The result is a download link (tailnet only) and the Sand3D Python program that built the model. " +
      'If Dev is off or in Performance Mode it refuses. Then ask the user whether to run it on the MacBook instead (about 5 min per object), and only after a yes call again with target "mac".',
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", minLength: 3, maxLength: 2000, description: "One object: its shape, parts, colors and materials." },
        target: { type: "string", enum: ["dev", "mac"], description: 'Default "dev". Use "mac" only after the user said yes to the MacBook.' },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
    async run(a, d) {
      const prompt = text(a, "prompt", /^[^\x00-\x08\x0b-\x1f\x7f]{3,2000}$/, "3-2000 characters, no control characters");
      const target = a.target === undefined ? "dev" : oneOf(a, "target", ["dev", "mac"] as const);
      // Guardrail: never wake Dev or leave Performance Mode for a model; the user decides that.
      if (target === "dev" && !(await d.probe(DEV, 2222))) {
        return {
          ok: false,
          exitCode: 2,
          output:
            'Dev is off or in Performance Mode (:2222 closed), so Dust cannot run there. Ask the user: run it on the MacBook instead (about 5 min per object)? Only after a yes, call make_3d_model again with target "mac".',
        };
      }
      const id = randomUUID();
      await d.writeText(`${DUST_DIR}/${id}/prompt.txt`, prompt);
      // Own transient unit, like backup: the job survives a burrow-mcp restart and the prompt never touches a command line.
      const r = await d.exec("systemd-run", ["--user", `--unit=burrow-dust-${id}`, "--collect", "--quiet", `--setenv=BURROW_CLOUD_DIR=${CLOUD}`, `${SCRIPTS}/dust-job.sh`, id, target], 10_000);
      return r.ok ? dustResult(id, d, DUST_WAIT_MS) : r;
    },
  },
  {
    name: "ci",
    description:
      "burrow-ci, Burrow's self-hosted GitHub Actions (any job with runs-on: [self-hosted, burrow] runs on MiniDev in a throwaway container, no Actions minutes). " +
      "status = service, isolation check, running and queued jobs. jobs = last finished jobs. logs = runner log and job URL for a runner name or job id. " +
      "scan = which repos have workflows and what enable would move. enable = show the runs-on rewrite for a repo; with confirm: true it pushes a branch and opens a PR (only after the user said yes).",
    inputSchema: enumSchema("action", ["status", "jobs", "logs", "scan", "enable"], {
      id: { type: "string", description: "Runner name (burrow-<hex>) or numeric job id. logs only." },
      repo: { type: "string", description: `Repo name under ${OWNER}. enable only.` },
      confirm: { type: "boolean", description: "enable only: true pushes and opens the PR. Default false shows the diff." },
    }),
    run(a, d) {
      const action = oneOf(a, "action", ["status", "jobs", "logs", "scan", "enable"] as const);
      if (action === "status" || action === "jobs") return d.exec(CI, [action], 15_000);
      if (action === "scan") return d.exec(CI, ["scan"], 180_000);
      if (action === "logs") return d.exec(CI, ["logs", text(a, "id", /^(burrow-[0-9a-f]{10}|\d{1,20})$/, "a runner name or job id")], 30_000);
      const name = text(a, "repo", new RegExp(`^(${OWNER}/)?[A-Za-z0-9_.-]{1,100}$`), `a repo under ${OWNER}`).replace(`${OWNER}/`, "");
      if (/^\.+$/.test(name)) throw new InputError(`repo: a repo under ${OWNER}`);
      if (a.confirm !== undefined && typeof a.confirm !== "boolean") throw new InputError("confirm: boolean");
      return d.exec(CI, ["enable", `${OWNER}/${name}`, ...(a.confirm === true ? ["--yes"] : [])], 120_000);
    },
  },
  {
    name: "get_3d_model",
    description: "Result of a make_3d_model job: waits up to 40 s, then returns the GLB link and program, the error, or still running.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "Job id from make_3d_model." } }, required: ["id"], additionalProperties: false },
    run: (a, d) => dustResult(text(a, "id", UUID, "a job id from make_3d_model"), d, DUST_WAIT_MS),
  },
];
