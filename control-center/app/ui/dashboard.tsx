"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import type { Overview } from "@/lib/types";
import { BlurTitle, Dot, EXPO, SPRING } from "./bits";
import { DeployView, OverviewView, ServicesView } from "./views";

const TABS = ["Overview", "Services", "Deploy"] as const;
type Tab = (typeof TABS)[number];

export function useOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A promise chain, not async/await: every setState runs in a callback, so the
  // effect below only subscribes (react-hooks/set-state-in-effect).
  const load = useCallback(
    () =>
      fetch("/api/overview", { cache: "no-store" })
        .then(async (res) => {
          if (res.status === 401) return location.reload();
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          setData((await res.json()) as Overview);
          setError(null);
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "Load failed")),
    [],
  );
  // Poll while visible, and refresh at once when the tab or app comes back (iOS resumes a frozen page with stale data).
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 15_000);
    const onShow = () => document.visibilityState === "visible" && load();
    // pageshow only for back/forward-cache restores: a normal show already fires visibilitychange.
    const onRestore = (e: PageTransitionEvent) => e.persisted && load();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", onRestore);
    window.addEventListener("online", onShow);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", onRestore);
      window.removeEventListener("online", onShow);
    };
  }, [load]);
  return { data, error, reload: load };
}

export function Dashboard() {
  const [tab, setTab] = useState<Tab>("Overview");
  const { data, error, reload } = useOverview();

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    location.reload();
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto max-w-5xl px-4 pb-[max(3.5rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] sm:px-6">
        <header className="flex items-center justify-between gap-4">
          <div>
            <BlurTitle text="Burrow" className="text-3xl font-semibold tracking-[-0.03em] text-fg" />
            <p className="mt-1 flex items-center gap-2 text-xs text-muted tabular-nums">
              <Dot state={error ? "bad" : data ? "ok" : "off"} />
              {error ? (
                <span className="text-bad">Offline: {error}</span>
              ) : data ? (
                `Updated ${new Date(data.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
              ) : (
                "Connecting…"
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="h-9 rounded-full border border-line bg-surface px-4 text-xs font-medium text-muted transition-[color,background-color,border-color,transform] active:scale-[0.96] duration-150 ease-expo hover:border-fg/20 hover:text-fg"
          >
            Sign out
          </button>
        </header>

        <nav className="mt-6" aria-label="Views">
          <div className="inline-flex rounded-full border border-line bg-surface p-1">
            {TABS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                aria-current={tab === t ? "page" : undefined}
                className={`relative h-9 rounded-full px-4 text-sm font-medium transition-[color,background-color,border-color,transform] active:scale-[0.96] duration-150 ease-expo ${tab === t ? "cursor-default font-semibold text-bg" : "text-muted hover:text-fg"}`}
              >
                {tab === t && <motion.span layoutId="tab-pill" transition={SPRING} className="absolute inset-0 rounded-full bg-fg" />}
                <span className="relative">{t}</span>
              </button>
            ))}
          </div>
        </nav>

        <AnimatePresence mode="wait" initial={false}>
          <motion.main
            key={tab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.24, ease: EXPO }}
            className="mt-6"
          >
            {tab === "Overview" && <OverviewView data={data} reload={reload} />}
            {tab === "Services" && <ServicesView data={data} reload={reload} />}
            {tab === "Deploy" && <DeployView data={data} reload={reload} />}
          </motion.main>
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
