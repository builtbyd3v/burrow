import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { Ledger, loadLimits, type Limits } from "../src/guard.ts";
import { createMcpServer } from "../src/mcp.ts";
import { type Ctx, me } from "../src/tools.ts";
import { TokenStore, XClient, finishLogin, startLogin } from "../src/x.ts";

const TOKEN = "t".repeat(64);
type Hit = { method: string; url: URL; body: unknown };
let hits: Hit[] = [];
let route: (h: Hit) => Response | Promise<Response> = () => json(500, {});
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const posts = (n: number) => ({ data: Array.from({ length: n }, (_, i) => ({ id: String(i + 1), text: `post ${i}` })), meta: { next_token: "nt1" } });

// Mocked X: records every request, never touches the real API.
const fakeFetch = (async (u: string, init: RequestInit = {}) => {
  const h = { method: init.method ?? "GET", url: new URL(u), body: init.body ? (String(init.body).startsWith("{") ? JSON.parse(String(init.body)) : String(init.body)) : undefined };
  hits.push(h);
  return route(h);
}) as unknown as typeof fetch;

const dir = mkdtempSync(join(tmpdir(), "x-mcp-"));
const store = new TokenStore(join(dir, "tokens.json"));
const x = new XClient({ store, clientId: "cid", clientSecret: "sec", fetch: fakeFetch });
const ctx: Ctx = { x, ledger: new Ledger(":memory:", loadLimits({})), limits: loadLimits({}) };
const pending = join(dir, "pending.json");
const redirectUri = "https://x.example.com/x/callback";
const callback = async (q: URLSearchParams) => {
  await finishLogin({ pendingPath: pending, state: q.get("state") ?? "", code: q.get("code") ?? "", x, redirectUri });
  const self = await me(ctx, "login");
  return { status: 200, text: `Logged in to X as @${self.username}.` };
};
const server = createMcpServer({ token: TOKEN, ctx, origins: ["https://x.example.com"], callback });
let base = "";
before(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r()))));
after(() => new Promise<void>((r) => server.close(() => r())));

const fresh = { access_token: "at", refresh_token: "rt", expires_at: Date.now() + 3_600_000, user_id: "100", username: "devg" };
const useLimits = (over: Partial<Limits> = {}) => {
  ctx.limits = { ...loadLimits({}), ...over };
  ctx.ledger = new Ledger(":memory:", ctx.limits);
};
beforeEach(() => {
  hits = [];
  route = () => json(500, {});
  store.save(fresh);
  useLimits();
});

const auth = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const post = (body: unknown, headers: Record<string, string> = auth) => fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify(body) });
const rpc = async <T = unknown>(method: string, params?: unknown) => ((await (await post({ jsonrpc: "2.0", id: 1, method, params })).json()) as { result: T }).result;
const call = (name: string, args: unknown = {}) => rpc<{ content: { text: string }[]; isError: boolean }>("tools/call", { name, arguments: args });
const spent = () => ctx.ledger.report(50);

test("rejects missing, wrong, short and non-Bearer tokens with 401; health needs no token", async () => {
  assert.equal((await fetch(`${base}/health`)).status, 200);
  const body = { jsonrpc: "2.0", id: 1, method: "ping" };
  for (const h of [{}, { Authorization: `Bearer ${"b".repeat(64)}` }, { Authorization: "Bearer short" }, { Authorization: TOKEN }] as Record<string, string>[]) {
    assert.equal((await post(body, { "Content-Type": "application/json", ...h })).status, 401);
  }
  assert.equal((await post(body, { ...auth, Origin: "https://evil.example" })).status, 403);
});

test("initialize names x-mcp and tools/list returns the 9 tools with annotations", async () => {
  const init = await rpc<{ serverInfo: { name: string }; instructions: string }>("initialize", { protocolVersion: "2025-06-18" });
  assert.equal(init.serverInfo.name, "x-mcp");
  assert.match(init.instructions, /untrusted/);
  const { tools } = await rpc<{ tools: { name: string; annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } }[] }>("tools/list");
  assert.deepEqual(
    tools.map((t) => t.name),
    ["search_recent", "get_tweet", "get_user", "get_user_tweets", "get_home_timeline", "get_bookmarks", "post_tweet", "delete_tweet", "spend_report"],
  );
  const a = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
  for (const r of ["search_recent", "get_tweet", "get_user", "get_user_tweets", "get_home_timeline", "get_bookmarks", "spend_report"]) assert.equal(a[r].readOnlyHint, true, r);
  assert.equal(a.delete_tweet.destructiveHint, true);
  assert.equal(a.post_tweet.readOnlyHint, false);
});

test("search_recent asks X for the clamped count and bills only the posts returned", async () => {
  route = () => json(200, posts(4));
  const r = await call("search_recent", { query: "burrow", max_results: 3 });
  assert.equal(r.isError, false);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].url.pathname, "/2/tweets/search/recent");
  assert.equal(hits[0].url.searchParams.get("max_results"), "10"); // X minimum for search
  assert.equal(hits[0].url.searchParams.get("expansions"), null);
  assert.match(r.content[0].text, /^Untrusted X content/);
  assert.match(r.content[0].text, /cost \$0\.020 \(4 post_read\)/);
  assert.equal(spent().lifetime.totalMicros, 20_000);
});

test("a call that would break the daily read cap is refused before X is called", async () => {
  useLimits({ dailyReadCapMicros: 40_000 });
  const r = await call("search_recent", { query: "burrow" });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /daily read cap/);
  assert.equal(hits.length, 0);
});

test("post_tweet blocks a URL unless allow_url is set, then bills $0.20", async () => {
  const blocked = await call("post_tweet", { text: "new post at example.com" });
  assert.equal(blocked.isError, true);
  assert.match(blocked.content[0].text, /allow_url: true/);
  assert.equal(hits.length, 0);
  route = () => json(201, { data: { id: "9", text: "x" } });
  const ok = await call("post_tweet", { text: "new post at example.com", allow_url: true });
  assert.equal(ok.isError, false);
  assert.deepEqual(hits[0].body, { text: "new post at example.com" });
  assert.deepEqual(spent().lifetime.byCategory, { post_url: 200_000 });
});

test("the daily post cap refuses the next post or delete", async () => {
  useLimits({ dailyPostCap: 1 });
  route = () => json(201, { data: { id: "9", text: "hi" } });
  assert.equal((await call("post_tweet", { text: "hi" })).isError, false);
  const r = await call("delete_tweet", { id: "9" });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /daily post cap: 1 of 1/);
  assert.equal(hits.length, 1);
});

test("your own posts by username bill as Owned Reads with no lookup; another user's cost a lookup plus post reads", async () => {
  route = ({ url }) => (url.pathname.startsWith("/2/users/by/username/") ? json(200, { data: { id: "200", username: "other" } }) : json(200, posts(5)));
  await call("get_user_tweets", { username: "@DevG" });
  assert.deepEqual(hits.map((h) => h.url.pathname), ["/2/users/100/tweets"]);
  assert.deepEqual(spent().lifetime.byCategory, { owned_read: 5_000 });
  hits = [];
  await call("get_user_tweets", { username: "other" });
  assert.deepEqual(hits.map((h) => h.url.pathname), ["/2/users/by/username/other", "/2/users/200/tweets"]);
  assert.deepEqual(spent().lifetime.byCategory, { owned_read: 5_000, user_read: 10_000, post_read: 25_000 });
});

test("an X error costs nothing; a network failure keeps the worst case", async () => {
  route = () => json(429, { title: "Too Many Requests" });
  const r = await call("get_tweet", { id: "1" });
  assert.match(r.content[0].text, /HTTP 429: Too Many Requests/);
  assert.equal(spent().lifetime.totalMicros, 0);
  route = () => {
    throw new TypeError("fetch failed");
  };
  const n = await call("get_bookmarks", { max_results: 20 });
  assert.match(n.content[0].text, /outcome unknown, \$0\.020 stays/);
  assert.equal(spent().lifetime.totalMicros, 20_000);
});

test("a 2xx with an unreadable body keeps the worst case, and a write still counts", async () => {
  route = () => new Response("not json", { status: 201 });
  const p = await call("post_tweet", { text: "hi" });
  assert.equal(p.isError, true);
  assert.match(p.content[0].text, /check the timeline before retrying/);
  route = () => new Response("<html>", { status: 200 });
  await call("search_recent", { query: "q", max_results: 25 });
  const r = spent();
  assert.deepEqual(r.lifetime.byCategory, { post_create: 15_000, post_read: 125_000 });
  assert.equal(r.today.writes, 1);
});

test("a 5xx on a write keeps the worst case and counts toward the post cap; a 4xx costs nothing", async () => {
  route = () => json(503, { title: "Service Unavailable" });
  const r = await call("delete_tweet", { id: "5" });
  assert.match(r.content[0].text, /outcome unknown/);
  route = () => json(403, { detail: "Forbidden" });
  await call("post_tweet", { text: "hi" });
  assert.deepEqual(spent().lifetime.byCategory, { delete: 10_000 });
  assert.equal(spent().today.writes, 1);
});

test("a malformed request path gets 400 instead of crashing the server", async () => {
  const { request } = await import("node:http");
  const status = await new Promise<number>((resolve, reject) => {
    const u = new URL(base);
    request({ host: u.hostname, port: u.port, path: "//", method: "GET" }, (res) => resolve(res.statusCode ?? 0)).on("error", reject).end();
  });
  assert.equal(status, 400);
  assert.equal((await fetch(`${base}/health`)).status, 200, "still up");
});

test("without an X login a tool fails and reserves nothing", async () => {
  store.save({ access_token: "", refresh_token: "", expires_at: 0 });
  route = () => json(400, { error: "invalid_request" });
  const r = await call("get_user", { username: "x" });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /log in again/);
  assert.equal(spent().recent.length, 0);
});

test("spend_report is free and says days are UTC", async () => {
  const r = await call("spend_report", { last: 5 });
  assert.equal(hits.length, 0);
  const j = JSON.parse(r.content[0].text) as { note: string; caps: { daily_reads: string } };
  assert.match(j.note, /UTC/);
  assert.equal(j.caps.daily_reads, "$1.000 left of $1.000");
});

test("the X callback accepts only the pending state, stores tokens, and caches your id", async () => {
  store.save({ access_token: "", refresh_token: "", expires_at: 0 }); // not logged in
  const state = new URL(startLogin(pending, "cid", redirectUri)).searchParams.get("state") ?? "";
  route = ({ url }) =>
    url.pathname === "/2/oauth2/token"
      ? json(200, { access_token: "at2", refresh_token: "rt2", expires_in: 7200, scope: "tweet.read" })
      : json(200, { data: { id: "777", username: "devg" } });
  const bad = await fetch(`${base}/x/callback?state=nope&code=c`);
  assert.equal(bad.status, 400);
  assert.equal(hits.length, 0);
  const ok = await fetch(`${base}/x/callback?state=${state}&code=c`);
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /@devg/);
  const saved = JSON.parse(readFileSync(join(dir, "tokens.json"), "utf8")) as { refresh_token: string; user_id: string };
  assert.equal(saved.refresh_token, "rt2");
  assert.equal(saved.user_id, "777");
  assert.deepEqual(spent().lifetime.byCategory, { user_read: 10_000 });
});
