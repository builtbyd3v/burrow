// Run: npm test. Real auto-login.sh, boot-signin.sh and restart-pc.sh in a temp cloud dir with fake ssh, nc, sudo and
// systemctl. Nothing leaves this machine: PATH is only the temp bin dir (stubs plus symlinks to plain tools), so a
// background job that outlives the temp dir finds no ssh or sudo at all instead of the real ones.
import { strictEqual as eq, match, doesNotMatch, ok } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARM_TIMEOUT_MS, CHECK_TIMEOUT_MS, DISARM_TIMEOUT_MS } from "./power.ts";

const repo = fileURLToPath(new URL("../../scripts/minidev/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "power-scripts-"));
const p = (...a: string[]) => join(dir, ...a);
const scripts = p("scripts"); // verbatim copies; boot-signin.sh's screen lock moved off the live /tmp path
const read = (f: string) => (existsSync(p(f)) ? readFileSync(p(f), "utf8") : "");
const count = (f: string, re: RegExp) => read(f).split("\n").filter((l) => re.test(l)).length;
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Running background script process groups, SIGKILLed before cleanup if a test fails mid-flight. Best effort: timeout(1)
// moves its child into its own group, so an in-flight probe can outlive this; it then finds no PATH tools at all.
const kids = new Set<number>();
const TOOLS = ["bash", "sh", "sed", "head", "date", "mkdir", "mktemp", "sync", "mv", "rm", "cat", "tr", "timeout", "flock", "sleep",
  "dirname", "grep", "setsid", "nohup", "true", "jq"];

try {
  for (const d of ["bin", "secrets", "state", "scripts"]) mkdirSync(p(d));
  for (const f of ["auto-login.sh", "restart-pc.sh", "shutdown-pc.sh", "dev-lights.sh", "dev-status.sh"]) writeFileSync(join(scripts, f), readFileSync(join(repo, f)), { mode: 0o755 });
  const signin = readFileSync(join(repo, "boot-signin.sh"), "utf8");
  eq(signin.split('"/tmp/burrow-screen-').length, 3, "boot-signin.sh screen lock path changed: update this copy step");
  writeFileSync(join(scripts, "boot-signin.sh"), signin.replaceAll('"/tmp/burrow-screen-', `"${dir}/burrow-screen-`), { mode: 0o755 });
  for (const t of TOOLS) {
    const real = spawnSync("bash", ["-c", `type -P ${t}`], { encoding: "utf8" }).stdout.trim();
    ok(real.startsWith("/"), `tool ${t} not found`);
    symlinkSync(real, p("bin", t));
  }
  writeFileSync(p("secrets", "win-pin"), "0000");
  // Fake ssh: logs "<host> <command>". Boot time from $dir/boot-<bridge> (missing = SSH failure),
  // screen from $dir/screen, unlock reads stdin and signs in unless $dir/unlock-broken exists.
  writeFileSync(
    p("bin", "ssh"),
    `#!/bin/bash
for a; do case $a in -o) skip=1 ;; *) if [ -n "$skip" ]; then skip=; elif [ -z "$host" ]; then host=$a; else cmd=$a; fi ;; esac; done
echo "$host $cmd" >> '${p("ssh-log")}'
case $cmd in
  *LastBootUpTime*) sleep "\${FAKE_BOOT_S:-0}"; [ -f '${dir}/boot-'$host ] || exit 255; cat '${dir}/boot-'$host ;;
  *"-Action status"*) cat '${p("screen")}' ;;
  *"-Action unlock"*) cat > /dev/null; echo RAW-UNLOCK-OUTPUT; sleep "\${FAKE_UNLOCK_S:-0}"; [ -f '${p("unlock-broken")}' ] || echo unlocked > '${p("screen")}' ;;
  "whoami /priv") echo SeShutdownPrivilege ;;
  *burrow-lights.ps1*) [ -f '${p("lights-fail")}' ] && { cat '${p("lights-fail")}'; exit "\${FAKE_LIGHTS_RC:-0}"; }; echo "lights ok" ;;
  shutdown*|*burrow-restart.ps1*) [ -f '${p("ssh-fail")}' ] && exit 255; exit 0 ;;
esac
`,
    { mode: 0o755 },
  );
  writeFileSync(p("bin", "nc"), `#!/bin/sh\necho "nc $*" >> '${p("nc-log")}'\n[ -f '${p("dev-up")}' ] && echo SSH-2.0-OpenSSH_for_Windows_9.5\n`, { mode: 0o755 });
  writeFileSync(p("bin", "sudo"), `#!/bin/sh\necho "$*" >> '${p("sudo-log")}'\ncase "$*" in *stop*) [ ! -f '${p("stop-fail")}' ] ;; esac\n`, { mode: 0o755 });
  writeFileSync(p("bin", "systemctl"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  // Built from scratch, not from process.env: no real PATH, HOME or cloud dir can leak in.
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: p("bin"), HOME: dir, BURROW_CLOUD_DIR: dir, BURROW_DEV_HOST: "dev.test", LC_ALL: "C" };
  const resolved = spawnSync(p("bin", "bash"), ["-c", "command -v ssh sudo nc systemctl"], { encoding: "utf8", env });
  eq(resolved.stdout.trim().split("\n").filter((l) => l.startsWith(`${p("bin")}/`)).length, 4, resolved.stdout);
  const sh = (script: string, args: string[], extra: Record<string, string> = {}) =>
    spawnSync(join(scripts, script), args, { encoding: "utf8", env: { ...env, ...extra } });
  const al = (...args: string[]) => sh("auto-login.sh", args);
  // Background auto-login.sh run: resolves with exit status and output.
  const bg = (args: string[], extra: Record<string, string> = {}) =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>((res) => {
      const c = spawn(join(scripts, "auto-login.sh"), args, { env: { ...env, ...extra }, detached: true });
      const pid = c.pid;
      if (pid) kids.add(pid);
      let stdout = "";
      let stderr = "";
      c.stdout.on("data", (d) => (stdout += d));
      c.stderr.on("data", (d) => (stderr += d));
      c.on("close", (status) => {
        if (pid) kids.delete(pid);
        res({ status, stdout: stdout.trim(), stderr });
      });
    });
  const until = async (cond: () => boolean) => {
    for (let i = 0; i < 100 && !cond(); i++) await sleep(50);
    ok(cond(), "condition not reached in 5 s");
  };
  const check = (h: string) => al("check", h).stdout.trim();
  const reset = () => {
    for (const f of ["ssh-log", "nc-log", "sudo-log", "unlock-broken", "ssh-fail", "dev-up", "stop-fail", "lights-fail"]) rmSync(p(f), { force: true });
  };
  const flag = (h: string) => p("state", `auto-login-${h}`);
  const setBoot = (bridge: string, t: number) => writeFileSync(p(`boot-${bridge}`), `${t}\r\n`);
  const screen = (s: string) => writeFileSync(p("screen"), `${s}\n`);
  const unlocks = () => count("ssh-log", /-Action unlock/);
  const sshCalls = () => read("ssh-log").split("\n").filter(Boolean).length;

  // ---- auto-login.sh ----
  // Not armed, or only a legacy flag: no connection at all.
  writeFileSync(p("state", "boot-signin-minidev"), `${now()} 86400\n`);
  eq(check("minidev"), "not-armed");
  eq(sshCalls(), 0);
  // Malformed flag: treated as not armed, no connection.
  writeFileSync(flag("minidev"), "oops\n");
  eq(check("minidev"), "not-armed");
  eq(sshCalls(), 0);

  rmSync(flag("minidev"));

  // Arm fails closed when the host answers but its boot time cannot be read.
  let r = al("arm", "minidev");
  eq(r.status, 1);
  match(r.stderr, /not armed/);
  eq(existsSync(flag("minidev")), false);
  writeFileSync(p("dev-up"), "");
  eq(al("arm", "dev").status, 1);
  eq(existsSync(flag("dev")), false);
  reset();

  // Arm MiniDev: records the current Windows boot as baseline, durable file "<armedAt> <baseline>".
  const b0 = now() - 3600;
  setBoot("minidev-win", b0);
  eq(al("arm", "minidev").status, 0);
  match(readFileSync(flag("minidev"), "utf8"), new RegExp(`^\\d+ ${b0}\\n$`));

  // WSL / Control Center restart: same Windows boot, flag kept, no unlock.
  reset();
  screen("locked");
  eq(check("minidev"), "same-boot");
  eq(existsSync(flag("minidev")), true);
  eq(unlocks(), 0);
  // LastBootUpTime jitter within 60 s still counts as the same boot.
  setBoot("minidev-win", b0 + 60);
  eq(check("minidev"), "same-boot");
  eq(unlocks(), 0);
  // A probe that hangs is cut off: unreachable, flag kept.
  let t0 = Date.now();
  eq(sh("auto-login.sh", ["check", "minidev"], { FAKE_BOOT_S: "5", BURROW_PROBE_TIMEOUT_S: "1" }).stdout.trim(), "unreachable");
  eq(Date.now() - t0 < 4000, true);
  eq(existsSync(flag("minidev")), true);
  // SSH down (network blip): unverified, flag kept.
  rmSync(p("boot-minidev-win"));
  eq(check("minidev"), "unreachable");
  eq(existsSync(flag("minidev")), true);
  // New boot, lock screen not up yet: flag kept, no unlock.
  setBoot("minidev-win", now() - 60);
  screen("starting");
  eq(check("minidev"), "starting");
  eq(existsSync(flag("minidev")), true);
  eq(unlocks(), 0);
  // New boot, locked: consumed, exactly one unlock.
  screen("locked");
  eq(check("minidev"), "unlocked");
  eq(existsSync(flag("minidev")), false);
  eq(unlocks(), 1);
  eq(check("minidev"), "not-armed");
  eq(unlocks(), 1);
  match(read("logs/auto-login.log"), /minidev: unlocked/);
  doesNotMatch(read("logs/auto-login.log"), /0000|RAW-UNLOCK-OUTPUT/);

  // Unlock fails: flag still consumed, no retry.
  reset();
  setBoot("minidev-win", now() - 3600);
  al("arm", "minidev");
  setBoot("minidev-win", now() - 30);
  screen("locked");
  writeFileSync(p("unlock-broken"), "");
  eq(check("minidev"), "unlock-failed");
  eq(existsSync(flag("minidev")), false);
  eq(check("minidev"), "not-armed");
  eq(unlocks(), 1);

  // New boot, already signed in: consumed, no unlock.
  reset();
  setBoot("minidev-win", now() - 3600);
  al("arm", "minidev");
  setBoot("minidev-win", now() - 30);
  screen("unlocked");
  eq(check("minidev"), "signed-in");
  eq(existsSync(flag("minidev")), false);
  eq(unlocks(), 0);

  // A boot first seen more than 15 min later was missed: consumed, never unlocks a session the user may have locked.
  reset();
  setBoot("minidev-win", now() - 7200);
  al("arm", "minidev");
  setBoot("minidev-win", now() - 1800);
  screen("locked");
  eq(check("minidev"), "missed");
  eq(existsSync(flag("minidev")), false);
  eq(unlocks(), 0);

  // Disarm while a check is in flight: returns at once, the check then finds nothing to consume.
  reset();
  setBoot("minidev-win", now() - 3600);
  al("arm", "minidev");
  setBoot("minidev-win", now() - 30);
  screen("locked");
  const slow = bg(["check", "minidev"], { FAKE_BOOT_S: "2" });
  await sleep(500);
  t0 = Date.now();
  eq(al("disarm", "minidev").status, 0);
  eq(Date.now() - t0 < 1000, true);
  eq(existsSync(flag("minidev")), false);
  eq((await slow).stdout, "not-armed");
  eq(unlocks(), 0);

  // Disarm.
  setBoot("minidev-win", now() - 3600);
  al("arm", "minidev");
  eq(al("disarm", "minidev").status, 0);
  eq(existsSync(flag("minidev")), false);

  // Dev armed while off: baseline 0, no SSH. Checks while off open no SSH.
  reset();
  eq(al("arm", "dev").status, 0);
  match(readFileSync(flag("dev"), "utf8"), /^\d+ 0\n$/);
  eq(check("dev"), "offline");
  eq(sshCalls(), 0);
  // Dev up since before arming: same boot.
  writeFileSync(p("dev-up"), "");
  setBoot("dev-win", now() - 600);
  eq(check("dev"), "same-boot");
  // Dev boots while MiniDev runs: one unlock.
  setBoot("dev-win", now() + 1);
  screen("locked");
  eq(check("dev"), "unlocked");
  eq(existsSync(flag("dev")), false);
  eq(unlocks(), 1);
  match(read("ssh-log"), /^dev-win /m);
  doesNotMatch(read("ssh-log"), /^minidev-win /m);

  // Two concurrent checks on a new boot: one unlock.
  reset();
  setBoot("minidev-win", now() - 3600);
  al("arm", "minidev");
  setBoot("minidev-win", now() - 30);
  screen("locked");
  const race = () => bg(["check", "minidev"], { FAKE_UNLOCK_S: "1" }).then((o) => o.stdout);
  const outs = (await Promise.all([race(), race()])).sort();
  eq(outs.includes("unlocked"), true, outs.join());
  eq(unlocks(), 1);

  // ---- auto-login.sh: concurrency, boot binding, fail-closed ----
  const arm = (bootAgo: number) => {
    rmSync(flag("minidev"), { force: true });
    setBoot("minidev-win", now() - bootAgo);
    eq(al("arm", "minidev").status, 0);
  };

  // Disarm during a slow arm: disarm answers at once, the arm then gives up (exit 4) and writes nothing.
  reset();
  rmSync(flag("minidev"), { force: true });
  setBoot("minidev-win", now() - 3600);
  const slowArm = bg(["arm", "minidev"], { FAKE_BOOT_S: "2" });
  await sleep(500);
  t0 = Date.now();
  eq(al("disarm", "minidev").status, 0);
  eq(Date.now() - t0 < 1000, true);
  const sa = await slowArm;
  eq(sa.status, 4, sa.stderr);
  match(sa.stderr, /not armed/);
  eq(existsSync(flag("minidev")), false);
  setBoot("minidev-win", now() - 30);
  screen("locked");
  eq(check("minidev"), "not-armed");
  eq(unlocks(), 0);

  // Two arms: the newer one commits, the older one exits 4.
  rmSync(flag("minidev"), { force: true });
  setBoot("minidev-win", now() - 3600);
  const olderArm = bg(["arm", "minidev"], { FAKE_BOOT_S: "2" });
  await sleep(500);
  t0 = Date.now();
  eq(al("arm", "minidev").status, 0);
  eq(Date.now() - t0 < 1500, true);
  eq((await olderArm).status, 4);
  match(readFileSync(flag("minidev"), "utf8"), /^\d+ \d+\n$/);

  // Disarm then an identical flag again while a check probes: the check sees the change and does nothing.
  reset();
  arm(3600);
  setBoot("minidev-win", now() - 30);
  screen("locked");
  const saved = readFileSync(flag("minidev"), "utf8");
  const cas = bg(["check", "minidev"], { FAKE_BOOT_S: "2" });
  await sleep(500);
  eq(al("disarm", "minidev").status, 0);
  writeFileSync(flag("minidev"), saved);
  eq((await cas).stdout, "not-armed");
  eq(unlocks(), 0);

  // First new boot seen while the screen is not ready is pinned; a later boot is then missed, never unlocked.
  reset();
  arm(3600);
  const b1 = now() - 300;
  setBoot("minidev-win", b1);
  screen("starting");
  eq(check("minidev"), "starting");
  match(readFileSync(flag("minidev"), "utf8"), new RegExp(`^\\d+ \\d+ ${b1}\\n$`));
  setBoot("minidev-win", now() - 20);
  screen("locked");
  eq(check("minidev"), "missed");
  eq(existsSync(flag("minidev")), false);
  eq(unlocks(), 0);
  // The pinned boot is also missed once it is stale, even with the screen locked.
  arm(3600);
  writeFileSync(flag("minidev"), readFileSync(flag("minidev"), "utf8").replace(/\n$/, ` ${now() - 1800}\n`));
  setBoot("minidev-win", now() - 1800);
  eq(check("minidev"), "missed");
  eq(unlocks(), 0);

  // Clock anomalies fail closed: a future boot is consumed without unlock; arm refuses a future baseline.
  reset();
  arm(3600);
  setBoot("minidev-win", now() + 3600);
  screen("locked");
  eq(check("minidev"), "clock-anomaly");
  eq(existsSync(flag("minidev")), false);
  eq(unlocks(), 0);
  eq(al("arm", "minidev").status, 1);
  eq(existsSync(flag("minidev")), false);
  arm(3600); // just past the 60 s skew tolerance is an anomaly too
  setBoot("minidev-win", now() + 120);
  eq(check("minidev"), "clock-anomaly");
  eq(unlocks(), 0);
  // A bad probe-timeout override never blocks cancel.
  arm(3600);
  eq(sh("auto-login.sh", ["disarm", "minidev"], { BURROW_PROBE_TIMEOUT_S: "x" }).status, 0);
  eq(existsSync(flag("minidev")), false);

  // Invalid flags: a future arm time or a pinned boot that is not new is consumed with no connection;
  // leading zeros, extra fields or extra lines read as not armed.
  reset();
  for (const [content, want] of [
    [`${now() + 3600} 0\n`, "invalid"],
    [`${now()} ${now() - 100} ${now() - 100}\n`, "invalid"],
    ["089 0\n", "not-armed"],
    [`${now()} 0 0 0\n`, "not-armed"],
    [`${now()} 0\n${now()} 0\n`, "not-armed"],
    [`${now()}\t0\n`, "not-armed"],
    [`${now()}  0\n`, "not-armed"],
    [` ${now()} 0\n`, "not-armed"],
    [`${now()} 0\n\n`, "not-armed"],
  ]) {
    writeFileSync(flag("minidev"), content);
    eq(check("minidev"), want, content);
    eq(existsSync(flag("minidev")), want === "not-armed", content);
  }
  eq(sshCalls(), 0);
  rmSync(flag("minidev"), { force: true });

  // Disarm while the one unlock runs: answers at once, exit 3, says so honestly. The unlock was not retried.
  reset();
  arm(3600);
  setBoot("minidev-win", now() - 30);
  screen("locked");
  const unlocking = bg(["check", "minidev"], { FAKE_UNLOCK_S: "2" });
  await until(() => unlocks() === 1);
  t0 = Date.now();
  r = al("disarm", "minidev");
  eq(Date.now() - t0 < 1000, true);
  eq(r.status, 3);
  match(r.stderr, /already started/);
  eq((await unlocking).stdout, "unlocked");
  eq(unlocks(), 1);
  eq(al("disarm", "minidev").status, 0); // the unlock is over: nothing left to cancel

  // The unlock is bounded: a hung unlock is killed, the flag stays consumed, no retry, disarm is clean afterwards.
  reset();
  arm(3600);
  setBoot("minidev-win", now() - 30);
  screen("locked");
  writeFileSync(p("unlock-broken"), "");
  t0 = Date.now();
  eq((await bg(["check", "minidev"], { FAKE_UNLOCK_S: "30", BURROW_UNLOCK_TIMEOUT_S: "1" })).stdout, "unlock-failed");
  eq(Date.now() - t0 < 10_000, true);
  eq(existsSync(flag("minidev")), false);
  eq(unlocks(), 1);
  eq(al("disarm", "minidev").status, 0);

  // Node timeouts cover the script's worst case: lock waits, nc, probes with kill grace, and the unlock bound.
  const src0 = readFileSync(join(repo, "auto-login.sh"), "utf8");
  const num = (re: RegExp) => Number((src0.match(re) ?? ["", "NaN"])[1]);
  const L = num(/^LOCK_S=(\d+)/m), NC = num(/nc -z -w (\d+)/), T = num(/BURROW_PROBE_TIMEOUT_S:-(\d+)/);
  const K = num(/^KILL_S=(\d+)/m), U = num(/BURROW_UNLOCK_TIMEOUT_S:-(\d+)/);
  ok(ARM_TIMEOUT_MS > (2 * L + NC + T + K + 5) * 1000, "arm timeout");
  ok(DISARM_TIMEOUT_MS > (L + 5) * 1000, "disarm timeout");
  ok(CHECK_TIMEOUT_MS > (3 * L + NC + 2 * (T + K) + U + K + 5) * 1000, "check timeout");

  // Invalid args.
  for (const args of [[], ["arm"], ["check", "both"], ["bogus", "dev"], ["arm", "dev", "extra"]]) {
    const r = al(...args);
    eq(r.status, 1, args.join(" "));
    match(r.stderr, /Usage/);
  }

  // ---- restart-pc.sh ----
  const forced = /\/f\b|\/t\s+[1-9]|\/p\b|\/s\b/i;
  // MiniDev: Docker stopped first, normal restart, recovery start scheduled for a blocked restart.
  reset();
  r = sh("restart-pc.sh", ["minidev"], { BURROW_RESTART_RECOVER_S: "1" });
  eq(r.status, 0, r.stderr);
  const cmds = read("ssh-log").trim().split("\n");
  eq(cmds.length, 1);
  eq(cmds[0], "minidev-win shutdown /r /t 0");
  doesNotMatch(cmds[0], forced);
  match(read("sudo-log"), /^-n systemctl stop docker.socket docker.service$/m);
  doesNotMatch(read("sudo-log"), /start/);
  // Windows accepted /t 0 but MiniDev is still up (restart blocked or cancelled): Docker comes back.
  spawnSync("sleep", ["2"]);
  match(read("sudo-log"), /^-n systemctl start docker.socket docker.service$/m);

  // Docker stop fails: restart aborted, no shutdown sent, Docker started again, exit 1.
  reset();
  writeFileSync(p("stop-fail"), "");
  r = sh("restart-pc.sh", ["minidev"], { BURROW_RESTART_RECOVER_S: "1" });
  eq(r.status, 1);
  match(r.stderr, /restart aborted/);
  doesNotMatch(read("ssh-log"), /shutdown/);
  match(read("sudo-log"), /stop docker[\s\S]*start docker/);
  spawnSync("sleep", ["1.5"]);

  // MiniDev: SSH fails, Docker comes back at once, exit 1.
  reset();
  writeFileSync(p("ssh-fail"), "");
  r = sh("restart-pc.sh", ["minidev"], { BURROW_RESTART_RECOVER_S: "1" });
  eq(r.status, 1);
  match(read("sudo-log"), /stop docker[\s\S]*start docker/);
  spawnSync("sleep", ["1.5"]);

  // Dev off: exit 2, no SSH. Dev on: normal restart, no Docker touch.
  reset();
  r = sh("restart-pc.sh", ["dev"]);
  eq(r.status, 2);
  eq(sshCalls(), 0);
  writeFileSync(p("dev-up"), "");
  r = sh("restart-pc.sh", ["dev"]);
  eq(r.status, 0);
  match(read("ssh-log").trim(), /^dev-win powershell .*-File burrow-restart\.ps1 windows$/);
  eq(read("sudo-log"), "");

  // Dry run sends no shutdown. Bad args rejected.
  reset();
  r = sh("restart-pc.sh", ["minidev", "--dry-run"]);
  eq(r.status, 0);
  doesNotMatch(read("ssh-log"), /shutdown/);
  for (const args of [[], ["both"], ["dev", "minidev"], ["dev", "--force"]]) eq(sh("restart-pc.sh", args).status, 1, args.join(" "));

  // The script source never builds a forced or delayed (implied /f) shutdown.
  const src = readFileSync(join(repo, "restart-pc.sh"), "utf8");
  for (const l of src.split("\n").filter((l) => /shutdown \//.test(l) && !l.trim().startsWith("#"))) doesNotMatch(l, forced);

  // ---- dev-lights.sh: a failed Windows script is a failure and leaves the cached state alone ----
  reset();
  writeFileSync(p("dev-up"), "");
  const lights = () => read("state/lights-dev").trim();
  // Exit 0 with an error line is what a burrow-lights.ps1 from before this check does.
  for (const line of ["OpenRGB error: stub", "OpenRGB missing at C:\\stub", "Kraken LCD error: stub"]) {
    for (const [was, want, rc] of [["off", "on", "0"], ["on", "off", "1"]]) {
      writeFileSync(p("state", "lights-dev"), `${was}\n`);
      writeFileSync(p("lights-fail"), `${line}\r\n`);
      r = sh("dev-lights.sh", [want], { FAKE_LIGHTS_RC: rc });
      eq(r.status, 1, `${line} rc=${rc}`);
      ok(r.stderr.includes(line), r.stderr);
      eq(lights(), was);
      rmSync(p("lights-fail"));
      eq(sh("dev-lights.sh", [want]).status, 0);
      eq(lights(), want);
    }
  }

  // ---- Dev restart: the Windows start task turns the lights on, so the cached state follows. Shutdown leaves it. ----
  for (const script of ["restart-pc.sh", "shutdown-pc.sh"]) {
    const off = () => writeFileSync(p("state", "lights-dev"), "off\n");
    reset();
    writeFileSync(p("dev-up"), "");
    off();
    eq(sh(script, ["dev", "--dry-run"]).status, 0, script);
    eq(lights(), "off", `${script} dry run`);
    writeFileSync(p("ssh-fail"), "");
    eq(sh(script, ["dev"]).status, 1, script);
    eq(lights(), "off", `${script} failed`);
    rmSync(p("ssh-fail"));
    eq(sh(script, ["minidev"], { BURROW_RESTART_RECOVER_S: "0" }).status, 0, script);
    eq(lights(), "off", `${script} minidev`);
    eq(sh(script, ["dev"]).status, 0, script);
    eq(lights(), script === "restart-pc.sh" ? "on" : "off", script);
  }

  console.log("power script tests passed");
} finally {
  for (const pid of kids) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {} // already exited
  }
  rmSync(dir, { recursive: true, force: true });
}
