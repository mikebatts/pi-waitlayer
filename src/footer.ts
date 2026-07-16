/**
 * Live footer controller.
 *
 * During a busy span of at least `MIN_VISIBLE_MS` it renders one quiet status
 * line: `◔ waiting 12s · today 14m`, updated on each ~1Hz tick. When the agent
 * goes idle the line is not cleared immediately — a gap shorter than
 * `HYSTERESIS_MS` is treated as part of the same wait, so brief think/tool
 * transitions don't flicker the footer on and off.
 *
 * Pure controller: it never touches the terminal directly. It calls the
 * injected `setStatus(text | undefined)` and reads the clock and today's
 * completed total through injected functions.
 */

import { fmtShort } from "./report.ts";

export const MIN_VISIBLE_MS = 2000;
export const HYSTERESIS_MS = 1000;

const FRAMES = ["◔", "◑", "◕", "●"];

export interface FooterDeps {
  now: () => number;
  /** Completed (ledgered) wait ms for today, excluding the in-flight span. */
  todayBaseMs: () => number;
  /** Render or clear the footer line. */
  setStatus: (text: string | undefined) => void;
}

export class FooterController {
  private spanStart: number | null = null;
  private idleSince: number | null = null;
  private frame = 0;
  private visible = false;

  constructor(private readonly deps: FooterDeps) {}

  /** The agent became busy (agent_start / turn_start). */
  onBusy(): void {
    const t = this.deps.now();
    if (this.spanStart === null) {
      this.spanStart = t;
    } else if (this.idleSince !== null && t - this.idleSince >= HYSTERESIS_MS) {
      // The idle gap outlived the hysteresis window: this is a new wait.
      this.spanStart = t;
    }
    // Otherwise keep the existing start — a continuation of the same wait.
    this.idleSince = null;
  }

  /** The agent went idle (span closed). Starts the hysteresis countdown. */
  onIdle(): void {
    if (this.spanStart === null) return;
    this.idleSince = this.deps.now();
  }

  /** Periodic tick; drives the visible countdown and deferred clear. */
  tick(): void {
    if (this.spanStart === null) return;
    const t = this.deps.now();

    if (this.idleSince !== null && t - this.idleSince >= HYSTERESIS_MS) {
      this.clear();
      return;
    }

    const elapsed = t - this.spanStart;
    if (elapsed < MIN_VISIBLE_MS) return;

    const glyph = FRAMES[this.frame % FRAMES.length];
    this.frame++;
    const today = this.deps.todayBaseMs() + elapsed;
    this.deps.setStatus(`${glyph} waiting ${fmtShort(elapsed)} · today ${fmtShort(today)}`);
    this.visible = true;
  }

  /** Force the footer off (used on shutdown). */
  clear(): void {
    this.spanStart = null;
    this.idleSince = null;
    this.frame = 0;
    if (this.visible) {
      this.deps.setStatus(undefined);
      this.visible = false;
    }
  }
}
