"use client";

import { useState } from "react";
import type { ApiResult, ApolloState } from "@/lib/types";
import { Button, Dot, LinkButton, Reveal } from "./bits";

// moonlight-web-stream bridge on MiniDev (Tailscale Serve :3050). Views embed its stream page per PC, so a web stream
// never opens a separate window. A view joins a Desktop session that is already running: starting it first (Apollo
// admin API) avoids the page timing out on a cold start and showing only its blue background.
const SRC = `https://${process.env.NEXT_PUBLIC_MINIDEV_HOST || "minidev.tailnet.ts.net"}:3050/`;
const ALLOW = "fullscreen; autoplay; gamepad; keyboard-map; clipboard-read; clipboard-write";
const HOSTS = ["minidev", "dev"] as const;
const NAME = { minidev: "MiniDev", dev: "Dev" } as const;
const STATE_LABEL = { streaming: "Streaming", running: "Not streaming", stopped: "Not streaming", offline: "Off" } as const;

type Host = (typeof HOSTS)[number];
type Target = { host: Host; hostId: number; appId: number | null; online: boolean };
type TargetsResponse = { ok: boolean; error?: string; targets: Target[] };
type WebStreamProps = { apollo: Record<Host, ApolloState | null>; reload: () => void };

const list = (hosts: Host[]) => hosts.map((h) => NAME[h]).join(" and ");
const same = (a: Host[] | null, b: Host[]) => a?.length === b.length && a.every((h) => b.includes(h));

async function post(url: string, body: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.status === 401) location.reload();
    return (await res.json()) as ApiResult;
  } catch {
    return { ok: false, error: "Request failed" };
  }
}

export function WebStream({ apollo, reload }: WebStreamProps) {
  const [view, setView] = useState<Host[] | null>(null);
  const [ask, setAsk] = useState<Host[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);

  const streaming = (h: Host) => apollo[h] === "streaming";
  const usable = (h: Host) => apollo[h] !== null && apollo[h] !== "offline";
  const need = (ask ?? []).filter((h) => !streaming(h));

  async function show(hosts: Host[]) {
    const r = (await fetch("/api/web-stream").then((res) => res.json(), () => null)) as TargetsResponse | null;
    if (!r?.ok) return setError(r?.error ?? "Could not reach the web stream bridge.");
    setTargets(r.targets);
    setAsk(null);
    setView(hosts);
  }

  async function open(hosts: Host[]) {
    setError(null);
    if (same(view, hosts) || same(ask, hosts)) {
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">Quick look and control in the browser. Moonlight opens the full-quality stream.</p>
        <LinkButton tone="ghost" href={SRC} className="h-8 px-3 text-xs">
          Bridge
        </LinkButton>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {HOSTS.map((h) => {
          const open1 = same(view, [h]) || same(ask, [h]);
          return (
            <div key={h} className="flex flex-col gap-3 rounded-card border border-line bg-raised/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-fg">{NAME[h]}</span>
                <span className={`inline-flex items-center gap-1.5 text-xs ${streaming(h) ? "font-medium text-ok" : "text-muted"}`}>
                  <span className={streaming(h) ? "inline-flex animate-pulse" : "inline-flex"}>
                    <Dot state={streaming(h) ? "ok" : "off"} />
                  </span>
                  {apollo[h] ? STATE_LABEL[apollo[h]] : "Checking"}
                </span>
              </div>
              <div className="mt-auto flex gap-2">
                <Button tone={open1 ? "primary" : "quiet"} className="h-8 flex-1 px-3 text-xs" disabled={!usable(h) || starting} onClick={() => open([h])}>
                  {open1 ? "Close view" : "Web view"}
                </Button>
                {/* burrow:// opens native Moonlight (Mac only), so it hides on touch devices. */}
                <span className="hidden flex-1 [@media(hover:hover)]:flex">
                  <LinkButton href={`burrow://stream/${h}`} newTab={false} className="h-8 w-full px-3 text-xs">
                    Moonlight
                  </LinkButton>
                </span>
              </div>
            </div>
          );
        })}
        <div className="flex flex-col gap-3 rounded-card border border-line bg-raised/40 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-fg">Side by side</span>
            <span className="text-xs text-muted">MiniDev left, Dev right</span>
          </div>
          <Button
            tone={same(view, [...HOSTS]) || same(ask, [...HOSTS]) ? "primary" : "quiet"}
            className="mt-auto h-8 px-3 text-xs"
            disabled={!HOSTS.every(usable) || starting}
            onClick={() => open([...HOSTS])}
          >
            {same(view, [...HOSTS]) || same(ask, [...HOSTS]) ? "Close both" : "Both side by side"}
          </Button>
        </div>
      </div>

      <Reveal open={Boolean(ask)}>
        {ask ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-accent/40 bg-accent/10 px-3.5 py-2.5">
            <p className="text-sm text-fg">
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
            <p className="text-xs text-muted">Click a stream to type into it. Closing the view keeps the stream running; end it with End stream on the PC card.</p>
          </div>
        ) : null}
      </Reveal>
    </div>
  );
}
