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
  dev: { state: "work" },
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
  const server = { overview: healthy() as Json | null, slow: null as Promise<unknown> | null, fail: false, posts: [] as string[] };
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
      if (url === "/api/dev-state") return reply({ dev: { state: "work" }, screen: "unlocked" });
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

console.log("computers tests passed");
