import { json, withAuth } from "@/lib/api";
import { coolify, githubApp, list, message, rec, str } from "@/lib/coolify";
import type { GithubRepos } from "@/lib/types";

// Repos the Coolify GitHub App can clone. Always HTTP 200: no app installed = { connected: false }.
export const GET = withAuth(async () => {
  const { res, app } = await githubApp();
  if (!app) return json({ connected: false, appName: null, appUuid: null, repos: [], ...(res.ok ? {} : { error: message(res) }) } satisfies GithubRepos);
  const r = await coolify(`/github-apps/${app.id}/repositories`);
  const repos = list(rec(r.data).repositories)
    .map((g) => ({ fullName: str(g.full_name), defaultBranch: str(g.default_branch) || "main", isPrivate: g.private === true, description: str(g.description) }))
    .filter((g) => g.fullName)
    .sort((a, b) => a.fullName.localeCompare(b.fullName, undefined, { sensitivity: "base" }));
  return json({ connected: true, appName: app.name, appUuid: app.uuid, repos, ...(r.ok ? {} : { error: message(r) }) } satisfies GithubRepos);
});
