// Preloaded into the dispatcher under test (node --import): every GitHub API call is answered here, nothing leaves the machine.
import { appendFileSync } from "node:fs";

const calls = `${process.env.FAKE_DIR}/github.calls`;
const answer = process.env.FAKE_RUNNER ?? "idle";

globalThis.fetch = async (input, init) => {
  const path = new URL(String(input)).pathname;
  const method = init?.method ?? "GET";
  appendFileSync(calls, `${method} ${path}\n`);
  if (path === "/app/installations") return Response.json([]);
  if (path.endsWith("/access_tokens")) return Response.json({ token: "t", expires_at: new Date(Date.now() + 3_600_000).toISOString() });
  if (!/\/actions\/runners\/\d+$/.test(path)) return new Response("unexpected call", { status: 500 });
  if (method === "DELETE") return answer === "refuses-delete" ? new Response("still running a job", { status: 422 }) : new Response(null, { status: 204 });
  if (answer === "error") return new Response("boom", { status: 500 });
  if (answer === "missing") return new Response("Not Found", { status: 404 });
  if (answer === "no-busy-field") return Response.json({ id: 7 });
  return Response.json({ id: 7, busy: answer === "busy" });
};
