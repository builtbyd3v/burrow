import { json, oneOf, withAuth } from "@/lib/api";
import { SCRIPTS, parseJson, run } from "@/lib/run";
import type { DevStatus } from "@/lib/types";

// Light Dev check for Tandem's 5 s poll: which system answers, plus the Windows lock state (one short SSH call, about 0.3 s).
// No metrics, no Docker, so it stays cheap next to the 15 s /api/overview.
export const GET = withAuth(async () => {
  const st = await run(`${SCRIPTS}/dev-status.sh`, [], 10_000);
  const dev = st.ok ? (parseJson(st.output) as DevStatus | null) : null;
  const sc = dev?.state === "performance" ? await run(`${SCRIPTS}/boot-signin.sh`, ["status", "dev"], 4_000) : null;
  const screen = sc?.ok && oneOf(sc.output, ["locked", "unlocked", "starting"] as const) ? sc.output : null;
  return json({ dev, screen, at: new Date().toISOString() });
});
