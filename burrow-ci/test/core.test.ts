import assert from "node:assert/strict";
import { createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { appManifest, parseSize, planEvictions, planSpawns, rewriteRunsOn, verifySignature, wantsBurrow } from "../src/core.ts";
import { jailArgs } from "../src/docker.ts";
import { appJwt } from "../src/github.ts";

test("takes only jobs that ask for burrow and nothing the runner lacks", () => {
  assert.equal(wantsBurrow(["self-hosted", "burrow"]), true);
  assert.equal(wantsBurrow(["burrow"]), true);
  assert.equal(wantsBurrow(["Self-Hosted", "Linux", "X64", "BURROW"]), true);
  assert.equal(wantsBurrow(["ubuntu-latest"]), false);
  assert.equal(wantsBurrow(["self-hosted"]), false, "plain self-hosted jobs belong to other runners (Dojo)");
  assert.equal(wantsBurrow(["self-hosted", "minidev"]), false);
  assert.equal(wantsBurrow(["self-hosted", "burrow", "gpu"]), false, "a label we lack would leave the runner idle");
});

test("webhook signature: valid HMAC passes, anything else fails", () => {
  const body = Buffer.from('{"action":"queued"}');
  const sig = `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`;
  assert.equal(verifySignature("s3cret", body, sig), true);
  assert.equal(verifySignature("other", body, sig), false);
  assert.equal(verifySignature("s3cret", Buffer.from('{"action":"completed"}'), sig), false);
  assert.equal(verifySignature("s3cret", body, undefined), false);
  assert.equal(verifySignature("s3cret", body, "sha1=abc"), false);
  assert.equal(verifySignature("", body, sig), false);
});

test("spawns up to the cap, oldest first; the rest wait", () => {
  const q = [
    { id: 2, repo: "o/b", queuedAt: 20 },
    { id: 1, repo: "o/a", queuedAt: 10 },
    { id: 3, repo: "o/c", queuedAt: 30 },
  ];
  assert.deepEqual(planSpawns(q, [], 2), ["o/a", "o/b"]);
  assert.deepEqual(planSpawns(q, [{ repo: "o/x", state: "busy" }], 2), ["o/a"]);
  assert.deepEqual(planSpawns(q, [{ repo: "o/x", state: "busy" }, { repo: "o/y", state: "busy" }], 2), []);
});

test("a waiting runner of the same repo covers one queued job", () => {
  const q = [
    { id: 1, repo: "o/a", queuedAt: 1 },
    { id: 2, repo: "o/a", queuedAt: 2 },
  ];
  assert.deepEqual(planSpawns(q, [{ repo: "o/a", state: "waiting" }], 4), ["o/a"]);
  assert.deepEqual(planSpawns(q, [{ repo: "o/a", state: "busy" }], 4), ["o/a", "o/a"]);
  assert.deepEqual(planSpawns(q, [{ repo: "o/b", state: "waiting" }], 2), ["o/a"], "another repo's runner cannot take it");
});

test("cache eviction: oversized repo caches first, then least recently used, never in-use ones", () => {
  const G = 1e9;
  const vols = [
    { name: "c-1", bytes: 4 * G, lastUsed: 5 },
    { name: "c-2", bytes: 2 * G, lastUsed: 1 },
    { name: "c-3", bytes: 2 * G, lastUsed: 2 },
    { name: "c-4", bytes: 2 * G, lastUsed: 3 },
  ];
  assert.deepEqual(planEvictions(vols, new Set(), 3 * G, 100 * G), ["c-1"]);
  assert.deepEqual(planEvictions(vols, new Set(), 3 * G, 4 * G), ["c-1", "c-2"]);
  assert.deepEqual(planEvictions(vols, new Set(["c-1", "c-2"]), 3 * G, 4 * G), ["c-3", "c-4"]);
});

test("parses docker sizes", () => {
  assert.equal(parseSize("0B"), 0);
  assert.equal(parseSize("12.5kB"), 12500);
  assert.equal(parseSize("1.2GB (virtual 3GB)"), 1.2e9);
  assert.equal(parseSize("garbage"), 0);
});

test("enable rewrites plain Ubuntu jobs and lists the rest", () => {
  const yaml = [
    "jobs:",
    "  a:",
    "    runs-on: ubuntu-latest",
    "  b:",
    '    runs-on: "ubuntu-24.04" # pinned',
    "  c:",
    "    runs-on: ${{ matrix.os }}",
    "  d:",
    "    runs-on: macos-latest",
    "  e:",
    "    runs-on: [self-hosted, burrow]",
  ].join("\n");
  const r = rewriteRunsOn(yaml);
  assert.equal(r.changed, 2);
  assert.match(r.text, /a:\n {4}runs-on: \[self-hosted, burrow\]\n/);
  assert.match(r.text, /runs-on: \[self-hosted, burrow\] # pinned/);
  assert.deepEqual(r.skipped, ["${{ matrix.os }}", "macos-latest"]);
});

test("App manifest: private app, only the permissions and events burrow-ci needs", () => {
  const m = appManifest({ name: "burrow-ci", owner: "someone", hookUrl: "https://hooks.example.com/webhook", redirectUrl: "https://hooks.example.com/setup/t/done" });
  assert.equal(m.public, false);
  assert.deepEqual(m.default_permissions, { administration: "write", actions: "read", metadata: "read" });
  assert.deepEqual(m.default_events, ["workflow_job", "repository", "public"]);
  assert.equal(m.hook_attributes.url, "https://hooks.example.com/webhook");
});

test("App JWT is RS256 signed with the App key and short-lived", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  const jwt = appJwt({ id: 1, slug: "x", clientId: "Iv1.abc", webhookSecret: "", pem, owner: "o" }, 1000);
  const [h, b, s] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(b, "base64url").toString()), { iat: 940, exp: 1540, iss: "Iv1.abc" });
  assert.equal(createVerify("RSA-SHA256").update(`${h}.${b}`).verify(publicKey, Buffer.from(s, "base64url")), true);
});

test("job containers: jailed network, no host search domains, no privileges, no mounts", () => {
  const a = jailArgs();
  const after = (f: string) => a[a.indexOf(f) + 1];
  assert.equal(after("--network"), "burrow-ci");
  assert.equal(after("--dns-search"), ".", "host search domains (the tailnet name) must not reach the job");
  assert.equal(after("--hostname"), "runner");
  assert.equal(after("--cap-drop"), "ALL");
  assert.equal(after("--security-opt"), "no-new-privileges");
  assert.ok(!a.includes("-v") && !a.includes("--privileged") && !a.join(" ").includes("docker.sock"));
});
