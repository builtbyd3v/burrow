import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

const ACTIONS = {
  wake: [`${SCRIPTS}/wake-dev.sh`, []],
  performance: [`${SCRIPTS}/dev-mode.sh`, ["performance"]],
  work: [`${SCRIPTS}/dev-mode.sh`, ["work"]],
} as const;

export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  const action = body?.action;
  if (!oneOf(action, ["wake", "performance", "work"] as const)) return bad("action must be wake, performance or work");
  const [file, args] = ACTIONS[action];
  // The modes only start the restart; /api/dev-state follows it.
  return json(await run(file, [...args], 60_000));
});
