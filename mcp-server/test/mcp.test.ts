import assert from "node:assert/strict";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { VERSIONS, createMcpServer } from "../src/mcp.ts";
import { BACKUP_LOG, CI, OWNER, SCRIPTS, type Deps } from "../src/tools.ts";

const TOKEN = "a".repeat(64);
type Call = { file: string; args: string[] };
let calls: Call[] = [];
let devOpen = true;
let probes: { host: string; port: number }[] = [];
let files: Record<string, string> = {};
const fileOr404 = async (p: string) => (p in files ? files[p]! : Promise.reject(new Error(`ENOENT ${p}`)));

// Mocked deps: record what would run, never touch a real script, docker or Dev.
const deps: Deps = {
  async exec(file, args) {
    calls.push({ file, args });
    if (file === "docker" && args[0] === "ps") return { ok: true, exitCode: 0, output: "home-postgres\trunning\tUp 2 hours" };
    if (file.endsWith("dev-status.sh")) return { ok: true, exitCode: 0, output: '{"state":"work","os":"t3os"}' };
    if (file.endsWith("minidev-mode.sh") && args[0] === "status") {
      return { ok: true, exitCode: 0, output: '{"state":"work","docker":true,"cloudflared":true,"t3code":true,"apollo":true}' };
    }
    if (file.endsWith("host-metrics.sh")) return { ok: true, exitCode: 0, output: '{"uptimeSec":42}' };
    if (file.endsWith("dev-apollo.sh")) return { ok: true, exitCode: 0, output: args[1] === "minidev" ? "running" : "stopped" };
    if (file === "docker" && args[0] === "logs") return { ok: true, exitCode: 0, output: "\x1b[32mhello\x1b[0m" };
    return { ok: true, exitCode: 0, output: "ran" };
  },
  probe: async (host, port) => {
    probes.push({ host, port });
    return devOpen;
  },
  readText: (p) => (p === BACKUP_LOG ? Promise.resolve("line1\nline2\nbackup OK: 3 snapshots\n") : fileOr404(p)),
};

const server = createMcpServer({ token: TOKEN, deps, origins: ["https://ok.example"] });
let base = "";
before(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r()))));
after(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  calls = [];
  devOpen = true;
  probes = [];
  files = {};
});

const auth = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const post = (body: unknown, headers: Record<string, string> = auth) => fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify(body) });
type Rpc<T> = { result: T; error: { code: number } };
const rpc = async <T = unknown>(method: string, params?: unknown) => (await (await post({ jsonrpc: "2.0", id: 1, method, params })).json()) as Rpc<T>;
type Init = { protocolVersion: string; serverInfo: { name: string }; capabilities: { tools?: object } };
const tool = async (name: string, args: unknown) => (await rpc<{ content: { text: string }[]; isError: boolean }>("tools/call", { name, arguments: args })).result;

test("health answers without auth and without secrets", async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, name: "burrow-mcp" });
});

test("a target new URL cannot parse gets 400 and the server keeps running", async () => {
  const status = await new Promise((done, fail) => get(base, { path: "//[" }, (res) => done(res.resume().statusCode)).on("error", fail));
  assert.equal(status, 400);
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test("rejects missing, wrong and wrong-length tokens with 401", async () => {
  const body = { jsonrpc: "2.0", id: 1, method: "ping" };
  const heads: Record<string, string>[] = [{}, { Authorization: `Bearer ${"b".repeat(64)}` }, { Authorization: "Bearer short" }, { Authorization: TOKEN }];
  for (const h of heads) {
    const res = await post(body, { "Content-Type": "application/json", ...h });
    assert.equal(res.status, 401);
  }
});

test("GET and DELETE are 405, bad Origin is 403, bad protocol header is 400", async () => {
  assert.equal((await fetch(`${base}/mcp`, { headers: auth })).status, 405);
  assert.equal((await fetch(`${base}/mcp`, { method: "DELETE", headers: auth })).status, 405);
  assert.equal((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { ...auth, Origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { ...auth, Origin: "https://ok.example" })).status, 200);
  assert.equal((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { ...auth, "MCP-Protocol-Version": "1999-01-01" })).status, 400);
});

test("initialize echoes supported versions and falls back to the newest", async () => {
  for (const v of ["2025-03-26", "2024-11-05"]) {
    const { result } = await rpc<Init>("initialize", { protocolVersion: v, capabilities: {}, clientInfo: { name: "t", version: "1" } });
    assert.equal(result.protocolVersion, v);
    assert.equal(result.serverInfo.name, "burrow-mcp");
    assert.ok(result.capabilities.tools);
  }
  assert.equal((await rpc<Init>("initialize", { protocolVersion: "2099-01-01" })).result.protocolVersion, VERSIONS[0]);
});

test("notifications get 202 with no body; parse errors get 400", async () => {
  const res = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(res.status, 202);
  assert.equal(await res.text(), "");
  const bad = await fetch(`${base}/mcp`, { method: "POST", headers: auth, body: "{nope" });
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as { error: { code: number } }).error.code, -32700);
});

test("a request with a non-string method is -32600; a client response still gets 202", async () => {
  const res = await post({ jsonrpc: "2.0", id: 1, method: 5 });
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as { error: { code: number } }).error.code, -32600);
  assert.equal((await post({ jsonrpc: "2.0", id: 1, result: {} })).status, 202);
});

test("ping, unknown method, unknown tool", async () => {
  assert.deepEqual((await rpc("ping")).result, {});
  assert.equal((await rpc("resources/list")).error.code, -32601);
  assert.equal((await rpc("tools/call", { name: "rm_rf", arguments: {} })).error.code, -32602);
});

test("tools/list exposes exactly the allowlisted tools, no general LLM inference tools", async () => {
  const names = (await rpc<{ tools: { name: string }[] }>("tools/list")).result.tools.map((t) => t.name);
  const base = ["burrow_status", "wake_dev", "dev_mode", "minidev_mode", "dev_apollo", "end_stream", "deploy_repo", "containers", "backup"];
  assert.deepEqual(names, [...base, "ci"]);
  assert.ok(!JSON.stringify((await rpc("tools/list")).result).toLowerCase().includes("inference"));
});

test("burrow_status aggregates MiniDev, Dev and containers", async () => {
  const r = await tool("burrow_status", {});
  assert.equal(r.isError, false);
  const s = JSON.parse(r.content[0]!.text);
  assert.equal(s.dev.state, "work");
  assert.equal(s.dev.apollo, "stopped");
  assert.equal(s.minidev.apollo, "running");
  assert.equal(s.minidev.mode.state, "work");
  assert.equal(s.containers[0].name, "home-postgres");
});

test("burrow_status skips docker ps when MiniDev is in performance mode", async () => {
  const saved = deps.exec;
  deps.exec = async (file, args) => {
    if (file.endsWith("minidev-mode.sh") && args[0] === "status") {
      calls.push({ file, args });
      return { ok: true, exitCode: 0, output: '{"state":"performance","docker":false,"cloudflared":false,"t3code":false,"apollo":false}' };
    }
    return saved(file, args, 10_000);
  };
  const r = await tool("burrow_status", {});
  deps.exec = saved;
  assert.equal(r.isError, false);
  const s = JSON.parse(r.content[0]!.text);
  assert.equal(s.minidev.mode.state, "performance");
  assert.deepEqual(s.containers, []);
  assert.ok(!calls.some((c) => c.file === "docker"));
});

test("input validation rejects bad enums and injection attempts without running anything", async () => {
  const bad: [string, unknown][] = [
    ["dev_mode", { mode: "party" }],
    ["dev_mode", { mode: "performance; reboot" }],
    ["dev_mode", { mode: "work", confirm: "yes" }],
    ["minidev_mode", { mode: "party" }],
    ["minidev_mode", { mode: "performance; reboot" }],
    ["dev_apollo", { action: "restart" }],
    ["end_stream", { host: "dev; reboot" }],
    ["deploy_repo", { action: "deploy", repo: "someone-else/app", subdomain: "x" }],
    ["deploy_repo", { action: "deploy", repo: "app;rm -rf /", subdomain: "x" }],
    ["deploy_repo", { action: "deploy", repo: "..", subdomain: "x" }],
    ["deploy_repo", { action: "deploy", repo: "app", subdomain: "www" }],
    ["deploy_repo", { action: "deploy", repo: "app", subdomain: "mcp" }],
    ["deploy_repo", { action: "deploy", repo: "app", subdomain: "Bad_Sub" }],
    ["deploy_repo", { action: "deploy", repo: "app", subdomain: "ok", branch: "--upload-pack=x" }],
    ["deploy_repo", { action: "deploy", repo: "app", subdomain: "ok", port: 70000 }],
    ["containers", { action: "restart", name: "coolify" }],
    ["containers", { action: "restart", name: "home-postgres" }],
    ["containers", { action: "restart", name: "t3code" }],
    ["containers", { action: "logs", name: "../etc" }],
    ["backup", { action: "delete" }],
    ["ci", { action: "rerun" }],
    ["ci", { action: "logs", id: "../../.env" }],
    ["ci", { action: "enable", repo: "someone-else/app" }],
    ["ci", { action: "enable", repo: "app;rm -rf /" }],
    ["ci", { action: "enable", repo: "app", confirm: "yes" }],
    ["deploy_repo", { action: "deploy", repo: "app", subdomain: "hooks" }],
  ];
  for (const [name, args] of bad) {
    const r = await tool(name, args);
    assert.equal(r.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.match(r.content[0]!.text, /^Invalid input/);
  }
  assert.deepEqual(calls, []);
});

test("valid calls run the right script with exact args", async () => {
  await tool("dev_apollo", { action: "status" });
  await tool("dev_mode", { mode: "work" });
  await tool("dev_mode", { mode: "work", confirm: true });
  await tool("minidev_mode", { mode: "performance" });
  await tool("wake_dev", {});
  await tool("end_stream", { host: "minidev" });
  await tool("deploy_repo", { action: "list" });
  await tool("deploy_repo", { action: "deploy", repo: `${OWNER}/my-app`, subdomain: "my-app", branch: "dev", port: 8080 });
  await tool("ci", { action: "status" });
  await tool("ci", { action: "logs", id: "burrow-0123456789" });
  await tool("ci", { action: "enable", repo: "my-app" });
  await tool("ci", { action: "enable", repo: `${OWNER}/my-app`, confirm: true });
  assert.deepEqual(calls, [
    { file: `${SCRIPTS}/dev-apollo.sh`, args: ["status"] },
    { file: `${SCRIPTS}/dev-mode.sh`, args: ["work", "--dry-run"] },
    { file: `${SCRIPTS}/dev-mode.sh`, args: ["work"] },
    { file: `${SCRIPTS}/minidev-mode.sh`, args: ["performance"] },
    { file: `${SCRIPTS}/wake-dev.sh`, args: [] },
    { file: `${SCRIPTS}/dev-apollo.sh`, args: ["end", "minidev"] },
    { file: `${SCRIPTS}/deploy-repo.sh`, args: ["--list"] },
    { file: `${SCRIPTS}/deploy-repo.sh`, args: [`${OWNER}/my-app`, "my-app", "--branch", "dev", "--port", "8080"] },
    { file: CI, args: ["status"] },
    { file: CI, args: ["logs", "burrow-0123456789"] },
    { file: CI, args: ["enable", `${OWNER}/my-app`] },
    { file: CI, args: ["enable", `${OWNER}/my-app`, "--yes"] },
  ]);
});

test("container logs are capped at 200 lines and stripped of ANSI", async () => {
  const r = await tool("containers", { action: "logs", name: "home-postgres", lines: 5000 });
  assert.equal(r.content[0]!.text, "hello");
  assert.deepEqual(calls, [{ file: "docker", args: ["logs", "--tail", "200", "home-postgres"] }]);
});

test("backup run refuses when Dev T3OS :22 is closed and starts its own unit when open", async () => {
  devOpen = false;
  const closed = await tool("backup", { action: "run" });
  assert.equal(closed.isError, true);
  assert.match(closed.content[0]!.text, /backup target/);
  assert.deepEqual(calls, []);
  assert.deepEqual(probes, [{ host: "dev-t3os.tailnet.ts.net", port: 22 }]);
  devOpen = true;
  assert.equal((await tool("backup", { action: "run" })).isError, false);
  assert.deepEqual(calls, [{ file: "systemd-run", args: ["--user", "--unit=burrow-backup", "--collect", "--quiet", `${SCRIPTS}/backup-minidev.sh`] }]);
  assert.match((await tool("backup", { action: "status" })).content[0]!.text, /backup OK/);
});

test("a failing script comes back as isError with its exit code", async () => {
  const saved = deps.exec;
  deps.exec = async () => ({ ok: false, exitCode: 2, output: "Dev Windows SSH :22 unreachable" });
  const r = await tool("dev_apollo", { action: "start" });
  deps.exec = saved;
  assert.equal(r.isError, true);
  assert.match(r.content[0]!.text, /^Exit 2\nDev Windows SSH/);
});
