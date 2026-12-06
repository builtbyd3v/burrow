import { cookies } from "next/headers";
import { COOKIE, checkPassword, cookieOptions, newSession } from "@/lib/auth";
import { bad, isJson, json, readBody } from "@/lib/api";

export async function POST(req: Request) {
  if (!isJson(req)) return json({ error: "content-type must be application/json" }, 415);
  const password = (await readBody(req))?.password;
  if (typeof password !== "string" || password.length === 0 || password.length > 256) return bad("password required");
  if (!checkPassword(password)) {
    await new Promise((r) => setTimeout(r, 600)); // slows guessing
    return json({ error: "wrong password" }, 401);
  }
  (await cookies()).set(COOKIE, newSession(), cookieOptions);
  return json({ ok: true });
}
