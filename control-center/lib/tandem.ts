// Tandem page delivery for GET /tandem. Pure (node: imports only), so `node lib/tandem.test.mts` runs it directly.
// shell.html holds MARK once; it becomes one nonced script: const BURROW={...}, then utilities.js, then computers.js.
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type TandemConfig = { minidev: string; dev: string; zone: string; coreContainers: readonly string[] };
export type TandemFiles = { shell: string; utilities: string; computers: string };

export const MARK = "<script>/*BURROW_MODULES*/</script>";
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const CONTAINER = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/; // same as CONTAINER_NAME in lib/types.ts
const PRIVATE = { "Cache-Control": "private, no-store" };

// Hosts land in the CSP header and the page, so anything but a bare DNS name throws.
export function checkConfig(c: TandemConfig): void {
  for (const key of ["minidev", "dev", "zone"] as const) if (!HOST.test(c[key])) throw new Error(`invalid ${key}`);
  if (!c.coreContainers.every((n) => CONTAINER.test(n))) throw new Error("invalid coreContainers");
}

// JSON that cannot close the script or start an HTML comment, and parses the same in JS.
export const safeJson = (v: unknown) =>
  JSON.stringify(v).replace(/[<\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function buildScript(c: TandemConfig, utilities: string, computers: string): string {
  for (const [name, src] of [["utilities.js", utilities], ["computers.js", computers]]) {
    if (/<\/script|<!--/i.test(src)) throw new Error(`${name} contains </script or <!--`);
  }
  return `const BURROW=${safeJson({ minidev: c.minidev, dev: c.dev, zone: c.zone, coreContainers: c.coreContainers })};\n${utilities}\n;\n${computers}`;
}

export function renderShell(shell: string, script: string, nonce: string): string {
  const parts = shell.split(MARK);
  if (parts.length !== 2) throw new Error("shell.html must contain the module placeholder exactly once");
  if (/<script/i.test(parts.join(""))) throw new Error("shell.html has other <script> tags");
  return shell.replace(MARK, () => `<script nonce="${nonce}">${script}</script>`); // callback: '$' in script stays literal
}

export const buildCsp = (nonce: string, minidev: string) =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'", // no nonce here: a nonce makes browsers ignore 'unsafe-inline'
    "font-src data:",
    "img-src 'self' data:",
    "connect-src 'self'",
    `frame-src https://${minidev}:3050`, // moonlight-web bridge (Tailscale Serve), any path on that origin
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

const readAsset = (file: string) => readFile(join(process.cwd(), "tandem", file), "utf8");

export async function loadTandem(read = readAsset): Promise<TandemFiles> {
  const [shell, utilities, computers] = await Promise.all(
    ["shell.html", "utilities.js", "computers.js"].map(read),
  );
  return { shell, utilities, computers };
}

type RespondArgs = { authed: boolean; config: TandemConfig; load: () => Promise<TandemFiles>; nonce?: string };

export async function respond({ authed, config, load, nonce = randomBytes(16).toString("base64") }: RespondArgs): Promise<Response> {
  // Relative Location: req.url behind Tailscale Serve can be 127.0.0.1:3030.
  if (!authed) return new Response(null, { status: 307, headers: { ...PRIVATE, Location: "/" } });
  try {
    checkConfig(config);
    const f = await load();
    const html = renderShell(f.shell, buildScript(config, f.utilities, f.computers), nonce);
    return new Response(html, {
      headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": buildCsp(nonce, config.minidev) },
    });
  } catch (e) {
    // Never redirect here: "/" sends signed-in users back to /tandem.
    console.error("tandem:", e instanceof Error ? e.message : e);
    return new Response("Tandem is unavailable.", { status: 503, headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" } });
  }
}
