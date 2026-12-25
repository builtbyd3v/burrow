// Minimal GitHub App client: JWT, installation tokens, and the few REST calls burrow-ci needs.
import { createSign } from "node:crypto";

const API = "https://api.github.com";
export type AppCreds = { id: number; slug: string; clientId: string; webhookSecret: string; pem: string; owner: string };

function b64url(s: string | Buffer) {
  return Buffer.from(s).toString("base64url");
}

export function appJwt(creds: AppCreds, now = Math.floor(Date.now() / 1000)): string {
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: creds.clientId || String(creds.id) }));
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(creds.pem);
  return `${head}.${body}.${b64url(sig)}`;
}

export class GitHubError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function request<T>(method: string, path: string, auth: string | null, body?: unknown): Promise<T> {
  const res = await fetch(path.startsWith("https://") ? path : API + path, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "burrow-ci",
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) throw new GitHubError(res.status, `${method} ${path.replace(API, "")}: ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

export class App {
  private tokens = new Map<number, { token: string; expires: number }>();
  creds: AppCreds;
  constructor(creds: AppCreds) {
    this.creds = creds;
  }

  async token(installationId: number): Promise<string> {
    const hit = this.tokens.get(installationId);
    if (hit && hit.expires - Date.now() > 5 * 60_000) return hit.token;
    const r = await request<{ token: string; expires_at: string }>("POST", `/app/installations/${installationId}/access_tokens`, appJwt(this.creds));
    this.tokens.set(installationId, { token: r.token, expires: Date.parse(r.expires_at) });
    return r.token;
  }

  async as<T>(installationId: number, method: string, path: string, body?: unknown): Promise<T> {
    return request<T>(method, path, await this.token(installationId), body);
  }

  installations() {
    return request<Array<{ id: number; account: { login: string } }>>("GET", "/app/installations", appJwt(this.creds));
  }

  async repos(installationId: number): Promise<Repo[]> {
    const out: Repo[] = [];
    for (let page = 1; ; page++) {
      const r = await this.as<{ repositories: Repo[] }>(installationId, "GET", `/installation/repositories?per_page=100&page=${page}`);
      out.push(...r.repositories);
      if (r.repositories.length < 100) return out;
    }
  }

  jitConfig(installationId: number, repo: string, name: string, labels: string[]) {
    return this.as<{ runner: { id: number }; encoded_jit_config: string }>(installationId, "POST", `/repos/${repo}/actions/runners/generate-jitconfig`, {
      name,
      runner_group_id: 1,
      labels,
      work_folder: "_work",
    });
  }

  runner(installationId: number, repo: string, runnerId: number) {
    return this.as<{ busy?: boolean }>(installationId, "GET", `/repos/${repo}/actions/runners/${runnerId}`);
  }

  deleteRunner(installationId: number, repo: string, runnerId: number) {
    return this.as(installationId, "DELETE", `/repos/${repo}/actions/runners/${runnerId}`);
  }

  // Public repos: a fork PR from anyone outside the repo waits for the owner's approval before any job runs.
  async ensureForkApproval(installationId: number, repo: string): Promise<"ok" | "set"> {
    const path = `/repos/${repo}/actions/permissions/fork-pr-contributor-approval`;
    const cur = await this.as<{ approval_policy?: string }>(installationId, "GET", path);
    if (cur.approval_policy === FORK_POLICY) return "ok";
    await this.as(installationId, "PUT", path, { approval_policy: FORK_POLICY });
    return "set";
  }
}

export const FORK_POLICY = "all_external_contributors";
export type Repo = { id: number; full_name: string; private: boolean; archived: boolean; owner: { login: string } };
export type WorkflowJob = {
  id: number;
  run_id: number;
  name: string;
  status: string;
  conclusion: string | null;
  labels: string[];
  runner_name: string | null;
  html_url: string;
  created_at: string;
  workflow_name?: string;
};

export function convertManifest(code: string) {
  return request<{ id: number; slug: string; client_id: string; webhook_secret: string; pem: string; owner: { login: string } }>(
    "POST",
    `/app-manifests/${encodeURIComponent(code)}/conversions`,
    null,
  );
}
