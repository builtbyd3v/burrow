import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

export const POST = withAuth(async (req: Request) => {
  const action = (await readBody(req))?.action;
  if (!oneOf(action, ["start", "stop"] as const)) return bad("action must be start or stop");
  return json(await run(`${SCRIPTS}/dev-apollo.sh`, [action], 60_000));
});
