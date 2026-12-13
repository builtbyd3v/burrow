// Run: node lib/cap-fork.test.mts (Node 24 strips the types).
import { deepStrictEqual as eq } from "node:assert";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capStatus, parseTrigger, repos, triggerBuild, type Gh } from "./cap-fork.ts";

// Repo overrides are strict; a bad one never falls back to the default.
eq(repos({}), { upstream: "CapSoftware/Cap", fork: "builtbyd3v/Cap" });
eq(repos({ CAP_FORK_REPO: "me/Cap" }).fork, "me/Cap");
for (const bad of ["me", "me/..", "me/Cap/x", "me/Cap?x=1", "-me/Cap", "https://github.com/me/Cap"]) eq(repos({ CAP_FORK_REPO: bad }).fork, null);

eq(parseTrigger(""), { force: false });
eq(parseTrigger("{}"), { force: false });
eq(parseTrigger('{"force":true}'), { force: true });
for (const bad of ["x", "[]", "null", "true", '{"force":"true"}', '{"force":null}', '{"ref":"evil"}']) eq(parseTrigger(bad), null);

const notFound = { ok: false, output: '{"message":"Not Found"}gh: Not Found (HTTP 404)' };
const release = { ok: true, output: JSON.stringify({ tag_name: "v1", published_at: "2026-12-01T00:00:00Z", html_url: "https://github.com/o/r/releases/tag/v1" }) };
const dir = await mkdtemp(join(tmpdir(), "cap-fork-test-"));
try {
  const mac = join(dir, "cap-mac.json");

  // Before the first fork release: nulls, no errors.
  const early: Gh = async ([, path]) => (path.startsWith("repos/CapSoftware/") ? release : notFound);
  const a = await capStatus(early, {}, mac);
  eq(a, { upstream: { tag: "v1", publishedAt: "2026-12-01T00:00:00Z", url: "https://github.com/o/r/releases/tag/v1" }, release: null, run: null, mac: null, errors: {} });

  // Run and Mac state are mapped; a non-GitHub URL is dropped; a real failure is reported per field.
  await writeFile(mac, JSON.stringify({ tag: "v1", version: "0.4.0", updatedAt: "2026-12-02T00:00:00Z", extra: 1 }));
  const later: Gh = async ([, path]) =>
    path.includes("/runs?")
      ? { ok: true, output: JSON.stringify({ workflow_runs: [{ status: "completed", conclusion: "success", created_at: "c", updated_at: "u", html_url: "javascript:alert(1)", event: "schedule" }] }) }
      : { ok: false, output: "gh: rate limited (HTTP 403)" };
  const b = await capStatus(later, {}, mac);
  eq(b.run, { status: "completed", conclusion: "success", createdAt: "c", updatedAt: "u", url: "", event: "schedule" });
  eq(b.mac, { tag: "v1", version: "0.4.0", updatedAt: "2026-12-02T00:00:00Z" });
  eq(b.errors, { upstream: "gh: rate limited (HTTP 403)", release: "gh: rate limited (HTTP 403)" });
  await writeFile(mac, "not json");
  eq((await capStatus(early, {}, mac)).mac, null);
} finally {
  await rm(dir, { recursive: true, force: true });
}

// Dispatch args, and gh auth failures never surface as 401.
const calls: string[][] = [];
const ok: Gh = async (args) => (calls.push(args), { ok: true, output: "" });
eq(await triggerBuild(ok, {}, false), { status: 200, body: { ok: true, message: "Build triggered" } });
await triggerBuild(ok, {}, true);
const base = ["api", "-X", "POST", "repos/builtbyd3v/Cap/actions/workflows/build-cap-120fps.yml/dispatches", "-f", "ref=main"];
eq(calls, [base, [...base, "-f", "inputs[force]=true"]]);
eq(await triggerBuild(async () => notFound, {}, false), { status: 404, body: { ok: false, error: "gh: Not Found (HTTP 404)" } });
eq((await triggerBuild(async () => ({ ok: false, output: "gh: Bad credentials (HTTP 401)" }), {}, false)).status, 502);
eq((await triggerBuild(ok, { CAP_FORK_REPO: "nope" }, false)).status, 500);
eq(calls.length, 2);
console.log("cap-fork tests passed");
