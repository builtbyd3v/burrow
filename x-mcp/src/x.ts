// X API client: OAuth 2.0 user tokens (Authorization Code + PKCE), rotating refresh tokens, plain fetch.
// Refresh tokens are single-use: refresh is single-flight, and the new pair is on disk before the access token is used.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

const API = "https://api.x.com";
const TOKEN_URL = `${API}/2/oauth2/token`;
const AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
export const SCOPES = "tweet.read tweet.write users.read bookmark.read offline.access";
const LOGIN_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 60_000;
const TIMEOUT_MS = 20_000;

export type Tokens = { access_token: string; refresh_token: string; expires_at: number; scope?: string; user_id?: string; username?: string };

/** Write a secret file atomically: temp file with mode 600, then rename over the old one. */
function writePrivate(path: string, data: string) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export class TokenStore {
  path: string;
  constructor(path: string) {
    this.path = path;
  }
  load(): Tokens | null {
    const t = readJson(this.path) as Tokens | null;
    return t && typeof t.access_token === "string" && typeof t.refresh_token === "string" ? t : null;
  }
  save(t: Tokens) {
    writePrivate(this.path, `${JSON.stringify(t, null, 2)}\n`);
  }
}

type Opts = { store: TokenStore; clientId: string; clientSecret?: string; fetch?: typeof fetch; now?: () => number };

export class XClient {
  store: TokenStore;
  private clientId: string;
  private clientSecret: string;
  private fetch: typeof fetch;
  private now: () => number;
  private refreshing: Promise<string> | null = null;

  constructor({ store, clientId, clientSecret = "", fetch: f = fetch, now = Date.now }: Opts) {
    this.store = store;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.fetch = f;
    this.now = now;
  }

  private async tokenRequest(params: Record<string, string>): Promise<Tokens> {
    const body = new URLSearchParams(params);
    const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
    // Confidential client: HTTP Basic. Public client: client_id in the body.
    if (this.clientSecret) headers.Authorization = `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64")}`;
    else body.set("client_id", this.clientId);
    const res = await this.fetch(TOKEN_URL, { method: "POST", headers, body: body.toString(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || typeof j.access_token !== "string" || typeof j.refresh_token !== "string") {
      // Only the error code goes into the message: never echo token values.
      const code = typeof j.error === "string" ? ` ${j.error}` : "";
      throw new Error(`X refused the token request (HTTP ${res.status}${code}); log in again: npm run login (on MiniDev, in ~/cloud/x-mcp).`);
    }
    return {
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: this.now() + Number(j.expires_in ?? 7200) * 1000,
      scope: typeof j.scope === "string" ? j.scope : undefined,
    };
  }

  /** A valid access token, refreshing (once, for all waiters) when it is about to expire. */
  async token(): Promise<string> {
    const t = this.store.load();
    if (!t) throw new Error("Not logged in to X yet: run npm run login on MiniDev (in ~/cloud/x-mcp), then open the printed URL.");
    if (t.expires_at - this.now() > REFRESH_MARGIN_MS) return t.access_token;
    this.refreshing ??= this.tokenRequest({ grant_type: "refresh_token", refresh_token: t.refresh_token })
      .then((n) => {
        // Re-read: me() may have cached the user id while the refresh was in flight.
        const cur = this.store.load() ?? t;
        this.store.save({ ...n, user_id: cur.user_id, username: cur.username });
        return n.access_token;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  async exchangeCode(code: string, verifier: string, redirectUri: string): Promise<Tokens> {
    const t = await this.tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier });
    this.store.save(t);
    return t;
  }

  /** One X API call. Network errors and timeouts throw, so the caller can keep the worst-case reservation. */
  async request(method: "GET" | "POST" | "DELETE", path: string, query: Record<string, string> = {}, body?: unknown): Promise<{ status: number; body: unknown }> {
    const qs = new URLSearchParams(query).toString();
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.token()}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await this.fetch(`${API}${path}${qs ? `?${qs}` : ""}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
}

const b64url = (b: Buffer) => b.toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest();

/** Mint a PKCE login: state + verifier go to a mode-600 file the server's callback reads. Returns the authorize URL. */
export function startLogin(pendingPath: string, clientId: string, redirectUri: string, now: () => number = Date.now): string {
  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(48)); // 64 chars, inside the 43 to 128 the PKCE spec allows
  writePrivate(pendingPath, JSON.stringify({ state, verifier, created: now() }));
  const u = new URL(AUTHORIZE_URL);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    code_challenge: b64url(sha(verifier)),
    code_challenge_method: "S256",
  }).toString();
  return u.toString();
}

type Finish = { pendingPath: string; state: string; code: string; x: XClient; redirectUri: string; now?: () => number };

/** The callback: accept only the pending state, once, within 10 minutes, then trade the code for tokens. */
export async function finishLogin({ pendingPath, state, code, x, redirectUri, now = Date.now }: Finish): Promise<Tokens> {
  const p = readJson(pendingPath) as { state?: unknown; verifier?: unknown; created?: unknown } | null;
  if (!p || typeof p.state !== "string" || typeof p.verifier !== "string" || typeof p.created !== "number") {
    throw new Error("No login in progress: run npm run login first.");
  }
  // Equal-length digests, so the compare is constant-time and never throws.
  if (!timingSafeEqual(sha(state), sha(p.state))) throw new Error("Login refused: the state does not match.");
  rmSync(pendingPath, { force: true }); // single use, also when the exchange fails
  if (now() - p.created > LOGIN_TTL_MS) throw new Error("Login expired: run npm run login again.");
  return x.exchangeCode(code, p.verifier, redirectUri);
}
