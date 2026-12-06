"use client";

import { MotionConfig } from "motion/react";
import { useState, type FormEvent } from "react";
import { BlurTitle, Button } from "./bits";

export function Login() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const password = new FormData(e.currentTarget).get("password");
    const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
    if (res.ok) return location.reload();
    setBusy(false);
    setError(res.status === 401 ? "Wrong password." : "Sign in failed.");
  }

  return (
    <MotionConfig reducedMotion="user">
      <main className="grid min-h-dvh place-items-center px-4">
        <form onSubmit={submit} className="w-full max-w-sm">
          <BlurTitle text="Burrow" className="text-3xl font-semibold tracking-tight" />
          <p className="mt-1 text-sm text-muted">Dev and MiniDev, one place.</p>
          <label htmlFor="password" className="mt-8 block text-sm">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            required
            autoFocus
            autoComplete="current-password"
            className="mt-2 h-11 w-full rounded-ctl border border-line bg-surface px-3 text-fg transition-colors duration-200 focus:border-accent focus:outline-none"
          />
          {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
          <Button tone="primary" type="submit" disabled={busy} className="mt-4 h-11 w-full">
            {busy ? "Signing in" : "Sign in"}
          </Button>
        </form>
      </main>
    </MotionConfig>
  );
}
