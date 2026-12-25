// Starts the real dispatcher (src/main.ts) with a fake docker CLI on PATH and a fake GitHub API, on a throwaway state dir.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const MIN = 60_000;
const SECRET = "s3cret";
const RUNNER = "burrow-0000000001";
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" }).toString();

type Saved = { name: string; repo: string; repoId: number; inst: number; runnerId?: number; state: string; startedAt: number };
const saved = (state: "waiting" | "busy", ageMs: number): Saved => ({ name: RUNNER, repo: "o/a", repoId: 1, inst: 5, runnerId: 7, state, startedAt: Date.now() - ageMs });

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

const read = (f: string) => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

async function until(what: string, ok: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (ok()) return;
    await sleep(25);
  }
  assert.fail(`timed out waiting for ${what}`);
}

// A dispatcher that has just restarted: "records" is what it saved before, one container is still running.
async function restart(t: TestContext, records: Saved[], github = "idle") {
  const dir = mkdtempSync(`${tmpdir()}/burrow-ci-test-`);
  const state = `${dir}/state/burrow-ci`;
  mkdirSync(state, { recursive: true });
  mkdirSync(`${dir}/secrets`);
  mkdirSync(`${dir}/bin`);
  writeFileSync(`${dir}/secrets/burrow-ci-app.json`, JSON.stringify({ id: 1, slug: "x", clientId: "c", webhookSecret: SECRET, pem, owner: "o" }));
  writeFileSync(`${state}/state.json`, JSON.stringify({ runners: records }));
  writeFileSync(`${dir}/containers`, `${RUNNER}\t1\to/a\t0B\n`);
  writeFileSync(`${dir}/bin/docker`, `#!/bin/sh\necho "$*" >> "$FAKE_DIR/docker.calls"\n[ "$1" = ps ] && cat "$FAKE_DIR/containers"\nexit 0\n`);
  chmodSync(`${dir}/bin/docker`, 0o755);
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", fileURLToPath(new URL("./fake-github.ts", import.meta.url)), fileURLToPath(new URL("../src/main.ts", import.meta.url))], {
    env: { PATH: `${dir}/bin:${process.env.PATH}`, BURROW_CLOUD_DIR: dir, BURROW_CI_PORT: String(port), BURROW_GITHUB_OWNER: "o", FAKE_DIR: dir, FAKE_RUNNER: github },
  });
  let out = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (out += c));
  t.after(() => {
    child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  });
  await until("the dispatcher to listen", () => out.includes("listening"));
  const githubCalls = () => read(`${dir}/github.calls`).split("\n").filter((l) => l.includes("/actions/runners/"));
  const stops = () => read(`${dir}/docker.calls`).split("\n").filter((l) => l.startsWith("stop "));
  // A read can land halfway through the dispatcher's write: count that as "not written yet" and poll again.
  const record = (): { updatedAt?: string; runners: Saved[] } => {
    try {
      return JSON.parse(read(`${state}/state.json`));
    } catch {
      return { runners: [] };
    }
  };
  // The first state write after startup: what a second restart would load.
  const persisted = async () => {
    await until("state.json", () => !!record().updatedAt);
    return record().runners.find((r) => r.name === RUNNER);
  };
  return { port, output: () => out, githubCalls, stops, record, persisted };
}

const GET = "GET /repos/o/a/actions/runners/7";
const DELETE = "DELETE /repos/o/a/actions/runners/7";

test("after a restart, an idle runner is deregistered and stopped, not held for 6 h", async (t) => {
  const d = await restart(t, [saved("waiting", 20 * MIN)]);
  await until("the stop", () => d.stops().length > 0);
  assert.deepEqual(d.githubCalls(), [GET, DELETE], "asks first, then deregisters before stopping");
  assert.deepEqual(d.stops(), [`stop -t 10 ${RUNNER}`]);
});

test("a lost in_progress webhook does not kill the job: GitHub says the runner is busy", async (t) => {
  const d = await restart(t, [saved("waiting", 20 * MIN)], "busy");
  await until("the runner to be marked busy", () => d.record().runners[0]?.state === "busy");
  assert.deepEqual(d.githubCalls(), [GET]);
  assert.deepEqual(d.stops(), []);
  assert.equal(d.record().runners[0].runnerId, 7);
});

for (const [github, why] of [["error", "GitHub errors"], ["missing", "GitHub says 404"], ["no-busy-field", "the answer has no busy field"], ["refuses-delete", "GitHub refuses the deregistration"]]) {
  test(`an idle-looking runner is kept when ${why}`, async (t) => {
    const d = await restart(t, [saved("waiting", 20 * MIN)], github);
    await until("the GitHub call", () => d.githubCalls().length > (github === "refuses-delete" ? 1 : 0));
    await sleep(500);
    assert.deepEqual(d.stops(), []);
    assert.equal((await d.persisted())?.state, "waiting");
  });
}

test("a runner GitHub cannot answer for is still stopped at the 6 h cap", async (t) => {
  const d = await restart(t, [saved("waiting", 7 * 60 * MIN)], "error");
  await until("the stop", () => d.stops().length > 0);
});

test("after a restart, a busy runner keeps its id and state and is left alone", async (t) => {
  const d = await restart(t, [saved("busy", 20 * MIN)]);
  const r = await d.persisted();
  assert.equal(r?.runnerId, 7);
  assert.equal(r?.inst, 5);
  assert.equal(r?.state, "busy");
  assert.deepEqual(d.githubCalls(), []);
  assert.deepEqual(d.stops(), []);
});

test("a container with no saved record is treated as busy", async (t) => {
  const d = await restart(t, []);
  assert.equal((await d.persisted())?.state, "busy");
  assert.deepEqual(d.githubCalls(), []);
  assert.deepEqual(d.stops(), []);
});

// Sent with node:http so the target reaches the server exactly as written.
const rawStatus = (port: number, method: string, path: string) =>
  new Promise<number | undefined>((resolve, reject) => {
    request({ host: "127.0.0.1", port, method, path }, (res) => resolve(res.resume().statusCode)).on("error", reject).end();
  });

test("an unsigned request with an unparseable path gets 400 and the dispatcher keeps serving", async (t) => {
  const d = await restart(t, []);
  for (const method of ["GET", "POST"]) assert.equal(await rawStatus(d.port, method, "//["), 400);
  assert.equal(await rawStatus(d.port, "GET", "/health"), 200);
});

test("a replayed signed body is dropped even under a new delivery id", async (t) => {
  const d = await restart(t, []);
  const body = JSON.stringify({ installation: { id: 5 }, repository: { owner: { login: "someone-else" } } });
  const signature = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
  for (const delivery of ["first", "second"]) {
    const res = await fetch(`http://127.0.0.1:${d.port}/webhook`, {
      method: "POST",
      headers: { "x-hub-signature-256": signature, "x-github-delivery": delivery, "x-github-event": "ping" },
      body,
    });
    assert.equal(res.status, 202);
  }
  await sleep(200);
  assert.equal(d.output().split("ignored event from another owner").length - 1, 1);
});
