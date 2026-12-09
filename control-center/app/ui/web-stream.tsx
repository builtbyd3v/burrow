"use client";

import { useState } from "react";
import { Button, LinkButton, Reveal } from "./bits";

// moonlight-web-stream bridge on MiniDev (Tailscale Serve :3050). One page lists every paired Apollo host.
const SRC = `https://${process.env.NEXT_PUBLIC_MINIDEV_HOST || "minidev.tailnet.ts.net"}:3050/`;
const ALLOW = "fullscreen; autoplay; gamepad; keyboard-map; clipboard-read; clipboard-write";
const NAME = { minidev: "MiniDev", dev: "Dev" } as const;

type Target = { host: keyof typeof NAME; hostId: number; appId: number | null; online: boolean };
type TargetsResponse = { ok: boolean; error?: string; targets: Target[] };

export function WebStream() {
  const [view, setView] = useState<"none" | "home" | "both">("none");
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggleBoth() {
    if (view === "both") return setView("none");
    setView("both");
    setTargets(null);
    setError(null);
    const r = (await fetch("/api/web-stream").then((res) => res.json(), () => null)) as TargetsResponse | null;
    if (r?.ok) setTargets(r.targets);
    else setError(r?.error ?? "Could not reach the web stream bridge.");
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Quick look in the browser. Use Start stream on a PC card for full Moonlight quality.</p>
      <div className="flex flex-wrap gap-2">
        <Button tone={view === "both" ? "quiet" : "primary"} onClick={toggleBoth} aria-expanded={view === "both"}>
          {view === "both" ? "Close side by side" : "Both side by side"}
        </Button>
        <Button onClick={() => setView((v) => (v === "home" ? "none" : "home"))} aria-expanded={view === "home"}>
          {view === "home" ? "Hide web view" : "Show web view"}
        </Button>
        <LinkButton href={SRC}>Open in new tab</LinkButton>
      </div>
      <Reveal open={view === "home"}>
        {view === "home" ? <iframe src={SRC} title="Web stream" allow={ALLOW} allowFullScreen className="aspect-video w-full rounded-card border border-line bg-surface" /> : null}
      </Reveal>
      <Reveal open={view === "both"}>
        {view === "both" ? (
          <div className="space-y-2">
            <p className="text-xs text-muted">Each PC streams its Desktop (its monitors go dark). Click a stream to type into it. When done, press End stream on each PC card.</p>
            {error ? <p className="text-sm text-bad">{error}</p> : null}
            {!targets && !error ? <p className="text-sm text-muted">Finding streams…</p> : null}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {targets?.map((t) => (
                <div key={t.hostId} className="space-y-1.5">
                  <p className="text-xs font-medium text-fg">{NAME[t.host]}</p>
                  {t.online && t.appId !== null ? (
                    <iframe
                      src={`${SRC}stream.html?hostId=${t.hostId}&appId=${t.appId}`}
                      title={`${NAME[t.host]} stream`}
                      allow={ALLOW}
                      allowFullScreen
                      className="aspect-video w-full rounded-card border border-line bg-surface"
                    />
                  ) : (
                    <div className="grid aspect-video w-full place-items-center rounded-card border border-line bg-surface text-sm text-muted">
                      {NAME[t.host]} is off or Apollo is stopped.
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </Reveal>
    </div>
  );
}
