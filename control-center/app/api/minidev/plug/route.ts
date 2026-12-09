import { bad, json, readBody, withAuth } from "@/lib/api";

export const POST = withAuth(async (req: Request) => {
  const action = (await readBody(req))?.action;
  if (action !== "cycle") return bad("action must be cycle");

  const token = process.env.VOICEMONKEY_TOKEN?.trim();
  const device = process.env.VOICEMONKEY_DEVICE?.trim();
  if (!token || !device) return json({ ok: false, error: "VOICEMONKEY_TOKEN or VOICEMONKEY_DEVICE is not set" }, 503);

  try {
    const res = await fetch("https://api-v3.voicemonkey.io/trigger", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ device }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
    if (!res.ok || body?.success === false) {
      return json({ ok: false, error: body?.error ?? `Voice Monkey HTTP ${res.status}` }, 502);
    }
    return json({ ok: true, exitCode: 0, output: "Power-cycle sent via Alexa smart plug." });
  } catch (e: unknown) {
    return json({ ok: false, error: e instanceof Error ? e.message : "Voice Monkey request failed" }, 502);
  }
});
