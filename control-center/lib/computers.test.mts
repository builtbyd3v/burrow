// Run: npm test (imported by tandem.test.mts). Loads the real tandem scripts against a fake DOM and a fake fetch.
import { strictEqual as eq, ok } from "node:assert";
import { readFile } from "node:fs/promises";
import { createContext, runInContext } from "node:vm";

// Any property or call on a fake element answers with another fake, so the page script can boot without a DOM.
function fake(): unknown {
  const own = new Map<PropertyKey, unknown>();
  const node: unknown = new Proxy(function () {}, {
    get(_, key) {
      if (key === Symbol.toPrimitive) return () => 0;
      if (key === Symbol.iterator) return function* () {};
      if (key === "then") return undefined;
      if (!own.has(key)) own.set(key, fake());
      return own.get(key);
    },
    set: (_, key, value) => (own.set(key, value), true),
    apply: () => fake(),
    construct: () => fake() as object,
  });
  return node;
}

const source = await Promise.all(["utilities.js", "computers.js"].map((f) => readFile(new URL(`../tandem/${f}`, import.meta.url), "utf8")));

type Json = Record<string, unknown>;
const healthy = (): Json => ({
  minidevMode: { state: "work" },
  dev: { state: "performance", os: "windows" },
  devApollo: "running",
  minidevApollo: "running",
  devScreen: "unlocked",
  host: { cloudflaredActive: true, screen: "unlocked" },
  devHost: { screen: "unlocked" },
  devLights: false,
  privateMode: { dev: false, minidev: false },
  autoLogin: { dev: false, minidev: false },
  minidevPlugConfigured: true,
  containers: [],
  coolify: { error: null },
});

async function boot(burrowDevice?: string) {
  const server = { overview: healthy() as Json | null, dev: { state: "performance", os: "windows" } as Json, slow: null as Promise<unknown> | null, fail: false, posts: [] as string[] };
  const reply = (body: unknown, status = 200) => ({ status, ok: status === 200, json: async () => structuredClone(body) });
  const document = fake() as Json;
  Object.assign(document, { activeElement: null, visibilityState: "visible", querySelector: () => fake(), querySelectorAll: () => [] });
  const context = createContext({
    BURROW: { minidev: "minidev.example.ts.net", dev: "dev.example.ts.net", zone: "example.com", coreContainers: [] },
    document,
    window: { burrowDevice, addEventListener() {} },
    location: { replace() {} },
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    addEventListener() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    getComputedStyle: () => fake(),
    Image: fake(),
    Path2D: fake(),
    ResizeObserver: fake(),
    IntersectionObserver: fake(),
    MutationObserver: fake(),
    atob,
    btoa,
    performance,
    AbortSignal,
    URL,
    fetch: async (url: string, init?: { method?: string }) => {
      if (init?.method === "POST") {
        server.posts.push(url);
        return reply(server.fail ? { ok: false, error: "script failed" } : { ok: true });
      }
      if (url === "/api/dev-state") return reply({ dev: server.dev, screen: server.dev.state === "performance" ? "unlocked" : null });
      await server.slow;
      return server.overview ? reply(server.overview) : reply({}, 500);
    },
  });
  for (const script of source) runInContext(script, context);
  const run = (code: string) => runInContext(code, context);
  run("render=()=>{}");
  const settle = () => new Promise((f) => setImmediate(f));
  await settle();
  const poll = () => run("refreshOverview(studies[0])") as Promise<void>;
  // A second press on the same button confirms the switches that ask first.
  const press = async (code: string) => {
    context.button = Object.assign(fake() as Json, { dataset: { do: code }, isConnected: true, matches: () => false, closest: () => null, getAttribute: () => null });
    await run(`act(studies[0],button.dataset.do,button)`);
    if (run("armedControl?.button===button")) await run(`act(studies[0],button.dataset.do,button)`);
    await settle();
  };
  await poll();
  return { server, run, poll, press };
}

// A confirmed switch holds through the 5 s Dev check while the slow overview has not answered yet.
for (const [code, view] of [
  ["lights/1", "studies[0].hosts[1].lights"],
  ["private/1", "studies[0].hosts[1].private"],
  ["auto/1", "studies[0].hosts[1].auto"],
  ["apollo/1", "studies[0].hosts[1].apollo"],
]) {
  const { server, run, poll, press } = await boot();
  const before = run(view);
  let answer = () => {};
  server.slow = new Promise<void>((f) => (answer = f));
  await press(code);
  eq(run(view), !before, code + " flips");
  await run("loadDevState(studies[0])");
  eq(run(view), !before, code + " holds through the Dev check");
  // The next overview is the truth, even when it disagrees.
  answer();
  server.slow = null;
  await poll();
  eq(run(view), before, code + " follows the overview");
  server.fail = true;
  const posts = server.posts.length;
  await press(code);
  eq(server.posts.length, posts + 1, code + " sent");
  await run("loadDevState(studies[0])");
  eq(run(view), before, code + " stays true after a failed command");
}

// A failed MiniDev mode probe hides no warning. Performance Mode still does: those services are paused on purpose.
{
  const { server, run, poll } = await boot();
  const issues = () => run("healthIssues(studies[0]).map(x=>x.text).join()") as string;
  const broken = { ...healthy(), host: { cloudflaredActive: false }, coolify: { error: "down" } };
  server.overview = { ...broken, minidevMode: null };
  await poll();
  eq(issues(), "Cloudflared stopped,Coolify unreachable");
  server.overview = { ...broken, minidevMode: { state: "performance" } };
  await poll();
  eq(issues(), "");
  // An answered but failed Dev probe is not still "Checking".
  server.overview = { ...healthy(), dev: null };
  await poll();
  eq(run("status(studies[0].hosts[1])"), "Unknown");
}

// The emergency power cut stays when status polls fail: that is when it is needed.
for (const device of [undefined, "phone-browser"]) {
  const { server, run, poll, press } = await boot();
  if (device) run("platform=3");
  const shown = () => run("platform?device(studies[0]):(studies[0].sel=0,systemSettings(studies[0]))").includes('data-hold="cycle/0"');
  ok(shown(), "plug before failure");
  server.overview = null;
  await poll();
  await poll();
  eq(run("studies[0].data"), null);
  ok(shown(), "plug after two failed polls");
  await press("cycle/0");
  eq(server.posts.at(-1), "/api/minidev/plug");
  // A server that says there is no plug removes it.
  server.overview = { ...healthy(), minidevPlugConfigured: false };
  await poll();
  ok(!shown(), "no plug configured");
}

// Dev: the mode is the system that answers. A switch restarts it, asks once, and never shows a mode before it answers.
{
  const { server, run, poll, press } = await boot();
  const html = (code: string) => run(code) as string;
  const show = async (dev: Json, running?: string[]) => {
    server.dev = dev;
    server.overview = { ...healthy(), dev, devApollo: "offline", devHost: { running } };
    await poll();
  };
  const home = () => html("unit(studies[0],1)");
  const settings = () => html("studies[0].sel=1,systemSettings(studies[0])");

  // T3OS: named as such, no Windows-only control works, nothing says WSL.
  await show({ state: "work", os: "t3os" }, ["Claude (3)", "a file copy"]);
  eq(html("status(studies[0].hosts[1])"), "T3OS");
  ok(/mode\/1\/0"[^>]*aria-pressed="true"/.test(home()), "Work is on");
  ok(!/WSL|SSD C:/.test(settings() + home()), "no Windows words in T3OS");
  const quiet = server.posts.length;
  for (const code of ["mode/1/0", "lights/1", "private/1", "lock/1/lock", "play/1", "apollo/1"]) await press(code);
  eq(server.posts.length, quiet, "the mode that is on and Windows-only switches send nothing");

  // The question says that everything ends and names what runs. One more press sends exactly one request.
  eq(html("switchAsk(studies[0].hosts[1],1)"), "Restarts Dev into Windows. Everything running on it ends. Running now: Claude (3), a file copy.");
  await show({ state: "work", os: "t3os" }, []);
  ok(html("switchAsk(studies[0].hosts[1],1)").endsWith("No agent, build or game seen."));
  await show({ state: "work", os: "t3os" });
  ok(html("switchAsk(studies[0].hosts[1],1)").endsWith("Could not check what runs now."));
  await press("mode/1/1");
  eq(server.posts.length, quiet + 1);
  eq(server.posts.at(-1), "/api/dev/mode");
  // T3OS still answers, so the page must not say Performance yet.
  eq(run("studies[0].hosts[1].mode"), 0);

  // Restarting: progress, no wake or power button, no mode switch.
  await show({ state: "restarting", os: "t3os", switchTo: "performance", switchSec: 12, switchFailed: false });
  ok(home().includes("Restarting into Windows") && home().includes("Shutting down T3OS · 0:12"), home());
  await show({ state: "restarting", os: null, switchTo: "performance", switchSec: 80, switchFailed: false });
  ok(settings().includes("Starting Windows · 1:20"), settings());
  for (const view of [home(), settings()]) ok(!/data-do="(wake|mode)|data-hold="power\/1"(?![^>]*disabled)/.test(view), view);
  const busy = server.posts.length;
  for (const code of ["wake/1", "mode/1/0", "mode/1/1"]) await press(code);
  eq(server.posts.length, busy);

  // Windows answers: Performance, streaming possible.
  await show({ state: "performance", os: "windows", switchTo: null, switchSec: null, switchFailed: false });
  eq(run("studies[0].hosts[1].mode"), 1);
  ok(!/disabled/.test(html("streamControl(studies[0],1)")), "Dev streams from Windows");

  // It did not come back, or it still runs the old system: both said plainly.
  const issues = () => html("healthIssues(studies[0]).map(x=>x.text).join()");
  await show({ state: "offline", os: null, switchTo: "work", switchSec: 301, switchFailed: true });
  ok(home().includes("Dev did not come back"), home());
  ok(settings().includes("did not answer within 5 minutes of the restart into T3OS"), settings());
  ok(home().includes("wake/1"), "Wake stays possible");
  eq(issues(), "Dev did not come back after the switch to T3OS");
  await show({ state: "performance", os: "windows", switchTo: "work", switchSec: 200, switchFailed: true });
  ok(settings().includes("Dev still runs Windows"), settings());
  eq(issues(), "The switch to T3OS did not happen");
  await show({ state: "offline", os: null, switchTo: null, switchSec: null, switchFailed: false });
  ok(home().includes("Dev is off or unreachable"));
  eq(issues(), "");
}

// Dev in T3OS: fan mode and Lights off sit next to Work/Performance; Windows has neither.
{
  const { server, run, poll, press } = await boot();
  const html = (code: string) => run(code) as string;
  const fan = { mode: "auto", service: "running", failSafe: false, reason: null, targetPct: 37, pumpPct: 60, fanPct: 37, sensors: { cpu: 51, coolant: 32, ram: 39 } };
  const show = async (dev: Json, devFan: Json | null) => {
    server.dev = dev;
    server.overview = { ...healthy(), dev, devHost: { screen: "unlocked", fan: devFan } };
    await poll();
  };
  const home = () => html("unit(studies[0],1)");
  const settings = () => html("studies[0].sel=1,systemSettings(studies[0])");

  await show({ state: "work", os: "t3os" }, fan);
  for (const view of [home(), settings()]) {
    ok(/<small class="fanLabel"[^>]*>Fans<\/small><div class="group fanModes"/.test(view), "Fans label before the fan modes: " + view);
    ok(/data-do="fan\/1\/auto"[^>]*aria-pressed="true"/.test(view), "Auto fan is on: " + view);
    ok(/data-do="fan\/1\/full"/.test(view) && /data-do="fan\/1\/quiet"/.test(view), "all three fan modes shown");
    ok(/data-do="lights-off\/1"/.test(view), "Lights off shown in T3OS");
  }
  ok(settings().includes("Fan auto · pump 60% · fans 37%"), settings());

  // Pressing a fan mode posts to /api/dev/fan and holds the new mode until the overview catches up.
  let answer = () => {};
  server.slow = new Promise<void>((f) => (answer = f));
  await press("fan/1/full");
  eq(server.posts.at(-1), "/api/dev/fan");
  eq(run("studies[0].hosts[1].fan.mode"), "full");
  await run("loadDevState(studies[0])");
  eq(run("studies[0].hosts[1].fan.mode"), "full");
  answer();
  server.slow = null;
  await poll();
  eq(run("studies[0].hosts[1].fan.mode"), "auto");

  // Lights off is a one-shot POST for T3OS.
  const before = server.posts.length;
  await press("lights-off/1");
  eq(server.posts.length, before + 1);
  eq(server.posts.at(-1), "/api/dev/lights-off");

  // A fail-safe fan status is named plainly.
  await show({ state: "work", os: "t3os" }, { ...fan, failSafe: true, reason: "missing k10temp sensor" });
  ok(settings().includes("fail-safe 100%: missing k10temp sensor"), settings());

  // Windows (Performance) has no T3OS fan or lights-off controls.
  await show({ state: "performance", os: "windows" }, fan);
  for (const view of [home(), settings()]) ok(!/data-do="(fan|lights-off)\//.test(view) && !/fanLabel/.test(view), view);
}

console.log("computers tests passed");
