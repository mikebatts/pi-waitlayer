import { describe, expect, it } from "vitest";
import { buildEvent, type LedgerEvent } from "../src/ledger.ts";
import type { WaitSpan } from "../src/waits.ts";
import {
  buildExport,
  eventsToday,
  fmtLong,
  fmtShort,
  perModel,
  renderReport,
  sessionStats,
  startOfLocalDay,
  totalsOf,
} from "../src/report.ts";

const ev = (over: Partial<LedgerEvent>): LedgerEvent =>
  buildEvent({ ts: over.ts ?? 1, session: over.session ?? "s", ms: over.ms ?? 1000, kind: over.kind ?? "think", model: over.model ?? "m" });

describe("duration formatting", () => {
  it("fmtShort keeps a single unit", () => {
    expect(fmtShort(12_000)).toBe("12s");
    expect(fmtShort(180_000)).toBe("3m");
    expect(fmtShort(3_600_000)).toBe("1h");
  });
  it("fmtLong keeps two units of precision", () => {
    expect(fmtLong(44_000)).toBe("44s");
    expect(fmtLong(134_000)).toBe("2m 14s");
    expect(fmtLong(120_000)).toBe("2m");
    expect(fmtLong(4_260_000)).toBe("1h 11m");
  });
});

describe("totals and per-model math", () => {
  it("sums ms by kind", () => {
    const t = totalsOf([ev({ kind: "think", ms: 300 }), ev({ kind: "tool", ms: 200 }), ev({ kind: "think", ms: 100 })]);
    expect(t).toEqual({ totalMs: 600, thinkMs: 400, toolMs: 200 });
  });

  it("ranks models by total wait, descending", () => {
    const ranked = perModel([
      ev({ model: "a", ms: 100 }),
      ev({ model: "b", ms: 500 }),
      ev({ model: "a", ms: 50 }),
    ]);
    expect(ranked).toEqual([
      { model: "b", totalMs: 500 },
      { model: "a", totalMs: 150 },
    ]);
  });
});

describe("session stats", () => {
  it("computes total, longest, count and share of wall-clock", () => {
    const spans: WaitSpan[] = [
      { startTs: 0, endTs: 1000, thinkMs: 700, toolMs: 300, totalMs: 1000 },
      { startTs: 2000, endTs: 5000, thinkMs: 1000, toolMs: 2000, totalMs: 3000 },
    ];
    const s = sessionStats(spans, 8000);
    expect(s).toMatchObject({ totalMs: 4000, thinkMs: 1700, toolMs: 2300, count: 2, longestMs: 3000, inProgressMs: 0 });
    expect(s.sharePct).toBeCloseTo(50, 5);
  });

  it("reports 0% share when wall-clock is zero", () => {
    expect(sessionStats([], 0).sharePct).toBe(0);
  });

  it("folds an in-flight span into totals, count and longest", () => {
    const settled: WaitSpan[] = [{ startTs: 0, endTs: 1000, thinkMs: 700, toolMs: 300, totalMs: 1000 }];
    const inFlight: WaitSpan = { startTs: 2000, endTs: 6000, thinkMs: 3000, toolMs: 1000, totalMs: 4000 };
    const s = sessionStats(settled, 8000, inFlight);
    expect(s).toMatchObject({ totalMs: 5000, thinkMs: 3700, toolMs: 1300, count: 2, longestMs: 4000, inProgressMs: 4000 });
  });
});

describe("today bucketing", () => {
  it("keeps only events within the local calendar day", () => {
    const now = new Date(2026, 6, 16, 13, 0, 0); // Jul 16 2026, local
    const startToday = startOfLocalDay(now);
    const events = [
      ev({ ts: startToday + 3600_000 }), // today
      ev({ ts: startToday - 1 }), // yesterday, just before midnight
      ev({ ts: startToday + 86_400_000 }), // tomorrow
    ];
    const today = eventsToday(events, now);
    expect(today).toHaveLength(1);
    expect(today[0]!.ts).toBe(startToday + 3600_000);
  });
});

describe("rendering", () => {
  const data = {
    session: { totalMs: 134_000, thinkMs: 90_000, toolMs: 44_000, count: 6, longestMs: 47_000, wallClockMs: 744_000, sharePct: 18, inProgressMs: 0 },
    today: { totalMs: 842_000, thinkMs: 540_000, toolMs: 302_000 },
    allTime: { totalMs: 11_520_000, thinkMs: 7_260_000, toolMs: 4_260_000 },
    models: [
      { model: "claude-opus-4", totalMs: 9_600_000 },
      { model: "claude-sonnet-4", totalMs: 1_680_000 },
      { model: "gpt-5", totalMs: 240_000 },
      { model: "extra", totalMs: 1 },
    ],
  };

  it("renders sections, share, split and a top-3 model list", () => {
    const out = renderReport(data);
    expect(out).toContain("This session");
    expect(out).toContain("18% of wall-clock");
    expect(out).toContain("2m 14s");
    expect(out).toContain("47s");
    expect(out).toContain("By model (top 3)");
    expect(out).toContain("claude-opus-4");
    expect(out).not.toContain("extra"); // trimmed to top 3
  });

  it("omits the in-progress row when idle and shows it mid-run", () => {
    expect(renderReport(data)).not.toContain("in progress");
    const live = { ...data, session: { ...data.session, inProgressMs: 12_000 } };
    const out = renderReport(live);
    expect(out).toContain("in progress");
    expect(out).toContain("· 12s");
  });

  it("keeps a gap between a long model id and its value", () => {
    const long = {
      ...data,
      models: [{ model: "moonshotai/kimi-k2.6", totalMs: 115_000 }],
    };
    const out = renderReport(long);
    expect(out).toMatch(/moonshotai\/kimi-k2\.6 +1m 55s/); // never "k2.61m 55s"
    expect(out).not.toContain("k2.61m");
  });

  it("buildExport carries the structured numbers and a timestamp", () => {
    const at = new Date(Date.UTC(2026, 6, 16, 10, 30, 0));
    const exp = buildExport(data, at) as Record<string, unknown>;
    expect(exp).toMatchObject({ tool: "pi-waitlayer", v: 1, generatedAt: at.toISOString() });
    expect(exp.session).toEqual(data.session);
  });
});
