import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

const ACTIONS = {
  wake: [`${SCRIPTS}/wake-dev.sh`, []],
  gaming: [`${SCRIPTS}/dev-mode.sh`, ["gaming"]],
  coding: [`${SCRIPTS}/dev-mode.sh`, ["coding"]],
} as const;

export const POST = withAuth(async (req: Request) => {
  const action = (await readBody(req))?.action;
  if (!oneOf(action, ["wake", "gaming", "coding"] as const)) return bad("action must be wake, gaming or coding");
  const [file, args] = ACTIONS[action];
  return json(await run(file, [...args], 180_000));
});
