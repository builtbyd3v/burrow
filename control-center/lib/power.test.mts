// Run: npm test. Pure validation, armed-state reads and the auto-login timer chain, with fakes only.
import { deepStrictEqual as deep, strictEqual as eq } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEV_EVERY_MS, MINIDEV_TRIES, type Host, autoLoginError, isArmed, makeWatcher, parseAutoLogin, parseRestart } from "./power.ts";

// Validation: exact keys, real types.
deep(parseRestart({ host: "minidev" }), { host: "minidev" });
deep(parseRestart({ host: "dev" }), { host: "dev" });
for (const b of [null, [], "dev", {}, { host: "DEV" }, { host: "both" }, { host: "dev", force: true }, { host: ["dev"] }])
  eq("error" in parseRestart(b), true, `restart ${JSON.stringify(b)}`);
deep(parseAutoLogin({ host: "dev", enabled: true }), { host: "dev", enabled: true });
deep(parseAutoLogin({ enabled: false, host: "minidev" }), { host: "minidev", enabled: false });
for (const b of [null, { host: "dev" }, { host: "dev", enabled: "true" }, { host: "dev", enabled: 1 }, { host: "dev", enabled: null },
  { host: "x", enabled: true }, { host: "dev", enabled: true, pin: "0000" }])
  eq("error" in parseAutoLogin(b), true, `auto-login ${JSON.stringify(b)}`);
eq((parseAutoLogin({ host: "dev", enabled: "true" }) as { ok: boolean }).ok, false);

// Script exit codes map to honest API errors.
eq(autoLoginError("dev", false, 3).status, 409);
eq(autoLoginError("dev", false, 3).error.includes("already started"), true);
eq(autoLoginError("dev", true, 4).status, 409);
eq(autoLoginError("minidev", true, 1).status, 502);
eq(autoLoginError("minidev", false, 1).error, "could not disable auto-login for minidev");

// isArmed reads only the new state file and rejects malformed content.
const dir = mkdtempSync(join(tmpdir(), "power-"));
try {
  mkdirSync(join(dir, "state"));
  eq(isArmed("minidev", dir), false);
  writeFileSync(join(dir, "state", "boot-signin-minidev"), "1700000000 86400\n"); // legacy flag
  eq(isArmed("minidev", dir), false);
  writeFileSync(join(dir, "state", "auto-login-minidev"), "garbage\n");
  eq(isArmed("minidev", dir), false);
  writeFileSync(join(dir, "state", "auto-login-minidev"), "1700000000 0\n");
  eq(isArmed("minidev", dir), true);
  eq(isArmed("dev", dir), false);
  // Pinned first new boot is still armed; leading zeros, extra fields and extra lines are not.
  for (const [c, want] of [["1700000000 1699990000 1700000500\n", true], ["089 0\n", false], ["1 0 0 0\n", false],
    ["1 0\n1 0\n", false], ["1\t0\n", false], ["1  0\n", false], [" 1 0\n", false], ["1 0\n\n", false]] as const) {
    writeFileSync(join(dir, "state", "auto-login-minidev"), c);
    eq(isArmed("minidev", dir), want, c);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Timer chain with fake deps: a manual timer queue and scripted check outcomes.
function harness(outcomes: Partial<Record<Host, string[]>>) {
  const armed: Record<Host, boolean> = { minidev: false, dev: false };
  const checks: Host[] = [];
  const queue: { fn: () => void; ms: number }[] = [];
  const w = makeWatcher({
    armed: (h) => armed[h],
    check: async (h) => {
      checks.push(h);
      return outcomes[h]?.shift() ?? "same-boot";
    },
    later: (fn, ms) => queue.push({ fn, ms }),
  });
  const flush = () => new Promise((r) => setImmediate(r));
  const step = async () => {
    const t = queue.shift();
    t?.fn();
    await flush();
    return t;
  };
  return { armed, checks, queue, w, step, flush };
}

{
  // Disarmed: no check, no timer, from either entry point.
  const h = harness({});
  h.w.watchDev();
  h.w.bootCheckMinidev();
  await h.flush();
  eq(h.checks.length, 0);
  eq(h.queue.length, 0);
}
{
  // Dev armed: first check after one interval, keeps going while armed, single chain, stops once disarmed.
  const h = harness({});
  h.armed.dev = true;
  h.w.watchDev();
  h.w.watchDev();
  eq(h.queue.length, 1);
  eq(h.queue[0].ms, DEV_EVERY_MS);
  eq(h.checks.length, 0);
  await h.step();
  await h.step();
  deep(h.checks, ["dev", "dev"]);
  eq(h.queue.length, 1);
  h.armed.dev = false; // disarmed, or consumed by auto-login.sh
  await h.step();
  eq(h.checks.length, 2);
  eq(h.queue.length, 0);
  h.armed.dev = true; // re-armed later: a new chain may start
  h.w.watchDev();
  eq(h.queue.length, 1);
}
{
  // MiniDev boot check: immediate, retries only while Windows is not ready, stops on a final outcome.
  const h = harness({ minidev: ["unreachable", "starting", "same-boot"] });
  h.armed.minidev = true;
  h.w.bootCheckMinidev();
  await h.flush();
  eq(h.checks.length, 1);
  await h.step();
  await h.step();
  eq(h.checks.length, 3);
  eq(h.queue.length, 0);
}
{
  // MiniDev retries are bounded.
  const h = harness({ minidev: Array(50).fill("unreachable") });
  h.armed.minidev = true;
  h.w.bootCheckMinidev();
  await h.flush();
  while (await h.step());
  eq(h.checks.length, MINIDEV_TRIES);
}
{
  // A failing check (script error) counts as retryable, never throws.
  const h = harness({});
  h.armed.minidev = true;
  const w = makeWatcher({ armed: () => true, check: () => Promise.reject(new Error("spawn")), later: (fn, ms) => h.queue.push({ fn, ms }) });
  w.bootCheckMinidev();
  await h.flush();
  eq(h.queue.length, 1);
}
console.log("power tests passed");
