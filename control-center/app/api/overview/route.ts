import { readFile } from "node:fs/promises";
import { json, oneOf, withAuth } from "@/lib/api";
import { coolify, list, message, rec, str } from "@/lib/coolify";
import { isArmed } from "@/lib/power";
import { CLOUD, SCRIPTS, parseJson, run } from "@/lib/run";
import type { Container, DevStatus, HostMetrics, MiniDevStatus, Overview } from "@/lib/types";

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

// Cached by private-mode.sh, dev-lights.sh, dev-mode.sh and restart-pc.sh, so the 15 s poll never opens SSH for them.
const privateOn = (host: string) =>
  readFile(`${CLOUD}/state/private-${host}`, "utf8").then((t) => t.trim() === "on", () => false);
const devLightsOn = (fallback: boolean) =>
  readFile(`${CLOUD}/state/lights-dev`, "utf8").then((t) => t.trim() === "on", () => fallback);

async function backupLog(): Promise<string[]> {
  try {
    return (await readFile(`${CLOUD}/logs/backup.log`, "utf8")).trimEnd().split("\n").slice(-5);
  } catch {
    return [];
  }
}

const EMPTY_COOLIFY: Overview["coolify"] = { version: null, apps: [], servers: [], projects: [], error: null };

export const GET = withAuth(async () => {
  // Start independent probes immediately; gate only Docker/Coolify calls on MiniDev mode.
  const hostP = run(`${SCRIPTS}/host-metrics.sh`, [], 15_000);
  const devP = run(`${SCRIPTS}/dev-status.sh`, [], 10_000);
  const devApolloP = run(`${SCRIPTS}/dev-apollo.sh`, ["status"], 6_000);
  const minidevApolloP = run(`${SCRIPTS}/dev-apollo.sh`, ["status", "minidev"], 3_000);
  const backupP = backupLog();
  const [miniModeRes, dev] = await Promise.all([
    run(`${SCRIPTS}/minidev-mode.sh`, ["status"], 5_000),
    devP,
  ]);
  const minidevMode = miniModeRes.ok ? (parseJson(miniModeRes.output) as MiniDevStatus | null) : null;
  const devStatus = dev.ok ? (parseJson(dev.output) as DevStatus | null) : null;
  const performance = minidevMode?.state === "performance";
  const devHostP = devStatus && (devStatus.state === "performance" || devStatus.state === "work") ? run(`${SCRIPTS}/dev-metrics.sh`, [devStatus.state], 8_000) : Promise.resolve(null);

  const [host, devHost, devApollo, minidevApollo, backup, dockerPart] = await Promise.all([
    hostP,
    devHostP,
    devApolloP,
    minidevApolloP,
    backupP,
    performance
      ? Promise.resolve(null)
      : Promise.all([containers(), coolify("/version"), coolify("/applications"), coolify("/servers"), coolify("/projects")]),
  ]);

  let ctrs: Container[] = [];
  let coolifyData = EMPTY_COOLIFY;
  if (dockerPart) {
    const [listCtrs, version, apps, servers, projects] = dockerPart;
    const failed = [version, apps, servers, projects].find((r) => !r.ok);
    ctrs = listCtrs;
    coolifyData = {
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
    };
  }

  const body: Overview = {
    host: host.ok ? (parseJson(host.output) as HostMetrics | null) : null,
    devHost: devHost?.ok ? (parseJson(devHost.output) as HostMetrics | null) : null,
    minidevMode,
    dev: devStatus,
    devApollo: oneOf(devApollo.output, ["streaming", "running", "stopped", "offline"] as const) ? devApollo.output : "offline",
    minidevApollo: oneOf(minidevApollo.output, ["streaming", "running"] as const) ? minidevApollo.output : "stopped",
    minidevPlugConfigured: Boolean(process.env.VOICEMONKEY_TOKEN?.trim() && process.env.VOICEMONKEY_DEVICE?.trim()),
    privateMode: { dev: await privateOn("dev"), minidev: await privateOn("minidev") },
    devLights: await devLightsOn(devStatus?.state === "performance"),
    autoLogin: { minidev: isArmed("minidev"), dev: isArmed("dev") },
    containers: ctrs,
    backupLog: backup,
    coolify: coolifyData,
    at: new Date().toISOString(),
  };
  return json(body);
});
