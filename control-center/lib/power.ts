// Restart and one-time boot sign-in (auto-login) for /api/restart, /api/auto-login, /api/overview and instrumentation.ts.
// Imports use .ts suffixes and no @/ alias, so `node lib/power.test.mts` loads this file directly.
import { readFileSync } from "node:fs";
import { CLOUD, SCRIPTS, run } from "./run.ts";

export const HOSTS = ["minidev", "dev"] as const;
export type Host = (typeof HOSTS)[number];
export type Fail = { ok: false; error: string };

const isHost = (v: unknown): v is Host => typeof v === "string" && (HOSTS as readonly string[]).includes(v);
const exactKeys = (b: unknown, keys: string[]): b is Record<string, unknown> =>
  typeof b === "object" && b !== null && !Array.isArray(b) && Object.keys(b).sort().join() === [...keys].sort().join();

export function parseRestart(b: unknown): { host: Host } | Fail {
  if (!exactKeys(b, ["host"])) return { ok: false, error: "body must be {host}" };
  return isHost(b.host) ? { host: b.host } : { ok: false, error: "host must be minidev or dev" };
}

export function parseAutoLogin(b: unknown): { host: Host; enabled: boolean } | Fail {
  if (!exactKeys(b, ["host", "enabled"])) return { ok: false, error: "body must be {host, enabled}" };
  if (!isHost(b.host)) return { ok: false, error: "host must be minidev or dev" };
  if (typeof b.enabled !== "boolean") return { ok: false, error: "enabled must be a boolean" };
  return { host: b.host, enabled: b.enabled };
}

// Same rule as auto-login.sh: "<armedAt> <baselineBoot> [<firstNewBoot>]", no leading zeros.
// Legacy boot-signin-<host> flags are a different file.
const N = "(0|[1-9]\\d{0,11})";
const FLAG = new RegExp(`^${N} ${N}( ${N})?\\n?$`);
export function isArmed(host: Host, cloud: string = CLOUD): boolean {
  try {
    return FLAG.test(readFileSync(`${cloud}/state/auto-login-${host}`, "utf8"));
  } catch {
    return false;
  }
}

export const AUTO_LOGIN = `${SCRIPTS}/auto-login.sh`;

// Outcomes after which a MiniDev boot check is worth one more try.
const RETRY = new Set(["busy", "offline", "unreachable", "starting", "error"]);
export const DEV_EVERY_MS = 30_000;
export const MINIDEV_EVERY_MS = 15_000;
export const MINIDEV_TRIES = 20;

type Deps = {
  armed: (h: Host) => boolean;
  check: (h: Host) => Promise<string>;
  later: (fn: () => void, ms: number) => void;
};

// One timer chain per host, alive only while that host is armed. Disarmed: no timer, no probe.
//   watchDev: Dev may boot any time while MiniDev runs, so check every 30 s until disarmed or consumed.
//   bootCheckMinidev: MiniDev's own boot restarts this server; retry only while Windows is not ready yet.
export function makeWatcher(d: Deps) {
  const active = new Set<Host>();
  const outcome = (h: Host) => d.check(h).then((o) => o.trim().split(/\s/)[0], () => "error");

  function watchDev() {
    if (active.has("dev") || !d.armed("dev")) return;
    active.add("dev");
    const tick = async () => {
      if (d.armed("dev")) await outcome("dev");
      if (d.armed("dev")) d.later(tick, DEV_EVERY_MS);
      else active.delete("dev");
    };
    d.later(tick, DEV_EVERY_MS); // arm just recorded the current boot; nothing to see yet
  }

  function bootCheckMinidev() {
    if (active.has("minidev") || !d.armed("minidev")) return;
    active.add("minidev");
    const tick = async (left: number) => {
      const o = d.armed("minidev") ? await outcome("minidev") : "not-armed";
      if (RETRY.has(o) && left > 1 && d.armed("minidev")) d.later(() => tick(left - 1), MINIDEV_EVERY_MS);
      else active.delete("minidev");
    };
    void tick(MINIDEV_TRIES);
  }

  return { watchDev, bootCheckMinidev };
}

const g = globalThis as { __burrowAutoLogin?: ReturnType<typeof makeWatcher> };
// Shared across route bundles and instrumentation.ts, which Next loads as separate module instances.
export const autoLogin = () =>
  (g.__burrowAutoLogin ??= makeWatcher({
    armed: (h) => isArmed(h),
    check: (h) => run(AUTO_LOGIN, ["check", h], CHECK_TIMEOUT_MS).then((r) => r.output),
    later: (fn, ms) => setTimeout(fn, ms).unref(),
  }));

// Each above auto-login.sh's worst case (power-scripts.test.mts asserts it from the script's constants):
// arm = 2 state-lock waits + nc + one boot probe with kill grace; disarm = 1 state-lock wait, never SSH;
// check = 3 state-lock waits + nc + boot and screen probes + the bounded unlock.
export const ARM_TIMEOUT_MS = 45_000;
export const DISARM_TIMEOUT_MS = 15_000;
export const CHECK_TIMEOUT_MS = 150_000;
export const setAutoLogin = (host: Host, enabled: boolean) =>
  enabled ? run(AUTO_LOGIN, ["arm", host], ARM_TIMEOUT_MS) : run(AUTO_LOGIN, ["disarm", host], DISARM_TIMEOUT_MS);
// auto-login.sh exit 3: disarm came after the one sign-in started (flag is off, that attempt runs on).
// Exit 4: a disarm or newer arm landed while this arm probed, so this arm wrote nothing.
export function autoLoginError(host: Host, enabled: boolean, exitCode: number): { status: number; error: string } {
  if (!enabled && exitCode === 3)
    return { status: 409, error: `a sign-in on ${host} already started and cannot be stopped; auto-login is now off` };
  if (enabled && exitCode === 4) return { status: 409, error: `auto-login for ${host} changed while enabling; not enabled` };
  return { status: 502, error: `could not ${enabled ? "enable" : "disable"} auto-login for ${host}` };
}
// MiniDev's Docker stop can take a while; restart-pc.sh schedules its own Docker recovery if it is killed.
export const restart = (host: Host) => run(`${SCRIPTS}/restart-pc.sh`, [host], 150_000);
