// Run: npm test
import { strictEqual as eq, match } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/minidev/boot-signin.sh", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "screen-"));
try {
  // Fake ssh: logs the remote command, prints the screen state from $dir/screen. Nothing leaves this machine.
  const sshLog = join(dir, "ssh-log");
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "secrets"));
  writeFileSync(
    join(dir, "bin", "ssh"),
    `#!/bin/sh\nfor last; do :; done\necho "$last" >> '${sshLog}'\ncase "$last" in\n  *"-Action status"*) cat '${join(dir, "screen")}' ;;\n  *"-Action unlock"*) cat > /dev/null; echo unlocked > '${join(dir, "screen")}' ;;\n  *"-Action lock"*) echo locked > '${join(dir, "screen")}' ;;\nesac\n`,
    { mode: 0o755 },
  );
  const setScreen = (s: string) => writeFileSync(join(dir, "screen"), `${s}\n`);
  const sh = (...args: string[]) =>
    spawnSync(script, args, { encoding: "utf8", env: { ...process.env, BURROW_CLOUD_DIR: dir, PATH: `${join(dir, "bin")}:${process.env.PATH}` } });

  setScreen("locked");
  let r = sh("status", "minidev");
  eq(r.status, 0);
  eq(r.stdout.trim(), "locked");

  // lock needs no PIN file.
  setScreen("unlocked");
  r = sh("lock", "dev");
  eq(r.status, 0);
  eq(readFileSync(join(dir, "screen"), "utf8").trim(), "locked");

  // unlock without a PIN file fails before any ssh call.
  writeFileSync(sshLog, "");
  r = sh("unlock", "minidev");
  eq(r.status, 1);
  match(r.stderr, /PIN secret not configured/);
  eq(readFileSync(sshLog, "utf8"), "");

  // unlock with a PIN file signs in.
  writeFileSync(join(dir, "secrets", "win-pin"), "0000");
  setScreen("locked");
  r = sh("unlock", "minidev");
  eq(r.status, 0);
  eq(readFileSync(join(dir, "screen"), "utf8").trim(), "unlocked");

  // lock fails when the screen stays unlocked (fake ssh ignores the lock action).
  writeFileSync(join(dir, "bin", "ssh"), `#!/bin/sh\nfor last; do :; done\ncase "$last" in\n  *"-Action status"*) cat '${join(dir, "screen")}' ;;\nesac\n`, { mode: 0o755 });
  setScreen("unlocked");
  r = sh("lock", "dev");
  eq(r.status, 1);

  // status fails when ssh prints nothing.
  writeFileSync(join(dir, "bin", "ssh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  r = sh("status", "dev");
  eq(r.status, 1);

  // invalid args
  for (const args of [[], ["bogus", "dev"], ["status", "nope"], ["lock"], ["unlock", "dev", "--x"]]) {
    r = sh(...args);
    eq(r.status, 1, `args ${args.join(" ")}`);
    match(r.stderr, /Usage/);
  }
  console.log("screen tests passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
