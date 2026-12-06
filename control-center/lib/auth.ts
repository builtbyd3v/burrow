import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

// Session = "<expiryMs>.<hmac(expiryMs)>". The HMAC key derives from CONTROL_CENTER_PASSWORD,
// so rotating the password signs everyone out.
export const COOKIE = "hc_session";
const MAX_AGE = 60 * 60 * 24 * 30;
export const cookieOptions = { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: MAX_AGE } as const;

function password(): string {
  const p = process.env.CONTROL_CENTER_PASSWORD;
  if (!p) throw new Error("CONTROL_CENTER_PASSWORD is not set");
  return p;
}

const sha = (s: string) => createHash("sha256").update(s).digest();
const sign = (payload: string) => createHmac("sha256", sha(`hc-session:${password()}`)).update(payload).digest("base64url");

// Digests have equal length, so timingSafeEqual never throws on length mismatch.
export const checkPassword = (input: string) => timingSafeEqual(sha(input), sha(password()));

export function newSession(): string {
  const exp = String(Date.now() + MAX_AGE * 1000);
  return `${exp}.${sign(exp)}`;
}

export function validSession(value: string | undefined): boolean {
  const [exp, sig] = value?.split(".") ?? [];
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  return timingSafeEqual(sha(sig), sha(sign(exp)));
}

export async function isAuthed(): Promise<boolean> {
  return validSession((await cookies()).get(COOKIE)?.value);
}
