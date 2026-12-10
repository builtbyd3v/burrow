import { bad, json, readBody, withAuth } from "@/lib/api";
import { armSignIn, clearSignIn, parseSignIn } from "@/lib/boot-signin";

export const POST = withAuth(async (req: Request) => {
  const body = await readBody(req);
  if (body?.action !== "cycle") return bad("action must be cycle");
  const signIn = parseSignIn(body);
  if (signIn === "invalid") return bad("signIn must be a boolean");

  const token = process.env.VOICEMONKEY_TOKEN?.trim();
  const device = process.env.VOICEMONKEY_DEVICE?.trim();
  if (!token || !device) return json({ ok: false, error: "VOICEMONKEY_TOKEN or VOICEMONKEY_DEVICE is not set" }, 503);

  if (signIn) {
    const armed = await armSignIn("minidev");
    if (!armed.ok) return json(armed, 400);
  }
  // No reboot is coming if the plug call fails, so disarm.
  const fail = async (error: string) => {
    if (signIn) await clearSignIn("minidev");
    return json({ ok: false, error }, 502);
  };

  try {
    const res = await fetch("https://api-v3.voicemonkey.io/trigger", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ device }),
      signal: AbortSignal.timeout(10_000),
    });
    const reply = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
    if (!res.ok || reply?.success === false) return fail(reply?.error ?? `Voice Monkey HTTP ${res.status}`);
    const output = signIn ? "Power-cycle sent via Alexa smart plug (will sign in after reboot)." : "Power-cycle sent via Alexa smart plug.";
    return json({ ok: true, exitCode: 0, output });
  } catch (e: unknown) {
    return fail(e instanceof Error ? e.message : "Voice Monkey request failed");
  }
});
