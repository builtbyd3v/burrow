// Run: npm test
import { strictEqual as eq } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSignIn, shouldRunMinidevBootSignIn } from "./boot-signin.ts";

eq(parseSignIn(null), false);
eq(parseSignIn({}), false);
eq(parseSignIn({ signIn: true }), true);
eq(parseSignIn({ signIn: false }), false);
for (const signIn of ["true", 1, null]) eq(parseSignIn({ signIn }), "invalid");

const dir = mkdtempSync(join(tmpdir(), "boot-signin-"));
try {
  eq(shouldRunMinidevBootSignIn(dir), false);
  mkdirSync(join(dir, "state"));
  writeFileSync(join(dir, "state", "boot-signin-minidev"), "");
  eq(shouldRunMinidevBootSignIn(dir), true);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("boot-signin.test.mts: all assertions passed");
