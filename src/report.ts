/**
 * Report math and rendering. Pure functions over ledger events and in-memory
 * spans, so the numbers can be unit-tested without a clock or filesystem.
 */

import type { LedgerEvent } from "./ledger.ts";
import type { WaitSpan } from "./waits.ts";

export interface Totals {
  totalMs: number;
  thinkMs: number;
  toolMs: number;
}

export interface SessionStats extends Totals {
  /** Number of busy spans (distinct waits), including any in-flight one. */
  count: number;
  /** Longest single busy span, in ms. */
  longestMs: number;
  /** Wall-clock time observed for the session, in ms. */
  wallClockMs: number;
  /** Wait time as a percentage of wall-clock (0 when wall-clock is 0). */
  sharePct: number;
  /** Duration of the currently-open wait, in ms; 0 when idle. */
  inProgressMs: number;
}

/** Start of the local calendar day containing `d`, as epoch ms. */
export function startOfLocalDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function totalsOf(events: LedgerEvent[]): Totals {
  const t: Totals = { totalMs: 0, thinkMs: 0, toolMs: 0 };
  for (const e of events) {
    t.totalMs += e.ms;
    if (e.kind === "think") t.thinkMs += e.ms;
    else t.toolMs += e.ms;
  }
  return t;
}

export function eventsToday(events: LedgerEvent[], now: Date): LedgerEvent[] {
  const start = startOfLocalDay(now);
  const end = start + 86_400_000;
  return events.filter((e) => e.ts >= start && e.ts < end);
}

/**
 * Aggregate settled spans, plus an optional in-flight span, into session stats.
 * The in-flight span is counted like any other wait (it contributes to totals,
 * count, and longest) and is also surfaced separately as `inProgressMs` so the
 * report can annotate it.
 */
export function sessionStats(
  spans: WaitSpan[],
  wallClockMs: number,
  inProgress?: WaitSpan | null,
): SessionStats {
  let totalMs = 0;
  let thinkMs = 0;
  let toolMs = 0;
  let longestMs = 0;
  let count = 0;
  const all = inProgress ? [...spans, inProgress] : spans;
  for (const s of all) {
    totalMs += s.totalMs;
    thinkMs += s.thinkMs;
    toolMs += s.toolMs;
    if (s.totalMs > longestMs) longestMs = s.totalMs;
    count++;
  }
  const sharePct = wallClockMs > 0 ? (totalMs / wallClockMs) * 100 : 0;
  const inProgressMs = inProgress ? inProgress.totalMs : 0;
  return { totalMs, thinkMs, toolMs, count, longestMs, wallClockMs, sharePct, inProgressMs };
}

export function perModel(events: LedgerEvent[]): { model: string; totalMs: number }[] {
  const by = new Map<string, number>();
  for (const e of events) by.set(e.model, (by.get(e.model) ?? 0) + e.ms);
  return [...by.entries()]
    .map(([model, totalMs]) => ({ model, totalMs }))
    .sort((a, b) => b.totalMs - a.totalMs);
}

/** Compact single-unit duration for the footer, e.g. "12s", "3m", "1h". */
export function fmtShort(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h`;
}

/** Precise two-unit duration for reports, e.g. "44s", "2m 14s", "1h 11m". */
export function fmtLong(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return rs ? `${m}m ${rs}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}h ${rm}m` : `${h}h`;
}

export interface ReportData {
  session: SessionStats;
  today: Totals;
  allTime: Totals;
  models: { model: string; totalMs: number }[];
}

const LABEL_WIDTH = 16;

function row(label: string, value: string): string {
  // Pad to the column, but always keep at least one space before the value so a
  // label wider than the column (e.g. a long "provider/model" id) never abuts it.
  return "  " + label.padEnd(Math.max(LABEL_WIDTH, label.length + 1)) + value;
}

function splitLine(t: Totals): string {
  return `${fmtLong(t.thinkMs)} / ${fmtLong(t.toolMs)}`;
}

/** Render the full report as plain, theme-safe, left-aligned text. */
export function renderReport(data: ReportData): string {
  const { session, today, allTime, models } = data;
  const lines: string[] = [];
  lines.push("WaitLayer — attention ledger");
  lines.push("");

  lines.push("This session");
  lines.push(row("total wait", `${fmtLong(session.totalMs)}  (${session.sharePct.toFixed(0)}% of wall-clock)`));
  if (session.inProgressMs > 0) {
    lines.push(row("in progress", `· ${fmtLong(session.inProgressMs)}`));
  }
  lines.push(row("longest wait", fmtLong(session.longestMs)));
  lines.push(row("think / tool", splitLine(session)));
  lines.push(row("waits", String(session.count)));
  lines.push("");

  lines.push("Today");
  lines.push(row("total wait", fmtLong(today.totalMs)));
  lines.push(row("think / tool", splitLine(today)));
  lines.push("");

  lines.push("All time");
  lines.push(row("total wait", fmtLong(allTime.totalMs)));
  lines.push(row("think / tool", splitLine(allTime)));

  if (models.length > 0) {
    lines.push("");
    lines.push("By model (top 3)");
    for (const m of models.slice(0, 3)) {
      lines.push(row(m.model, fmtLong(m.totalMs)));
    }
  }

  return lines.join("\n");
}

/** Structured export payload for `/wait export`. */
export function buildExport(data: ReportData, generatedAt: Date): object {
  return {
    tool: "pi-waitlayer",
    v: 1,
    generatedAt: generatedAt.toISOString(),
    session: data.session,
    today: data.today,
    allTime: data.allTime,
    models: data.models,
  };
}
