"use client";

import { motion } from "motion/react";
import { useEffect, useState, useSyncExternalStore, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { EDIT_BUILD_PACKS, ZONE, type EnvKey } from "@/lib/repo";
import { CORE_CONTAINERS, type ApolloState, type AppDetail, type Container, type DevState, type GithubRepo, type GithubRepos, type MiniDevState, type Overview } from "@/lib/types";
import { Button, Card, Dot, EXPO, LinkButton, LogDrawer, Reveal, ResultText, Segmented, StatusFeedback, useRun } from "./bits";
import { WebStream } from "./web-stream";

const TS = process.env.NEXT_PUBLIC_MINIDEV_HOST || "minidev.tailnet.ts.net";
const DEV_TS = process.env.NEXT_PUBLIC_DEV_HOST || "dev.tailnet.ts.net";
const gb = (bytes: number) => (bytes >= 2 ** 40 ? `${(bytes / 2 ** 40).toFixed(1)} TB` : `${(bytes / 2 ** 30).toFixed(1)} GB`);
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

type ViewProps = { data: Overview | null; reload: () => void };

const SERVICES = [
  { label: "n8n", href: `https://n8n.${ZONE}` },
  { label: "Coolify", href: `http://${TS}:8000` },
  { label: "S3 Console", href: `http://${TS}:9001` },
  { label: "Mailpit", href: `http://${TS}:8025` },
  { label: "Webtop", href: `https://${TS}:3021` },
  { label: "SearXNG", href: `http://${TS}:8888` },
];
const KEY_CONTAINERS = ["home-n8n", "home-postgres", "home-ollama", "home-litellm", "coolify-proxy"];

type MetricProps = { label: string; value: string; sub?: string; percent: number };

function MetricCell({ label, value, sub, percent }: MetricProps) {
  const tone = percent >= 85 ? "bg-bad" : percent >= 70 ? "bg-warn" : "bg-accent";
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted">{label}</span>
      <span className="font-mono text-base font-medium tracking-tight text-fg tabular-nums">{value}</span>
      {sub && <span className="text-[11px] text-muted tabular-nums">{sub}</span>}
      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-raised">
        <motion.div className={`h-full rounded-full ${tone}`} initial={{ width: 0 }} animate={{ width: `${Math.min(100, percent)}%` }} transition={{ duration: 0.7, ease: EXPO }} />
      </div>
    </div>
  );
}

type ModeConfirmProps = { text: string | null; busy: boolean; confirmLabel?: string; busyLabel?: string; onConfirm: () => void; onCancel: () => void };

function ModeConfirm({ text, busy, confirmLabel = "Switch", busyLabel = "Switching…", onConfirm, onCancel }: ModeConfirmProps) {
  return (
    <Reveal open={text !== null}>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-accent/35 bg-raised px-3.5 py-2.5">
        <p className="min-w-44 flex-1 text-xs font-medium text-fg">{text}</p>
        <div className="flex items-center gap-2">
          <Button tone="primary" className="h-8 px-3.5 text-xs" disabled={busy} onClick={onConfirm}>
            {busy ? busyLabel : confirmLabel}
          </Button>
          <Button tone="ghost" className="h-8 px-3 text-xs" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    </Reveal>
  );
}

const MINIDEV_CONFIRM: Record<MiniDevState, string> = {
  performance: "Pause Docker, Coolify, and Apollo for OBS?",
  work: "Restart Docker, Coolify, t3code, and Apollo?",
};

type MiniDevControlProps = { state: MiniDevState | null; reload: () => void };

export function MiniDevControl({ state, reload }: MiniDevControlProps) {
  const [pending, setPending] = useState<MiniDevState | null>(null);
  const [lastTarget, setLastTarget] = useState<MiniDevState | null>(null);
  const mode = useRun();

  async function confirm() {
    if (!pending) return;
    const target = pending;
    setLastTarget(target);
    await mode.go("/api/minidev/mode", { action: target });
    setPending(null);
    reload();
  }

  return (
    <div>
      <Segmented
        id="minidev-pill"
        label="MiniDev mode"
        value={state}
        pending={pending}
        fullWidth
        disabled={mode.busy}
        onChange={(v) => setPending(v === state ? null : v)}
        options={[
          { value: "work", label: "Work" },
          { value: "performance", label: "Performance" },
        ]}
      />
      <ModeConfirm text={pending ? MINIDEV_CONFIRM[pending] : null} busy={mode.busy} onConfirm={confirm} onCancel={() => setPending(null)} />
      <StatusFeedback
        result={mode.result}
        okText={lastTarget ? `Switched to ${lastTarget === "work" ? "Work" : "Performance"}` : undefined}
      />
    </div>
  );
}

const DEV_CONFIRM: Record<Exclude<DevState, "offline">, string> = {
  performance: "Shut down WSL2 and Apollo for Performance Mode?",
  work: "End Performance Mode and start WSL2?",
};

type DevControlProps = { state: DevState | null; reload: () => void };

// Offline shows a clean Wake Dev action instead of disabled mode tabs.
export function DevControl({ state, reload }: DevControlProps) {
  const [pending, setPending] = useState<Exclude<DevState, "offline"> | null>(null);
  const [lastTarget, setLastTarget] = useState<Exclude<DevState, "offline"> | "wake" | null>(null);
  const mode = useRun();
  const wake = useRun();
  const offline = state === "offline";

  async function confirm() {
    if (!pending) return;
    const target = pending;
    setLastTarget(target);
    await mode.go("/api/dev/mode", { action: target });
    setPending(null);
    reload();
  }

  async function sendWake() {
    setLastTarget("wake");
    await wake.go("/api/dev/mode", { action: "wake" });
    reload();
  }

  const activeResult = lastTarget === "wake" ? wake.result : (mode.result ?? wake.result);
  const okText =
    lastTarget === "wake"
      ? "Wake packet sent"
      : lastTarget
        ? `Switched to ${lastTarget === "work" ? "Work" : "Performance"}`
        : undefined;

  return (
    <div>
      {offline ? (
        <Button tone="primary" className="h-10 w-full" disabled={wake.busy} onClick={sendWake}>
          {wake.busy ? "Waking Dev…" : "Wake Dev"}
        </Button>
      ) : (
        <Segmented
          id="dev-pill"
          label="Dev mode"
          value={state === "performance" || state === "work" ? state : null}
          pending={pending}
          fullWidth
          disabled={mode.busy || !state}
          onChange={(v) => setPending(v === state ? null : v)}
          options={[
            { value: "work", label: "Work" },
            { value: "performance", label: "Performance" },
          ]}
        />
      )}
      <ModeConfirm text={pending ? DEV_CONFIRM[pending] : null} busy={mode.busy} onConfirm={confirm} onCancel={() => setPending(null)} />
      <StatusFeedback result={activeResult} okText={okText} />
    </div>
  );
}

type ContainerRowProps = { c: Container; reload: () => void; actions: boolean };

function ContainerRow({ c, reload, actions }: ContainerRowProps) {
  const [open, setOpen] = useState(false);
  const act = useRun();
  const running = c.state === "running";
  const core = (CORE_CONTAINERS as readonly string[]).includes(c.name);
  const run = (a: "start" | "stop" | "restart") => act.go(`/api/containers/${c.name}/${a}`).then(reload);
  return (
    <li className="border-t border-line py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Dot state={running ? "ok" : c.state === "restarting" ? "warn" : "off"} />
        <div className="min-w-40 flex-1">
          <p className="text-sm font-medium">{c.name}</p>
          <p className="truncate text-xs text-muted">{c.status}</p>
        </div>
        <p className="w-28 text-right text-sm tabular-nums text-muted">{running ? c.mem || "n/a" : "0 B"}</p>
        <div className="flex gap-2">
          {actions && (
            <>
              {running ? (
                <>
                  <Button disabled={act.busy} onClick={() => run("restart")}>Restart</Button>
                  <Button tone="danger" disabled={act.busy || core} title={core ? "Coolify core: stop from the host" : undefined} onClick={() => run("stop")}>
                    Stop
                  </Button>
                </>
              ) : (
                <Button tone="primary" disabled={act.busy} onClick={() => run("start")}>Start</Button>
              )}
            </>
          )}
          <Button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide logs" : "Logs"}</Button>
        </div>
      </div>
      {act.result && !act.result.ok && <ResultText result={act.result} />}
      <LogDrawer src={`/api/containers/${c.name}/logs`} open={open} />
    </li>
  );
}

const APOLLO_HOST = { minidev: TS, dev: DEV_TS } as const;
// Dev offline is its normal zero-idle state, not a fault.
const APOLLO_DOT = { streaming: "ok", running: "off", stopped: "off", offline: "off" } as const;
const APOLLO_LABEL = { streaming: "Streaming", running: "Not streaming", stopped: "Apollo stopped", offline: "Apollo off" } as const;

type StreamFooterProps = {
  host: keyof typeof APOLLO_HOST;
  apollo: ApolloState | null;
  privateOn: boolean;
  reload: () => void;
  online?: boolean;
  extra?: ReactNode;
  feedback?: ReactNode;
};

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

// One stream button: End stream (red) while Apollo has a session open, else Start stream (accent).
// Start opens native Moonlight through burrow:// (Mac only), so it and its tick hide on touch devices.
// End works everywhere: Apollo closes the session Moonlight left running and the monitors come back.
function StreamFooter({ host, apollo, privateOn, reload, online = true, extra, feedback }: StreamFooterProps) {
  const [endOnLeave, setEndOnLeave] = useEndOnLeave(host);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmPrivate, setConfirmPrivate] = useState(false);
  const end = useRun();
  const priv = useRun();
  const name = host === "dev" ? "Dev" : "MiniDev";

  const streaming = apollo === "streaming";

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

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-2 text-xs ${streaming ? "font-medium text-ok" : "text-muted"}`}>
          <span className={streaming ? "inline-flex animate-pulse" : "inline-flex"}>
            <Dot state={apollo ? APOLLO_DOT[apollo] : "off"} />
          </span>
          {apollo ? APOLLO_LABEL[apollo] : "Checking Apollo"}
        </span>
        {online && (
          <span className="inline-flex items-center gap-1">
            {/* Turning Private on asks first (it blocks the desk); turning it off is instant. */}
            <button
              type="button"
              role="switch"
              aria-checked={privateOn}
              disabled={priv.busy}
              onClick={() => (privateOn ? setPrivate(false) : setConfirmPrivate((v) => !v))}
              className="inline-flex h-7 items-center gap-2 rounded-full px-2.5 text-xs text-muted transition-[color,background-color,border-color,transform] active:scale-[0.96] duration-150 ease-expo hover:bg-raised/70 hover:text-fg disabled:opacity-40"
            >
              <span className={`relative inline-block h-4 w-7 shrink-0 rounded-full transition-colors duration-150 ${privateOn ? "bg-accent" : "bg-raised"}`}>
                <span className={`absolute left-0 top-0.5 size-3 rounded-full bg-fg transition-transform duration-150 ease-expo ${privateOn ? "translate-x-3.5" : "translate-x-0.5"}`} />
              </span>
              {priv.busy ? "Switching…" : "Private"}
            </button>
            <LinkButton tone="ghost" href={`https://${APOLLO_HOST[host]}:47990`} className="h-7 px-2.5 text-xs">
              Settings
            </LinkButton>
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {streaming ? (
          <Button tone="danger" className="h-8 px-3.5 text-xs" disabled={end.busy} onClick={() => setConfirmEnd((v) => !v)}>
            {end.busy ? "Ending…" : "End stream"}
          </Button>
        ) : (
          // Wrapper, not a class on LinkButton: its own inline-flex would beat "hidden". The poll sees the new session
          // within 15 s; the extra reload after Moonlight connects shows it sooner.
          <span className="hidden items-center gap-3 [@media(hover:hover)]:inline-flex" onClick={() => setTimeout(reload, 10_000)}>
            <LinkButton tone="primary" href={`burrow://stream/${host}${endOnLeave ? "?end-on-leave=1" : ""}`} newTab={false} className="h-8 px-3.5 text-xs">
              Start stream
            </LinkButton>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted transition-colors duration-150 hover:text-fg">
              <input type="checkbox" checked={endOnLeave} onChange={(e) => setEndOnLeave(e.target.checked)} className="size-3.5 accent-accent" />
              End on leave
            </label>
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-2">{extra}</span>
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
      {feedback}
    </div>
  );
}

type MiniDevStreamFooterProps = { apollo: Exclude<ApolloState, "offline"> | null; plugConfigured: boolean; privateOn: boolean; reload: () => void };

function MiniDevStreamFooter({ apollo, plugConfigured, privateOn, reload }: MiniDevStreamFooterProps) {
  const [confirm, setConfirm] = useState(false);
  const plug = useRun();

  async function cycle() {
    await plug.go("/api/minidev/plug", { action: "cycle" });
    setConfirm(false);
  }

  return (
    <StreamFooter
      host="minidev"
      apollo={apollo}
      privateOn={privateOn}
      reload={reload}
      extra={
        plugConfigured ? (
          <Button tone="ghost" className="h-8 px-3 text-xs text-warn hover:text-warn" disabled={plug.busy} onClick={() => setConfirm((v) => !v)}>
            {plug.busy ? "Cycling…" : "Power-Cycle"}
          </Button>
        ) : null
      }
      feedback={
        <>
          <ModeConfirm
            text={confirm ? "Cut MiniDev power for 10 s and reboot via smart plug?" : null}
            busy={plug.busy}
            confirmLabel="Cycle"
            busyLabel="Cycling…"
            onConfirm={cycle}
            onCancel={() => setConfirm(false)}
          />
          <StatusFeedback result={plug.result} okText="Smart plug cycle sent" />
        </>
      }
    />
  );
}

type DevStreamFooterProps = { apollo: ApolloState | null; online: boolean; privateOn: boolean; reload: () => void };

function DevStreamFooter({ apollo, online, privateOn, reload }: DevStreamFooterProps) {
  const [lastAction, setLastAction] = useState<"start" | "stop" | null>(null);
  const act = useRun();
  const running = apollo === "running" || apollo === "streaming";

  async function toggle() {
    const next = running ? "stop" : "start";
    setLastAction(next);
    await act.go("/api/dev/apollo", { action: next });
    reload();
  }

  return (
    <StreamFooter
      host="dev"
      apollo={apollo}
      privateOn={privateOn}
      reload={reload}
      online={online}
      extra={
        apollo && apollo !== "offline" ? (
          <Button tone="quiet" className="h-8 px-3.5 text-xs" disabled={act.busy} onClick={toggle}>
            {act.busy ? (running ? "Stopping…" : "Starting…") : running ? "Stop Apollo" : "Start Apollo"}
          </Button>
        ) : null
      }
      feedback={<StatusFeedback result={act.result} okText={lastAction === "stop" ? "Apollo stopped" : "Apollo started"} />}
    />
  );
}

export function OverviewView({ data, reload }: ViewProps) {
  const backup = useRun();
  const h = data?.host;
  const dh = data?.devHost;
  const miniMode = data?.minidevMode?.state ?? null;
  const dev = data?.dev?.state ?? null;
  const key = (data?.containers ?? []).filter((c) => KEY_CONTAINERS.includes(c.name));

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-6">
      <Card title="MiniDev" className="flex flex-col lg:col-span-3">
        <MiniDevControl state={miniMode} reload={reload} />
        {h ? (
          <div className="mt-5 grid grid-cols-3 gap-4 border-t border-line pt-4">
            <MetricCell label="RAM free" value={gb(h.ram.available)} sub={`of ${gb(h.ram.total)}`} percent={pct(h.ram.used, h.ram.total)} />
            <MetricCell label="SSD C:" value={gb(h.diskC.avail)} sub={`${h.diskC.pct}% used`} percent={h.diskC.pct} />
            <MetricCell
              label="3060 Ti"
              value={h.gpu ? `${h.gpu.temp}°C` : "n/a"}
              sub={h.gpu ? `${(h.gpu.vram_used_mib / 1024).toFixed(1)} / ${(h.gpu.vram_total_mib / 1024).toFixed(0)} GB` : undefined}
              percent={h.gpu ? pct(h.gpu.vram_used_mib, h.gpu.vram_total_mib) : 0}
            />
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted">{data ? "Host metrics unavailable." : "Loading metrics…"}</p>
        )}
        <div className="mt-auto">
          <MiniDevStreamFooter apollo={data?.minidevApollo ?? null} plugConfigured={data?.minidevPlugConfigured ?? false} privateOn={data?.privateMode.minidev ?? false} reload={reload} />
        </div>
      </Card>

      <Card title="Dev" className="flex flex-col lg:col-span-3">
        <DevControl state={dev} reload={reload} />
        {dev && dev !== "offline" && dh ? (
          <div className="mt-5 grid grid-cols-3 gap-4 border-t border-line pt-4">
            <MetricCell label="RAM free" value={gb(dh.ram.available)} sub={`of ${gb(dh.ram.total)}`} percent={pct(dh.ram.used, dh.ram.total)} />
            <MetricCell label="SSD C:" value={gb(dh.diskC.avail)} sub={`${dh.diskC.pct}% used`} percent={dh.diskC.pct} />
            <MetricCell
              label="4070 Ti"
              value={dh.gpu ? `${dh.gpu.temp}°C` : "n/a"}
              sub={dh.gpu ? `${(dh.gpu.vram_used_mib / 1024).toFixed(1)} / ${(dh.gpu.vram_total_mib / 1024).toFixed(0)} GB` : undefined}
              percent={dh.gpu ? pct(dh.gpu.vram_used_mib, dh.gpu.vram_total_mib) : 0}
            />
          </div>
        ) : null}
        <div className="mt-auto">
          <DevStreamFooter apollo={data?.devApollo ?? null} online={dev !== null && dev !== "offline"} privateOn={data?.privateMode.dev ?? false} reload={reload} />
        </div>
      </Card>

      <Card title="Web stream" className="lg:col-span-6">
        <WebStream apollo={{ minidev: data?.minidevApollo ?? null, dev: data?.devApollo ?? null }} reload={reload} />
      </Card>

      <Card title="Services" className="lg:col-span-4">
        <div className="flex flex-wrap gap-2">
          {SERVICES.map((s) => (
            <LinkButton key={s.label} href={s.href}>{s.label}</LinkButton>
          ))}
        </div>
      </Card>

      <Card title="Backup to Dev D:" className="lg:col-span-2">
        <p className="text-sm text-muted">
          <span className="font-medium text-fg">Restic snapshot.</span> Needs both PCs in Work Mode.
        </p>
        <Button tone="primary" className="mt-4" disabled={backup.busy || dev !== "work" || miniMode === "performance"} onClick={() => backup.go("/api/backup").then(reload)}>
          {backup.busy ? "Backing up…" : "Back up now"}
        </Button>
        <StatusFeedback result={backup.result} okText="Backup complete" />
        {!backup.result && data?.backupLog.length ? (
          <p className="mt-3 truncate text-xs text-muted">{data.backupLog[data.backupLog.length - 1]}</p>
        ) : null}
      </Card>

      <Card title="Key containers" className="lg:col-span-6">
        {miniMode === "performance" && key.length === 0 ? (
          <p className="text-sm text-muted">Containers are paused in Performance Mode.</p>
        ) : (
          <ul>
            {key.map((c) => (
              <ContainerRow key={c.name} c={c} reload={reload} actions={false} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function SwapStack() {
  const [stack, setStack] = useState<"batch2-sandboxes" | "batch3-hub">("batch2-sandboxes");
  const [direction, setDirection] = useState<"to-dev" | "to-minidev">("to-dev");
  const [dryRun, setDryRun] = useState(true);
  const swap = useRun();
  return (
    <Card title="Swap stack" aside={<span className="text-xs text-muted">Needs Dev in Work Mode</span>}>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented id="swap-stack" label="Stack" value={stack} onChange={setStack} options={[{ value: "batch2-sandboxes", label: "Sandboxes" }, { value: "batch3-hub", label: "Hub" }]} />
        <Segmented id="swap-dir" label="Direction" value={direction} onChange={setDirection} options={[{ value: "to-dev", label: "To Dev" }, { value: "to-minidev", label: "To MiniDev" }]} />
        <label className="inline-flex items-center gap-2 text-sm text-fg/85 transition-colors duration-150 hover:text-fg">
          <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          Dry run
        </label>
        <Button tone="primary" disabled={swap.busy} onClick={() => swap.go("/api/swap", { stack, direction, dryRun })}>
          {swap.busy ? "Running" : dryRun ? "Check" : "Swap"}
        </Button>
      </div>
      <ResultText result={swap.result} />
    </Card>
  );
}

export function ServicesView({ data, reload }: ViewProps) {
  const list = data?.containers ?? [];
  return (
    <div className="grid grid-cols-1 gap-4">
      <Card title="Containers" aside={<span className="text-xs tabular-nums text-muted">{list.filter((c) => c.state === "running").length} of {list.length} running</span>}>
        <ul>
          {list.map((c) => (
            <ContainerRow key={c.name} c={c} reload={reload} actions />
          ))}
        </ul>
      </Card>
      <SwapStack />
    </div>
  );
}

const input = "h-10 w-full rounded-input border border-line bg-track px-3.5 text-sm text-fg placeholder:text-muted/70 transition-colors duration-150 ease-expo focus:border-accent focus:outline-none";

const PACK_LABEL: Record<string, string> = { railpack: "Railpack", nixpacks: "Nixpacks", dockerfile: "Dockerfile", static: "Static" };
const EDIT_FIELDS = ["subdomain", "git_branch", "build_pack", "ports_exposes", "base_directory", "build_command", "start_command"] as const;
type Detail = { app: AppDetail; envs: EnvKey[] } | { error: string };

const loadDetail = (uuid: string): Promise<Detail> =>
  fetch(`/api/coolify/${uuid}`, { cache: "no-store" })
    .then((r) => (r.status === 401 ? (location.reload(), { error: "Signed out" }) : (r.json() as Promise<Detail>)))
    .catch(() => ({ error: "Could not load app settings" }));

type AppEditorProps = { uuid: string; reload: () => void };

// Env vars are write-only: the browser only ever sees key names.
function AppEditor({ uuid, reload }: AppEditorProps) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [envText, setEnvText] = useState("");
  const save = useRun();
  const env = useRun();

  useEffect(() => {
    let alive = true;
    loadDetail(uuid).then((d) => alive && setDetail(d));
    return () => {
      alive = false;
    };
  }, [uuid]);

  if (!detail) return <p className="mt-3 text-sm text-muted">Loading settings…</p>;
  if ("error" in detail) return <p className="mt-3 text-sm text-bad">{detail.error}</p>;
  const { app, envs } = detail;

  // Only changed fields go out, so an unrelated save never rewrites the domain.
  async function submit(e: MouseEvent<HTMLButtonElement>, redeploy: boolean) {
    const form = e.currentTarget.form;
    if (!form?.reportValidity()) return;
    const f = new FormData(form);
    const changed = Object.fromEntries(EDIT_FIELDS.map((k) => [k, String(f.get(k) ?? "")]).filter(([k, v]) => v !== app[k as keyof AppDetail]));
    const r = await save.go(`/api/coolify/${uuid}`, { ...changed, envText, redeploy }, "PATCH");
    if (!r.ok) return;
    setEnvText(""); // secrets should not linger on screen
    setDetail(await loadDetail(uuid));
    reload();
  }

  async function removeEnv(e: EnvKey) {
    const r = await env.go(`/api/coolify/${uuid}/envs/${e.uuid}`, {}, "DELETE");
    if (r.ok) setDetail({ app, envs: envs.filter((x) => x.key !== e.key) });
  }

  return (
    <form onSubmit={(e) => e.preventDefault()} className="mt-3 grid gap-3 rounded-card border border-line bg-bg p-4 sm:grid-cols-2">
      <label className="grid gap-1.5 text-sm sm:col-span-2">
        Subdomain
        <div className="flex items-center gap-2">
          <input name="subdomain" required defaultValue={app.subdomain} pattern="[a-z0-9]([a-z0-9\-]*[a-z0-9])?" className={input} />
          <span className="shrink-0 text-sm text-muted">.{ZONE}</span>
        </div>
      </label>
      <label className="grid gap-1.5 text-sm">
        Git branch
        <input name="git_branch" required defaultValue={app.git_branch} className={input} />
      </label>
      <label className="grid gap-1.5 text-sm">
        Build pack
        <select name="build_pack" defaultValue={app.build_pack} className={input}>
          {EDIT_BUILD_PACKS.map((p) => <option key={p} value={p}>{PACK_LABEL[p]}</option>)}
          {!EDIT_BUILD_PACKS.includes(app.build_pack) && <option value={app.build_pack}>{app.build_pack}</option>}
        </select>
      </label>
      <label className="grid gap-1.5 text-sm">
        Port
        <input name="ports_exposes" required defaultValue={app.ports_exposes} inputMode="numeric" pattern="\d{1,5}" className={`${input} tabular-nums`} />
      </label>
      <label className="grid gap-1.5 text-sm">
        Base directory
        <input name="base_directory" defaultValue={app.base_directory} placeholder="/" className={input} />
      </label>
      <label className="grid gap-1.5 text-sm">
        Build command
        <input name="build_command" defaultValue={app.build_command} placeholder="Auto-detected" className={`${input} font-mono text-xs`} />
      </label>
      <label className="grid gap-1.5 text-sm">
        Start command
        <input name="start_command" defaultValue={app.start_command} placeholder="Auto-detected" className={`${input} font-mono text-xs`} />
      </label>
      <div className="grid gap-1.5 text-sm sm:col-span-2">
        <span>Env vars <span className="text-muted">(values are write-only)</span></span>
        {envs.length ? (
          <ul className="flex flex-wrap gap-2">
            {envs.map((e) => (
              <li key={e.uuid} className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-raised pl-3 pr-1 font-mono text-xs">
                {e.key}
                <button type="button" disabled={env.busy} onClick={() => removeEnv(e)} aria-label={`Remove ${e.key}`} className="grid size-5 place-items-center rounded-full text-muted transition-[color,background-color,transform] duration-200 hover:bg-bad/15 hover:text-bad active:scale-90 disabled:opacity-40">
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted">No env vars.</p>
        )}
        <ResultText result={env.result} />
      </div>
      <label className="grid gap-1.5 text-sm sm:col-span-2">
        Add or replace env vars (.env)
        <textarea
          value={envText}
          onChange={(e) => setEnvText(e.target.value)}
          rows={3}
          spellCheck={false}
          autoComplete="off"
          placeholder={"STRIPE_SECRET_KEY=sk_...\nDATABASE_URL=postgres://..."}
          className={`${input} h-auto py-2 font-mono text-xs leading-relaxed`}
        />
        <span className="text-xs text-muted">A key that exists gets the new value. Never logged.</span>
      </label>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" disabled={save.busy} onClick={(e) => submit(e, false)}>Save</Button>
        <Button tone="primary" type="submit" disabled={save.busy} onClick={(e) => submit(e, true)}>{save.busy ? "Saving" : "Save & Redeploy"}</Button>
      </div>
      <div className="sm:col-span-2">
        <ResultText result={save.result} />
      </div>
    </form>
  );
}

type AppRowProps = { app: Overview["coolify"]["apps"][number]; reload: () => void };

function AppRow({ app, reload }: AppRowProps) {
  const [drawer, setDrawer] = useState<"logs" | "edit" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const act = useRun();
  const url = app.fqdn.split(",")[0]?.replace(/^http:/, "https:");
  const run = (a: "start" | "stop") => act.go(`/api/coolify/${app.uuid}/${a}`).then(reload);
  const toggle = (d: "logs" | "edit") => setDrawer(drawer === d ? null : d);
  const remove = () =>
    act.go(`/api/coolify/${app.uuid}`, {}, "DELETE").then((r) => {
      if (!r.ok) return;
      setConfirm(false);
      reload();
    });
  return (
    <li className="border-t border-line py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Dot state={app.status.startsWith("running") ? "ok" : app.status.startsWith("exited") ? "off" : "warn"} />
        <div className="min-w-40 flex-1">
          <p className="text-sm font-medium">{app.name}</p>
          <p className="truncate text-xs text-muted">{app.status} · {app.branch}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {url && <LinkButton href={url}>Open</LinkButton>}
          <Button disabled={act.busy} onClick={() => run("start")}>Redeploy</Button>
          <Button tone="danger" disabled={act.busy} onClick={() => run("stop")}>Stop</Button>
          <Button aria-expanded={drawer === "logs"} onClick={() => toggle("logs")}>{drawer === "logs" ? "Hide logs" : "Logs"}</Button>
          <Button aria-expanded={drawer === "edit"} onClick={() => toggle("edit")}>{drawer === "edit" ? "Close edit" : "Edit"}</Button>
          <Button tone="danger" aria-expanded={confirm} disabled={act.busy} onClick={() => setConfirm(!confirm)}>Delete</Button>
        </div>
      </div>
      <Reveal open={confirm}>
        <div role="alertdialog" aria-label={`Delete ${app.name}`} className="mt-3 flex flex-wrap items-center gap-3 rounded-card border border-bad/40 bg-bad/5 px-3 py-2">
          <p className="min-w-48 flex-1 text-sm">
            Delete <span className="font-medium">{app.name}</span>? Stops container and removes Coolify config.
          </p>
          <Button tone="danger" className="border-bad/50" disabled={act.busy} onClick={remove}>{act.busy ? "Deleting" : "Confirm delete"}</Button>
          <Button disabled={act.busy} onClick={() => setConfirm(false)}>Cancel</Button>
        </div>
      </Reveal>
      <ResultText result={act.result} />
      <LogDrawer src={`/api/coolify/${app.uuid}/logs`} open={drawer === "logs"} />
      <Reveal open={drawer === "edit"}>
        <AppEditor uuid={app.uuid} reload={reload} />
      </Reveal>
    </li>
  );
}

type RepoPickerProps = { data: GithubRepos; selected: string; onPick: (r: GithubRepo) => void };

function RepoPicker({ data, selected, onPick }: RepoPickerProps) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle ? data.repos.filter((r) => r.fullName.toLowerCase().includes(needle) || r.description.toLowerCase().includes(needle)) : data.repos;
  return (
    <div className="grid gap-2">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} placeholder={`Search ${data.repos.length} repos`} aria-label="Search repositories" className={input} />
      <ul role="listbox" aria-label="Repositories" className="max-h-[220px] overflow-y-auto rounded-input border border-line bg-track">
        {shown.map((r) => {
          const on = r.fullName === selected;
          return (
            <li key={r.fullName} role="option" aria-selected={on}>
              <button
                type="button"
                onClick={() => onPick(r)}
                className={`flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-sm transition-colors duration-200 first:border-t-0 ${on ? "bg-raised text-fg" : "text-muted hover:bg-raised/60 hover:text-fg active:bg-raised"}`}
              >
                <span className="min-w-0 flex-1 truncate font-medium">{r.fullName}</span>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] ${r.isPrivate ? "border-accent/40 text-accent" : "border-line text-muted"}`}>{r.isPrivate ? "Private" : "Public"}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted">{r.defaultBranch}</span>
              </button>
            </li>
          );
        })}
        {!shown.length && <li className="px-3 py-2 text-sm text-muted">No repos match “{q}”.</li>}
      </ul>
    </div>
  );
}

// "Owner/My_Repo.js" -> "my-repo-js": a valid DNS label for the subdomain.
const slug = (repo: string) => (repo.replace(/\.git$/, "").split("/").pop() ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 63).replace(/^-+|-+$/g, "");

export function DeployView({ data, reload }: ViewProps) {
  const deploy = useRun();
  const c = data?.coolify;
  const [gh, setGh] = useState<GithubRepos | null>(null);
  const [mode, setMode] = useState<"github-app" | "public">("github-app");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [sub, setSub] = useState("");
  const [subEdited, setSubEdited] = useState(false);
  const [envText, setEnvText] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/github/repos", { cache: "no-store" })
      .then((r) => (r.status === 401 ? location.reload() : r.json()))
      .then((d: GithubRepos | undefined) => alive && d && setGh(d))
      .catch(() => alive && setGh({ connected: false, appName: null, appUuid: null, repos: [], error: "Could not load repos" }));
    return () => {
      alive = false;
    };
  }, []);

  // No GitHub App: the public URL form is the only way in.
  const source = gh && !gh.connected ? "public" : mode;
  const pickRepo = (name: string, defaultBranch?: string) => {
    setRepo(name);
    if (defaultBranch) setBranch(defaultBranch);
    if (!subEdited) setSub(slug(name));
  };
  const switchMode = (m: "github-app" | "public") => {
    setMode(m);
    setRepo("");
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const r = await deploy.go("/api/deploy", { ...Object.fromEntries(f.entries()), source, gitRepository: repo });
    if (!r.ok) return;
    setEnvText(""); // secrets should not linger on screen
    reload();
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <Card title="Deploy a GitHub repo" aside={<span className="text-xs text-muted">Coolify {c?.version ?? ""}</span>} className="lg:col-span-3">
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5 text-sm sm:col-span-2">
            <div className="flex items-center justify-between gap-3">
              <span>Repository</span>
              {gh?.connected && (
                <button type="button" onClick={() => switchMode(source === "public" ? "github-app" : "public")} className="text-xs text-muted underline-offset-2 transition-[color,opacity] duration-200 hover:text-fg hover:underline active:opacity-70">
                  {source === "public" ? `Pick from ${gh.appName ?? "GitHub App"}` : "Custom public GitHub URL"}
                </button>
              )}
            </div>
            {!gh ? (
              <p className="text-muted">Loading repos…</p>
            ) : source === "github-app" ? (
              <RepoPicker data={gh} selected={repo} onPick={(r) => pickRepo(r.fullName, r.defaultBranch)} />
            ) : (
              <>
                <input
                  required
                  value={repo}
                  onChange={(e) => pickRepo(e.target.value.trim())}
                  placeholder="https://github.com/owner/repo"
                  pattern="https://github\.com/[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+(\.git)?"
                  aria-label="Public GitHub URL"
                  className={input}
                />
                {!gh.connected && <p className="text-xs text-muted">{gh.error ?? "No GitHub App in Coolify"}: public repos only. Add one under Coolify → Sources.</p>}
              </>
            )}
            {gh?.connected && gh.error && <p className="text-xs text-bad">{gh.error}</p>}
          </div>
          <label className="grid gap-1.5 text-sm">
            Branch
            <input name="gitBranch" required value={branch} onChange={(e) => setBranch(e.target.value)} className={input} />
          </label>
          <label className="grid gap-1.5 text-sm">
            Subdomain
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-sm text-muted">https://</span>
              <input
                name="subdomain"
                required
                value={sub}
                onChange={(e) => {
                  setSub(e.target.value.toLowerCase());
                  setSubEdited(true);
                }}
                pattern="[a-z0-9]([a-z0-9\-]*[a-z0-9])?"
                placeholder="my-app"
                className={input}
              />
              <span className="shrink-0 text-sm text-muted">.{ZONE}</span>
            </div>
          </label>
          <label className="grid gap-1.5 text-sm">
            Build pack
            <select name="buildPack" defaultValue="railpack" className={input}>
              <option value="railpack">Railpack</option>
              <option value="nixpacks">Nixpacks</option>
              <option value="static">Static</option>
              <option value="dockerfile">Dockerfile</option>
              <option value="dockercompose">Docker Compose</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm">
            Port
            <input name="portsExposes" defaultValue="3000" inputMode="numeric" pattern="\d{2,5}" className={`${input} tabular-nums`} />
          </label>
          <label className="grid gap-1.5 text-sm sm:col-span-2">
            Environment variables (.env)
            <textarea
              name="envText"
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              rows={4}
              spellCheck={false}
              autoComplete="off"
              placeholder={"STRIPE_SECRET_KEY=sk_...\nDATABASE_URL=postgres://..."}
              className={`${input} h-auto py-2 font-mono text-xs leading-relaxed`}
            />
            <span className="text-xs text-muted">Optional. Applied at build and runtime; never logged.</span>
          </label>
          <label className="grid gap-1.5 text-sm">
            Project
            <select name="projectUuid" className={input}>
              {c?.projects.map((p) => <option key={p.uuid} value={p.uuid}>{p.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm">
            Server
            <select name="serverUuid" className={input}>
              {c?.servers.map((s) => <option key={s.uuid} value={s.uuid}>{s.name}</option>)}
            </select>
          </label>
          <div className="sm:col-span-2">
            <Button tone="primary" type="submit" disabled={deploy.busy || !c?.projects.length || !repo}>
              {deploy.busy ? "Deploying" : sub ? `Deploy to https://${sub}.${ZONE}` : "Deploy"}
            </Button>
            <ResultText result={deploy.result} />
          </div>
        </form>
      </Card>

      <Card title="Tunnel routes" className="lg:col-span-2">
        <ul className="grid gap-3 text-sm">
          {[
            [`n8n.${ZONE}`, "n8n on :5678"],
            [`mcp.${ZONE}`, "Burrow MCP on :3041"],
            [`demo.${ZONE}`, "demo tunnel on :18080"],
            [`*.${ZONE}`, "Coolify Traefik on :80"],
          ].map(([host, to]) => (
            <li key={host} className="flex items-center justify-between gap-3">
              {host.startsWith("*") ? <span className="font-medium">{host}</span> : <a href={`https://${host}`} target="_blank" rel="noreferrer" className="font-medium transition-[color,opacity] duration-200 hover:text-accent active:opacity-70">{host}</a>}
              <span className="text-muted">{to}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Coolify apps" className="lg:col-span-5">
        {c?.error && <p className="mb-3 text-sm text-bad">{c.error}</p>}
        {c?.apps.length ? (
          <ul>
            {c.apps.map((a) => <AppRow key={a.uuid} app={a} reload={reload} />)}
          </ul>
        ) : (
          <p className="text-sm text-muted">No apps yet. Deploy one above.</p>
        )}
      </Card>
    </div>
  );
}
