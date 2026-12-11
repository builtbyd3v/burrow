import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SHUTDOWN_SIGNIN_TTL_S, armSignIn, clearSignIn, parseSignIn } from "@/lib/boot-signin";
import { SCRIPTS, run } from "@/lib/run";

export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  const host = body?.host;
  if (!oneOf(host, ["dev", "minidev"] as const)) return bad("host must be dev or minidev");
  const signIn = parseSignIn(body);
  if (signIn === "invalid") return bad("signIn must be a boolean");
  const arm = host === "minidev" && signIn;

  if (arm) {
    const armed = await armSignIn("minidev", SHUTDOWN_SIGNIN_TTL_S);
    if (!armed.ok) return json(armed, 400);
  }
  const res = await run(`${SCRIPTS}/shutdown-pc.sh`, [host], 60_000);
  // No boot is coming if the shutdown failed, so disarm.
  if (arm && !res.ok) await clearSignIn("minidev");
  return json(res);
});
