"use client";

import { AnimatePresence, motion, useReducedMotion, type HTMLMotionProps } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ApiResult } from "@/lib/types";

export const EXPO = [0.22, 1, 0.36, 1] as const;
export const SPRING = { type: "spring", stiffness: 520, damping: 40, mass: 0.85 } as const;

export function BlurTitle({ text, className = "" }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <h1 className={className} aria-label={text}>
      {text.split(" ").map((w, i) => (
        <motion.span
          key={i}
          aria-hidden
          className="inline-block whitespace-pre"
          initial={reduce ? false : { opacity: 0, filter: "blur(8px)", y: 5 }}
          animate={{ opacity: 1, filter: "blur(0px)", y: 0 }}
          transition={{ duration: 0.55, ease: EXPO, delay: 0.05 * i }}
        >
          {w}{" "}
        </motion.span>
      ))}
    </h1>
  );
}

type ButtonTone = "primary" | "quiet" | "ghost" | "danger";
type ButtonProps = HTMLMotionProps<"button"> & { tone?: ButtonTone };

const BUTTON_TONES: Record<ButtonTone, string> = {
  primary: "border-transparent bg-accent text-on-accent font-semibold hover:brightness-110",
  quiet: "border-line bg-raised/90 text-fg hover:border-fg/20 hover:bg-raised",
  ghost: "border-transparent bg-transparent text-muted hover:bg-raised/70 hover:text-fg",
  danger: "border-bad/30 bg-bad/10 text-bad hover:border-bad/55 hover:bg-bad/15",
};

export function Button({ tone = "quiet", className = "", ...props }: ButtonProps) {
  return (
    <motion.button
      whileTap={{ scale: 0.96 }}
      className={`inline-flex h-9 items-center justify-center gap-2 rounded-ctl border px-4 text-sm font-medium transition-[background-color,border-color,color,filter,opacity] duration-150 ease-expo disabled:pointer-events-none disabled:opacity-40 ${BUTTON_TONES[tone]} ${className}`}
      {...props}
    />
  );
}

export function LinkButton({
  href,
  children,
  newTab = true,
  tone = "quiet",
  className = "",
}: {
  href: string;
  children: ReactNode;
  newTab?: boolean;
  tone?: "primary" | "quiet" | "ghost";
  className?: string;
}) {
  return (
    <motion.a
      whileTap={{ scale: 0.96 }}
      href={href}
      target={newTab ? "_blank" : undefined}
      rel="noreferrer"
      className={`inline-flex h-9 items-center justify-center rounded-ctl border px-4 text-sm font-medium transition-[background-color,border-color,color,filter] duration-150 ease-expo ${BUTTON_TONES[tone]} ${className}`}
    >
      {children}
    </motion.a>
  );
}

export function Card({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-card border border-line bg-surface p-5 ${className}`}>
      {title && (
        <header className="mb-3.5 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold tracking-[-0.02em] text-fg">{title}</h2>
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

export function Dot({ state }: { state: "ok" | "warn" | "bad" | "off" }) {
  const c = { ok: "bg-ok", warn: "bg-warn", bad: "bg-bad", off: "bg-muted/45" }[state];
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${c}`} />;
}

export function StatusBadge({ state, label }: { state: "ok" | "warn" | "bad" | "off"; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line bg-raised px-3 py-1 text-xs font-medium text-fg">
      <Dot state={state} />
      {label}
    </span>
  );
}

export function Segmented<T extends string>({
  id,
  options,
  value,
  pending = null,
  onChange,
  disabled,
  fullWidth = false,
  label,
}: {
  id: string;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  value: T | null;
  pending?: T | null;
  onChange: (v: T) => void;
  disabled?: boolean;
  fullWidth?: boolean;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`${fullWidth ? "grid w-full grid-flow-col auto-cols-fr" : "inline-flex"} gap-1 rounded-ctl border border-line bg-track p-1`}
    >
      {options.map((o) => {
        const active = o.value === value;
        const isPending = !active && o.value === pending;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled || o.disabled}
            onClick={() => onChange(o.value)}
            className={`relative h-9 rounded-full px-4 text-sm font-medium transition-[color,background-color,border-color,transform] active:scale-[0.96] duration-150 ease-expo disabled:cursor-not-allowed disabled:active:scale-100 sm:h-8 ${
              active
                ? "cursor-default font-semibold text-bg"
                : isPending
                  ? "bg-accent/15 text-fg ring-1 ring-inset ring-accent/55"
                  : "text-muted hover:text-fg disabled:hover:text-muted"
            }`}
          >
            {active && <motion.span layoutId={id} transition={SPRING} className="absolute inset-0 rounded-full bg-fg" />}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0, y: 4 }}
          animate={{ height: "auto", opacity: 1, y: 0 }}
          exit={{ height: 0, opacity: 0, y: 2 }}
          transition={{ duration: 0.28, ease: EXPO }}
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function LogText({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <pre ref={ref} className="log mt-2.5 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-[12px] border border-line bg-track p-3 text-[12px] leading-relaxed text-muted">
      {text || "(no output)"}
    </pre>
  );
}

// Polls a plain-text log endpoint every 4 s while open.
export function LogDrawer({ src, open }: { src: string; open: boolean }) {
  const [text, setText] = useState("Loading…");
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = () =>
      fetch(src, { cache: "no-store" })
        .then((r) => r.text())
        .then((t) => alive && setText(t))
        .catch(() => alive && setText("Could not load logs."));
    load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [src, open]);
  return (
    <Reveal open={open}>
      <LogText text={text} />
    </Reveal>
  );
}

export function useRun() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApiResult | null>(null);
  async function go(url: string, body: unknown = {}, method = "POST"): Promise<ApiResult> {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json()) as ApiResult;
      if (res.status === 401) location.reload();
      setResult(data);
      return data;
    } catch {
      const data = { ok: false, error: "Request failed" };
      setResult(data);
      return data;
    } finally {
      setBusy(false);
    }
  }
  return { busy, result, go, clear: () => setResult(null) };
}

function CheckIcon() {
  return (
    <motion.svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      initial={{ opacity: 0, scale: 0.4 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.28, ease: EXPO }}
      className="shrink-0 text-ok"
    >
      <path d="M3.5 8.5L6.5 11.5L12.5 5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </motion.svg>
  );
}

// Successes fade out after 5 s (unless Details is open); failures stay until the next action.
export function StatusFeedback({ result, okText }: { result: ApiResult | null; okText?: string }) {
  const [showLog, setShowLog] = useState(false);
  const [dismissed, setDismissed] = useState<ApiResult | null>(null);
  useEffect(() => {
    if (!result?.ok || showLog) return;
    const t = setTimeout(() => setDismissed(result), 5_000);
    return () => clearTimeout(t);
  }, [result, showLog]);
  if (!result || dismissed === result) return null;
  const label = result.ok ? (okText ?? result.message ?? "Done") : (result.error ?? `Failed (exit ${result.exitCode ?? "?"})`);
  const hasOutput = Boolean(result.output?.trim());
  return (
    <div className="mt-3">
      <motion.div
        initial={{ opacity: 0, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: EXPO }}
        className="flex items-center justify-between gap-3 rounded-full border border-line bg-track px-3.5 py-1.5 text-xs"
      >
        <span className={`inline-flex items-center gap-2 font-medium ${result.ok ? "text-ok" : "text-bad"}`}>
          {result.ok ? <CheckIcon /> : <Dot state="bad" />}
          {label}
        </span>
        {hasOutput && (
          <button
            type="button"
            onClick={() => setShowLog((v) => !v)}
            className="text-muted transition-[color,opacity] duration-150 hover:text-fg active:opacity-70"
          >
            {showLog ? "Hide details" : "Details"}
          </button>
        )}
      </motion.div>
      {hasOutput && (
        <Reveal open={showLog}>
          <LogText text={result.output ?? ""} />
        </Reveal>
      )}
    </div>
  );
}

export function ResultText({ result }: { result: ApiResult | null }) {
  if (!result) return null;
  const head = result.error ?? (result.ok ? result.message ?? "Done" : `Exit ${result.exitCode ?? "?"}`);
  return (
    <div className="mt-3">
      <p className={`text-sm ${result.ok ? "text-ok" : "text-bad"}`}>{head}</p>
      {result.output !== undefined && <LogText text={result.output} />}
    </div>
  );
}

type ModeConfirmProps = { text: string | null; busy: boolean; confirmLabel?: string; busyLabel?: string; danger?: boolean; onConfirm: () => void; onCancel: () => void };

export function ModeConfirm({ text, busy, confirmLabel = "Switch", busyLabel = "Switching…", danger = false, onConfirm, onCancel }: ModeConfirmProps) {
  return (
    <Reveal open={text !== null}>
      <div className={`mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border ${danger ? "border-bad/40" : "border-accent/35"} bg-raised px-3.5 py-2.5`}>
        <p className="min-w-44 flex-1 text-xs font-medium text-fg">{text}</p>
        <div className="flex items-center gap-2">
          <Button tone={danger ? "danger" : "primary"} className="h-8 px-3.5 text-xs" disabled={busy} onClick={onConfirm}>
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
