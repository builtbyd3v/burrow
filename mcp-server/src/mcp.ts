// MCP Streamable HTTP transport, stateless and JSON-only: POST /mcp carries one JSON-RPC message,
// requests get one application/json response, notifications get 202. No SSE, so GET/DELETE are 405.
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { DUST_DIR, InputError, TOOLS, UUID, type Deps } from "./tools.ts";

// Newest first: an unknown client version gets our newest one, per the lifecycle spec.
export const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY = 1_000_000;
const INSTRUCTIONS =
  "Burrow home cloud: MiniDev (24/7) and Dev (on demand). Call burrow_status first. Dev :2222 closed means Performance Mode or off: never assume WSL2 on Dev is up.";

type Msg = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
type Opts = { token: string; deps: Deps; origins?: string[] };

const sha = (s: string) => createHash("sha256").update(s).digest();
const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, body === undefined ? headers : { "Content-Type": "application/json", ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) return resolve(null);
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function call(params: unknown, deps: Deps): Promise<{ error: string } | { result: object }> {
  if (!isObj(params) || typeof params.name !== "string") return { error: "params.name must be a tool name" };
  const tool = TOOLS.find((t) => t.name === params.name);
  if (!tool) return { error: `Unknown tool: ${params.name}` };
  const args = params.arguments ?? {};
  if (!isObj(args)) return { error: "params.arguments must be an object" };
  try {
    const r = await tool.run(args, deps);
    const out = r.ok ? r.output : `Exit ${r.exitCode}${r.output ? `\n${r.output}` : ""}`;
    return { result: { content: [{ type: "text", text: out || "Done" }], isError: !r.ok } };
  } catch (e) {
    // Input errors go back as tool results so the model can fix its arguments and retry.
    const message = e instanceof InputError ? `Invalid input: ${e.message}` : `Tool failed: ${e instanceof Error ? e.message : String(e)}`;
    return { result: { content: [{ type: "text", text: message }], isError: true } };
  }
}

export async function dispatch(msg: Msg, deps: Deps): Promise<object> {
  const { id, method, params } = msg;
  switch (method) {
    case "initialize": {
      const asked = isObj(params) ? params.protocolVersion : undefined;
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: typeof asked === "string" && VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "burrow-mcp", version: "0.1.0" },
          instructions: INSTRUCTIONS,
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } };
    case "tools/call": {
      const r = await call(params, deps);
      return "error" in r ? rpcError(id, -32602, r.error) : { jsonrpc: "2.0", id, result: r.result };
    }
    default:
      return rpcError(id, -32601, `Method not found: ${String(method)}`);
  }
}

export function createMcpServer({ token, deps, origins = [] }: Opts) {
  const want = sha(token);
  // Both sides are SHA-256 digests (equal length), so timingSafeEqual never throws and leaks no length.
  const authed = (h: string | undefined) => !!h?.startsWith("Bearer ") && timingSafeEqual(sha(h.slice(7)), want);

  return createServer(async (req, res) => {
    // A malformed target such as "//[" makes new URL throw; on a public tunnel that must be a 400, not a crash.
    const url = URL.parse(req.url ?? "/", "http://localhost");
    if (!url) return send(res, 400, { error: "bad request" });
    const path = url.pathname;
    if (path === "/health" && req.method === "GET") return send(res, 200, { ok: true, name: "burrow-mcp" });
    // Dust models: no token, so an agent or a browser can download them; the random job id is the only key.
    // Tailnet only: cloudflared requests from the public hostname always carry Cf-Connecting-Ip.
    const glb = /^\/dust\/([^/]+)\/model\.glb$/.exec(path);
    if (glb && req.method === "GET" && UUID.test(glb[1]!) && !req.headers["cf-connecting-ip"]) {
      const body = await deps.readBytes(`${DUST_DIR}/${glb[1]}/model.glb`).catch(() => null);
      if (body) return void res.writeHead(200, { "Content-Type": "model/gltf-binary", "Content-Length": body.length }).end(body);
    }
    if (path !== "/mcp") return send(res, 404, { error: "not found" });
    // DNS-rebinding guard from the transport spec: a browser Origin must be on the list.
    const origin = req.headers.origin;
    if (origin && !origins.includes(origin)) return send(res, 403, rpcError(null, -32000, "Forbidden origin"));
    if (!authed(req.headers.authorization)) return send(res, 401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
    if (req.method !== "POST") return send(res, 405, { error: "method not allowed" }, { Allow: "POST" });
    const pv = req.headers["mcp-protocol-version"];
    if (typeof pv === "string" && !VERSIONS.includes(pv)) return send(res, 400, rpcError(null, -32600, `Unsupported MCP-Protocol-Version: ${pv}`));

    let msg: unknown;
    try {
      const raw = await readBody(req);
      if (raw === null) return send(res, 413, rpcError(null, -32600, "Body too large"));
      msg = JSON.parse(raw);
    } catch {
      return send(res, 400, rpcError(null, -32700, "Parse error"));
    }
    if (!isObj(msg) || msg.jsonrpc !== "2.0") return send(res, 400, rpcError(null, -32600, "Expected one JSON-RPC 2.0 message"));
    if (msg.id !== undefined && msg.method !== undefined && typeof msg.method !== "string") return send(res, 400, rpcError(msg.id, -32600, "method must be a string"));
    // Notifications (no id) and client responses (no method) need no reply.
    if (msg.id === undefined || typeof msg.method !== "string") return send(res, 202);
    try {
      send(res, 200, await dispatch(msg, deps));
    } catch (e) {
      send(res, 500, rpcError(msg.id, -32603, e instanceof Error ? e.message : "Internal error"));
    }
  });
}
