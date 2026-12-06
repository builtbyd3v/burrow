"use client";

import { AnimatePresence, motion, useReducedMotion, type HTMLMotionProps } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ApiResult } from "@/lib/types";

export const EXPO = [0.16, 1, 0.3, 1] as const;
export const SPRING = { type: "spring", stiffness: 520, damping: 42, mass: 0.9 } as const;

export function BlurTitle({ text, className = "" }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <h1 className={className} aria-label={text}>
      {text.split(" ").map((w, i) => (
        <motion.span
          key={i}
          aria-hidden
          className="inline-block whitespace-pre"
          initial={reduce ? false : { opacity: 0, filter: "blur(10px)", y: 6 }}
          animate={{ opacity: 1, filter: "blur(0px)", y: 0 }}
          transition={{ duration: 0.9, ease: EXPO, delay: 0.08 * i }}
        >
          {w}{" "}
        </motion.span>
      ))}
    </h1>
  );
}

type ButtonProps = HTMLMotionProps<"button"> & { tone?: "primary" | "quiet" | "danger" };

export function Button({ tone = "quiet", className = "", ...props }: ButtonProps) {
  const tones = {
    primary: "border-[var(--btn-border)] bg-[var(--btn-bg)] text-[var(--btn-fg)] hover:brightness-110",
    quiet: "border-line bg-raised text-fg hover:border-muted/40",
    danger: "border-line bg-raised text-bad hover:border-bad/40",
  };
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      className={`inline-flex h-9 items-center justify-center gap-2 rounded-ctl border px-3.5 text-sm font-medium transition-[border-color,filter,opacity] duration-200 ease-expo disabled:pointer-events-none disabled:opacity-40 ${tones[tone]} ${className}`}
      {...props}
    />
  );
}

export function LinkButton({ href, children, newTab = true, tone = "quiet" }: { href: string; children: ReactNode; newTab?: boolean; tone?: "primary" | "quiet" }) {
  const tones = {
    primary: "border-[var(--btn-border)] bg-[var(--btn-bg)] text-[var(--btn-fg)] hover:brightness-110",
    quiet: "border-line bg-raised text-fg hover:border-muted/40",
  };
  return (
    <motion.a
      whileTap={{ scale: 0.97 }}
      href={href}
      target={newTab ? "_blank" : undefined}
      rel="noreferrer"
      className={`inline-flex h-9 items-center rounded-ctl border px-3.5 text-sm font-medium transition-[border-color,filter] duration-200 ease-expo ${tones[tone]}`}
    >
      {children}
    </motion.a>
  );
}

export function Card({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-card border border-line bg-surface p-5 ${className}`}>
      {title && (
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

export function Dot({ state }: { state: "ok" | "warn" | "bad" | "off" }) {
  const c = { ok: "bg-ok", warn: "bg-warn", bad: "bg-bad", off: "bg-muted/40" }[state];
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${c}`} />;
}

export function Segmented<T extends string>({
  id,
  options,
  value,
  onChange,
  disabled,
  label,
}: {
  id: string;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  value: T | null;
  onChange: (v: T) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-ctl border border-line bg-raised p-1">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={active}
            disabled={disabled || o.disabled}
            onClick={() => onChange(o.value)}
            className={`relative h-8 rounded-[calc(var(--r-ctl)-3px)] px-3.5 text-sm font-medium transition-colors duration-200 disabled:cursor-not-allowed ${active ? "text-[var(--btn-fg)]" : "text-muted hover:text-fg disabled:hover:text-muted"}`}
          >
            {active && (
              <motion.span
                layoutId={id}
                transition={SPRING}
                className="absolute inset-0 rounded-[inherit] border border-[var(--btn-border)] bg-[var(--btn-bg)]"
              />
            )}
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
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.45, ease: EXPO }}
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
    <pre ref={ref} className="log mt-3 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-card border border-line bg-bg p-3 text-[12px] leading-relaxed text-muted">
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
