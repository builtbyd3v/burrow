// Run: npm test
import { strictEqual as eq, deepStrictEqual as deep, match } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHUTDOWN_SIGNIN_TTL_S, bootSignInArmArgs, parseSignIn, shouldRunMinidevBootSignIn } from "./boot-signin.ts";

eq(parseSignIn(null), false);
eq(parseSignIn({}), false);
eq(parseSignIn({ signIn: true }), true);
eq(parseSignIn({ signIn: false }), false);
for (const signIn of ["true", 1, null]) eq(parseSignIn({ signIn }), "invalid");

eq(SHUTDOWN_SIGNIN_TTL_S, 86_400);
deep(bootSignInArmArgs("minidev"), ["arm", "minidev"]);
deep(bootSignInArmArgs("minidev", SHUTDOWN_SIGNIN_TTL_S), ["arm", "minidev", "86400"]);

const dir = mkdtempSync(join(tmpdir(), "boot-signin-"));
try {
  eq(shouldRunMinidevBootSignIn(dir), false);
  mkdirSync(join(dir, "state"));
  writeFileSync(join(dir, "state", "boot-signin-minidev"), "");
  eq(shouldRunMinidevBootSignIn(dir), true);

  // Real script in an isolated cloud dir, with a fake ssh so nothing leaves this machine.
  const script = fileURLToPath(new URL("../../scripts/minidev/boot-signin.sh", import.meta.url));
  const flag = join(dir, "state", "boot-signin-minidev");
  const sshCalled = join(dir, "ssh-called");
  mkdirSync(join(dir, "secrets"));
  writeFileSync(join(dir, "secrets", "win-pin"), "0000");
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "ssh"), `#!/bin/sh\ntouch '${sshCalled}'\necho unlocked\n`, { mode: 0o755 });
  const sh = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(script, args, {
      encoding: "utf8",
      env: { ...process.env, BURROW_CLOUD_DIR: dir, PATH: `${join(dir, "bin")}:${process.env.PATH}`, ...env },
    });
  // check-minidev with a pinned boot time, so host uptime never matters.
  const checkMinidev = (bootTime: number) => sh(["check-minidev"], { BURROW_BOOT_TIME: String(bootTime) });
  const now = () => Math.floor(Date.now() / 1000);

  rmSync(flag);
  eq(sh(["arm", "minidev"]).status, 0);
  match(readFileSync(flag, "utf8"), /^\d+\n$/);
  eq(sh(["arm", "minidev", "86400"]).status, 0);
  match(readFileSync(flag, "utf8"), /^\d+ 86400\n$/);

  rmSync(flag);
  for (const ttl of ["abc", "0", "-5", "08", ""]) {
    const r = sh(["arm", "minidev", ttl]);
    eq(r.status, 1, `ttl '${ttl}' must be rejected`);
    match(r.stderr, /ttl_seconds/);
    eq(existsSync(flag), false);
  }

  for (const [age, ttl] of [[700, ""], [90_000, " 86400"]] as const) {
    const ts = now() - age;
    writeFileSync(flag, `${ts}${ttl}\n`);
    const r = checkMinidev(ts + 30);
    eq(r.status, 0);
    match(r.stdout, /expired/);
    match(readFileSync(join(dir, "logs", "boot-signin.log"), "utf8"), /expired/);
    eq(existsSync(flag), false);
    eq(existsSync(sshCalled), false);
  }

  // No reboot since arming: the flag is consumed and nothing is unlocked.
  const armedAt = now() - 700;
  writeFileSync(flag, `${armedAt} 86400\n`);
  const noReboot = checkMinidev(armedAt);
  eq(noReboot.status, 0);
  match(noReboot.stdout, /no reboot since arm/);
  match(readFileSync(join(dir, "logs", "boot-signin.log"), "utf8"), /no reboot since arm/);
  eq(existsSync(flag), false);
  eq(existsSync(sshCalled), false);

  // A stored TTL outlives the 600 s default.
  const ts = now() - 700;
  writeFileSync(flag, `${ts} 86400\n`);
  const r = checkMinidev(ts + 30);
  eq(r.status, 0);
  match(r.stdout, /already signed in/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("boot-signin.test.mts: all assertions passed");
