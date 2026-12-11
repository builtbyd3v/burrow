import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { InputError, Ledger, SpendRefused, clampMax, hasUrl, loadLimits, type Limits } from "../src/guard.ts";

const limits = (over: Partial<Limits> = {}): Limits => ({ ...loadLimits({}), ...over });
const clock = (iso: string) => {
  const c = { t: new Date(iso), now: () => c.t };
  return c;
};

test("a worst-case read estimate is max_results times the unit price, and the daily read cap refuses the call that would break it", () => {
  const l = new Ledger(":memory:", limits({ dailyReadCapMicros: 100_000 }));
  const a = l.reserve({ tool: "search_recent", category: "post_read", units: 10 });
  assert.equal(a.estimateMicros, 50_000); // 10 x $0.005
  l.reserve({ tool: "search_recent", category: "post_read", units: 10 }); // $0.10 total: exactly at the cap, allowed
  assert.throws(() => l.reserve({ tool: "search_recent", category: "post_read", units: 10 }), (e: unknown) => {
    assert.ok(e instanceof SpendRefused);
    assert.match(e.message, /daily read cap/);
    assert.match(e.message, /\$0\.100 of \$0\.100 spent today/);
    return true;
  });
  assert.equal(l.report(10).recent.length, 2, "a refused call leaves no ledger row");
});

test("settling bills the real result count, which frees the rest of the reservation", () => {
  const l = new Ledger(":memory:", limits({ dailyReadCapMicros: 60_000 }));
  const a = l.reserve({ tool: "search_recent", category: "post_read", units: 10 });
  assert.equal(l.settle(a.id, 3), 15_000); // only 3 posts came back
  l.reserve({ tool: "search_recent", category: "post_read", units: 9 }); // $0.015 + $0.045 = $0.060 fits
  assert.equal(l.report(5).today.readMicros, 60_000);
});

test("a failed request costs nothing, an unknown outcome keeps the worst case", () => {
  const l = new Ledger(":memory:", limits());
  l.fail(l.reserve({ tool: "get_tweet", category: "post_read", units: 1 }).id);
  l.unknown(l.reserve({ tool: "get_user", category: "user_read", units: 1 }).id);
  assert.equal(l.report(5).lifetime.totalMicros, 10_000);
});

test("the daily post cap counts posts and deletes, but not failed ones", () => {
  const l = new Ledger(":memory:", limits({ dailyPostCap: 2 }));
  l.fail(l.reserve({ tool: "post_tweet", category: "post_create", units: 1 }).id);
  l.settle(l.reserve({ tool: "post_tweet", category: "post_create", units: 1 }).id, 1);
  l.settle(l.reserve({ tool: "delete_tweet", category: "delete", units: 1 }).id, 1);
  assert.throws(() => l.reserve({ tool: "post_tweet", category: "post_url", units: 1 }), /daily post cap: 2 of 2/);
  assert.equal(l.report(5).remaining.writes, 0);
});

test("a URL post is priced at $0.20 and the lifetime hard stop refuses anything past it", () => {
  const l = new Ledger(":memory:", limits({ totalCapMicros: 250_000 }));
  assert.equal(l.reserve({ tool: "post_tweet", category: "post_url", units: 1 }).estimateMicros, 200_000);
  l.reserve({ tool: "search_recent", category: "post_read", units: 10 }); // $0.25 total: at the stop
  assert.throws(() => l.reserve({ tool: "get_bookmarks", category: "owned_read", units: 1 }), /lifetime hard stop: \$0\.250 of \$0\.250/);
});

test("the daily caps reset at 00:00 UTC, the lifetime total does not", () => {
  const c = clock("2026-12-11T23:59:00Z");
  const l = new Ledger(":memory:", limits({ dailyReadCapMicros: 50_000, dailyPostCap: 1 }), c.now);
  l.reserve({ tool: "search_recent", category: "post_read", units: 10 });
  l.reserve({ tool: "post_tweet", category: "post_create", units: 1 });
  assert.throws(() => l.reserve({ tool: "get_tweet", category: "post_read", units: 1 }), SpendRefused);
  c.t = new Date("2026-12-12T00:01:00Z");
  l.reserve({ tool: "get_tweet", category: "post_read", units: 1 });
  l.reserve({ tool: "post_tweet", category: "post_create", units: 1 });
  const r = l.report(5);
  assert.equal(r.day, "2026-12-12");
  assert.equal(r.today.totalMicros, 20_000);
  assert.equal(r.lifetime.totalMicros, 85_000);
});

test("the ledger survives a restart", () => {
  const path = join(mkdtempSync(join(tmpdir(), "x-mcp-")), "ledger.db");
  const a = new Ledger(path, limits());
  a.settle(a.reserve({ tool: "get_user", category: "user_read", units: 1 }).id, 1);
  a.close();
  const b = new Ledger(path, limits());
  const r = b.report(5);
  assert.equal(r.lifetime.totalMicros, 10_000);
  assert.deepEqual(r.lifetime.byCategory, { user_read: 10_000 });
  assert.equal(r.recent[0].tool, "get_user");
  b.close();
});

test("URL detection fails closed on links and bare domains", () => {
  for (const t of ["read https://a.co/x", "see www.example", "visit example.com today", "docs.x.com/pricing", "see foo_example.com", "пример.рф", "例え.jp"]) assert.ok(hasUrl(t), t);
  for (const t of ["hello world", "pi is 3.14", "e.g. this", "ship it."]) assert.ok(!hasUrl(t), t);
});

test("max_results defaults to 10, clamps to 25, and never drops below the endpoint minimum", () => {
  const l = limits();
  assert.equal(clampMax(undefined, l), 10);
  assert.equal(clampMax(100, l), 25);
  assert.equal(clampMax(7.9, l), 7);
  assert.equal(clampMax(3, l, 10), 10); // search/recent minimum
  assert.throws(() => clampMax("10", l), InputError);
  assert.throws(() => clampMax(undefined, limits({ maxResultsHard: 5 }), 10), /needs at least 10/); // the hard max stays hard
});

test("limits come from env with the agreed defaults, and bad values stop startup", () => {
  assert.deepEqual(loadLimits({}), { dailyReadCapMicros: 1_000_000, dailyPostCap: 10, totalCapMicros: 90_000_000, maxResultsDefault: 10, maxResultsHard: 25 });
  assert.equal(loadLimits({ X_DAILY_READ_CAP_USD: "0.25" }).dailyReadCapMicros, 250_000);
  assert.throws(() => loadLimits({ X_DAILY_POST_CAP: "ten" }), /X_DAILY_POST_CAP/);
});
