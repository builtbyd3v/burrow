import { json, withAuth } from "@/lib/api";
import { SCRIPTS, run } from "@/lib/run";

// Exit 2 = Dev :2222 closed (off or Performance Mode); the script skips the backup.
export const POST = withAuth(async () => json(await run(`${SCRIPTS}/backup-minidev.sh`, [], 30 * 60_000)));
