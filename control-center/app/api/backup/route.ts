import { json, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Exit 2 = the backup target on Dev (WSL2 :2222) is closed; the script skips the backup.
export const POST = withAuth(async () => json(await run(`${SCRIPTS}/backup-minidev.sh`, [], 30 * 60_000)));
