import { existsSync } from "node:fs";
import type { Json } from "./api";
import { CLOUD, SCRIPTS, run } from "./run.ts";

export const BOOT_SIGNIN = `${SCRIPTS}/boot-signin.sh`;
// A shut-down PC may stay off overnight, so its flag lives longer than the script's reboot default.
export const SHUTDOWN_SIGNIN_TTL_S = 86_400;
export const bootSignInArmArgs = (host: "dev" | "minidev", ttlSeconds?: number): string[] =>
  ttlSeconds === undefined ? ["arm", host] : ["arm", host, String(ttlSeconds)];
export const armSignIn = (host: "dev" | "minidev", ttlSeconds?: number) => run(BOOT_SIGNIN, bootSignInArmArgs(host, ttlSeconds), 5_000);
export const clearSignIn = (host: "dev" | "minidev") => run(BOOT_SIGNIN, ["clear", host], 5_000);

export function parseSignIn(body: Json | null): boolean | "invalid" {
  const v = body?.signIn;
  if (v === undefined) return false;
  return typeof v === "boolean" ? v : "invalid";
}

export const shouldRunMinidevBootSignIn = (cloudDir: string = CLOUD) => existsSync(`${cloudDir}/state/boot-signin-minidev`);
