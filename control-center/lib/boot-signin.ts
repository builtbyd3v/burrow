import { existsSync } from "node:fs";
import type { Json } from "./api";
import { CLOUD, SCRIPTS, run } from "./run.ts";

export const BOOT_SIGNIN = `${SCRIPTS}/boot-signin.sh`;
export const armSignIn = (host: "dev" | "minidev") => run(BOOT_SIGNIN, ["arm", host], 5_000);
export const clearSignIn = (host: "dev" | "minidev") => run(BOOT_SIGNIN, ["clear", host], 5_000);

export function parseSignIn(body: Json | null): boolean | "invalid" {
  const v = body?.signIn;
  if (v === undefined) return false;
  return typeof v === "boolean" ? v : "invalid";
}

export const shouldRunMinidevBootSignIn = (cloudDir: string = CLOUD) => existsSync(`${cloudDir}/state/boot-signin-minidev`);
