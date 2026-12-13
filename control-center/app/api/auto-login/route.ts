import { json, readBody, withAuth } from "@/lib/api";
import { autoLogin, autoLoginError, parseAutoLogin, setAutoLogin } from "@/lib/power";

export const POST = withAuth(async (req: Request) => {
  const p = parseAutoLogin(await readBody(req));
  if ("error" in p) return json(p, 400);
  const r = await setAutoLogin(p.host, p.enabled);
  if (!r.ok) {
    const e = autoLoginError(p.host, p.enabled, r.exitCode);
    return json({ ok: false, error: e.error }, e.status);
  }
  // MiniDev's own boot is checked at server start; Dev can boot any time while MiniDev runs.
  if (p.enabled && p.host === "dev") autoLogin().watchDev();
  return json({ ok: true });
});
