// Runs once at server start. After a MiniDev reboot, signs in if the one-shot flag is armed.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { BOOT_SIGNIN, shouldRunMinidevBootSignIn } = await import("./lib/boot-signin");
    if (!shouldRunMinidevBootSignIn()) return;
    const { spawnDetached } = await import("./lib/run");
    spawnDetached(BOOT_SIGNIN, ["check-minidev"]);
  }
}
