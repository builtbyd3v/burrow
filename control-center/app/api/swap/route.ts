import { bad, json, oneOf, readBody, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

export const POST = withAuth(async (req: Request) => {
  const b = await readBody(req);
  if (!b) return bad("JSON body required");
  const { stack, direction, dryRun } = b;
  if (!oneOf(stack, ["batch2-sandboxes", "batch3-hub"] as const)) return bad("stack must be batch2-sandboxes or batch3-hub");
  if (!oneOf(direction, ["to-dev", "to-minidev"] as const)) return bad("direction must be to-dev or to-minidev");
  if (typeof dryRun !== "boolean") return bad("dryRun must be a boolean");
  return json(await run(`${SCRIPTS}/swap-stack.sh`, [stack, direction, ...(dryRun ? ["--dry-run"] : [])], 30 * 60_000));
});
