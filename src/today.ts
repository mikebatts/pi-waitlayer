/**
 * Rollover-safe "today" bucket.
 *
 * The footer and report show a running total of *today's* completed wait time.
 * A single seed at session start is not enough: a session left running past
 * local midnight would keep folding yesterday's waits into "today". This class
 * owns that boundary. It recomputes the base from an injected source whenever
 * the local calendar day changes (checked lazily, on read) or whenever a span
 * completes (explicit `refresh`). The clock is injected so the rollover can be
 * exercised with a fake clock crossing midnight.
 */

import { startOfLocalDay } from "./report.ts";

export class TodayBucket {
  private day: number;
  private baseMs: number;

  /**
   * @param now Clock returning epoch ms.
   * @param readTodayMs Source of truth: completed wait ms for the local day of
   *   the given instant (typically summed from the ledger).
   */
  constructor(
    private readonly now: () => number,
    private readonly readTodayMs: (atMs: number) => number,
  ) {
    const t = now();
    this.day = startOfLocalDay(new Date(t));
    this.baseMs = readTodayMs(t);
  }

  /** Recompute the base from the source. Call when a span completes. */
  refresh(): void {
    const t = this.now();
    this.day = startOfLocalDay(new Date(t));
    this.baseMs = this.readTodayMs(t);
  }

  /**
   * Completed wait ms for the *current* local day. Re-buckets on read if the
   * day has rolled over since the last refresh — so the value drops back to the
   * new day's total (usually zero) at midnight, never leaking yesterday's waits.
   */
  base(): number {
    const t = this.now();
    const day = startOfLocalDay(new Date(t));
    if (day !== this.day) {
      this.day = day;
      this.baseMs = this.readTodayMs(t);
    }
    return this.baseMs;
  }
}
