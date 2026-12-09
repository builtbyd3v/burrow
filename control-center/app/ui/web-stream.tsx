"use client";

import { useState, useSyncExternalStore } from "react";
import type { ApiResult, ApolloState } from "@/lib/types";
import { Button, Dot, LinkButton, ModeConfirm, Reveal, StatusFeedback, useRun } from "./bits";

// Streams: everything about reaching a PC remotely, one tile per PC.
// - Web view embeds the moonlight-web bridge's stream page (MiniDev, Tailscale Serve :3050) in this card. It joins a
//   Desktop session that is already running: starting it first (Apollo admin API) avoids a cold-start timeout that
//   leaves only the page's blue background.
// - Moonlight opens the native full-quality stream through burrow:// (Mac only, so it hides on touch devices).
// - End stream closes the Apollo session so the physical monitors come back.
const MINIDEV_TS = process.env.NEXT_PUBLIC_MINIDEV_HOST || "minidev.tailnet.ts.net";
const DEV_TS = process.env.NEXT_PUBLIC_DEV_HOST || "dev.tailnet.ts.net";
const SRC = `https://${MINIDEV_TS}:3050/`;
const ALLOW = "fullscreen; autoplay; gamepad; keyboard-map; clipboard-read; clipboard-write";
const HOSTS = ["minidev", "dev"] as const;
const NAME = { minidev: "MiniDev", dev: "Dev" } as const;
const APOLLO_HOST = { minidev: MINIDEV_TS, dev: DEV_TS } as const;
const STATE_LABEL = { streaming: "Streaming", running: "Not streaming", stopped: "Apollo stopped", offline: "Off" } as const;

type Host = (typeof HOSTS)[number];
type Target = { host: Host; hostId: number; appId: number | null; online: boolean };
type TargetsResponse = { ok: boolean; error?: string; targets: Target[] };
type StreamsProps = { apollo: Record<Host, ApolloState | null>; privateMode: Record<Host, boolean>; devOnline: boolean; reload: () => void };

const list = (hosts: readonly Host[]) => hosts.map((h) => NAME[h]).join(" and ");
const same = (a: readonly Host[] | null, b: readonly Host[]) => a?.length === b.length && a.every((h) => b.includes(h));

async function post(url: string, body: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.status === 401) location.reload();
    return (await res.json()) as ApiResult;
  } catch {
    return { ok: false, error: "Request failed" };
  }
}

// Per-browser "End on leave" tick. localStorage can throw (private mode), so it falls back to off.
const leaveKey = (host: string) => `burrow:end-on-leave:${host}`;
const leaveListeners = new Set<() => void>();
function readLeave(host: string) {
  try {
    return localStorage.getItem(leaveKey(host)) === "1";
  } catch {
    return false;
  }
}
function useEndOnLeave(host: string) {
  const value = useSyncExternalStore(
    (cb) => {
      leaveListeners.add(cb);
      return () => leaveListeners.delete(cb);
    },
    () => readLeave(host),
    () => false,
  );
  const set = (v: boolean) => {
    try {
      localStorage.setItem(leaveKey(host), v ? "1" : "0");
    } catch {}
    leaveListeners.forEach((cb) => cb());
  };
  return [value, set] as const;
}

export function Streams({ apollo, privateMode, devOnline, reload }: StreamsProps) {
  const [view, setView] = useState<Host[] | null>(null);
  const [ask, setAsk] = useState<Host[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);

  const online = (h: Host) => h === "minidev" || devOnline;
  const streaming = (h: Host) => apollo[h] === "streaming";
  const usable = (h: Host) => online(h) && apollo[h] !== null && apollo[h] !== "offline";
  const need = (ask ?? []).filter((h) => !streaming(h));
  const isOpen = (hosts: readonly Host[]) => same(view, hosts) || same(ask, hosts);

  async function show(hosts: Host[]) {
    const r = (await fetch("/api/web-stream").then((res) => res.json(), () => null)) as TargetsResponse | null;
    if (!r?.ok) return setError(r?.error ?? "Could not reach the web stream bridge.");
    setTargets(r.targets);
    setAsk(null);
    setView(hosts);
  }

  async function open(hosts: Host[]) {
    setError(null);
    if (isOpen(hosts)) {
      setView(null);
      setAsk(null);
      return;
    }
    setView(null);
    if (hosts.some((h) => !streaming(h))) return setAsk(hosts);
    await show(hosts);
  }

  async function startThenShow() {
    if (!ask) return;
    setStarting(true);
    setError(null);
    const failed = (await Promise.all(need.map((host) => post("/api/stream/launch", { host })))).find((r) => !r.ok);
    reload();
    if (failed) {
      setStarting(false);
      setError(failed.error ?? failed.output?.trim() ?? "Could not start the stream.");
      return;
    }
    await new Promise((r) => setTimeout(r, 2_000)); // let the virtual display settle before the page connects
    setStarting(false);
    await show(ask);
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {HOSTS.map((h) => (
          <StreamTile
            key={h}
            host={h}
            apollo={apollo[h]}
            privateOn={privateMode[h]}
            online={online(h)}
            viewOpen={isOpen([h])}
            viewDisabled={!usable(h) || starting}
            onView={() => open([h])}
            reload={reload}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-line bg-raised/40 px-3.5 py-3">
        <Button tone={isOpen(HOSTS) ? "primary" : "quiet"} className="h-9 px-4 text-sm" disabled={!HOSTS.every(usable) || starting} onClick={() => open([...HOSTS])}>
          {isOpen(HOSTS) ? "Close side by side" : "Both side by side"}
        </Button>
        <span className="order-last w-full text-xs text-muted sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">MiniDev left, Dev right. Click a stream to type into it.</span>
        <LinkButton tone="ghost" href={SRC} className="ml-auto h-8 px-3 text-xs">
          Bridge
        </LinkButton>
      </div>

      <Reveal open={Boolean(ask)}>
        {ask ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-accent/40 bg-accent/10 px-3.5 py-2.5">
            <p className="min-w-44 flex-1 text-sm text-fg">
              {starting
                ? `Starting ${list(need)}…`
                : `Start the ${list(need)} ${need.length > 1 ? "streams" : "stream"} first? ${need.length > 1 ? "Their" : "Its"} monitors go dark while streaming.`}
            </p>
            <span className="inline-flex gap-2">
              <Button tone="ghost" className="h-8 px-3 text-xs" disabled={starting} onClick={() => setAsk(null)}>
                Cancel
              </Button>
              <Button tone="primary" className="h-8 px-3.5 text-xs" disabled={starting} onClick={startThenShow}>
                {starting ? "Starting…" : need.length > 1 ? "Start both" : "Start"}
              </Button>
            </span>
          </div>
        ) : null}
      </Reveal>
      {error ? <p className="text-sm text-bad">{error}</p> : null}

      <Reveal open={Boolean(view)}>
        {view ? (
          <div className="space-y-2">
            <div className={`grid grid-cols-1 gap-3 ${view.length > 1 ? "md:grid-cols-2" : ""}`}>
              {view.map((h) => {
                const t = targets.find((x) => x.host === h);
                return (
                  <div key={h} className="space-y-1.5">
                    {view.length > 1 ? <p className="text-xs font-medium text-fg">{NAME[h]}</p> : null}
                    {t?.online && t.appId !== null ? (
                      <iframe
                        src={`${SRC}stream.html?hostId=${t.hostId}&appId=${t.appId}`}
                        title={`${NAME[h]} stream`}
                        allow={ALLOW}
                        allowFullScreen
                        className="aspect-video w-full rounded-card border border-line bg-surface"
                      />
                    ) : (
                      <div className="grid aspect-video w-full place-items-center rounded-card border border-line bg-surface text-sm text-muted">
                        {NAME[h]} is not reachable from the web stream bridge.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted">Closing the view keeps the stream running. End stream on the tile stops it and brings the monitors back.</p>
          </div>
        ) : null}
      </Reveal>
    </div>
  );
}

type StreamTileProps = {
  host: Host;
  apollo: ApolloState | null;
  privateOn: boolean;
  online: boolean;
  viewOpen: boolean;
  viewDisabled: boolean;
  onView: () => void;
  reload: () => void;
};

function StreamTile({ host, apollo, privateOn, online, viewOpen, viewDisabled, onView, reload }: StreamTileProps) {
  const [endOnLeave, setEndOnLeave] = useEndOnLeave(host);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmPrivate, setConfirmPrivate] = useState(false);
  const [apolloAction, setApolloAction] = useState<"start" | "stop" | null>(null);
  const end = useRun();
  const priv = useRun();
  const ap = useRun();
  const name = NAME[host];
  const streaming = apollo === "streaming";
  const apolloUp = apollo === "running" || apollo === "streaming";

  async function endStream() {
    await end.go("/api/stream/end", { host });
    setConfirmEnd(false);
    reload();
  }

  async function setPrivate(on: boolean) {
    await priv.go("/api/private", { host, action: on ? "on" : "off" });
    setConfirmPrivate(false);
    reload();
  }

  // Dev keeps Apollo on Manual (zero idle); MiniDev's Apollo always runs.
  async function toggleApollo() {
    const next = apolloUp ? "stop" : "start";
    setApolloAction(next);
    await ap.go("/api/dev/apollo", { action: next });
    reload();
  }

  return (
    <div className="flex flex-col rounded-card border border-line bg-raised/40 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-fg">{name}</span>
        <span className={`inline-flex items-center gap-1.5 text-xs ${streaming ? "font-medium text-ok" : "text-muted"}`}>
          <span className={streaming ? "inline-flex animate-pulse" : "inline-flex"}>
            <Dot state={streaming ? "ok" : "off"} />
          </span>
          {online ? (apollo ? STATE_LABEL[apollo] : "Checking") : "Off"}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button tone={viewOpen ? "primary" : "quiet"} className="h-9 min-w-24 flex-1 px-3 text-sm" disabled={viewDisabled} onClick={onView}>
          {viewOpen ? "Close view" : "Web view"}
        </Button>
        {/* Wrapper, not a class on LinkButton: its own inline-flex would beat "hidden". The extra reload shows the new
            session sooner than the 15 s poll. Moonlight works with Dev off too: burrow-stream wakes it. */}
        <span className="hidden min-w-24 flex-1 [@media(hover:hover)]:flex" onClick={() => setTimeout(reload, 10_000)}>
          <LinkButton tone="quiet" href={`burrow://stream/${host}${endOnLeave ? "?end-on-leave=1" : ""}`} newTab={false} className="h-9 w-full px-3 text-sm">
            Moonlight
          </LinkButton>
        </span>
        {streaming ? (
          <Button tone="danger" className="h-9 px-3.5 text-sm" disabled={end.busy} onClick={() => setConfirmEnd((v) => !v)}>
            {end.busy ? "Ending…" : "End stream"}
          </Button>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-line pt-2.5">
        <label className="mr-1 hidden cursor-pointer items-center gap-1.5 px-1 text-xs text-muted transition-colors duration-150 hover:text-fg [@media(hover:hover)]:inline-flex">
          <input type="checkbox" checked={endOnLeave} onChange={(e) => setEndOnLeave(e.target.checked)} className="size-3.5 accent-accent" />
          End on leave
        </label>
        {online ? (
          <>
            {/* Turning Private on asks first (it blocks the desk); turning it off is instant. */}
            <button
              type="button"
              role="switch"
              aria-checked={privateOn}
              disabled={priv.busy}
              onClick={() => (privateOn ? setPrivate(false) : setConfirmPrivate((v) => !v))}
              className="inline-flex h-7 items-center gap-2 rounded-full px-2.5 text-xs text-muted transition-[color,background-color,transform] duration-150 ease-expo hover:bg-raised/70 hover:text-fg active:scale-[0.96] disabled:opacity-40"
            >
              <span className={`relative inline-block h-4 w-7 shrink-0 rounded-full transition-colors duration-150 ${privateOn ? "bg-accent" : "bg-raised"}`}>
                <span className={`absolute left-0 top-0.5 size-3 rounded-full bg-fg transition-transform duration-150 ease-expo ${privateOn ? "translate-x-3.5" : "translate-x-0.5"}`} />
              </span>
              {priv.busy ? "Switching…" : "Private"}
            </button>
            <span className="ml-auto inline-flex items-center gap-1">
              {host === "dev" && apollo && apollo !== "offline" ? (
                <Button tone="ghost" className="h-7 px-2.5 text-xs" disabled={ap.busy} onClick={toggleApollo}>
                  {ap.busy ? (apolloUp ? "Stopping…" : "Starting…") : apolloUp ? "Stop Apollo" : "Start Apollo"}
                </Button>
              ) : null}
              <LinkButton tone="ghost" href={`https://${APOLLO_HOST[host]}:47990`} className="h-7 px-2.5 text-xs">
                Settings
              </LinkButton>
            </span>
          </>
        ) : (
          <span className="px-1 text-xs text-muted">Dev is off. Wake it from its card.</span>
        )}
      </div>

      <ModeConfirm
        text={confirmEnd ? `End the stream on ${name}? Its monitors come back on.` : null}
        busy={end.busy}
        confirmLabel="End"
        busyLabel="Ending…"
        onConfirm={endStream}
        onCancel={() => setConfirmEnd(false)}
      />
      <StatusFeedback result={end.result} okText={`Stream on ${name} ended`} />
      <ModeConfirm
        text={confirmPrivate ? `Blank ${name}'s monitors and block its physical keyboard and mouse? Moonlight and Synergy keep working.` : null}
        busy={priv.busy}
        confirmLabel="Turn on"
        busyLabel="Switching…"
        onConfirm={() => setPrivate(true)}
        onCancel={() => setConfirmPrivate(false)}
      />
      <StatusFeedback result={priv.result} okText={privateOn ? `Private on for ${name}` : `Private off for ${name}`} />
      <StatusFeedback result={ap.result} okText={apolloAction === "stop" ? "Apollo stopped" : "Apollo started"} />
    </div>
  );
}
