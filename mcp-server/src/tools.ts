// The allowlisted Burrow tools. Each one runs a fixed binary with validated args (execFile, no shell),
// the same scripts and docker calls the Control Center API routes use.

export const CLOUD = process.env.BURROW_CLOUD_DIR || `${process.env.HOME || "/opt/burrow"}/cloud`;
export const SCRIPTS = `${CLOUD}/scripts`;
export const BACKUP_LOG = `${CLOUD}/logs/backup.log`;
export const CI = `${CLOUD}/burrow-ci/bin/burrow-ci`;
const DEV_T3OS = process.env.BURROW_DEV_T3OS_HOST || "dev-t3os.tailnet.ts.net";
export const OWNER = process.env.BURROW_GITHUB_OWNER || "your-github-user";
const ZONE = process.env.BURROW_DOMAIN || "example.com";
// cloudflared routes these above the *.<ZONE> wildcard, so Coolify would never see them.
const RESERVED = ["demo", "www", "mcp", "x", "hooks"];
const LOGGABLE = ["home-postgres", "coolify", "coolify-proxy"];
const MAX_LOG_LINES = 200;

export type RunResult = { ok: boolean; exitCode: number; output: string };
export type Deps = {
  exec: (file: string, args: string[], timeoutMs: number) => Promise<RunResult>;
  probe: (host: string, port: number) => Promise<boolean>;
  readText: (path: string) => Promise<string>;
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
      "Read-only live status: MiniDev host metrics, mode (work | performance) and Apollo, Dev state (performance = runs Windows | work = runs T3OS (Linux) | restarting | offline = off or unreachable; switchFailed = the last switch did not arrive) and Dev Apollo (Windows only), plus every Docker container on MiniDev.",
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
    description: "Send Wake-on-LAN to Dev from MiniDev. Dev normally boots T3OS (Work); check burrow_status after about 2 minutes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: (_a, d) => d.exec(`${SCRIPTS}/wake-dev.sh`, [], 30_000),
  },
  {
    name: "dev_mode",
    description:
      "Restart Dev into another system: performance = Windows for games, without WSL; work = T3OS (Linux) for agents and builds. Everything running on Dev ends. " +
      "Without confirm it only says what would end and what runs there now; confirm: true restarts it (only after the user said yes). " +
      "Does nothing when that mode is already on. Follow the restart with burrow_status.",
    inputSchema: enumSchema("mode", ["performance", "work"], {
      confirm: { type: "boolean", description: "true restarts Dev. Default false only shows what would end." },
    }),
    run(a, d) {
      const mode = oneOf(a, "mode", ["performance", "work"] as const);
      if (a.confirm !== undefined && typeof a.confirm !== "boolean") throw new InputError("confirm: boolean");
      return d.exec(`${SCRIPTS}/dev-mode.sh`, [mode, ...(a.confirm === true ? [] : ["--dry-run"])], 60_000);
    },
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
    description: "Status, start or stop ApolloService (the Moonlight host) on Dev. Start/stop need Dev in Windows (Performance).",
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
    description: `MiniDev Docker: list all containers or tail logs (max ${MAX_LOG_LINES} lines).`,
    inputSchema: enumSchema("action", ["list", "logs"], {
      name: { type: "string", description: "Container name (logs)." },
      lines: { type: "integer", minimum: 1, maximum: MAX_LOG_LINES, description: "Log lines, default 80." },
    }),
    async run(a, d) {
      const action = oneOf(a, "action", ["list", "logs"] as const);
      if (action === "list") return ok(JSON.stringify(await dockerPs(d), null, 2));
      const name = oneOf(a, "name", LOGGABLE);
      const lines = a.lines ?? 80;
      if (!Number.isInteger(lines) || (lines as number) < 1) throw new InputError("lines: positive integer");
      const r = await d.exec("docker", ["logs", "--tail", String(Math.min(lines as number, MAX_LOG_LINES)), name], 10_000);
      return { ...r, output: r.output.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "") };
    },
  },
  {
    name: "backup",
    description: "MiniDev restic backup to Dev T3OS. status = last backup log lines. run = start a backup in the background (needs the backup target on Dev, T3OS :22, open).",
    inputSchema: enumSchema("action", ["status", "run"]),
    async run(a, d) {
      const action = oneOf(a, "action", ["status", "run"] as const);
      if (action === "status") {
        const log = await d.readText(BACKUP_LOG).catch(() => "");
        return ok(log.trimEnd().split("\n").slice(-5).join("\n") || "No backups logged yet.");
      }
      // Guardrail: SFTP to Dev T3OS needs T3OS up. :22 closed = no target, so refuse instead of waking anything.
      if (!(await d.probe(DEV_T3OS, 22))) return { ok: false, exitCode: 2, output: "The backup target on Dev (T3OS :22) is closed. Performance Mode (Windows) does not open it." };
      // Own transient unit: outside this service's cgroup and MemoryMax, survives a burrow-mcp restart,
      // and a second run fails fast while the first one is still going.
      const r = await d.exec("systemd-run", ["--user", "--unit=burrow-backup", "--collect", "--quiet", `${SCRIPTS}/backup-minidev.sh`], 10_000);
      return r.ok ? ok("Backup started as burrow-backup.service. Check progress with backup status in a few minutes.") : r;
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
];
