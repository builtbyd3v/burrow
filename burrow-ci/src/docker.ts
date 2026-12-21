// Docker CLI calls (execFile, no shell). Job containers get no socket, no host mounts except their repo's
// cache volume, no capabilities, a generic user and hostname, and only the firewalled burrow-ci network.
import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { config } from "./config.ts";
import { parseSize } from "./core.ts";

export type Out = { ok: boolean; out: string };
export function docker(args: string[], timeoutMs = 60_000, env?: NodeJS.ProcessEnv): Promise<Out> {
  return new Promise((resolve) => {
    execFile("docker", args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, env: env ?? process.env }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: (String(stdout) + String(stderr)).trim() }),
    );
  });
}

export const cacheVolume = (repoId: number) => `burrow-ci-cache-${repoId}`;

export async function ensureNetwork(): Promise<void> {
  if ((await docker(["network", "inspect", config.network])).ok) return;
  const r = await docker([
    "network", "create", "--driver", "bridge",
    "-o", `com.docker.network.bridge.name=${config.bridge}`,
    "-o", "com.docker.network.bridge.enable_icc=false",
    "--label", "burrow-ci=network",
    config.network,
  ]);
  if (!r.ok) throw new Error(`network create failed: ${r.out}`);
}

// "--dns-search ." stops Docker from copying the host's search domains (the tailnet name) into the job's resolv.conf.
export function jailArgs(): string[] {
  const dns = config.dns.flatMap((d) => ["--dns", d]);
  return [
    "--network", config.network, ...dns, "--dns-search", ".", "--hostname", "runner",
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--init",
    "--pids-limit", "4096", "--memory", config.jobMemory, "--memory-swap", config.jobMemory, "--cpus", config.jobCpus,
    "--log-driver", "json-file", "--log-opt", "max-size=5m", "--log-opt", "max-file=1",
  ];
}

// The JIT config rides in the docker CLI's environment (-e NAME without a value), never on a command line.
export async function startRunner(name: string, repoId: number, repo: string, jit: string): Promise<Out> {
  return docker(
    ["run", "-d", "--rm", "--name", name, "--label", `burrow-ci.job=${name}`, "--label", `burrow-ci.repo=${repoId}`, "--label", `burrow-ci.repo-name=${repo}`,
      ...jailArgs(), "-v", `${cacheVolume(repoId)}:/home/runner/.cache`, "-e", "BURROW_JIT", config.image],
    60_000,
    { ...process.env, BURROW_JIT: jit },
  );
}

// Follows a container's output into a log file until it exits (and is removed by --rm).
export function followLogs(name: string, file: string): void {
  const out = createWriteStream(file, { flags: "a", mode: 0o600 });
  const p = spawn("docker", ["logs", "-f", name], { stdio: ["ignore", "pipe", "pipe"] });
  p.stdout.pipe(out, { end: false });
  p.stderr.pipe(out, { end: false });
  p.on("close", () => out.end());
}

export type Running = { name: string; repoId: number; repo: string; bytes: number };
export async function listRunners(withSize = false): Promise<Running[] | null> {
  const fmt = '{{.Names}}\t{{.Label "burrow-ci.repo"}}\t{{.Label "burrow-ci.repo-name"}}\t{{.Size}}';
  const r = await docker(["ps", "-a", ...(withSize ? ["--size"] : []), "--filter", "label=burrow-ci.job", "--format", fmt], 30_000);
  if (!r.ok) return null;
  return r.out.split("\n").filter(Boolean).map((l) => {
    const [name, repoId, repo, size] = l.split("\t");
    return { name, repoId: Number(repoId), repo, bytes: withSize ? parseSize(size ?? "") : 0 };
  });
}

export const stop = (name: string) => docker(["stop", "-t", "10", name], 30_000);

export async function cacheVolumes(): Promise<Array<{ name: string; bytes: number }>> {
  const r = await docker(["system", "df", "-v", "--format", "json"], 120_000);
  if (!r.ok) return [];
  const vols = (JSON.parse(r.out) as { Volumes?: Array<{ Name: string; Size: string }> }).Volumes ?? [];
  return vols.filter((v) => v.Name.startsWith("burrow-ci-cache-")).map((v) => ({ name: v.Name, bytes: parseSize(v.Size) }));
}

export const removeVolume = (name: string) => docker(["volume", "rm", name], 60_000);

export async function imageExists(): Promise<boolean> {
  return (await docker(["image", "inspect", config.image], 15_000)).ok;
}

export function buildImage(dir: string): Promise<Out> {
  return docker(["build", "--pull", "-t", config.image, "--label", "burrow-ci=runner", dir], 30 * 60_000);
}

// Runs the isolation probe in a container jailed exactly like a job. Returns "<target> open|closed" lines.
export async function probe(targets: string[]): Promise<Map<string, boolean> | null> {
  const r = await docker(["run", "--rm", ...jailArgs(), "--entrypoint", "/usr/local/bin/burrow-probe", config.image, ...targets], 120_000);
  if (!r.ok) return null;
  const res = new Map<string, boolean>();
  for (const l of r.out.split("\n")) {
    const m = /^(\S+) (open|closed)$/.exec(l.trim());
    if (m) res.set(m[1], m[2] === "open");
  }
  return res;
}

// Up to n other containers with a published-to-the-network TCP port: the "reach a host service" targets.
export async function serviceTargets(n: number): Promise<string[]> {
  const ids = await docker(["ps", "-q"]);
  if (!ids.ok || !ids.out) return [];
  const r = await docker(["inspect", "--format", "{{json .NetworkSettings.Networks}}\t{{json .Config.ExposedPorts}}\t{{index .Config.Labels \"burrow-ci.job\"}}", ...ids.out.split("\n")]);
  if (!r.ok) return [];
  const out: string[] = [];
  for (const line of r.out.split("\n")) {
    const [nets, ports, ours] = line.split("\t");
    if (ours) continue;
    const ip = Object.values(JSON.parse(nets || "{}") as Record<string, { IPAddress?: string }>).find((x) => x.IPAddress)?.IPAddress;
    const port = Object.keys((JSON.parse(ports || "null") as Record<string, unknown> | null) ?? {}).find((p) => p.endsWith("/tcp"));
    if (ip && port) out.push(`${ip}:${port.split("/")[0]}`);
    if (out.length >= n) break;
  }
  return out;
}
