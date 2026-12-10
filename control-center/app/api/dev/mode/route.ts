import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { BOOT_SIGNIN, armSignIn, clearSignIn, parseSignIn } from "@/lib/boot-signin";
import { SCRIPTS, run, spawnDetached } from "@/lib/run";

const ACTIONS = {
  wake: [`${SCRIPTS}/wake-dev.sh`, []],
  performance: [`${SCRIPTS}/dev-mode.sh`, ["performance"]],
  work: [`${SCRIPTS}/dev-mode.sh`, ["work"]],
} as const;

export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  const action = body?.action;
  if (!oneOf(action, ["wake", "performance", "work"] as const)) return bad("action must be wake, performance or work");
  const signIn = action === "wake" ? parseSignIn(body) : false;
  if (signIn === "invalid") return bad("signIn must be a boolean");
  // Arm before waking: with no PIN stored, nothing is sent.
  if (signIn) {
    const armed = await armSignIn("dev");
    if (!armed.ok) return json(armed, 400);
  }
  const [file, args] = ACTIONS[action];
  const res = await run(file, [...args], 180_000);
  if (signIn) {
    if (res.ok) spawnDetached(BOOT_SIGNIN, ["wait-dev"]);
    else await clearSignIn("dev");
  }
  return json(res);
});
