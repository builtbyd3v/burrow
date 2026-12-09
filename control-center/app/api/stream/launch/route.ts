import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Starts the Desktop session on a PC (Apollo admin API) so a web view joins a stream that is already up.
export const POST = withAuth(async (req: Request) => {
  const host = (await readBody(req))?.host;
  if (!oneOf(host, ["dev", "minidev"] as const)) return bad("host must be dev or minidev");
  return json(await run(`${SCRIPTS}/dev-apollo.sh`, ["launch", host], 60_000));
});
