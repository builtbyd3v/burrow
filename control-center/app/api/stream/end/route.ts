import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Ends the stream session on a PC for good (restarts Apollo). Leaving Moonlight alone keeps the session warm.
export const POST = withAuth(async (req: Request) => {
  const host = (await readBody(req))?.host;
  if (!oneOf(host, ["dev", "minidev"] as const)) return bad("host must be dev or minidev");
  return json(await run(`${SCRIPTS}/dev-apollo.sh`, ["end", host], 60_000));
});
