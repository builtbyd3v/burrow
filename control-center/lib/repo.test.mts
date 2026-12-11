// Run: npm test (node lib/repo.test.mts; Node 24 strips the types, tsc skips .mts).
import { deepStrictEqual as eq } from "node:assert";
import { ZONE, buildHead, buildLines, envSecrets, findExisting, maskValues, normRepo, parseEnv, sanitizeEnvList, servesSub, subOf, validateAppPatch } from "./repo.ts";

eq(normRepo("https://github.com/Owner/Repo.git"), "owner/repo");
eq(normRepo("git@github.com:owner/repo.git"), "owner/repo");
eq(normRepo("owner/repo/"), "owner/repo");
eq(servesSub(`http://a.${ZONE},https://b.${ZONE}/`, "b"), true);
eq(servesSub(`https://ab.${ZONE}`, "a"), false);

const apps = [
  { uuid: "u1", fqdn: `https://shop.${ZONE}`, repo: "me/shop" },
  { uuid: "u2", fqdn: `http://blog.${ZONE}`, repo: "https://github.com/me/blog.git" },
];
eq(findExisting(apps, "blog")?.uuid, "u2");
eq(normRepo(findExisting(apps, "blog")!.repo) === normRepo("me/blog"), true); // same repo -> redeploy
eq(normRepo(findExisting(apps, "shop")!.repo) === normRepo("me/other"), false); // different repo -> 409
eq(findExisting(apps, "new"), null);
// .env parsing
const env = parseEnv('# c\r\n\r\nexport A=1\r\nB = "x=y # z"\nC=\'it"s\'\nD.E=\nF="unterminated\nA=2\n');
eq(env.error, null);
eq(env.entries, [
  { key: "A", value: "2" }, // last one wins
  { key: "B", value: "x=y # z" },
  { key: "C", value: 'it"s' },
  { key: "D.E", value: "" },
  { key: "F", value: '"unterminated' },
]);
eq(parseEnv("A=1\nsk_live_secret\n"), { entries: [], error: ".env line 2: expected KEY=value" }); // no line text in the error
eq(parseEnv("1BAD=x").error, ".env line 1: expected KEY=value");
eq(parseEnv("").entries, []);

// Coolify deployment logs
const logs = JSON.stringify([
  { output: "Starting deployment.", hidden: false },
  { output: "Final plan: SECRET=hunter2", hidden: true },
  { output: "nixpacks plan --env 'NIXPACKS_NODE_VERSION=22' --env 'STRIPE_KEY=sk_live x'", hidden: false },
  { output: null, hidden: false },
  { output: "#13 Error: STRIPE_SECRET_KEY is not set\nDeployment failed.", hidden: false },
]);
eq(buildLines(logs), [
  "Starting deployment.",
  "nixpacks plan --env 'NIXPACKS_NODE_VERSION=***' --env 'STRIPE_KEY=***'",
  "#13 Error: STRIPE_SECRET_KEY is not set",
  "Deployment failed.",
]);
eq(buildLines(logs, 2), ["#13 Error: STRIPE_SECRET_KEY is not set", "Deployment failed."]);
eq(buildLines("not json"), []);
eq(buildLines(null), []);
// Railpack's failed-prepare line, shell-escaped inside bash -c '...': the --env pattern misses it, value masking does not.
const esc = String.raw`bash -c 'railpack prepare --env '\''STRIPE_SECRET_KEY=sk_test_abc123'\'' --env '\''N=22'\'''`;
eq(maskValues(esc, ["sk_test_abc123", "22", ""]), String.raw`bash -c 'railpack prepare --env '\''STRIPE_SECRET_KEY=***'\'' --env '\''N=22'\'''`);
eq(maskValues("token abcdefgh and abcdefghij", ["abcdefgh", "abcdefghij"]), "token *** and ***"); // longest first
eq(buildHead("failed", "2026-12-05T21:14:38.000000Z"), "Build failed (2026-12-05 21:14 UTC)");
eq(buildHead("in_progress", ""), "Build in progress");
// Env values to mask: both fields; null (fail closed) when any key's value cannot be seen.
eq(envSecrets([{ key: "A", value: "raw-secret", real_value: "'real-secret'" }, { key: "B", value: "plain-one" }]), ["raw-secret", "'real-secret'", "plain-one"]);
eq(envSecrets([]), []);
eq(envSecrets([{ key: "A", value: "x", is_shown_once: true }]), null);
eq(envSecrets([{ key: "A" }]), null);
eq(envSecrets([{ key: "A", value: null, real_value: "x" }]), null);
eq(envSecrets([{ key: "A", value: "" }]), null);
eq(envSecrets("Unauthenticated."), null);
// Env list for the browser: key names only, preview twins dropped, never value or real_value.
const raw = [
  { uuid: "e1", key: "STRIPE_KEY", value: "sk_live_x", real_value: "sk_live_x", is_buildtime: true, is_runtime: true, is_preview: false },
  { uuid: "e2", key: "STRIPE_KEY", value: "sk_live_x", real_value: "sk_live_x", is_buildtime: true, is_runtime: true, is_preview: true },
  { uuid: "e3", key: "PORT", value: "3000", is_runtime: true },
  null,
  { key: "NO_UUID", value: "x" },
];
eq(sanitizeEnvList(raw), [
  { uuid: "e1", key: "STRIPE_KEY", is_buildtime: true, is_runtime: true },
  { uuid: "e3", key: "PORT", is_buildtime: false, is_runtime: true },
]);
eq(JSON.stringify(sanitizeEnvList(raw)).includes("sk_live_x"), false);
eq(sanitizeEnvList("Unauthenticated."), []);
eq(subOf(`https://shop.${ZONE},http://x.other.invalid`), "shop");
eq(subOf(`http://blog.${ZONE}/`), "blog");
eq(subOf("https://other.invalid"), "");
// App edit validation: only fields present are sent
eq(validateAppPatch({ subdomain: " My-App ", git_branch: "feat/x", build_pack: "static", ports_exposes: 8080, base_directory: "", build_command: " npm run build ", start_command: null }), {
  patch: { domains: `https://my-app.${ZONE}`, git_branch: "feat/x", build_pack: "static", ports_exposes: "8080", base_directory: "/", build_command: "npm run build", start_command: null },
  error: null,
});
eq(validateAppPatch({}), { patch: {}, error: null });
eq(validateAppPatch({ subdomain: "mcp" }).error, `mcp.${ZONE} is reserved by the tunnel`);
eq(validateAppPatch({ subdomain: "N8N" }).error, `n8n.${ZONE} is reserved by the tunnel`);
eq(validateAppPatch({ subdomain: "x" }).error, `x.${ZONE} is reserved by the tunnel`);
eq(validateAppPatch({ subdomain: "-bad" }).error, "subdomain: lowercase letters, digits, inner dashes");
eq(validateAppPatch({ ports_exposes: "70000" }).error, "ports_exposes must be a port number (1-65535)");
eq(validateAppPatch({ ports_exposes: "0" }).error, "ports_exposes must be a port number (1-65535)");
eq(validateAppPatch({ ports_exposes: "3000,3001" }).error, "ports_exposes must be a port number (1-65535)");
eq(validateAppPatch({ git_branch: "-x" }).error, "invalid git_branch");
eq(validateAppPatch({ git_branch: "a/../b" }).error, "invalid git_branch");
eq(validateAppPatch({ build_pack: "dockercompose" }).error, "build_pack must be one of railpack, nixpacks, dockerfile, static");
eq(validateAppPatch({ build_command: 42 }).error, "build_command must be text");
eq(validateAppPatch({ git_branch: "-x", subdomain: "ok" }).patch, {}); // nothing leaks out of a failed validation
console.log("repo.test.mts: all assertions passed");
