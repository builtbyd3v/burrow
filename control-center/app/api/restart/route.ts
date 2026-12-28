import { json, readBody, withAuth } from "@/lib/api";
import { parseRestart, restart } from "@/lib/power";

export const POST = withAuth(async (req: Request) => {
  const p = parseRestart(await readBody(req));
  if ("error" in p) return json(p, 400);
  const r = await restart(p.host);
  if (r.ok) return json({ ok: true });
  const error = r.exitCode === 2 ? "Dev is off, unreachable or already restarting"
    : r.output.includes("Could not stop Docker cleanly") ? "Docker could not stop cleanly. MiniDev restart cancelled."
    : "Restart could not be confirmed. Check the PC before trying again.";
  return json({ ok: false, error }, 502);
});
