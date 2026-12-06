import { isAuthed } from "./auth";

export type Json = Record<string, unknown>;

export const json = (data: unknown, status = 200) => Response.json(data, { status });
export const bad = (error: string) => json({ error }, 400);

// Writes must be JSON: a cross-origin page cannot send that content type without a CORS preflight we never answer.
export const isJson = (req: Request) => req.headers.get("content-type")?.startsWith("application/json") ?? false;

export function withAuth<C>(handler: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    if (!(await isAuthed())) return json({ error: "unauthorized" }, 401);
    if (req.method !== "GET" && !isJson(req)) return json({ error: "content-type must be application/json" }, 415);
    return handler(req, ctx);
  };
}

export async function readBody(req: Request): Promise<Json | null> {
  try {
    const b: unknown = await req.json();
    return typeof b === "object" && b !== null && !Array.isArray(b) ? (b as Json) : null;
  } catch {
    return null;
  }
}

export const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): v is T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v);

export const matches = (v: unknown, re: RegExp): v is string => typeof v === "string" && re.test(v);
