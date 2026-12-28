import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Fan mode on Dev in T3OS: auto (default), full or quiet. The mode is saved on Dev.
export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  const action = body?.action;
  if (!oneOf(action, ["auto", "full", "quiet"] as const)) return bad("action must be auto, full or quiet");
  return json(await run(`${SCRIPTS}/dev-t3os.sh`, ["fan", action], 30_000));
});
