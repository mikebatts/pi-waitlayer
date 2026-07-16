/**
 * pi-waitlayer — a local-only attention ledger for the Pi coding agent.
 *
 * Wires Pi lifecycle events into a wait state machine, an append-only JSONL
 * ledger, a quiet live footer, and a `/wait` report. Everything stays on the
 * machine: no network, no telemetry. See README.md and test/ledger-schema.test.ts.
 *
 * Every handler is wrapped so that an internal fault can never break the user's
 * session — on the first error the extension disables itself and says so once.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

import {
  appendEvents,
  ledgerDir,
  readEvents,
  sessionHash,
  spanToEvents,
} from "./ledger.ts";
import {
  buildExport,
  eventsToday,
  perModel,
  renderReport,
  sessionStats,
  totalsOf,
  type ReportData,
} from "./report.ts";
import { FooterController } from "./footer.ts";
import { TodayBucket } from "./today.ts";
import { WaitTracker, type WaitSpan } from "./waits.ts";

const REPORT_ENTRY = "waitlayer_report";

export default function waitlayer(pi: ExtensionAPI): void {
  const now = () => Date.now();
  const tracker = new WaitTracker(now);

  // Per-session in-memory state.
  let sessionSpans: WaitSpan[] = [];
  let sessionStartedAt = now();

  // Today's completed wait total, re-bucketed across local midnight so a session
  // running past midnight doesn't leak yesterday's waits into today.
  const today = new TodayBucket(now, (atMs) =>
    totalsOf(eventsToday(readEvents(), new Date(atMs))).totalMs,
  );

  const footer = new FooterController({
    now,
    todayBaseMs: () => today.base(),
    setStatus: (text) => footerStatus(text),
  });

  let footerCtx: ExtensionContext | null = null;
  let footerTimer: ReturnType<typeof setInterval> | null = null;
  let disabled = false;
  let notified = false;

  function footerStatus(text: string | undefined): void {
    if (footerCtx && footerCtx.mode === "tui") footerCtx.ui.setStatus("waitlayer", text);
  }

  function fail(ctx: ExtensionContext, err: unknown): void {
    disabled = true;
    stopFooter();
    if (!notified) {
      notified = true;
      try {
        ctx.ui.notify(`waitlayer disabled after an internal error: ${String(err)}`, "warning");
      } catch {
        /* never let the notify itself throw upward */
      }
    }
  }

  /** Wrap a synchronous event handler with the disable-on-fault guard. */
  function guard<E>(fn: (event: E, ctx: ExtensionContext) => void) {
    return (event: E, ctx: ExtensionContext): void => {
      if (disabled) return;
      try {
        fn(event, ctx);
      } catch (err) {
        fail(ctx, err);
      }
    };
  }

  function resolveSession(ctx: ExtensionContext): string {
    try {
      const key = ctx.sessionManager.getSessionFile() ?? ctx.sessionManager.getSessionId();
      return key ? sessionHash(key) : "unknown";
    } catch {
      return "unknown";
    }
  }

  function startFooter(ctx: ExtensionContext): void {
    if (ctx.mode !== "tui") return;
    footerCtx = ctx;
    if (footerTimer === null) {
      footerTimer = setInterval(() => {
        if (disabled) return;
        try {
          footer.tick();
        } catch {
          stopFooter();
        }
      }, 1000);
      // Do not keep the process alive solely for the footer tick.
      footerTimer.unref?.();
    }
  }

  function stopFooter(): void {
    if (footerTimer !== null) {
      clearInterval(footerTimer);
      footerTimer = null;
    }
  }

  /** Close an open span, persist it, and update in-memory aggregates. */
  function closeSpan(ctx: ExtensionContext): void {
    const span = tracker.close();
    footer.onIdle();
    if (span === null || span.totalMs <= 0) return;
    const model = ctx.model?.id ?? "unknown";
    const session = resolveSession(ctx);
    appendEvents(spanToEvents(span, { session, model }));
    sessionSpans.push(span);
    // Re-derive today's total from the ledger we just appended to; this also
    // re-buckets if the span (and this tick) landed after local midnight.
    today.refresh();
  }

  // ---- lifecycle wiring -----------------------------------------------------

  pi.on(
    "session_start",
    guard((_e, ctx) => {
      sessionSpans = [];
      sessionStartedAt = now();
      today.refresh();
      startFooter(ctx);
    }),
  );

  pi.on(
    "agent_start",
    guard(() => {
      tracker.startBusy();
      footer.onBusy();
    }),
  );

  pi.on(
    "turn_start",
    guard(() => {
      // Safety net if agent_start was missed; both are idempotent.
      tracker.startBusy();
      footer.onBusy();
    }),
  );

  pi.on(
    "tool_execution_start",
    guard((e: { toolCallId: string }) => {
      tracker.startTool(e.toolCallId);
    }),
  );

  pi.on(
    "tool_execution_end",
    guard((e: { toolCallId: string }) => {
      tracker.endTool(e.toolCallId);
    }),
  );

  pi.on(
    "agent_end",
    guard((_e, ctx) => {
      closeSpan(ctx);
    }),
  );

  // Fully settled: close anything still open (retry/abort races).
  pi.on(
    "agent_settled",
    guard((_e, ctx) => {
      if (tracker.busy) closeSpan(ctx);
    }),
  );

  pi.on(
    "session_shutdown",
    guard((_e, ctx) => {
      if (tracker.busy) closeSpan(ctx);
      footer.clear();
      stopFooter();
    }),
  );

  // ---- report entry + command ----------------------------------------------

  pi.registerEntryRenderer<{ text: string }>(REPORT_ENTRY, (entry) => {
    const lines = (entry.data?.text ?? "").split("\n");
    return { render: () => lines, invalidate: () => {} };
  });

  function collectReport(): ReportData {
    const events = readEvents();
    return {
      session: sessionStats(sessionSpans, Math.max(0, now() - sessionStartedAt), tracker.peek()),
      today: totalsOf(eventsToday(events, new Date())),
      allTime: totalsOf(events),
      models: perModel(events),
    };
  }

  pi.registerCommand("wait", {
    description: "Show what your agent's waits have cost you (this session, today, all-time)",
    handler: async (args: string, ctx: ExtensionCommandContext): Promise<void> => {
      if (disabled) return;
      try {
        const data = collectReport();
        if (args.trim() === "export") {
          const at = new Date();
          const stamp = at.toISOString().slice(0, 10);
          const outPath = join(ledgerDir(), `export-${stamp}.json`);
          writeFileSync(outPath, JSON.stringify(buildExport(data, at), null, 2) + "\n", "utf8");
          ctx.ui.notify(`waitlayer export written to ${outPath}`, "info");
          return;
        }
        pi.appendEntry(REPORT_ENTRY, { text: renderReport(data) });
      } catch (err) {
        fail(ctx, err);
      }
    },
  });
}
