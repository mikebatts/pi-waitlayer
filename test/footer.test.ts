import { describe, expect, it } from "vitest";
import { FooterController, HYSTERESIS_MS, MIN_VISIBLE_MS } from "../src/footer.ts";

function harness(todayBaseMs = 0) {
  const c = { t: 0 };
  const statuses: (string | undefined)[] = [];
  const footer = new FooterController({
    now: () => c.t,
    todayBaseMs: () => todayBaseMs,
    setStatus: (s) => statuses.push(s),
  });
  return {
    footer,
    statuses,
    at: (t: number) => (c.t = t),
    last: () => statuses[statuses.length - 1],
  };
}

describe("FooterController", () => {
  it("stays silent below the minimum visible duration", () => {
    const h = harness();
    h.footer.onBusy();
    h.at(MIN_VISIBLE_MS - 1);
    h.footer.tick();
    expect(h.statuses).toHaveLength(0);
  });

  it("shows a quiet waiting line once past the threshold", () => {
    const h = harness(60_000); // 1m already today
    h.footer.onBusy();
    h.at(12_000);
    h.footer.tick();
    expect(h.last()).toContain("waiting 12s");
    expect(h.last()).toContain("today"); // 60s base + 12s in-flight
  });

  it("does not flicker across a sub-second idle gap (hysteresis)", () => {
    const h = harness();
    h.footer.onBusy(); // span starts at t=0
    h.at(3000);
    h.footer.tick();
    expect(h.last()).toContain("waiting 3s");

    // brief idle, then busy again within the hysteresis window
    h.footer.onIdle();
    h.at(3500);
    h.footer.onBusy(); // continuation — same span
    h.at(5000);
    h.footer.tick();
    // elapsed measured from original start (5s), not reset
    expect(h.last()).toContain("waiting 5s");
    expect(h.statuses).not.toContain(undefined); // never cleared
  });

  it("clears after an idle gap longer than the hysteresis window", () => {
    const h = harness();
    h.footer.onBusy();
    h.at(3000);
    h.footer.tick();
    h.footer.onIdle();
    h.at(3000 + HYSTERESIS_MS);
    h.footer.tick();
    expect(h.last()).toBeUndefined(); // cleared
  });

  it("resets the span after a long idle gap", () => {
    const h = harness();
    h.footer.onBusy();
    h.at(3000);
    h.footer.tick();
    h.footer.onIdle();
    h.at(4000);
    h.footer.tick(); // 1Hz timer clears once past the hysteresis window
    expect(h.last()).toBeUndefined();
    h.at(10_000);
    h.footer.onBusy(); // new span starts at 10_000
    h.at(11_000);
    h.footer.tick(); // only 1s into the new span → below threshold, silent
    expect(h.last()).toBeUndefined();
  });

  it("clear() turns the line off when visible", () => {
    const h = harness();
    h.footer.onBusy();
    h.at(3000);
    h.footer.tick();
    expect(h.last()).toContain("waiting");
    h.footer.clear();
    expect(h.last()).toBeUndefined();
  });
});
