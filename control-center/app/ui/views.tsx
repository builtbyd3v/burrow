"use client";

import { motion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { EDIT_BUILD_PACKS, ZONE, type EnvKey } from "@/lib/repo";
import { CORE_CONTAINERS, type AppDetail, type Container, type DevState, type GithubRepo, type GithubRepos, type MiniDevState, type Overview } from "@/lib/types";
import { Button, Card, Dot, EXPO, LinkButton, LogDrawer, ModeConfirm, Reveal, ResultText, Segmented, StatusFeedback, useRun } from "./bits";
import { Streams } from "./web-stream";

const TS = process.env.NEXT_PUBLIC_MINIDEV_HOST || "minidev.tailnet.ts.net";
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

type SignInCheckboxProps = { label: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void };

// One-shot: applies to the next wake or reboot only.
function SignInCheckbox({ label, checked, disabled, onChange }: SignInCheckboxProps) {
  return (
    <label className="mt-2.5 inline-flex items-center gap-2 text-xs text-muted transition-colors duration-150 hover:text-fg">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-accent" />
      {label}
    </label>
  );
}

// `sent` is the value that went with the last request, for the success message.
function useBootSignIn() {
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState(false);
  const reset = () => setChecked(false);
  const consume = () => {
    setSent(checked);
    reset();
    return checked;
  };
  return { checked, setChecked, sent, consume, reset };
}

type DevControlProps = { state: DevState | null; reload: () => void };

// Offline shows a clean Wake Dev action instead of disabled mode tabs.
export function DevControl({ state, reload }: DevControlProps) {
  const [pending, setPending] = useState<Exclude<DevState, "offline"> | null>(null);
  const [lastTarget, setLastTarget] = useState<Exclude<DevState, "offline"> | "wake" | null>(null);
  const mode = useRun();
  const wake = useRun();
  const boot = useBootSignIn();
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
    await wake.go("/api/dev/mode", { action: "wake", signIn: boot.consume() });
    reload();
  }

  const activeResult = lastTarget === "wake" ? wake.result : (mode.result ?? wake.result);
  const okText =
    lastTarget === "wake"
      ? boot.sent
        ? "Wake packet sent (will sign in after boot)"
        : "Wake packet sent"
      : lastTarget
        ? `Switched to ${lastTarget === "work" ? "Work" : "Performance"}`
        : undefined;

  return (
    <div>
      {offline ? (
        <>
          <Button tone="primary" className="h-10 w-full" disabled={wake.busy} onClick={sendWake}>
            {wake.busy ? "Waking Dev…" : "Wake Dev"}
          </Button>
          <SignInCheckbox label="Sign in after boot" checked={boot.checked} disabled={wake.busy} onChange={boot.setChecked} />
        </>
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

type PowerFooterProps = { host: "minidev" | "dev"; plugConfigured?: boolean; reload: () => void };

function shutdownConfirmText(host: PowerFooterProps["host"], plugConfigured: boolean): string {
  if (host === "dev") return "Shut down Dev in 5 s? Open apps close without saving. Wake it again with Wake Dev.";
  return plugConfigured
    ? "Shut down MiniDev in 5 s? Open apps close without saving. Control Center goes offline until you cycle the smart plug or wake it."
    : "Shut down MiniDev in 5 s? Open apps close without saving. Control Center goes offline until you turn it back on.";
}

// Clean shutdown, plus a smart-plug hard reboot for when MiniDev is frozen.
function PowerFooter({ host, plugConfigured = false, reload }: PowerFooterProps) {
  const [confirm, setConfirm] = useState<"cycle" | "shutdown" | null>(null);
  const [sent, setSent] = useState(false);
  const [cycleSignedIn, setCycleSignedIn] = useState(false);
  const [shutdownSignedIn, setShutdownSignedIn] = useState(false);
  const plug = useRun();
  const shutdown = useRun();
  const boot = useBootSignIn();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const busy = plug.busy || shutdown.busy;

  async function cycle() {
    const wantSignIn = boot.checked;
    const result = await plug.go("/api/minidev/plug", { action: "cycle", signIn: wantSignIn });
    if (result.ok) {
      boot.reset();
      setCycleSignedIn(wantSignIn);
    }
    setConfirm((v) => (v === "cycle" ? null : v));
  }

  async function shutDown() {
    const wantSignIn = host === "minidev" && boot.checked;
    const body = host === "minidev" ? { host, signIn: wantSignIn } : { host };
    const result = await shutdown.go("/api/shutdown", body);
    setConfirm((v) => (v === "shutdown" ? null : v));
    if (!result.ok) return;
    boot.reset();
    setShutdownSignedIn(wantSignIn);
    setSent(true);
    clearTimeout(timer.current);
    // Re-enable the buttons in case this tab outlives the reboot or the shutdown is aborted.
    if (host === "dev") {
      timer.current = setTimeout(() => {
        setSent(false);
        reload();
      }, 15_000);
    } else {
      timer.current = setTimeout(() => setSent(false), 20_000);
    }
  }

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted">Power</span>
        <div className="flex items-center gap-2">
          {host === "minidev" && plugConfigured && (
            <Button tone="ghost" className="h-8 px-3 text-xs text-warn hover:text-warn" disabled={busy || sent} onClick={() => setConfirm((v) => (v === "cycle" ? null : "cycle"))}>
              {plug.busy ? "Cycling…" : "Power-Cycle"}
            </Button>
          )}
          <Button tone="danger" className="h-8 px-3 text-xs" disabled={busy || sent} onClick={() => setConfirm((v) => (v === "shutdown" ? null : "shutdown"))}>
            {shutdown.busy || sent ? "Shutting down…" : "Shut down"}
          </Button>
        </div>
      </div>
      {host === "minidev" && <SignInCheckbox label="Sign in after boot" checked={boot.checked} disabled={busy || sent} onChange={boot.setChecked} />}
      <ModeConfirm
        text={confirm === "cycle" ? "Cut MiniDev power for 5 s and reboot via smart plug?" : null}
        busy={plug.busy}
        confirmLabel="Cycle"
        busyLabel="Cycling…"
        onConfirm={cycle}
        onCancel={() => setConfirm(null)}
      />
      <ModeConfirm
        danger
        text={confirm === "shutdown" ? shutdownConfirmText(host, plugConfigured) : null}
        busy={shutdown.busy}
        confirmLabel="Shut down"
        busyLabel="Shutting down…"
        onConfirm={shutDown}
        onCancel={() => setConfirm(null)}
      />
      <StatusFeedback
        result={shutdown.result}
        okText={host === "dev" ? "Shutting down Dev in 5 s" : shutdownSignedIn ? "Shutting down MiniDev in 5 s (will sign in on next boot)" : "Shutting down MiniDev in 5 s"}
      />
      <StatusFeedback result={plug.result} okText={cycleSignedIn ? "Smart plug cycle sent (will sign in after reboot)" : "Smart plug cycle sent"} />
    </div>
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
          <PowerFooter host="minidev" plugConfigured={data?.minidevPlugConfigured ?? false} reload={reload} />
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
        {dev && dev !== "offline" ? (
          <div className="mt-auto">
            <PowerFooter host="dev" reload={reload} />
          </div>
        ) : null}
      </Card>

      <Card title="Streams" className="lg:col-span-6">
        <Streams
          apollo={{ minidev: data?.minidevApollo ?? null, dev: data?.devApollo ?? null }}
          privateMode={data?.privateMode ?? { minidev: false, dev: false }}
          devOnline={dev !== "offline"}
          reload={reload}
        />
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
