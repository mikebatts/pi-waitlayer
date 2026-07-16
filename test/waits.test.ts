import { describe, expect, it } from "vitest";
import { WaitTracker } from "../src/waits.ts";

/** A hand-cranked clock: deterministic, no fake timers needed. */
function clock() {
  const c = { t: 0 };
  return { now: () => c.t, set: (v: number) => (c.t = v), advance: (d: number) => (c.t += d) };
}

describe("WaitTracker", () => {
  it("attributes a think-only span entirely to think", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    w.startBusy();
    k.set(1000);
    const span = w.close();
    expect(span).toEqual({ startTs: 0, endTs: 1000, thinkMs: 1000, toolMs: 0, totalMs: 1000 });
  });

  it("splits think and tool around a single tool call", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    w.startBusy(); // t=0
    k.set(200);
    w.startTool("a");
    k.set(700);
    w.endTool("a");
    k.set(900);
    const span = w.close();
    expect(span).toMatchObject({ thinkMs: 400, toolMs: 500, totalMs: 900 });
  });

  it("counts overlapping/nested tools as continuous tool time", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    w.startBusy(); // t=0
    k.set(100);
    w.startTool("a");
    k.set(200);
    w.startTool("b"); // nested
    k.set(400);
    w.endTool("a"); // b still open
    k.set(600);
    w.endTool("b");
    k.set(700);
    const span = w.close();
    // tool is busy continuously from 100..600
    expect(span).toMatchObject({ thinkMs: 200, toolMs: 500 });
  });

  it("closes an open tool at span close (missing tool_end / shutdown mid-run)", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    w.startBusy();
    k.set(100);
    w.startTool("a"); // never ends
    k.set(500);
    const span = w.close();
    expect(span).toMatchObject({ thinkMs: 100, toolMs: 400, totalMs: 500 });
  });

  it("treats abort as a close and yields nothing on a second close", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    w.startBusy();
    k.set(300);
    expect(w.close()).toMatchObject({ totalMs: 300 }); // abort
    expect(w.close()).toBeNull();
  });

  it("ignores events while idle", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    w.startTool("a");
    w.endTool("a");
    expect(w.busy).toBe(false);
    expect(w.close()).toBeNull();
  });

  it("keeps startBusy idempotent", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    w.startBusy(); // t=0
    k.set(50);
    w.startBusy(); // ignored, start stays at 0
    k.set(100);
    expect(w.close()).toMatchObject({ startTs: 0, totalMs: 100 });
  });

  it("peek() snapshots the in-flight span without mutating it", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    expect(w.peek()).toBeNull(); // idle
    w.startBusy(); // t=0
    k.set(200);
    w.startTool("a");
    k.set(700);
    // mid-run: 200ms think + 500ms tool so far, tool still open
    expect(w.peek()).toMatchObject({ thinkMs: 200, toolMs: 500, totalMs: 700 });
    // peeking must not disturb accrual — advancing and closing yields the full span
    k.set(900);
    w.endTool("a");
    k.set(1000);
    expect(w.close()).toMatchObject({ thinkMs: 300, toolMs: 700, totalMs: 1000 });
  });

  it("ignores an end for an unknown tool id", () => {
    const k = clock();
    const w = new WaitTracker(k.now);
    w.startBusy();
    k.set(100);
    w.endTool("ghost"); // no effect
    k.set(300);
    expect(w.close()).toMatchObject({ thinkMs: 300, toolMs: 0 });
  });
});
