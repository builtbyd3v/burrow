// Run: node lib/tandem.test.mts (Node 24 strips the types). Fixtures live in a temp dir, never in tandem/.
import { deepStrictEqual as eq, match, ok, rejects, throws } from "node:assert";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MARK, buildCsp, buildScript, checkConfig, loadTandem, renderShell, respond, safeJson, type TandemConfig } from "./tandem.ts";
import "./computers.test.mts";

const config: TandemConfig = { minidev: "minidev.example.ts.net", dev: "dev.example.ts.net", zone: "example.com", coreContainers: ["coolify", "coolify-db"] };
const NONCE = "bm9uY2Utbm9uY2Utbm9uY2U=";

// Config validation fails closed: hosts go into a CSP header and the page.
checkConfig(config);
for (const bad of ["https://minidev.example.ts.net", "minidev.example.ts.net:3050", "a b.com", "x.com\r\nSet-Cookie: a=b", "localhost", "", "-a.com"]) {
  throws(() => checkConfig({ ...config, minidev: bad }), /minidev/);
}
throws(() => checkConfig({ ...config, dev: "x;y.com" }), /dev/);
throws(() => checkConfig({ ...config, zone: "example.com/" }), /zone/);
throws(() => checkConfig({ ...config, coreContainers: ["ok", "</script>"] }), /coreContainers/);

// JSON stays inert inside <script>.
eq(safeJson({ a: "</script><!--\u2028\u2029&" }), '{"a":"\\u003c/script>\\u003c!--\\u2028\\u2029&"}');
eq(JSON.parse(safeJson({ a: "</script>\u2028" })), { a: "</script>\u2028" });

// Script order: BURROW, then utilities.js, then computers.js. "\n;\n" keeps a trailing // comment or a leading ( from fusing files.
const script = buildScript(config, "function u(){} // tail", "u();");
eq(script, `const BURROW=${safeJson(config)};\nfunction u(){} // tail\n;\nu();`);
new Function(buildScript(config, "const f = () => 1 // no newline", "(function () {})()"))(); // runs; fused it would call 1() and throw
throws(() => buildScript(config, "x='</SCRIPT>'", ""), /utilities\.js/);
throws(() => buildScript(config, "", "x='<!--'"), /computers\.js/);

// Marker: exactly once, no other scripts, '$' patterns stay literal.
const shell = `<!doctype html><title>T</title>${MARK}<p>end</p>`;
eq(renderShell(shell, "a='$&$1$$$`'", NONCE), `<!doctype html><title>T</title><script nonce="${NONCE}">a='$&$1$$$\`'</script><p>end</p>`);
throws(() => renderShell("<p>none</p>", "", NONCE), /exactly once/);
throws(() => renderShell(MARK + MARK, "", NONCE), /exactly once/);
throws(() => renderShell(`${MARK}<SCRIPT src=/x.js></script>`, "", NONCE), /other <script>/);

// CSP: nonce only in script-src, so 'unsafe-inline' styles keep working.
const csp = buildCsp(NONCE, config.minidev);
eq(csp, [
  "default-src 'none'",
  `script-src 'nonce-${NONCE}'`,
  "style-src 'unsafe-inline'",
  "font-src data:",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-src https://minidev.example.ts.net:3050",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; "));

// Loader reads the three fixed files from the given dir.
const dir = await mkdtemp(join(tmpdir(), "tandem-test-"));
try {
  await writeFile(join(dir, "shell.html"), `<html><body>${MARK}</body></html>`);
  await writeFile(join(dir, "utilities.js"), "const fmt=(s)=>s+'$&';");
  await writeFile(join(dir, "computers.js"), "document.title=fmt(BURROW.zone);");
  const fixture = (root: string) => loadTandem((file) => readFile(join(root, file), "utf8"));
  eq(await fixture(dir), { shell: `<html><body>${MARK}</body></html>`, utilities: "const fmt=(s)=>s+'$&';", computers: "document.title=fmt(BURROW.zone);" });
  await rejects(fixture(join(dir, "missing")));

  // Signed out: bare 307 to "/", nothing loaded, no body.
  let loads = 0;
  const load = () => (loads++, fixture(dir));
  const out = await respond({ authed: false, nonce: NONCE, config, load });
  eq(out.status, 307);
  eq(out.headers.get("location"), "/");
  eq(out.headers.get("cache-control"), "private, no-store");
  eq(out.headers.get("content-security-policy"), null);
  eq(await out.text(), "");
  eq(loads, 0);

  // Signed in: nonced single script, CSP header, private no-store HTML.
  const res = await respond({ authed: true, nonce: NONCE, config, load });
  eq(res.status, 200);
  eq(res.headers.get("content-type"), "text/html; charset=utf-8");
  eq(res.headers.get("cache-control"), "private, no-store");
  eq(res.headers.get("content-security-policy"), csp);
  const html = await res.text();
  eq(html, `<html><body><script nonce="${NONCE}">const BURROW=${safeJson(config)};\nconst fmt=(s)=>s+'$&';\n;\ndocument.title=fmt(BURROW.zone);</script></body></html>`);
  eq(html.match(/<script/g)?.length, 1);

  // Default nonce is fresh per response.
  const [a, b] = await Promise.all([respond({ authed: true, config, load }), respond({ authed: true, config, load })]);
  const nonceOf = (r: Response) => r.headers.get("content-security-policy")?.match(/'nonce-([^']+)'/)?.[1];
  ok(nonceOf(a) && nonceOf(a) !== nonceOf(b));
  match(await a.text(), new RegExp(`<script nonce="${nonceOf(a)!.replace(/[+/=]/g, "\\$&")}">`));

  // Signed in but broken assets or config: plain 503, never a redirect (that would loop with "/").
  const quiet = console.error;
  console.error = () => {};
  try {
    for (const r of [
      await respond({ authed: true, nonce: NONCE, config, load: () => fixture(join(dir, "missing")) }),
      await respond({ authed: true, nonce: NONCE, config: { ...config, minidev: "evil.com\r\nX: y" }, load }),
      await respond({ authed: true, nonce: NONCE, config, load: async () => ({ shell: "<p>no marker</p>", utilities: "", computers: "" }) }),
    ]) {
      eq(r.status, 503);
      eq(r.headers.get("cache-control"), "private, no-store");
      eq(r.headers.get("content-type"), "text/plain; charset=utf-8");
      eq(r.headers.get("location"), null);
      eq(await r.text(), "Tandem is unavailable.");
    }
  } finally {
    console.error = quiet;
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}

// Real tandem assets compile cleanly without </script or <!-- and formatBackupStatus covers backup log states.
const realAssets = await loadTandem();
const realScript = buildScript(config, realAssets.utilities, realAssets.computers);
ok(renderShell(realAssets.shell, realScript, NONCE).includes("formatBackupStatus"));

const formatBackupStatus = new Function("document", `${realAssets.utilities}\nreturn formatBackupStatus;`)(
  { addEventListener() {} },
) as (log: unknown, nowMs?: number) => string;
const nowMs = Date.parse("2026-12-12T12:00:00Z");
eq(formatBackupStatus([], nowMs), "");
eq(formatBackupStatus(["2026-12-12T11:59:30Z backup OK (12 snapshots)"], nowMs), "<1m ago · OK · 12 snaps");
eq(formatBackupStatus(["2026-12-12T11:48:00Z backup OK (1 snapshot)"], nowMs), "12m ago · OK · 1 snap");
eq(formatBackupStatus(["2026-12-12T09:00:00Z backup OK"], nowMs), "3h ago · OK");
eq(
  formatBackupStatus(
    ["2026-12-08T12:00:00Z backup OK (5 snapshots)", "2026-12-12T11:40:00Z Dev offline; skipping backup"],
    nowMs,
  ),
  "20m ago · Skipped · Last OK 4d ago",
);
eq(formatBackupStatus(["2026-12-12T11:40:00Z skipping backup"], nowMs), "20m ago · Skipped");
eq(formatBackupStatus(["2026-12-12T10:00:00Z restic failed with exit 1"], nowMs), "2h ago · Issue");
eq(formatBackupStatus(["raw line without timestamp"], nowMs), "raw line without timestamp");
eq(formatBackupStatus(["2026-99-99T00:00:00Z invalid date"], nowMs), "2026-99-99T00:00:00Z invalid date");

console.log("tandem tests passed");

await import("./views.test.mts"); // Tandem route list and reserved subdomains
