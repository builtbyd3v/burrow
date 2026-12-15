// Entry point: real deps (execFile, no shell) and allowlisted config + token from the environment or ~/cloud/.env.
// Only BURROW_MCP_TOKEN and non-secret BURROW_* host/domain keys are read from .env, so other secrets never enter this process.
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { connect } from "node:net";
import type { Deps, RunResult } from "./tools.ts";

const CLOUD = process.env.BURROW_CLOUD_DIR || `${process.env.HOME || "/opt/burrow"}/cloud`;
const ENV_FILE = `${CLOUD}/.env`;
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 3041);
const SERVE_PORT = 3040; // Tailscale Serve binds :3040 on Windows; WSL2 mirrored networking shares ports, so bind locally on 3041.
const MAX_OUTPUT = 200_000;
const ENV_KEYS = ["BURROW_MCP_TOKEN", "BURROW_MINIDEV_HOST", "BURROW_DEV_HOST", "BURROW_DOMAIN", "BURROW_GITHUB_OWNER"] as const;

const exec = (file: string, args: string[], timeoutMs: number) =>
  new Promise<RunResult>((resolve) => {
    let output = "";
    const add = (c: Buffer | string) => {
      if (output.length < MAX_OUTPUT) output += c;
    };
    const child = execFile(file, args, { timeout: timeoutMs, maxBuffer: 16 * MAX_OUTPUT }, (err) => {
      const exitCode = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      if (err?.killed) output += `\n[stopped after ${timeoutMs / 1000}s]`;
      if (err && typeof err.code === "string") output += `\n${err.message}`;
      resolve({ ok: !err, exitCode, output: output.trimEnd() });
    });
    child.stdout?.on("data", add);
    child.stderr?.on("data", add);
  });

const probe = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const s = connect({ host, port, timeout: 2000 });
    const done = (up: boolean) => {
      s.destroy();
      resolve(up);
    };
    s.once("connect", () => done(true));
    s.once("timeout", () => done(false));
    s.once("error", () => done(false));
  });

const deps: Deps = {
  exec,
  probe,
  readText: (p) => readFile(p, "utf8"),
  readBytes: (p) => readFile(p),
  async writeText(p, text) {
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, text);
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

async function loadEnv(): Promise<void> {
  const text = await readFile(ENV_FILE, "utf8").catch(() => "");
  for (const key of ENV_KEYS) {
    if (process.env[key]) continue;
    const line = text.split("\n").find((l) => l.startsWith(`${key}=`));
    const val = (line?.slice(key.length + 1) ?? "").trim().replace(/^(['"])(.*)\1$/, "$2");
    if (val) process.env[key] = val;
  }
}

await loadEnv();
const t = process.env.BURROW_MCP_TOKEN ?? "";
if (t.length < 32) {
  console.error("BURROW_MCP_TOKEN missing or shorter than 32 chars; refusing to start.");
  process.exit(1);
}
const { createMcpServer } = await import("./mcp.ts");
const minidevHost = process.env.BURROW_MINIDEV_HOST || "minidev.tailnet.ts.net";
const domain = process.env.BURROW_DOMAIN || "example.com";
createMcpServer({ token: t, deps, origins: [`https://${minidevHost}:${SERVE_PORT}`, `https://mcp.${domain}`] }).listen(PORT, HOST, () =>
  console.log(`burrow-mcp listening on http://${HOST}:${PORT}/mcp`),
);
