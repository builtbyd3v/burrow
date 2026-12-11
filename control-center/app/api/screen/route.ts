import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  const host = body?.host;
  const action = body?.action;
  if (!oneOf(host, ["dev", "minidev"] as const)) return bad("host must be dev or minidev");
  if (!oneOf(action, ["unlock", "lock"] as const)) return bad("action must be unlock or lock");
  return json(await run(`${SCRIPTS}/boot-signin.sh`, [action, host], 75_000));
});
