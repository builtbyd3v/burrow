import { execFile, spawn } from "node:child_process";
import type { RunResult } from "./types";

export const CLOUD = process.env.BURROW_CLOUD_DIR || `${process.env.HOME || "/opt/burrow"}/cloud`;
export const SCRIPTS = `${CLOUD}/scripts`;
const MAX_OUTPUT = 1_000_000;

// No shell: args go straight to the binary, so nothing in them is ever interpreted.
// stdout and stderr are captured in arrival order (docker logs writes to both).
export function run(file: string, args: string[], timeoutMs = 30_000): Promise<RunResult> {
  return new Promise((resolve) => {
    let output = "";
    const add = (chunk: Buffer | string) => {
      if (output.length < MAX_OUTPUT) output += chunk;
    };
    const child = execFile(file, args, { timeout: timeoutMs, maxBuffer: 16 * MAX_OUTPUT }, (err) => {
      const exitCode = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      if (err?.killed) output += `\n[stopped after ${timeoutMs / 1000}s]`;
      if (err && typeof err.code === "string") output += `\n${err.message}`;
      resolve({ ok: !err, exitCode, output: output.trimEnd() });
    });
    child.stdout?.on("data", add);
    child.stderr?.on("data", add);
  });
}

// Fire and forget: the child outlives the request. No shell.
export function spawnDetached(file: string, args: string[]) {
  const child = spawn(file, args, { detached: true, stdio: "ignore" });
  child.on("error", (err) => console.error(`spawnDetached(${file}):`, err.message));
  child.unref();
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
