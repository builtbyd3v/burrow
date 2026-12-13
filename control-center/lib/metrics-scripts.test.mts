// Run: npm test. Exercises host-metrics.sh and dev-metrics.sh in a temp dir with mocked ssh, nvidia-smi, df and
// /proc/net/dev shims. PATH is locked to the temp bin dir so real ssh or Dev is never touched.
import { deepStrictEqual as deq, strictEqual as eq, match, ok } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HostMetrics } from "./types.ts";

const repo = fileURLToPath(new URL("../../scripts/minidev/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "metrics-scripts-"));
const p = (...a: string[]) => join(dir, ...a);
const TOOLS = ["bash", "sh", "sed", "head", "awk", "timeout", "tr", "jq", "cat", "iconv", "base64", "date"];

try {
  mkdirSync(p("bin"));
  for (const t of TOOLS) {
    const real = spawnSync("bash", ["-c", `type -P ${t}`], { encoding: "utf8" }).stdout.trim();
    ok(real.startsWith("/"), `tool ${t} not found`);
    symlinkSync(real, p("bin", t));
  }

  // Deterministic df/systemctl/openssl shims so tests work on both MiniDev and Linux CI (no /mnt/c).
  writeFileSync(
    p("bin", "df"),
    `#!/bin/sh
case "$*" in
  *"/mnt/c"*) printf '1B-blocks Used Avail Use%%\\n1000000 400000 600000 40%%\\n' ;;
  *) printf 'Use%%\\n25%%\\n' ;;
esac
`,
    { mode: 0o755 },
  );
  writeFileSync(p("bin", "systemctl"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(p("bin", "openssl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });

  writeFileSync(
    p("bin", "nvidia-smi"),
    `#!/bin/sh
[ -f '${p("gpu-out")}' ] || exit 1
cat '${p("gpu-out")}'
`,
    { mode: 0o755 },
  );

  writeFileSync(
    p("bin", "ssh"),
    `#!/bin/bash
for a; do case $a in -o) skip=1 ;; *) if [ -n "$skip" ]; then skip=; elif [ -z "$host" ]; then host=$a; else cmd=$a; fi ;; esac; done
printf '%s\\n%s\\n' "$host" "$cmd" > '${p("ssh-last")}'
[ -f '${p("dev-out")}' ] || exit 255
cat '${p("dev-out")}'
`,
    { mode: 0o755 },
  );

  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: p("bin"),
    HOME: dir,
    BURROW_CLOUD_DIR: dir,
    LC_ALL: "C",
    NVIDIA_SMI_BIN: p("bin", "nvidia-smi"),
    BURROW_PROC_NET_DEV: p("proc-net-dev"),
  };

  const runMetric = (script: string, extra: Record<string, string> = {}): HostMetrics => {
    const r = spawnSync(join(repo, script), [], { encoding: "utf8", env: { ...env, ...extra } });
    eq(r.status, 0, `${script} failed (${r.status}): ${r.stderr}`);
    return JSON.parse(r.stdout) as HostMetrics;
  };

  // ---- host-metrics.sh ----
  const netSample = [
    "Inter-|   Receive                                                |  Transmit",
    " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed",
    "    lo: 9000000   1000    0    0    0     0          0         0 9000000   1000    0    0    0     0       0          0",
    "loopback0: 8000000 900  0    0    0     0          0         0 8000000    900    0    0    0     0       0          0",
    "  eth0: 1000       10    0    0    0     0          0         0 2000        20    0    0    0     0       0          0",
    "  eth1: 3000000000 30  0    0    0     0          0         0 4000000000  40    0    0    0     0       0          0",
    "docker0: 5000       5    0    0    0     0          0         0 6000         6    0    0    0     0       0          0",
    "br-089e6668: 7000   7    0    0    0     0          0         0 8000         8    0    0    0     0       0          0",
    "veth1234abc: 9000   9    0    0    0     0          0         0 11000       11    0    0    0     0       0          0",
    "",
  ].join("\n");
  writeFileSync(p("proc-net-dev"), netSample);
  writeFileSync(p("gpu-out"), "NVIDIA GeForce RTX 3060 Ti, 38, 392, 8192, 14, 21.89\n");

  let m = runMetric("host-metrics.sh");
  deq(m.gpu, {
    name: "NVIDIA GeForce RTX 3060 Ti",
    temp: 38,
    vram_used_mib: 392,
    vram_total_mib: 8192,
    util_pct: 14,
    power_w: 21.89,
  });
  deq(m.net, { rxBytes: 3000001000, txBytes: 4000002000 });
  deq(m.diskC, { total: 1000000, used: 400000, avail: 600000, pct: 40 });
  eq(m.cloudflaredActive, true);

  // en* and wl* interfaces (including no-space after colon) also sum cleanly.
  writeFileSync(
    p("proc-net-dev"),
    [
      "Inter-|   Receive |  Transmit",
      " face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed",
      "  enp3s0:100 1 0 0 0 0 0 0 200 2 0 0 0 0 0 0",
      "  wlan0: 300 3 0 0 0 0 0 0 400 4 0 0 0 0 0 0",
      "",
    ].join("\n"),
  );
  m = runMetric("host-metrics.sh");
  deq(m.net, { rxBytes: 400, txBytes: 600 });

  // [N/A] GPU utilization and power draw parse as null while core fields remain intact.
  writeFileSync(p("gpu-out"), "NVIDIA GeForce RTX 3060 Ti, 40, 512, 8192, [N/A], [N/A]\n");
  m = runMetric("host-metrics.sh");
  deq(m.gpu, {
    name: "NVIDIA GeForce RTX 3060 Ti",
    temp: 40,
    vram_used_mib: 512,
    vram_total_mib: 8192,
    util_pct: null,
    power_w: null,
  });

  // Missing GPU yields gpu: null.
  rmSync(p("gpu-out"));
  m = runMetric("host-metrics.sh");
  eq(m.gpu, null);
  eq(runMetric("host-metrics.sh", { NVIDIA_SMI_BIN: p("missing-nvidia-smi") }).gpu, null);

  // No matching interfaces yields net: null.
  writeFileSync(
    p("proc-net-dev"),
    [
      "Inter-|   Receive |  Transmit",
      " face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed",
      "    lo: 100 1 0 0 0 0 0 0 100 1 0 0 0 0 0 0",
      "docker0: 200 2 0 0 0 0 0 0 200 2 0 0 0 0 0 0",
      "br-deadbeef: 300 3 0 0 0 0 0 0 300 3 0 0 0 0 0 0",
      "vethabc: 400 4 0 0 0 0 0 0 400 4 0 0 0 0 0 0",
      "",
    ].join("\n"),
  );
  m = runMetric("host-metrics.sh");
  eq(m.net, null);

  // ---- dev-metrics.sh ----
  // Normal 4-line output.
  writeFileSync(
    p("dev-out"),
    [
      "68719476736 40000000000 1000000000000 400000000000 600000000000 40 3600\r",
      "NVIDIA GeForce RTX 4090, 45, 2048, 24576, 62, 210.5\r",
      "unlocked\r",
      "9876543210 1234567890\r",
    ].join("\n"),
  );
  m = runMetric("dev-metrics.sh");
  deq(m.gpu, {
    name: "NVIDIA GeForce RTX 4090",
    temp: 45,
    vram_used_mib: 2048,
    vram_total_mib: 24576,
    util_pct: 62,
    power_w: 210.5,
  });
  deq(m.net, { rxBytes: 9876543210, txBytes: 1234567890 });
  eq(m.screen, "unlocked");
  eq(m.uptimeSec, 3600);

  // Verify ssh targeted dev-win and encoded PowerShell queries util, power, and Get-NetAdapterStatistics.
  const [sshHost, sshCmd] = readFileSync(p("ssh-last"), "utf8").split("\n");
  eq(sshHost, "dev-win");
  const encMatch = sshCmd.match(/-EncodedCommand (\S+)/);
  ok(encMatch, `missing -EncodedCommand in: ${sshCmd}`);
  const decodedPs = Buffer.from(encMatch[1], "base64").toString("utf16le");
  match(decodedPs, /utilization\.gpu,power\.draw/);
  match(decodedPs, /Get-NetAdapterStatistics/);

  // [N/A] GPU fields.
  writeFileSync(
    p("dev-out"),
    [
      "68719476736 40000000000 1000000000000 400000000000 600000000000 40 120",
      "NVIDIA GeForce RTX 4090, 45, 2048, 24576, [N/A], [N/A]",
      "locked",
      "100 200",
    ].join("\n"),
  );
  m = runMetric("dev-metrics.sh");
  deq(m.gpu, {
    name: "NVIDIA GeForce RTX 4090",
    temp: 45,
    vram_used_mib: 2048,
    vram_total_mib: 24576,
    util_pct: null,
    power_w: null,
  });
  eq(m.screen, "locked");

  // Missing GPU (empty line 2).
  writeFileSync(
    p("dev-out"),
    ["68719476736 40000000000 1000000000000 400000000000 600000000000 40 120", "", "locked", "100 200"].join("\n"),
  );
  m = runMetric("dev-metrics.sh");
  eq(m.gpu, null);
  eq(m.screen, "locked");
  deq(m.net, { rxBytes: 100, txBytes: 200 });

  // Missing net line (3-line output and empty line 4).
  writeFileSync(
    p("dev-out"),
    ["68719476736 40000000000 1000000000000 400000000000 600000000000 40 120", "NVIDIA GeForce RTX 4090, 45, 2048, 24576, 10, 50", "starting"].join("\n"),
  );
  m = runMetric("dev-metrics.sh");
  eq(m.net, null);
  eq(m.screen, "starting");

  writeFileSync(
    p("dev-out"),
    ["68719476736 40000000000 1000000000000 400000000000 600000000000 40 120", "", "unlocked", ""].join("\n"),
  );
  m = runMetric("dev-metrics.sh");
  eq(m.net, null);

  console.log("metrics script tests passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
