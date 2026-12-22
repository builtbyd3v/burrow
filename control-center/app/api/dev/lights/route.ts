import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Hardware lighting on Dev: OpenRGB controllers + NZXT Kraken Elite LCD backlight.
export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  if (!oneOf(body?.action, ["on", "off"] as const)) return bad("action must be on or off");
  return json(await run(`${SCRIPTS}/dev-lights.sh`, [body.action], 30_000));
});
