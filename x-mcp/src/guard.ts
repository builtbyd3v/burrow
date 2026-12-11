// Spend guard: a local SQLite ledger of every billable X API request.
// Money is integer micro-dollars (every rate is a multiple of $0.001), so sums never drift against the caps.
// One row per X request: reserve() checks the caps and inserts the worst case in one synchronous step,
// so parallel tool calls cannot both pass the same cap; settle() then replaces it with the real cost.
import { DatabaseSync } from "node:sqlite";

// https://docs.x.com/x-api/getting-started/pricing (checked 2026-12-11). Reads bill per resource returned, writes per request.
export const RATES = {
  post_read: 5_000, // Posts: Read, $0.005 per post
  user_read: 10_000, // User: Read, $0.010 per user
  owned_read: 1_000, // Owned Reads, $0.001 per resource: your own /tweets, /mentions, /bookmarks (not the home timeline)
  post_create: 15_000, // Post: Create, $0.015
  post_url: 200_000, // Post: Create (with URL), $0.200
  // Guess: unverified which row a delete bills as: "Content: Manage" $0.005 or "Interaction: Delete" $0.010.
  // Count the higher one until the first live delete is checked against the X console.
  delete: 10_000,
} as const;
export type Category = keyof typeof RATES;
const WRITES: readonly Category[] = ["post_create", "post_url", "delete"];
export const isWrite = (c: Category) => WRITES.includes(c);

export type Limits = {
  dailyReadCapMicros: number;
  dailyPostCap: number; // posts and deletes per UTC day
  totalCapMicros: number; // lifetime hard stop over the local ledger
  maxResultsDefault: number;
  maxResultsHard: number;
};

export class SpendRefused extends Error {}
export class InputError extends Error {}

export const usd = (micros: number) => `$${(micros / 1e6).toFixed(3)}`;

function num(env: Record<string, string | undefined>, key: string, fallback: number, int: boolean): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0 || (int && !Number.isInteger(v))) throw new Error(`${key} must be a ${int ? "whole " : ""}number >= 0`);
  return v;
}

export function loadLimits(env: Record<string, string | undefined>): Limits {
  const maxResultsHard = num(env, "X_MAX_RESULTS_HARD", 25, true);
  return {
    dailyReadCapMicros: Math.round(num(env, "X_DAILY_READ_CAP_USD", 1, false) * 1e6),
    dailyPostCap: num(env, "X_DAILY_POST_CAP", 10, true),
    totalCapMicros: Math.round(num(env, "X_TOTAL_CAP_USD", 90, false) * 1e6),
    maxResultsDefault: Math.min(num(env, "X_MAX_RESULTS_DEFAULT", 10, true), maxResultsHard),
    maxResultsHard,
  };
}

// max_results: default when absent, never above the hard max, never below the endpoint's own minimum
// (search/recent needs 10, users/:id/tweets needs 5), so the estimate always matches what X may return.
export function clampMax(v: unknown, l: Limits, endpointMin = 1): number {
  if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v))) throw new InputError("max_results must be a number");
  if (endpointMin > l.maxResultsHard) throw new InputError(`this endpoint needs at least ${endpointMin} results, above X_MAX_RESULTS_HARD (${l.maxResultsHard})`);
  const n = v === undefined ? l.maxResultsDefault : Math.floor(v);
  return Math.max(endpointMin, Math.min(n, l.maxResultsHard));
}

// X auto-links bare domains too, and any link bills the $0.20 rate. Fail closed: a false positive only needs allow_url.
// Unicode letters cover IDN domains (пример.рф); "_" before a domain still links (foo_example.com).
const URL_RE = /https?:\/\/|www\.|[\p{L}\p{N}_-]+(\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/iu;
export const hasUrl = (text: string) => URL_RE.test(text);

export type Row = { id: number; ts: string; tool: string; category: Category; units: number; estimate: number; cost: number; status: string };
type Sums = Partial<Record<Category, number>>;
export type Report = {
  day: string;
  today: { byCategory: Sums; readMicros: number; totalMicros: number; writes: number };
  lifetime: { byCategory: Sums; totalMicros: number };
  remaining: { readMicros: number; writes: number; lifetimeMicros: number };
  recent: Row[];
};

export class Ledger {
  private db: DatabaseSync;
  private limits: Limits;
  private now: () => Date;

  constructor(path: string, limits: Limits, now: () => Date = () => new Date()) {
    this.db = new DatabaseSync(path);
    this.limits = limits;
    this.now = now;
    this.db.exec(`CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY, ts TEXT NOT NULL, day TEXT NOT NULL, tool TEXT NOT NULL, category TEXT NOT NULL,
      units INTEGER NOT NULL, estimate INTEGER NOT NULL, cost INTEGER NOT NULL, status TEXT NOT NULL)`);
  }

  private day = () => this.now().toISOString().slice(0, 10); // UTC day

  private sum(where: string, ...args: string[]): number {
    const r = this.db.prepare(`SELECT COALESCE(SUM(cost), 0) AS s FROM calls WHERE ${where}`).get(...args) as { s: number };
    return Number(r.s);
  }

  private writesToday(): number {
    const ph = WRITES.map(() => "?").join(",");
    const r = this.db
      .prepare(`SELECT COUNT(*) AS n FROM calls WHERE day = ? AND status != 'failed' AND category IN (${ph})`)
      .get(this.day(), ...WRITES) as { n: number };
    return Number(r.n);
  }

  /** Check every cap against the worst case, then record it as pending. Throws SpendRefused. */
  reserve({ tool, category, units }: { tool: string; category: Category; units: number }) {
    const estimateMicros = RATES[category] * units;
    const day = this.day();
    const lifetime = this.sum("1");
    const l = this.limits;
    if (lifetime + estimateMicros > l.totalCapMicros) {
      throw new SpendRefused(
        `Refused by the lifetime hard stop: ${usd(lifetime)} of ${usd(l.totalCapMicros)} spent, and this call could cost up to ${usd(estimateMicros)}. Raise X_TOTAL_CAP_USD only after checking the X console balance.`,
      );
    }
    if (isWrite(category)) {
      const w = this.writesToday();
      if (w >= l.dailyPostCap) throw new SpendRefused(`Refused by the daily post cap: ${w} of ${l.dailyPostCap} posts and deletes used today. Resets at 00:00 UTC.`);
    } else {
      const ph = WRITES.map(() => "?").join(",");
      const read = this.sum(`day = ? AND category NOT IN (${ph})`, day, ...WRITES);
      if (read + estimateMicros > l.dailyReadCapMicros) {
        throw new SpendRefused(
          `Refused by the daily read cap: ${usd(read)} of ${usd(l.dailyReadCapMicros)} spent today, and this call could cost up to ${usd(estimateMicros)}. Ask for fewer results or wait until 00:00 UTC.`,
        );
      }
    }
    const r = this.db
      .prepare("INSERT INTO calls (ts, day, tool, category, units, estimate, cost, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')")
      .run(this.now().toISOString(), day, tool, category, units, estimateMicros, estimateMicros);
    return { id: Number(r.lastInsertRowid), estimateMicros };
  }

  /** The request succeeded: bill the resources X actually returned. */
  settle(id: number, units: number): number {
    const row = this.db.prepare("SELECT category FROM calls WHERE id = ?").get(id) as { category: Category } | undefined;
    if (!row) throw new Error(`no ledger row ${id}`);
    const cost = RATES[row.category] * units;
    this.db.prepare("UPDATE calls SET units = ?, cost = ?, status = 'ok' WHERE id = ?").run(units, cost, id);
    return cost;
  }

  /** X answered with an error status. Guess: failed requests are not billed, so the cost drops to zero. */
  fail(id: number) {
    this.db.prepare("UPDATE calls SET cost = 0, status = 'failed' WHERE id = ?").run(id);
  }

  /** Timeout or network error: the outcome is unknown, so the worst-case reservation stays. */
  unknown(id: number) {
    this.db.prepare("UPDATE calls SET status = 'unknown' WHERE id = ?").run(id);
  }

  report(last: number): Report {
    const day = this.day();
    const byCat = (where: string, ...args: string[]) => {
      const rows = this.db.prepare(`SELECT category, SUM(cost) AS s FROM calls WHERE ${where} GROUP BY category`).all(...args) as { category: Category; s: number }[];
      return Object.fromEntries(rows.filter((r) => Number(r.s) > 0).map((r) => [r.category, Number(r.s)])) as Sums;
    };
    const todayCats = byCat("day = ?", day);
    const readMicros = Object.entries(todayCats).reduce((a, [c, s]) => (isWrite(c as Category) ? a : a + (s ?? 0)), 0);
    const todayTotal = this.sum("day = ?", day);
    const lifetime = this.sum("1");
    const writes = this.writesToday();
    const l = this.limits;
    const recent = this.db
      .prepare("SELECT id, ts, tool, category, units, estimate, cost, status FROM calls ORDER BY id DESC LIMIT ?")
      .all(last) as Row[];
    return {
      day,
      today: { byCategory: todayCats, readMicros, totalMicros: todayTotal, writes },
      lifetime: { byCategory: byCat("1"), totalMicros: lifetime },
      remaining: {
        readMicros: Math.max(0, l.dailyReadCapMicros - readMicros),
        writes: Math.max(0, l.dailyPostCap - writes),
        lifetimeMicros: Math.max(0, l.totalCapMicros - lifetime),
      },
      recent: recent.map((r) => ({ ...r, id: Number(r.id), units: Number(r.units), estimate: Number(r.estimate), cost: Number(r.cost) })),
    };
  }

  close() {
    this.db.close();
  }
}
