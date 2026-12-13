import { bad, json, withAuth } from "@/lib/api";
import { capStatus, parseTrigger, triggerBuild, type CapStatus, type Gh } from "@/lib/cap-fork";
import { CLOUD, run } from "@/lib/run";

const gh: Gh = (args) => run("gh", args, 15_000);
const env = () => ({ CAP_UPSTREAM_REPO: process.env.CAP_UPSTREAM_REPO, CAP_FORK_REPO: process.env.CAP_FORK_REPO });

// The promise is cached, so a POST that clears it also discards a GET still in flight.
let cache: { at: number; value: Promise<CapStatus> } | null = null;

export const GET = withAuth(async (req) => {
  const fresh = new URL(req.url).searchParams.get("fresh") === "1";
  if (fresh || !cache || Date.now() - cache.at > 30_000) cache = { at: Date.now(), value: capStatus(gh, env(), `${CLOUD}/state/cap-mac.json`) };
  return json(await cache.value);
});

export const POST = withAuth(async (req) => {
  const body = parseTrigger(await req.text());
  if (!body) return bad("expected { force?: boolean }");
  const result = await triggerBuild(gh, env(), body.force);
  cache = null;
  return json(result.body, result.status);
});
