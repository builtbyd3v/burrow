import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

export const POST = withAuth(async (req: Request) => {
  const action = (await readBody(req))?.action;
  if (!oneOf(action, ["coding", "streaming"] as const)) return bad("action must be coding or streaming");
  return json(await run(`${SCRIPTS}/minidev-mode.sh`, [action], 120_000));
});
