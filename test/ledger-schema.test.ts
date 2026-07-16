import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ALLOWED_EVENT_KEYS,
  appendEvents,
  buildEvent,
  ledgerPath,
  readEvents,
  serializeEvent,
  sessionHash,
  spanToEvents,
} from "../src/ledger.ts";
import type { WaitSpan } from "../src/waits.ts";

/**
 * Content-bearing field names that must NEVER appear in a serialized event.
 * If someone adds `prompt`, `args`, `path`, etc. to the schema, this test fails.
 */
const BANNED_KEYS = [
  "prompt",
  "content",
  "text",
  "message",
  "path",
  "file",
  "filename",
  "args",
  "arguments",
  "input",
  "output",
  "result",
  "command",
  "cwd",
  "code",
  "name",
  "toolName",
  "url",
  "user",
];

const sample = buildEvent({ ts: 1_700_000_000_000, session: "abc123def456", ms: 1234, kind: "think", model: "claude-opus-4" });

describe("ledger event schema (privacy by construction)", () => {
  it("buildEvent yields exactly the allowed keys, in canonical order", () => {
    expect(Object.keys(sample)).toEqual([...ALLOWED_EVENT_KEYS]);
  });

  it("serialized events contain only the allowlist and no content-bearing fields", () => {
    const parsed = JSON.parse(serializeEvent(sample)) as Record<string, unknown>;
    const keys = Object.keys(parsed).sort();
    expect(keys).toEqual([...ALLOWED_EVENT_KEYS].sort());
    for (const banned of BANNED_KEYS) {
      expect(parsed).not.toHaveProperty(banned);
    }
  });

  it("every persisted ledger line carries only allowed keys (grep-style)", () => {
    const dir = mkdtempSync(join(tmpdir(), "waitlayer-"));
    try {
      const events = [
        buildEvent({ ts: 1, session: "s", ms: 10, kind: "think", model: "m" }),
        buildEvent({ ts: 2, session: "s", ms: 20, kind: "tool", model: "m" }),
      ];
      appendEvents(events, dir);
      const raw = readFileSync(ledgerPath(dir), "utf8").trim().split("\n");
      expect(raw).toHaveLength(2);
      for (const line of raw) {
        const keys = Object.keys(JSON.parse(line));
        for (const key of keys) {
          expect(ALLOWED_EVENT_KEYS as readonly string[]).toContain(key);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("sessionHash is opaque, stable, and 12 hex chars", () => {
    const h = sessionHash("/home/alice/.pi/sessions/deadbeef.jsonl");
    expect(h).toMatch(/^[0-9a-f]{12}$/);
    expect(h).toBe(sessionHash("/home/alice/.pi/sessions/deadbeef.jsonl"));
    expect(h).not.toContain("alice");
  });

  it("spanToEvents emits one event per non-zero kind", () => {
    const span: WaitSpan = { startTs: 0, endTs: 900, thinkMs: 400, toolMs: 500, totalMs: 900 };
    const evs = spanToEvents(span, { session: "s", model: "m" });
    expect(evs.map((e) => e.kind)).toEqual(["think", "tool"]);
    expect(evs.map((e) => e.ms)).toEqual([400, 500]);

    const thinkOnly: WaitSpan = { startTs: 0, endTs: 100, thinkMs: 100, toolMs: 0, totalMs: 100 };
    expect(spanToEvents(thinkOnly, { session: "s", model: "m" })).toHaveLength(1);
  });
});

describe("ledger persistence", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "waitlayer-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("round-trips appended events", () => {
    const events = [
      buildEvent({ ts: 1, session: "s", ms: 10, kind: "think", model: "m" }),
      buildEvent({ ts: 2, session: "s", ms: 20, kind: "tool", model: "n" }),
    ];
    appendEvents(events, dir);
    appendEvents([buildEvent({ ts: 3, session: "s", ms: 5, kind: "think", model: "m" })], dir);
    expect(readEvents(dir)).toEqual([...events, buildEvent({ ts: 3, session: "s", ms: 5, kind: "think", model: "m" })]);
  });

  it("returns empty for a missing ledger and skips malformed lines", () => {
    expect(readEvents(dir)).toEqual([]);
    appendEvents([buildEvent({ ts: 1, session: "s", ms: 10, kind: "think", model: "m" })], dir);
    // corrupt the file with junk lines
    const p = ledgerPath(dir);
    const good = readFileSync(p, "utf8");
    writeFileSync(p, good + "not json\n{}\n");
    expect(readEvents(dir)).toHaveLength(1);
  });
});
