import { describe, expect, it } from "vitest";
import { TodayBucket } from "../src/today.ts";
import { startOfLocalDay } from "../src/report.ts";

/**
 * A fake ledger + clock. `readTodayMs` mirrors production: it sums the ms of
 * events whose timestamp falls in the local calendar day of the given instant.
 */
function harness() {
  const c = { t: 0 };
  const ledger: { ts: number; ms: number }[] = [];
  const readTodayMs = (atMs: number): number => {
    const start = startOfLocalDay(new Date(atMs));
    const end = start + 86_400_000;
    return ledger.filter((e) => e.ts >= start && e.ts < end).reduce((sum, e) => sum + e.ms, 0);
  };
  return {
    ledger,
    at: (t: number) => (c.t = t),
    make: () => new TodayBucket(() => c.t, readTodayMs),
  };
}

describe("TodayBucket day rollover", () => {
  // 23:59:30 local, on Jul 16 2026, with 90s of wait already logged today.
  const beforeMidnight = new Date(2026, 6, 16, 23, 59, 30).getTime();
  const afterMidnight = new Date(2026, 6, 17, 0, 0, 30).getTime(); // 60s later, next day

  it("seeds from today's completed waits", () => {
    const h = harness();
    h.ledger.push({ ts: beforeMidnight - 60_000, ms: 90_000 });
    h.at(beforeMidnight);
    expect(h.make().base()).toBe(90_000);
  });

  it("re-buckets to the new day when the clock crosses midnight", () => {
    const h = harness();
    h.ledger.push({ ts: beforeMidnight - 60_000, ms: 90_000 }); // yesterday's wait
    h.at(beforeMidnight);
    const bucket = h.make();
    expect(bucket.base()).toBe(90_000);

    // Session runs past midnight; nothing new logged yet on the new day.
    h.at(afterMidnight);
    expect(bucket.base()).toBe(0); // yesterday no longer leaks into "today"

    // A wait completes on the new day and is appended; refresh picks it up.
    h.ledger.push({ ts: afterMidnight, ms: 5_000 });
    bucket.refresh();
    expect(bucket.base()).toBe(5_000);
  });

  it("refresh() re-reads the source for the current day", () => {
    const h = harness();
    h.at(beforeMidnight);
    const bucket = h.make();
    expect(bucket.base()).toBe(0);
    h.ledger.push({ ts: beforeMidnight, ms: 2_000 });
    bucket.refresh();
    expect(bucket.base()).toBe(2_000);
  });
});
