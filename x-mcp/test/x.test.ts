import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { TokenStore, XClient, finishLogin, startLogin, type Tokens } from "../src/x.ts";

type Seen = { url: string; init: RequestInit };
const dir = () => mkdtempSync(join(tmpdir(), "x-mcp-"));
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const form = (init: RequestInit) => new URLSearchParams(String(init.body));

function setup(tokens: Tokens, respond: (s: Seen) => Response | Promise<Response>, secret = "sec") {
  const path = join(dir(), "tokens.json");
  const store = new TokenStore(path);
  store.save(tokens);
  const seen: Seen[] = [];
  const fetchFn = async (url: string | URL | Request, init: RequestInit = {}) => {
    const s = { url: String(url), init };
    seen.push(s);
    return respond(s);
  };
  const x = new XClient({ store, clientId: "cid", clientSecret: secret, fetch: fetchFn as typeof fetch, now: () => 1_000_000 });
  return { x, store, path, seen };
}
const expired: Tokens = { access_token: "old-at", refresh_token: "old-rt", expires_at: 1_000_000, scope: "tweet.read" };

test("an expired token refreshes once for parallel calls, and the rotated refresh token is saved (mode 600) before use", async () => {
  const { x, path, seen } = setup(expired, async ({ url }) => {
    if (url.endsWith("/2/oauth2/token")) return json(200, { access_token: "new-at", refresh_token: "new-rt", expires_in: 7200, scope: "tweet.read" });
    return json(500, {});
  });
  const [a, b] = await Promise.all([x.token(), x.token()]);
  assert.equal(a, "new-at");
  assert.equal(b, "new-at");
  assert.equal(seen.length, 1, "one refresh request, because refresh tokens are single-use");
  const f = form(seen[0].init);
  assert.equal(f.get("grant_type"), "refresh_token");
  assert.equal(f.get("refresh_token"), "old-rt");
  assert.equal((seen[0].init.headers as Record<string, string>).Authorization, `Basic ${Buffer.from("cid:sec").toString("base64")}`);
  const saved = JSON.parse(readFileSync(path, "utf8")) as Tokens;
  assert.equal(saved.refresh_token, "new-rt");
  assert.equal(saved.expires_at, 1_000_000 + 7_200_000);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("a fresh token is used as is, and a public client sends client_id instead of Basic auth", async () => {
  const fresh = { ...expired, expires_at: 9_000_000 };
  const a = setup(fresh, () => json(500, {}));
  assert.equal(await a.x.token(), "old-at");
  assert.equal(a.seen.length, 0);

  const b = setup(expired, () => json(200, { access_token: "n", refresh_token: "r", expires_in: 60 }), "");
  await b.x.token();
  assert.equal(form(b.seen[0].init).get("client_id"), "cid");
  assert.equal((b.seen[0].init.headers as Record<string, string>).Authorization, undefined);
});

test("user ids learned later survive a token refresh", async () => {
  const { x, store } = setup({ ...expired, user_id: "42", username: "me" }, () => json(200, { access_token: "n", refresh_token: "r2", expires_in: 60 }));
  await x.token();
  assert.equal(store.load()?.user_id, "42");
  assert.equal(store.load()?.username, "me");
});

test("an id cached while a refresh is in flight is not lost", async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { x, store } = setup(expired, async () => {
    await gate;
    return json(200, { access_token: "n", refresh_token: "r2", expires_in: 60 });
  });
  const p = x.token();
  store.save({ ...expired, user_id: "42", username: "me" }); // me() caching the id meanwhile
  release();
  await p;
  assert.equal(store.load()?.user_id, "42");
  assert.equal(store.load()?.refresh_token, "r2");
});

test("a rejected refresh says to log in again", async () => {
  const { x } = setup(expired, () => json(400, { error: "invalid_request", error_description: "Value passed for the token was invalid." }));
  await assert.rejects(x.token(), /log in again: npm run login/);
});

test("an API call sends the Bearer token and returns status and JSON", async () => {
  const { x, seen } = setup({ ...expired, expires_at: 9_000_000 }, () => json(200, { data: { id: "1" } }));
  const r = await x.request("GET", "/2/tweets/1", { "tweet.fields": "created_at" });
  assert.deepEqual(r, { status: 200, body: { data: { id: "1" } } });
  assert.equal(seen[0].url, "https://api.x.com/2/tweets/1?tweet.fields=created_at");
  assert.equal((seen[0].init.headers as Record<string, string>).Authorization, "Bearer old-at");
});

test("the login flow accepts only its own state, once, within 10 minutes, and stores the tokens", async () => {
  const d = dir();
  const pending = join(d, "pending.json");
  const store = new TokenStore(join(d, "tokens.json"));
  const url = new URL(startLogin(pending, "cid", "https://x.example.com/x/callback", () => 0));
  assert.equal(url.origin + url.pathname, "https://x.com/i/oauth2/authorize");
  assert.equal(url.searchParams.get("scope"), "tweet.read tweet.write users.read bookmark.read offline.access");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(statSync(pending).mode & 0o777, 0o600);
  const state = url.searchParams.get("state") ?? "";
  assert.ok(state.length >= 32);

  let body = new URLSearchParams();
  const fetchFn = (async (_u: string, init: RequestInit) => {
    body = form(init);
    return json(200, { access_token: "at", refresh_token: "rt", expires_in: 7200, scope: "tweet.read" });
  }) as unknown as typeof fetch;
  const x = new XClient({ store, clientId: "cid", clientSecret: "sec", fetch: fetchFn, now: () => 0 });
  const redirect = "https://x.example.com/x/callback";

  await assert.rejects(finishLogin({ pendingPath: pending, state: "wrong", code: "c", x, redirectUri: redirect, now: () => 0 }), /state/);
  assert.ok(existsSync(pending), "a wrong state does not burn the pending login");
  await finishLogin({ pendingPath: pending, state, code: "the-code", x, redirectUri: redirect, now: () => 1000 });
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("code"), "the-code");
  assert.equal(body.get("redirect_uri"), redirect);
  assert.match(body.get("code_verifier") ?? "", /^[A-Za-z0-9_-]{43,128}$/);
  assert.equal(store.load()?.refresh_token, "rt");
  assert.ok(!existsSync(pending), "single use");
  await assert.rejects(finishLogin({ pendingPath: pending, state, code: "c", x, redirectUri: redirect, now: () => 0 }), /No login in progress/);

  startLogin(pending, "cid", redirect, () => 0);
  const st = (JSON.parse(readFileSync(pending, "utf8")) as { state: string }).state;
  await assert.rejects(finishLogin({ pendingPath: pending, state: st, code: "c", x, redirectUri: redirect, now: () => 11 * 60_000 }), /expired/);
  writeFileSync(pending, "garbage");
  await assert.rejects(finishLogin({ pendingPath: pending, state: st, code: "c", x, redirectUri: redirect, now: () => 0 }), /No login in progress/);
});
