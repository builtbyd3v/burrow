import { json, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Dev in T3OS only: turn off every hardware light (OpenRGB controllers and the Kraken LCD).
export const POST = withAuth(async () => json(await run(`${SCRIPTS}/dev-t3os.sh`, ["lights-off"], 40_000)));
