import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Clean Windows shutdown of a PC. The script returns before the PC powers off.
export const POST = withAuth(async (req: Request) => {
  const host = (await readBody(req))?.host;
  if (!oneOf(host, ["dev", "minidev"] as const)) return bad("host must be dev or minidev");
  return json(await run(`${SCRIPTS}/shutdown-pc.sh`, [host], 60_000));
});
