import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  const host = body?.host;
  if (!oneOf(host, ["dev", "minidev"] as const)) return bad("host must be dev or minidev");
  return json(await run(`${SCRIPTS}/shutdown-pc.sh`, [host], 60_000));
});
