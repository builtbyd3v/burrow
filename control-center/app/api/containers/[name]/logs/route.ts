import { bad, withAuth } from "@/lib/api";
import { run } from "@/lib/run";
import { CONTAINER_NAME } from "@/lib/types";

type Ctx = { params: Promise<{ name: string }> };

export const GET = withAuth(async (_req: Request, { params }: Ctx) => {
  const { name } = await params;
  if (!CONTAINER_NAME.test(name)) return bad("invalid container name");
  const r = await run("docker", ["logs", "--tail", "80", name], 10_000);
  const text = r.output.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ""); // drop ANSI colors
  return new Response(text, { status: r.ok ? 200 : 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
});
