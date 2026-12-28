// Run: npm test. Real dev-status.sh, dev-mode.sh, dev-metrics.sh, restart-pc.sh and shutdown-pc.sh in a temp cloud dir.
// PATH is only the temp bin dir with fake ssh and nc, so nothing can reach a real PC.
import { strictEqual as eq, deepStrictEqual as deq, match, doesNotMatch, ok } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../scripts/minidev/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "dev-mode-"));
const p = (...a: string[]) => join(dir, ...a);
const read = (f: string) => (existsSync(p(f)) ? readFileSync(p(f), "utf8") : "");
const now = () => Math.floor(Date.now() / 1000);

try {
  for (const d of ["bin", "state"]) mkdirSync(p(d));
  for (const t of ["bash", "sed", "head", "date", "mkdir", "mv", "rm", "cat", "tr", "timeout", "flock", "dirname", "grep", "jq", "iconv", "base64", "sleep"]) {
    const real = spawnSync("bash", ["-c", `type -P ${t}`], { encoding: "utf8" }).stdout.trim();
    ok(real.startsWith("/"), `tool ${t} not found`);
    symlinkSync(real, p("bin", t));
  }
  // Fake nc: prints the SSH greeting in $dir/banner-<host>; no file = nothing answers.
  writeFileSync(p("bin", "nc"), `#!/bin/bash\nfor a; do h=$prev; prev=$a; done\n[ -f '${dir}/banner-'$h ] && cat '${dir}/banner-'$h\n`, { mode: 0o755 });
  // Fake ssh: logs "<host> <command>"; $dir/ssh-out is the answer, $dir/ssh-rc the exit code.
  writeFileSync(
    p("bin", "ssh"),
    `#!/bin/bash
for a; do case $a in -o) skip=1 ;; *) if [ -n "$skip" ]; then skip=; elif [ -z "$host" ]; then host=$a; else cmd=$a; fi ;; esac; done
echo "$host $cmd" >> '${p("ssh-log")}'
cat '${p("ssh-out")}' 2>/dev/null
exit "$(cat '${p("ssh-rc")}' 2>/dev/null || echo 0)"
`,
    { mode: 0o755 },
  );
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: p("bin"), HOME: dir, BURROW_CLOUD_DIR: dir, BURROW_DEV_HOST: "win.test", BURROW_DEV_T3OS_HOST: "t3os.test", LC_ALL: "C" };
  const sh = (script: string, ...args: string[]) => spawnSync(join(repo, script), args, { encoding: "utf8", env });

  const WIN = "SSH-2.0-OpenSSH_for_Windows_9.5\r\n";
  const LINUX = "SSH-2.0-OpenSSH_10.2p1 Ubuntu-2ubuntu3\r\n";
  const answers = (win: string | null, t3os: string | null) => {
    for (const [h, b] of [["win.test", win], ["t3os.test", t3os]] as const) {
      if (b === null) rmSync(p(`banner-${h}`), { force: true });
      else writeFileSync(p(`banner-${h}`), b);
    }
  };
  const asked = (to: string, secAgo: number) => writeFileSync(p("state", "dev-switch"), `${to} ${now() - secAgo}\n`);
  const reset = () => {
    for (const f of ["ssh-log", "ssh-out", "ssh-rc", "state/dev-switch", "state/lights-dev"]) rmSync(p(f), { force: true });
    answers(null, null);
  };
  const reply = (out: string, rc = 0) => {
    writeFileSync(p("ssh-out"), out);
    writeFileSync(p("ssh-rc"), String(rc));
  };
  const status = () => {
    const r = sh("dev-status.sh");
    eq(r.status, 0, r.stderr);
    const { state, os, switchTo, switchFailed } = JSON.parse(r.stdout);
    return { state, os, switchTo, switchFailed };
  };

  // ---- dev-status.sh: the greeting decides, on either address ----
  const idle = { switchTo: null, switchFailed: false };
  reset();
  deq(status(), { state: "offline", os: null, ...idle });
  answers(WIN, null);
  deq(status(), { state: "performance", os: "windows", ...idle });
  answers(null, LINUX);
  deq(status(), { state: "work", os: "t3os", ...idle });
  // Both systems share one LAN address, so a setting may point at the "wrong" one.
  answers(null, WIN);
  eq(status().state, "performance");
  answers(LINUX, null);
  eq(status().state, "work");
  // Another device on that address is not Dev.
  answers(null, "SSH-2.0-dropbear_2024.86\r\n");
  eq(status().state, "offline");

  // A switch in progress: restarting while the old system stops and while nothing answers.
  reset();
  asked("performance", 5);
  answers(null, LINUX);
  deq(status(), { state: "restarting", os: "t3os", switchTo: "performance", switchFailed: false });
  answers(null, null);
  asked("performance", 290);
  deq(status(), { state: "restarting", os: null, switchTo: "performance", switchFailed: false });
  // The wanted system answers: done, and the request is forgotten.
  answers(WIN, null);
  deq(status(), { state: "performance", os: "windows", ...idle });
  eq(existsSync(p("state", "dev-switch")), false);
  // 5 minutes without an answer: said plainly, never "restarting" for ever.
  asked("work", 301);
  answers(null, null);
  deq(status(), { state: "offline", os: null, switchTo: "work", switchFailed: true });
  // The old system still answers after 3 minutes: the true state, plus the failed switch.
  asked("work", 181);
  answers(WIN, null);
  deq(status(), { state: "performance", os: "windows", switchTo: "work", switchFailed: true });
  // Late is still done. Old and damaged requests say nothing.
  asked("work", 900);
  answers(null, LINUX);
  deq(status(), { state: "work", os: "t3os", ...idle });
  asked("work", 1801);
  answers(null, null);
  deq(status(), { state: "offline", os: null, ...idle });
  for (const bad of ["party 1\n", "work\n", "work x\n", `work ${now() + 3600}\n`, ""]) {
    writeFileSync(p("state", "dev-switch"), bad);
    deq(status(), { state: "offline", os: null, ...idle }, bad);
  }

  // ---- dev-mode.sh ----
  // The mode that is on already, and a PC that is off or restarting: nothing is sent.
  reset();
  answers(WIN, null);
  let r = sh("dev-mode.sh", "performance");
  eq(r.status, 0);
  match(r.stdout, /already/);
  answers(null, null);
  eq(sh("dev-mode.sh", "work").status, 2);
  answers(null, LINUX);
  asked("performance", 10);
  eq(sh("dev-mode.sh", "performance").status, 3);
  eq(sh("dev-mode.sh", "work").status, 3);
  eq(read("ssh-log"), "");

  // Performance: T3OS starts Windows one time. A connection that the restart cuts (255) is still a success.
  for (const rc of [0, 255]) {
    reset();
    answers(null, LINUX);
    reply("Restarting into Windows.\n", rc);
    r = sh("dev-mode.sh", "performance");
    eq(r.status, 0, r.stderr);
    eq(read("ssh-log").trim(), "dev-t3os to-windows");
    match(read("state/dev-switch"), /^performance \d+\n$/);
    eq(read("state/lights-dev"), "on\n");
    eq(status().state, "restarting");
  }
  // Refused by the PC, or no connection: a failure, and no switch is remembered.
  for (const [out, rc] of [["No Windows entry found, nothing done.\n", 1], ["", 255]] as const) {
    reset();
    answers(null, LINUX);
    reply(out, rc);
    r = sh("dev-mode.sh", "performance");
    eq(r.status, 1);
    match(r.stderr, /did not restart/);
    eq(existsSync(p("state", "dev-switch")), false);
    eq(status().state, "work");
  }
  // Work: Windows gets the one-time firmware choice and the restart from its own script.
  reset();
  answers(WIN, null);
  reply("Restarting into T3OS.\r\n");
  eq(sh("dev-mode.sh", "work").status, 0);
  match(read("ssh-log"), /^dev-win powershell .*-File burrow-restart\.ps1 t3os$/m);
  doesNotMatch(read("ssh-log"), /wsl/i);
  match(read("state/dev-switch"), /^work /);

  // Dry run: says what ends and what runs there, sends no restart, remembers nothing.
  reset();
  answers(null, LINUX);
  reply("100 50 100 40 60 40 9\n\n\n\nClaude (3);file copy\n");
  r = sh("dev-mode.sh", "performance", "--dry-run");
  eq(r.status, 0, r.stderr);
  match(r.stdout, /T3OS.*Windows/);
  match(r.stdout, /Everything running on it ends/);
  match(r.stdout, /Claude \(3\), file copy/);
  doesNotMatch(read("ssh-log"), /to-windows/);
  eq(existsSync(p("state", "dev-switch")), false);
  reply("100 50 100 40 60 40 9\n\n\n\n\n");
  match(sh("dev-mode.sh", "performance", "--dry-run").stdout, /No agent, build or game seen/);
  reply("", 255);
  match(sh("dev-mode.sh", "performance", "--dry-run").stdout, /Could not check what is running/);
  for (const args of [[], ["party"], ["work", "--force"]]) eq(sh("dev-mode.sh", ...args).status, 1, args.join(" "));

  // ---- dev-metrics.sh in T3OS: same shape, over the T3OS bridge ----
  reset();
  reply("32000 20000 1000 400 600 40 77\nNVIDIA GeForce RTX 4070 Ti, 32, 33, 12282, 0, 9.90\n\n10 20\nClaude (2);build\n");
  const m = JSON.parse(sh("dev-metrics.sh", "work").stdout);
  match(read("ssh-log"), /^dev-t3os /);
  eq(m.ram.used, 12000);
  eq(m.gpu.temp, 32);
  eq(m.screen, null);
  deq(m.running, ["Claude (2)", "build"]);
  // The disk number is the system plus the work folder. The command itself runs here, with a fake df.
  const command = read("ssh-log").slice("dev-t3os ".length);
  const disk = (...rows: string[]) => {
    writeFileSync(p("bin", "df"), `#!/bin/bash\nprintf '%s\\n' 'Filesystem 1B-blocks Used Avail' ${rows.map((r) => `'${r}'`).join(" ")}\n`, { mode: 0o755 });
    return spawnSync("bash", ["-c", command], { encoding: "utf8", env: { ...process.env, PATH: `${p("bin")}:${process.env.PATH}` } }).stdout.split("\n")[0].split(" ").slice(2, 6);
  };
  deq(disk("/dev/root 100 40 60", "/dev/home 1000 160 740"), ["1100", "200", "800", "20"]);
  deq(disk("/dev/root 100 40 60", "/dev/root 100 40 60"), ["100", "40", "60", "40"]); // no separate /home
  reply("32000 20000 1000 400 600 40 77\n\nunlocked\n10 20\n");
  deq(JSON.parse(sh("dev-metrics.sh", "performance").stdout).running, []);

  // ---- dev-metrics.sh in T3OS carries the fan status from fan-mode status --json ----
  reset();
  const fanJson = JSON.stringify({ mode: "auto", service: "running", failSafe: false, reason: null, targetPct: 37, pumpPct: 60, fanPct: 37, sensors: { cpu: 51, coolant: 32, ram: 39 } });
  reply(`32000 20000 1000 400 600 40 77\nNVIDIA GeForce RTX 4070 Ti, 32, 33, 12282, 0, 9.90\n\n10 20\nClaude (2);build\n${fanJson}\n`);
  const mf = JSON.parse(sh("dev-metrics.sh", "work").stdout);
  eq(mf.fan.mode, "auto");
  eq(mf.fan.pumpPct, 60);
  eq(mf.fan.fanPct, 37);
  match(read("ssh-log"), /fan-mode status --json/);
  reply("32000 20000 1000 400 600 40 77\n\n\n10 20\n\n\n");
  eq(JSON.parse(sh("dev-metrics.sh", "work").stdout).fan, null);

  // ---- dev-t3os.sh: fan mode and lights off over SSH to T3OS ----
  reset();
  answers(null, LINUX);
  reply("mode: full\n");
  let t = sh("dev-t3os.sh", "fan", "full");
  eq(t.status, 0, t.stderr);
  eq(read("ssh-log").trim(), "dev-t3os sudo fan-mode full");
  eq(t.stdout.trim(), "mode: full");
  reset();
  answers(null, LINUX);
  reply("Lights off started.\n");
  t = sh("dev-t3os.sh", "lights-off");
  eq(t.status, 0, t.stderr);
  eq(read("ssh-log").trim(), "dev-t3os sudo systemctl start --no-block lights-off.service");
  // Unreachable T3OS sends nothing; a failed command is an error; bad arguments exit 1.
  reset();
  eq(sh("dev-t3os.sh", "fan", "auto").status, 2);
  eq(sh("dev-t3os.sh", "lights-off").status, 2);
  eq(read("ssh-log"), "");
  reset();
  answers(null, LINUX);
  reply("fan-mode: permission denied\n", 1);
  t = sh("dev-t3os.sh", "fan", "quiet");
  eq(t.status, 1);
  match(t.stderr, /permission denied/);
  for (const args of [[], ["fan"], ["fan", "party"], ["party"]]) eq(sh("dev-t3os.sh", ...args).status, 1, args.join(" "));

  // ---- Restart stays in the system that runs; shutdown works from both ----
  for (const [script, verb] of [["restart-pc.sh", "reboot"], ["shutdown-pc.sh", "poweroff"]]) {
    reset();
    answers(null, LINUX);
    eq(sh(script, "dev").status, 0);
    // Only the PC that has to-windows may act on it: a wrong ssh alias must not stop another machine.
    match(read("ssh-log"), new RegExp(`^dev-t3os command -v to-windows .*&& .*systemctl ${verb}$`, "m"));
    reset();
    answers(WIN, null);
    eq(sh(script, "dev").status, 0);
    match(read("ssh-log"), script === "restart-pc.sh" ? /^dev-win powershell .*burrow-restart\.ps1 windows$/m : /^dev-win shutdown \/s \/t 5$/m);
    reset();
    eq(sh(script, "dev").status, 2);
    asked("work", 5);
    eq(sh(script, "dev").status, 2);
    eq(read("ssh-log"), "");
  }
  console.log("dev-mode script tests passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
