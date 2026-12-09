import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

export const POST = withAuth(async (req: Request) => {
  const action = (await readBody(req))?.action;
  if (!oneOf(action, ["work", "performance"] as const)) return bad("action must be work or performance");
  return json(await run(`${SCRIPTS}/minidev-mode.sh`, [action], 120_000));
});
