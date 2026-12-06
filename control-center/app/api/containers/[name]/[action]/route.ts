import { bad, json, oneOf, withAuth } from "@/lib/api";
import { run } from "@/lib/run";
import { CONTAINER_NAME, CORE_CONTAINERS } from "@/lib/types";

type Ctx = { params: Promise<{ name: string; action: string }> };

export const POST = withAuth(async (_req: Request, { params }: Ctx) => {
  const { name, action } = await params;
  if (!CONTAINER_NAME.test(name)) return bad("invalid container name");
  if (!oneOf(action, ["start", "stop", "restart"] as const)) return bad("action must be start, stop or restart");
  if (action === "stop" && oneOf(name, CORE_CONTAINERS)) return json({ error: `${name} is a Coolify core container; stop it from the host` }, 403);
  return json(await run("docker", [action, name], 60_000));
});
