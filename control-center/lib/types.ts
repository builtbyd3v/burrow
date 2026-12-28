// Shapes shared by the API routes and the client.

export type RunResult = { ok: boolean; exitCode: number; output: string };
export type ApiResult = Partial<RunResult> & { error?: string; message?: string; uuid?: string; url?: string; redeployed?: boolean };

// GET /api/coolify/[uuid]: settings only, no secrets. Env vars travel as key names (EnvKey in lib/repo.ts).
export type AppDetail = {
  uuid: string;
  name: string;
  subdomain: string;
  domains: string;
  git_repository: string;
  git_branch: string;
  build_pack: string;
  ports_exposes: string;
  base_directory: string;
  build_command: string;
  start_command: string;
  status: string;
};

export type ScreenState = "locked" | "unlocked" | "starting";

// T3OS fan modes on Dev (fan-mode status --json). failSafe means 100% because of a sensor or write problem.
export type FanMode = "auto" | "full" | "quiet";
export type FanStatus = {
  mode: FanMode;
  service: "running" | "stopped";
  failSafe: boolean;
  reason: string | null;
  targetPct: number | null;
  pumpPct: number | null;
  fanPct: number | null;
  sensors: { cpu: number; coolant: number; ram: number; ramDimms?: number[] } | null;
  updatedAt?: string | null;
};

export type HostMetrics = {
  ram: { total: number; used: number; available: number };
  diskC: { total: number; used: number; avail: number; pct: number };
  gpu: {
    name: string;
    temp: number;
    vram_used_mib: number;
    vram_total_mib: number;
    util_pct?: number | null;
    power_w?: number | null;
  } | null;
  net?: { rxBytes: number; txBytes: number } | null;
  uptimeSec: number;
  cloudflaredActive: boolean;
  tailscaleCertExpiry: string | null;
  screen?: ScreenState | null;
  // Dev only: agents, builds, file copies and games that a mode switch would end.
  running?: string[];
  // Dev in T3OS only: fan mode, sensors and speeds from fan-mode status --json.
  fan?: FanStatus | null;
};

export type MiniDevState = "work" | "performance";
export type MiniDevStatus = {
  state: MiniDevState;
  docker: boolean;
  cloudflared: boolean;
  t3code: boolean;
  apollo: boolean;
  checkedAt: string;
};
// performance = Windows answers, work = T3OS answers. The switch fields explain a restart that dev-mode.sh started.
export type DevState = "offline" | "restarting" | "performance" | "work";
export type DevStatus = {
  state: DevState;
  os: "windows" | "t3os" | null;
  switchTo: "performance" | "work" | null;
  switchSec: number | null;
  switchFailed: boolean;
  checkedAt: string;
};
export type ApolloState = "streaming" | "running" | "stopped" | "offline";

export type Container = {
  name: string;
  image: string;
  state: string;
  status: string;
  mem: string;
  memPct: string;
  cpu: string;
};

export type CoolifyApp = { uuid: string; name: string; fqdn: string; status: string; repo: string; branch: string };
export type Named = { uuid: string; name: string };

export type Overview = {
  host: HostMetrics | null;
  devHost: HostMetrics | null;
  minidevMode: MiniDevStatus | null;
  dev: DevStatus | null;
  devApollo: ApolloState;
  minidevApollo: Exclude<ApolloState, "offline">;
  minidevPlugConfigured: boolean;
  privateMode: { dev: boolean; minidev: boolean };
  // Cached Dev hardware lights state (all OpenRGB controllers + Kraken Elite LCD).
  devLights: boolean;
  // One-time sign-in armed for the next Windows boot. Read from local state files, no probe.
  autoLogin: { minidev: boolean; dev: boolean };
  containers: Container[];
  backupLog: string[];
  coolify: { version: string | null; apps: CoolifyApp[]; servers: Named[]; projects: Named[]; error: string | null };
  at: string;
};

// Stopping these takes Coolify, its proxy, or every *.<domain> app down.
export const CORE_CONTAINERS = [
  "coolify",
  "coolify-db",
  "coolify-redis",
  "coolify-proxy",
  "coolify-sentinel",
  "coolify-proxy-error-pages",
] as const;

export const CONTAINER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;

export type GithubRepo = { fullName: string; defaultBranch: string; isPrivate: boolean; description: string };
export type GithubRepos = { connected: boolean; appName: string | null; appUuid: string | null; repos: GithubRepo[]; error?: string };
