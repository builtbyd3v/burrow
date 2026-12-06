import { readFile } from "node:fs/promises";
import { json, oneOf, withAuth } from "@/lib/api";
import { coolify, list, message, rec, str } from "@/lib/coolify";
import { CLOUD, SCRIPTS, parseJson, run } from "@/lib/run";
import type { Container, DevStatus, HostMetrics, Overview } from "@/lib/types";

const lines = (s: string) => s.split("\n").filter(Boolean).map((l) => rec(parseJson(l)));

async function containers(): Promise<Container[]> {
  const [ps, stats] = await Promise.all([
    run("docker", ["ps", "-a", "--format", "{{json .}}"], 10_000),
    run("docker", ["stats", "--no-stream", "--format", "{{json .}}"], 15_000),
  ]);
  const usage = new Map(lines(stats.output).map((s) => [str(s.Name), s]));
  return lines(ps.output)
    .map((c) => {
      const s = usage.get(str(c.Names));
      return {
        name: str(c.Names),
        image: str(c.Image),
        state: str(c.State),
        status: str(c.Status),
        mem: str(s?.MemUsage).split(" / ")[0] ?? "",
        memPct: str(s?.MemPerc),
        cpu: str(s?.CPUPerc),
      };
    })
    .filter((c) => c.name)
    .sort((a, b) => Number(b.state === "running") - Number(a.state === "running") || a.name.localeCompare(b.name));
}

async function backupLog(): Promise<string[]> {
  try {
    return (await readFile(`${CLOUD}/logs/backup.log`, "utf8")).trimEnd().split("\n").slice(-5);
  } catch {
    return [];
  }
}

export const GET = withAuth(async () => {
  const [host, dev, devApollo, minidevApollo, ctrs, backup, version, apps, servers, projects] = await Promise.all([
    run(`${SCRIPTS}/host-metrics.sh`, [], 15_000),
    run(`${SCRIPTS}/dev-status.sh`, [], 10_000),
    run(`${SCRIPTS}/dev-apollo.sh`, ["status"], 6_000),
    run(`${SCRIPTS}/dev-apollo.sh`, ["status", "minidev"], 3_000),
    containers(),
    backupLog(),
    coolify("/version"),
    coolify("/applications"),
    coolify("/servers"),
    coolify("/projects"),
  ]);
  const failed = [version, apps, servers, projects].find((r) => !r.ok);
  const body: Overview = {
    host: host.ok ? (parseJson(host.output) as HostMetrics | null) : null,
    dev: dev.ok ? (parseJson(dev.output) as DevStatus | null) : null,
    devApollo: oneOf(devApollo.output, ["running", "stopped", "offline"] as const) ? devApollo.output : "offline",
    minidevApollo: minidevApollo.output === "running" ? "running" : "stopped",
    containers: ctrs,
    backupLog: backup,
    coolify: {
      version: version.ok ? str(version.data) : null,
      apps: list(apps.data).map((a) => ({
        uuid: str(a.uuid),
        name: str(a.name),
        fqdn: str(a.fqdn),
        status: str(a.status),
        repo: str(a.git_repository),
        branch: str(a.git_branch),
      })),
      servers: list(servers.data).map((s) => ({ uuid: str(s.uuid), name: str(s.name) })),
      projects: list(projects.data).map((p) => ({ uuid: str(p.uuid), name: str(p.name) })),
      error: failed ? message(failed) : null,
    },
    at: new Date().toISOString(),
  };
  return json(body);
});
