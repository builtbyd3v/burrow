"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { THEMES, type Overview, type Theme } from "@/lib/types";
import { BlurTitle, EXPO, SPRING } from "./bits";
import { DeployView, OverviewView, ServicesView } from "./views";

const TABS = ["Overview", "Services", "Deploy"] as const;
type Tab = (typeof TABS)[number];

// Tile color + accent dot per theme, as literal classes so Tailwind emits them.
const SWATCH: Record<Theme, string> = {
  samehere: "bg-[#141518] *:bg-[#4f9fe8]",
  noir: "bg-[#111115] *:bg-[#ff6319]",
  spacex: "bg-[#000000] *:bg-[#f0f0fa]",
  slate: "bg-[#151821] *:bg-[#e2e8f0]",
  porcelain: "bg-[#ffffff] *:bg-[#1d63ed]",
  alabaster: "bg-[#faf8f4] *:bg-[#d95d39]",
};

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
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 15_000);
    return () => clearInterval(t);
  }, [load]);
  return { data, error, reload: load };
}

// The theme lives on <html data-theme> (set before paint by layout.tsx), so the
// picker reads it as an external store instead of mirroring it in state.
function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}
const readTheme = () => document.documentElement.dataset.theme ?? "samehere";
const serverTheme = () => "samehere";

function applyTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem("hc-theme", t);
  } catch {}
}

function ThemePicker() {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, serverTheme);
  return (
    <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Theme">
      {THEMES.map((t) => (
        <motion.button
          key={t}
          role="radio"
          aria-checked={theme === t}
          aria-label={`${t} theme`}
          title={t}
          whileTap={{ scale: 0.9 }}
          onClick={() => applyTheme(t)}
          className={`grid size-6 place-items-center rounded-full border transition-colors duration-200 ${SWATCH[t]} ${theme === t ? "border-fg" : "border-line hover:border-muted"}`}
        >
          <span className="size-2 rounded-full" />
        </motion.button>
      ))}
    </div>
  );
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
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-[max(1.5rem,env(safe-area-inset-top))] sm:px-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <BlurTitle text="Burrow" className="text-3xl font-semibold tracking-tight sm:text-4xl" />
            <p className="mt-1 text-sm text-muted">
              {error ? <span className="text-bad">Live data unavailable: {error}</span> : data ? `Updated ${new Date(data.at).toLocaleTimeString()}` : "Loading live data"}
            </p>
          </div>
          <div className="flex items-center gap-4">
            <ThemePicker />
            <button onClick={logout} className="text-sm text-muted transition-colors duration-200 hover:text-fg">
              Sign out
            </button>
          </div>
        </header>

        <nav className="mt-6 overflow-x-auto" aria-label="Views">
          <div className="inline-flex rounded-ctl border border-line bg-surface p-1">
            {TABS.map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                aria-current={tab === t ? "page" : undefined}
                className={`relative h-9 rounded-[calc(var(--r-ctl)-3px)] px-4 text-sm font-medium transition-colors duration-200 ${tab === t ? "text-[var(--btn-fg)]" : "text-muted hover:text-fg"}`}
              >
                {tab === t && (
                  <motion.span layoutId="tab-pill" transition={SPRING} className="absolute inset-0 rounded-[inherit] border border-[var(--btn-border)] bg-[var(--btn-bg)]" />
                )}
                <span className="relative">{t}</span>
              </button>
            ))}
          </div>
        </nav>

        <AnimatePresence mode="wait" initial={false}>
          <motion.main
            key={tab}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.35, ease: EXPO }}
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
