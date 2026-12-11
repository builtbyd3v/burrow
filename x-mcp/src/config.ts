// Allowlisted config from the environment or ~/cloud/.env. Only these keys are read, so other Burrow secrets
// (database, PaaS, burrow-mcp token) never enter this process.
import { readFileSync } from "node:fs";

const CLOUD = process.env.BURROW_CLOUD_DIR || `${process.env.HOME || "/opt/burrow"}/cloud`;
const KEYS = [
  "X_MCP_TOKEN",
  "X_CLIENT_ID",
  "X_CLIENT_SECRET",
  "X_DAILY_READ_CAP_USD",
  "X_DAILY_POST_CAP",
  "X_TOTAL_CAP_USD",
  "X_MAX_RESULTS_DEFAULT",
  "X_MAX_RESULTS_HARD",
  "BURROW_DOMAIN",
] as const;

export function loadConfig() {
  const text = (() => {
    try {
      return readFileSync(`${CLOUD}/.env`, "utf8");
    } catch {
      return "";
    }
  })();
  const env: Record<string, string | undefined> = {};
  for (const key of KEYS) {
    const line = text.split("\n").find((l) => l.startsWith(`${key}=`));
    const val = (line?.slice(key.length + 1) ?? "").trim().replace(/^(['"])(.*)\1$/, "$2");
    env[key] = process.env[key] || val || undefined;
  }
  const dir = process.env.X_MCP_DIR || `${CLOUD}/x-mcp`;
  const domain = env.BURROW_DOMAIN || "example.com";
  return {
    env,
    tokensPath: `${dir}/tokens.json`,
    ledgerPath: `${dir}/ledger.db`,
    pendingPath: `${dir}/login-pending.json`,
    publicUrl: `https://x.${domain}`,
    redirectUri: `https://x.${domain}/x/callback`,
  };
}
