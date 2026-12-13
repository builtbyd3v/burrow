// Runs once at server start (MiniDev boot, deploy, service restart). Starts auto-login checks only for armed hosts;
// auto-login.sh acts only on a new Windows boot, so a restart without one does nothing.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { autoLogin } = await import("./lib/power");
    autoLogin().bootCheckMinidev();
    autoLogin().watchDev();
  }
}
