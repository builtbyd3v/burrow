import { json, withAuth } from "@/lib/api";

export const GET = withAuth(async () => json({ ok: true }));
