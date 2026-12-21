// Fail-closed isolation check: a throwaway container on the job network must reach the public internet
// and nothing private. Targets: a canary port on every host IPv4 (Postgres, MCP servers, SSH... all live there)
// and real service ports of other containers (the Docker networks behind them).
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { ensureNetwork, probe, serviceTargets } from "./docker.ts";

export const PUBLIC_TARGET = "1.1.1.1:443";
export type Isolation = { at: number; ok: boolean; internet: boolean; leaks: string[]; checked: number; error?: string };

export function hostIPv4s(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((l) => l ?? [])
    .filter((a) => a.family === "IPv4" && !a.address.startsWith("127."))
    .map((a) => a.address);
}

export async function checkIsolation(extra: string[] = []): Promise<Isolation> {
  const at = Date.now();
  try {
    await ensureNetwork();
  } catch (e) {
    return { at, ok: false, internet: false, leaks: [], checked: 0, error: String(e) };
  }
  const canary = createServer((s) => s.destroy());
  await new Promise<void>((r) => canary.listen(0, "0.0.0.0", r));
  const port = (canary.address() as { port: number }).port;
  try {
    const priv = [...hostIPv4s().map((ip) => `${ip}:${port}`), ...(await serviceTargets(4)), ...extra];
    const res = await probe([...priv, PUBLIC_TARGET]);
    if (!res) return { at, ok: false, internet: false, leaks: [], checked: 0, error: "probe container failed (is the runner image built?)" };
    const leaks = priv.filter((t) => res.get(t) !== false);
    const internet = res.get(PUBLIC_TARGET) === true;
    return { at, ok: leaks.length === 0 && internet, internet, leaks, checked: priv.length };
  } finally {
    canary.close();
  }
}
