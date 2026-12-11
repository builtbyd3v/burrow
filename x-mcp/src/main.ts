// Entry point: allowlisted config, the SQLite ledger, the X client, and the HTTP server on 127.0.0.1.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadConfig } from "./config.ts";
import { Ledger, loadLimits } from "./guard.ts";
import { createMcpServer } from "./mcp.ts";
import { type Ctx, me } from "./tools.ts";
import { TokenStore, XClient, finishLogin } from "./x.ts";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 3043);

const cfg = loadConfig();
const token = cfg.env.X_MCP_TOKEN ?? "";
if (token.length < 32) {
  console.error("X_MCP_TOKEN missing or shorter than 32 chars; refusing to start.");
  process.exit(1);
}
// Without X credentials the server still starts (auth and spend_report work); X tools then say to log in.
if (!cfg.env.X_CLIENT_ID) console.warn("X_CLIENT_ID missing in ~/cloud/.env: X tools fail until it is added and npm run login is done.");
mkdirSync(dirname(cfg.ledgerPath), { recursive: true, mode: 0o700 });
const limits = loadLimits(cfg.env);
const x = new XClient({ store: new TokenStore(cfg.tokensPath), clientId: cfg.env.X_CLIENT_ID ?? "", clientSecret: cfg.env.X_CLIENT_SECRET });
const ctx: Ctx = { x, ledger: new Ledger(cfg.ledgerPath, limits), limits };

async function callback(q: URLSearchParams) {
  const err = q.get("error");
  if (err) return { status: 400, text: `X login was not approved (${err.slice(0, 40)}). Run npm run login again.` };
  await finishLogin({ pendingPath: cfg.pendingPath, state: q.get("state") ?? "", code: q.get("code") ?? "", x, redirectUri: cfg.redirectUri });
  const self = await me(ctx, "login"); // one billed GET /2/users/me ($0.010), cached in tokens.json
  console.log(`X login finished for @${self.username}`);
  return { status: 200, text: `Logged in to X as @${self.username}. You can close this tab.` };
}

createMcpServer({ token, ctx, origins: [cfg.publicUrl], callback }).listen(PORT, HOST, () => console.log(`x-mcp listening on http://${HOST}:${PORT}/mcp`));
