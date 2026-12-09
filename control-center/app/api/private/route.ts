import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Private mode: blank monitors and block the physical keyboard and mouse on a PC (Moonlight and Synergy still work).
export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  if (!oneOf(body?.host, ["dev", "minidev"] as const)) return bad("host must be dev or minidev");
  if (!oneOf(body?.action, ["on", "off"] as const)) return bad("action must be on or off");
  return json(await run(`${SCRIPTS}/private-mode.sh`, [body.host, body.action], 60_000));
});
