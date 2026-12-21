// burrow-ci CLI: status, jobs, logs, enable, scan, setup, policy, selftest, build. Add --json for machine output.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { CLOUD, HISTORY_FILE, LOG_DIR, SETUP_TOKEN_FILE, STATE_FILE, config, loadCreds } from "./config.ts";
import { rewriteRunsOn } from "./core.ts";
import { App } from "./github.ts";
import { checkIsolation } from "./isolation.ts";

const [cmd = "help", ...rest] = process.argv.slice(2);
const json = rest.includes("--json");
const args = rest.filter((a) => !a.startsWith("--"));
const flag = (f: string) => rest.includes(f);
const REPO = /^[A-Za-z0-9_.-]{1,100}(\/[A-Za-z0-9_.-]{1,100})?$/;
const BRANCH = "ci/burrow-runner";

function out(data: unknown, text: string) {
  console.log(json ? JSON.stringify(data, null, 2) : text);
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

type Hist = { at: string; runner: string; repo: string; jobId: number | null; job: string | null; url: string | null; conclusion: string; stopReason: string | null; seconds: number };
function history(n: number): Hist[] {
  if (!existsSync(HISTORY_FILE)) return [];
  return readFileSync(HISTORY_FILE, "utf8").split("\n").filter(Boolean).slice(-n).map((l) => JSON.parse(l) as Hist).reverse();
}

function fullRepo(r: string) {
  if (!REPO.test(r) || /(^|\/)\.+($|\/)/.test(r)) throw new Error(`not a repo name: ${r}`);
  return r.includes("/") ? r : `${config.owner}/${r}`;
}

const gh = (a: string[], cwd?: string) => execFileSync("gh", a, { encoding: "utf8", cwd, stdio: ["ignore", "pipe", "pipe"] });
const git = (a: string[], cwd: string) => execFileSync("git", a, { encoding: "utf8", cwd, stdio: ["ignore", "pipe", "pipe"] });

// Reads every workflow of a repo through the API and plans the runs-on rewrite, without cloning.
function planRepo(repo: string) {
  let names: string[] = [];
  try {
    names = JSON.parse(gh(["api", `repos/${repo}/contents/.github/workflows`, "--jq", "[.[] | select(.name|test(\"\\\\.ya?ml$\")) | .name]"])) as string[];
  } catch {
    return { repo, workflows: 0, changes: 0, skipped: [] as string[] };
  }
  let changes = 0;
  const skipped: string[] = [];
  for (const n of names) {
    const text = gh(["api", `repos/${repo}/contents/.github/workflows/${n}`, "-H", "Accept: application/vnd.github.raw"]);
    const r = rewriteRunsOn(text);
    changes += r.changed;
    skipped.push(...r.skipped.map((s) => `${n}: ${s}`));
  }
  return { repo, workflows: names.length, changes, skipped };
}

async function main() {
  switch (cmd) {
    case "status": {
      const s = readJson<{ updatedAt: string; app: string | null; maxJobs: number; building: boolean; runners: Array<{ name: string; repo: string; state: string; startedAt: number }>; pending: string[]; queued: Array<{ repo: string; name: string }>; isolation: { ok: boolean; at: number; leaks: string[]; internet: boolean } | null; lastReconcile: string | null }>(STATE_FILE);
      const active = spawnSync("systemctl", ["--user", "is-active", "burrow-ci"], { encoding: "utf8" }).stdout.trim();
      const status = { service: active, ...(s ?? {}) };
      if (!s) return out(status, `service: ${active}\nno state yet (${STATE_FILE})`);
      const lines = [
        `service: ${active}, app: ${s.app ?? "not set up (run: burrow-ci setup)"}, cap: ${s.maxJobs} jobs${s.building ? ", building runner image" : ""}`,
        `isolation: ${s.isolation ? `${s.isolation.ok ? "ok" : "FAILED"} at ${new Date(s.isolation.at).toISOString()}${s.isolation.leaks.length ? ` leaks: ${s.isolation.leaks.join(", ")}` : ""}` : "not checked yet"}`,
        `running: ${s.runners.length}${s.runners.map((r) => `\n  ${r.name} ${r.state} ${r.repo} since ${new Date(r.startedAt).toISOString()}`).join("")}`,
        `queued: ${s.queued.length}${s.queued.map((j) => `\n  ${j.repo}: ${j.name}`).join("")}`,
        `last sweep: ${s.lastReconcile ?? "never"}, state at ${s.updatedAt}`,
      ];
      return out(status, lines.join("\n"));
    }
    case "jobs": {
      const h = history(Number(args[0] ?? 20) || 20);
      return out(h, h.map((r) => `${r.at}  ${r.conclusion.padEnd(9)} ${String(r.seconds).padStart(5)}s  ${r.repo}  ${r.job ?? "-"}  ${r.runner}${r.stopReason ? `  (${r.stopReason})` : ""}`).join("\n") || "no jobs yet");
    }
    case "logs": {
      const id = args[0];
      if (!id) throw new Error("usage: burrow-ci logs <runner name | job id> [--github]");
      const h = history(2000).find((r) => r.runner === id || String(r.jobId) === id);
      const runner = h?.runner ?? (/^burrow-[0-9a-f]{10}$/.test(id) ? id : null);
      const local = runner && existsSync(`${LOG_DIR}/${runner}.log`) ? readFileSync(`${LOG_DIR}/${runner}.log`, "utf8") : "(no local runner log)";
      let remote = "";
      if (flag("--github") && h?.jobId) remote = gh(["api", `repos/${h.repo}/actions/jobs/${h.jobId}/logs`]);
      return out({ ...h, local, remote }, [h?.url ? `job: ${h.url}` : "", "--- runner log", local, remote ? `--- job log\n${remote}` : ""].filter(Boolean).join("\n"));
    }
    case "scan": {
      const repos = JSON.parse(gh(["repo", "list", config.owner, "--limit", "200", "--no-archived", "--json", "nameWithOwner"])) as Array<{ nameWithOwner: string }>;
      const res = repos.map((r) => planRepo(r.nameWithOwner)).filter((r) => r.workflows > 0);
      return out(res, res.map((r) => `${r.repo}: ${r.workflows} workflow(s), ${r.changes} job(s) to move${r.skipped.length ? `, left alone: ${r.skipped.join("; ")}` : ""}`).join("\n") || "no workflows found");
    }
    case "enable": {
      if (!args[0]) throw new Error("usage: burrow-ci enable <repo> [--yes]   (without --yes: show the diff only)");
      const repo = fullRepo(args[0]);
      const dir = mkdtempSync(`${tmpdir()}/burrow-ci-enable-`);
      try {
        gh(["repo", "clone", repo, dir, "--", "--depth", "1", "--quiet"]);
        const wf = `${dir}/.github/workflows`;
        const files = existsSync(wf) ? readdirSync(wf).filter((f) => /\.ya?ml$/.test(f)) : [];
        let changed = 0;
        const skipped: string[] = [];
        for (const f of files) {
          const r = rewriteRunsOn(readFileSync(`${wf}/${f}`, "utf8"));
          if (r.changed) writeFileSync(`${wf}/${f}`, r.text);
          changed += r.changed;
          skipped.push(...r.skipped.map((s) => `${f}: ${s}`));
        }
        const diff = git(["diff"], dir);
        const left = skipped.length ? `\nleft alone (needs a look): ${skipped.join("; ")}` : "";
        if (!changed) return out({ repo, changed, skipped }, `${repo}: nothing to move${left}`);
        if (!flag("--yes")) return out({ repo, changed, skipped, diff }, `${diff}\n${repo}: ${changed} job(s) would move to [self-hosted, burrow]. Rerun with --yes to open the PR.${left}`);
        git(["switch", "-c", BRANCH], dir);
        git(["commit", "-am", "Run CI on burrow self-hosted runners"], dir);
        git(["push", "-u", "origin", BRANCH], dir);
        const body = `Moves ${changed} GitHub-hosted Ubuntu job(s) to \`runs-on: [self-hosted, burrow]\`, so CI uses no GitHub Actions minutes.${skipped.length ? `\n\nLeft on their current runners: ${skipped.map((s) => `\`${s}\``).join(", ")}` : ""}`;
        const url = gh(["pr", "create", "--repo", repo, "--head", BRANCH, "--title", "Run CI on burrow self-hosted runners", "--body", body], dir).trim();
        return out({ repo, changed, skipped, url }, url);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    case "setup": {
      if (loadCreds()) return out({ done: true }, "The GitHub App is already set up.");
      const token = randomBytes(24).toString("base64url");
      writeFileSync(SETUP_TOKEN_FILE, JSON.stringify({ token, expires: Date.now() + 24 * 3_600_000 }), { mode: 0o600 });
      const url = `https://${config.hookHost}/setup/${token}`;
      return out({ url }, `Open within 24 hours (works until the App exists): ${url}`);
    }
    case "policy": {
      const c = loadCreds();
      if (!c) throw new Error("GitHub App not set up");
      const a = new App(c);
      const res: Array<{ repo: string; result: string }> = [];
      for (const inst of await a.installations()) {
        if (inst.account.login.toLowerCase() !== config.owner.toLowerCase()) continue;
        for (const r of await a.repos(inst.id)) {
          if (r.private || r.archived) continue;
          res.push({ repo: r.full_name, result: await a.ensureForkApproval(inst.id, r.full_name).catch((e: unknown) => `error: ${String(e)}`) });
        }
      }
      return out(res, res.map((r) => `${r.repo}: ${r.result}`).join("\n") || "no public repos in the installation");
    }
    case "selftest": {
      const r = await checkIsolation(args);
      out(r, `${r.ok ? "PASS" : "FAIL"}: ${r.checked} private targets ${r.leaks.length ? `reachable: ${r.leaks.join(", ")}` : "all blocked"}, public internet ${r.internet ? "reachable" : "UNREACHABLE"}${r.error ? `, ${r.error}` : ""}`);
      process.exitCode = r.ok ? 0 : 1;
      return;
    }
    case "build": {
      const r = spawnSync("docker", ["build", "--pull", "-t", config.image, "--label", "burrow-ci=runner", `${CLOUD}/burrow-ci/runner`], { stdio: "inherit" });
      process.exitCode = r.status ?? 1;
      return;
    }
    default:
      console.log(`burrow-ci: self-hosted GitHub Actions on Burrow (jobs with runs-on: [self-hosted, burrow])
  status              service, isolation check, running and queued jobs
  jobs [n]            last n finished jobs (default 20)
  logs <runner|job>   local runner log and job URL (--github adds the GitHub job log)
  scan                which repos have workflows and what enable would move
  enable <repo>       show the runs-on rewrite; --yes pushes a branch and opens the PR
  setup               one-time link that creates the GitHub App (24 h)
  policy              require approval for outside-contributor fork PRs on every public repo
  selftest [h:p...]   prove job containers reach the internet and nothing private
  build               rebuild the runner image
  --json              machine-readable output`);
  }
}

main().catch((e: unknown) => {
  console.error(`burrow-ci: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
