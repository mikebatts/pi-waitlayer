/**
 * The ledger: an append-only JSONL log of wait events.
 *
 * Privacy is a structural property, not a promise. A ledger event has exactly
 * the keys in `ALLOWED_EVENT_KEYS` and nothing else — no prompt, no code, no
 * paths, no tool arguments. `buildEvent` is the only constructor and it can only
 * produce those keys; the banned-fields test locks this down.
 */

import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { WaitKind, WaitSpan } from "./waits.ts";

export const LEDGER_VERSION = 1 as const;

/** The complete, fixed set of keys a ledger event may ever contain. */
export const ALLOWED_EVENT_KEYS = [
  "v",
  "ts",
  "session",
  "event",
  "ms",
  "kind",
  "model",
] as const;

export interface LedgerEvent {
  /** Schema version. */
  v: typeof LEDGER_VERSION;
  /** Epoch ms the event was recorded. */
  ts: number;
  /** First 12 hex of sha256(session file path). Opaque, non-reversible. */
  session: string;
  /** Discriminator; always "wait" for now. */
  event: "wait";
  /** Attributed wait time in whole milliseconds. */
  ms: number;
  /** What the wait was spent on. */
  kind: WaitKind;
  /** Model id string, or "unknown". */
  model: string;
}

/** Directory holding the ledger. Overridable via `PI_WAITLAYER_DIR` (tests). */
export function ledgerDir(): string {
  return process.env.PI_WAITLAYER_DIR ?? join(homedir(), ".pi", "waitlayer");
}

export function ledgerPath(dir: string = ledgerDir()): string {
  return join(dir, "ledger.jsonl");
}

/** Opaque, non-reversible session key derived from the session file path. */
export function sessionHash(sessionFilePath: string): string {
  return createHash("sha256").update(sessionFilePath).digest("hex").slice(0, 12);
}

/**
 * The single event constructor. Only allowed keys are settable — a field like
 * `prompt` or `args` cannot be introduced here without changing this signature,
 * which the banned-fields test would catch.
 */
export function buildEvent(input: {
  ts: number;
  session: string;
  ms: number;
  kind: WaitKind;
  model: string;
}): LedgerEvent {
  return {
    v: LEDGER_VERSION,
    ts: input.ts,
    session: input.session,
    event: "wait",
    ms: input.ms,
    kind: input.kind,
    model: input.model,
  };
}

/** Convert a completed span into 0–2 events (one per non-zero kind). */
export function spanToEvents(
  span: WaitSpan,
  opts: { session: string; model: string; ts?: number },
): LedgerEvent[] {
  const ts = opts.ts ?? span.endTs;
  const out: LedgerEvent[] = [];
  if (span.thinkMs > 0) {
    out.push(
      buildEvent({ ts, session: opts.session, ms: Math.round(span.thinkMs), kind: "think", model: opts.model }),
    );
  }
  if (span.toolMs > 0) {
    out.push(
      buildEvent({ ts, session: opts.session, ms: Math.round(span.toolMs), kind: "tool", model: opts.model }),
    );
  }
  return out;
}

/** Serialize one event with canonical key order. */
export function serializeEvent(e: LedgerEvent): string {
  return JSON.stringify(e);
}

/**
 * Append events to the ledger. A single `appendFileSync` with the default `a`
 * flag is an O_APPEND write, which the OS keeps atomic per call for the small
 * payloads we produce — no partial-line interleaving with a concurrent pi.
 */
export function appendEvents(events: LedgerEvent[], dir: string = ledgerDir()): void {
  if (events.length === 0) return;
  mkdirSync(dir, { recursive: true });
  const payload = events.map(serializeEvent).join("\n") + "\n";
  appendFileSync(ledgerPath(dir), payload, { encoding: "utf8" });
}

function isLedgerEvent(o: unknown): o is LedgerEvent {
  if (typeof o !== "object" || o === null) return false;
  const e = o as Record<string, unknown>;
  return (
    e.v === LEDGER_VERSION &&
    e.event === "wait" &&
    typeof e.ts === "number" &&
    typeof e.ms === "number" &&
    typeof e.session === "string" &&
    typeof e.model === "string" &&
    (e.kind === "think" || e.kind === "tool")
  );
}

/** Read and parse the ledger, skipping any malformed or foreign lines. */
export function readEvents(dir: string = ledgerDir()): LedgerEvent[] {
  let raw: string;
  try {
    raw = readFileSync(ledgerPath(dir), "utf8");
  } catch {
    return [];
  }
  const out: LedgerEvent[] = [];
  for (const line of raw.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try {
      const obj: unknown = JSON.parse(s);
      if (isLedgerEvent(obj)) out.push(obj);
    } catch {
      /* skip malformed line */
    }
  }
  return out;
}
