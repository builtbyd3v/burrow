// Paths and settings. Non-secret knobs come from the environment or allowlisted keys in ~/cloud/.env;
// the GitHub App credentials live in their own mode-600 file, written once by the setup callback.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import type { AppCreds } from "./github.ts";

const HOME = process.env.HOME || homedir();
export const CLOUD = process.env.BURROW_CLOUD_DIR || `${HOME}/cloud`;
export const STATE_DIR = `${CLOUD}/state/burrow-ci`;
export const LOG_DIR = `${STATE_DIR}/logs`;
export const STATE_FILE = `${STATE_DIR}/state.json`;
export const HISTORY_FILE = `${STATE_DIR}/history.jsonl`;
export const SETUP_TOKEN_FILE = `${STATE_DIR}/setup-token`;
export const CREDS_FILE = `${CLOUD}/secrets/burrow-ci-app.json`;

const KEYS = [
  "BURROW_DOMAIN",
  "BURROW_GITHUB_OWNER",
  "BURROW_CI_HOOK_HOST",
  "BURROW_CI_MAX_JOBS",
  "BURROW_CI_JOB_MEMORY",
  "BURROW_CI_JOB_CPUS",
  "BURROW_CI_JOB_DISK_GB",
  "BURROW_CI_CACHE_REPO_GB",
  "BURROW_CI_CACHE_TOTAL_GB",
  "BURROW_CI_PORT",
] as const;

function readEnvFile(): Record<string, string> {
  const out: Record<string, string> = {};
  let text = "";
  try {
    text = readFileSync(`${CLOUD}/.env`, "utf8");
  } catch {
    return out;
  }
  for (const line of text.split("\n")) {
    const m = /^([A-Z0-9_]+)=['"]?([^'"]*)['"]?\s*$/.exec(line);
    if (m && (KEYS as readonly string[]).includes(m[1])) out[m[1]] = m[2];
  }
  return out;
}

const file = readEnvFile();
const get = (k: (typeof KEYS)[number], d: string) => process.env[k] || file[k] || d;
const num = (k: (typeof KEYS)[number], d: number) => {
  const n = Number(get(k, String(d)));
  return Number.isFinite(n) && n > 0 ? n : d;
};

const domain = get("BURROW_DOMAIN", "example.com");
export const config = {
  owner: get("BURROW_GITHUB_OWNER", "your-github-user"),
  hookHost: get("BURROW_CI_HOOK_HOST", `hooks.${domain}`),
  port: num("BURROW_CI_PORT", 3044),
  maxJobs: num("BURROW_CI_MAX_JOBS", 2),
  jobMemory: get("BURROW_CI_JOB_MEMORY", "3g"),
  jobCpus: get("BURROW_CI_JOB_CPUS", "6"),
  jobDiskBytes: num("BURROW_CI_JOB_DISK_GB", 15) * 1e9,
  cacheRepoBytes: num("BURROW_CI_CACHE_REPO_GB", 3) * 1e9,
  cacheTotalBytes: num("BURROW_CI_CACHE_TOTAL_GB", 12) * 1e9,
  image: "burrow-ci-runner:latest",
  network: "burrow-ci",
  bridge: "burrow-ci0",
  dns: ["1.1.1.1", "1.0.0.1"],
};

export function loadCreds(): AppCreds | null {
  try {
    return JSON.parse(readFileSync(CREDS_FILE, "utf8")) as AppCreds;
  } catch {
    return null;
  }
}
