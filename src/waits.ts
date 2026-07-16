/**
 * Wait state machine.
 *
 * A "busy span" is one contiguous stretch where the agent is working and the
 * human is waiting: from `agent_start` (or the first `turn_start`) until the
 * agent settles. Within a span, time is attributed to two kinds:
 *
 *   - "tool": any moment at least one tool is executing
 *   - "think": everything else (model streaming, planning, latency)
 *
 * The logic is pure and clock-injected so it can be exercised with fake timers.
 * It tolerates overlapping/nested tool calls, tool starts without a matching
 * end (e.g. shutdown mid-run), and aborts — an open span is simply closed with
 * whatever has accrued.
 */

export type WaitKind = "think" | "tool";

export interface WaitSpan {
  /** Epoch ms when the busy span began. */
  startTs: number;
  /** Epoch ms when the busy span closed. */
  endTs: number;
  /** Total attributed wait time, equal to `thinkMs + toolMs`. */
  totalMs: number;
  /** Time spent while no tool was executing. */
  thinkMs: number;
  /** Time spent while at least one tool was executing. */
  toolMs: number;
}

export class WaitTracker {
  private busyStart: number | null = null;
  private lastBoundary = 0;
  private readonly openTools = new Set<string>();
  private thinkMs = 0;
  private toolMs = 0;

  /** @param now Monotonic-ish clock returning epoch ms. */
  constructor(private readonly now: () => number) {}

  /** Whether a busy span is currently open. */
  get busy(): boolean {
    return this.busyStart !== null;
  }

  /**
   * Begin a busy span. Idempotent: calls while already busy are ignored, so it
   * is safe to wire to both `agent_start` and the first `turn_start`.
   */
  startBusy(): void {
    if (this.busyStart !== null) return;
    const t = this.now();
    this.busyStart = t;
    this.lastBoundary = t;
    this.openTools.clear();
    this.thinkMs = 0;
    this.toolMs = 0;
  }

  /** Mark a tool as executing. No-op when not busy. */
  startTool(toolCallId: string): void {
    if (this.busyStart === null) return;
    this.flush();
    this.openTools.add(toolCallId);
  }

  /** Mark a tool as finished. No-op when not busy or the id is unknown. */
  endTool(toolCallId: string): void {
    if (this.busyStart === null) return;
    if (!this.openTools.has(toolCallId)) return;
    this.flush();
    this.openTools.delete(toolCallId);
  }

  /**
   * A non-mutating snapshot of the currently-open span as if it closed now, or
   * `null` when idle. Used by `/wait` mid-run to show the in-flight wait without
   * disturbing the accrued state (no `flush`, no boundary move).
   */
  peek(): WaitSpan | null {
    if (this.busyStart === null) return null;
    const t = this.now();
    const dur = t - this.lastBoundary;
    let thinkMs = this.thinkMs;
    let toolMs = this.toolMs;
    if (dur > 0) {
      if (this.openTools.size > 0) toolMs += dur;
      else thinkMs += dur;
    }
    return { startTs: this.busyStart, endTs: t, thinkMs, toolMs, totalMs: thinkMs + toolMs };
  }

  /**
   * Close the busy span and return the completed record, or `null` if no span
   * was open. Any still-open tools are treated as ending now (their time counts
   * as tool time), which is exactly the desired behaviour for an abort or a
   * shutdown that races an in-flight tool.
   */
  close(): WaitSpan | null {
    if (this.busyStart === null) return null;
    this.flush();
    const span: WaitSpan = {
      startTs: this.busyStart,
      endTs: this.lastBoundary,
      thinkMs: this.thinkMs,
      toolMs: this.toolMs,
      totalMs: this.thinkMs + this.toolMs,
    };
    this.busyStart = null;
    this.openTools.clear();
    return span;
  }

  /**
   * Attribute the interval since the last boundary to the current mode. The
   * mode is "tool" whenever any tool is open, "think" otherwise — a rule that
   * stays correct across arbitrary nesting because the predicate is constant
   * between two consecutive tool boundaries.
   */
  private flush(): void {
    const t = this.now();
    const dur = t - this.lastBoundary;
    if (dur > 0) {
      if (this.openTools.size > 0) this.toolMs += dur;
      else this.thinkMs += dur;
    }
    this.lastBoundary = t;
  }
}
