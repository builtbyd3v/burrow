// Imported by tandem.test.mts. Runs the real tandem/utilities.js.
// Classic view is gone, so this file only checks the Tandem deploy sheet.
import { deepStrictEqual as eq, match, ok } from "node:assert";
import { readFileSync } from "node:fs";
import { RESERVED } from "./repo.ts";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

let submit: (e: unknown) => void = () => {};
let formMessage = "";
let requests = 0;
const helpers: Record<string, unknown> = {
  BURROW: { zone: "example.com" },
  document: { addEventListener: (type: string, f: (e: unknown) => void) => { if (type === "submit") submit = f; }, head: null },
  queueMicrotask: () => {},
  fetch: async () => (requests++, new Response("{}")),
  html: (v: unknown) => String(v),
  row: (...cells: string[]) => cells.join(" "),
  title: (t: string) => t,
  b: () => "",
  svg: () => "",
  FormData: function (f: { values: Record<string, string> }) { return new Map(Object.entries(f.values)); },
  one: (selector: string) => (selector === ".formerror" ? { set textContent(m: string) { formMessage = m; } } : null),
  many: () => [],
  render: () => {},
};
const { utilities } = new Function(...Object.keys(helpers), `${source("tandem/utilities.js")}\nreturn {utilities};`)(...Object.values(helpers)) as {
  utilities: (s: unknown) => string;
};
const sheet = utilities({ page: 0, sub: null, data: { coolify: { apps: [] } } });
for (const name of ["mcp", "x", "hooks", "demo"]) ok(sheet.includes(`${name}.example.com`), `Tandem route list misses ${name}`);

// The form refuses every name the server reserves, before any request.
for (const subdomain of RESERVED) {
  formMessage = "";
  const values = { source: "public", gitRepository: "https://github.com/owner/repo", gitBranch: "main", subdomain, buildPack: "railpack", portsExposes: "3000", projectUuid: "abcdefgh", serverUuid: "abcdefgh" };
  submit({ target: { matches: () => true, dataset: { edit: "new" }, values }, preventDefault() {} });
  match(formMessage, /reserved/, `Tandem accepts reserved subdomain ${subdomain}`);
}
eq(requests, 0);
