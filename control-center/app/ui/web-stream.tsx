"use client";

import { useState } from "react";
import { Button, LinkButton, Reveal } from "./bits";

// moonlight-web-stream bridge on MiniDev (Tailscale Serve :3050). One page lists every paired Apollo host.
const SRC = `https://${process.env.NEXT_PUBLIC_MINIDEV_HOST || "minidev.tailnet.ts.net"}:3050/`;

export function WebStream() {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Quick look in the browser. Use Start stream on a PC card for full Moonlight quality.</p>
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Hide web view" : "Show web view"}
        </Button>
        <LinkButton href={SRC}>Open in new tab</LinkButton>
      </div>
      <Reveal open={open}>
        {open ? (
          <iframe
            src={SRC}
            title="Web stream"
            allow="fullscreen; autoplay; gamepad; keyboard-map"
            allowFullScreen
            className="aspect-video w-full rounded-card border border-line bg-surface"
          />
        ) : null}
      </Reveal>
    </div>
  );
}
