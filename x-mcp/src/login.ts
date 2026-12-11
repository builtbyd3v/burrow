// One-time X login: `npm run login` on MiniDev prints the authorize URL. Open it, approve, and X redirects to
// https://x.<domain>/x/callback, where the running server checks the state and stores the tokens.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadConfig } from "./config.ts";
import { startLogin } from "./x.ts";

const cfg = loadConfig();
if (!cfg.env.X_CLIENT_ID) {
  console.error("X_CLIENT_ID missing in ~/cloud/.env.");
  process.exit(1);
}
mkdirSync(dirname(cfg.pendingPath), { recursive: true, mode: 0o700 });
console.log(`Open this URL within 10 minutes and approve the app:\n\n${startLogin(cfg.pendingPath, cfg.env.X_CLIENT_ID, cfg.redirectUri)}\n`);
console.log(`X must list ${cfg.redirectUri} as a callback URL, and x-mcp.service must be running.`);
