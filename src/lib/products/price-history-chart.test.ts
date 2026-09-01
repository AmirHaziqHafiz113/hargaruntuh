import { describe, expect, it } from "vitest";

import { collapseToChartStates } from "./price-history-chart";
import type { RawPriceObservation } from "@/pricing/types";

function obs(id: number, price: number, observedAt: string): RawPriceObservation {
  return { id, price, observedAt };
}

describe("collapseToChartStates — ordering", () => {
  it("returns states in chronological (oldest-first) order regardless of input order", () => {
    const states = collapseToChartStates([
      obs(1, 100, "2026-01-03T00:00:00Z"),
      obs(2, 90, "2026-01-01T00:00:00Z"),
      obs(3, 80, "2026-01-02T00:00:00Z"),
    ]);

    expect(states.map((s) => s.observedAt)).toEqual([
      "2026-01-01T00:00:00Z",
      "2026-01-02T00:00:00Z",
      "2026-01-03T00:00:00Z",
    ]);
  });

  it("breaks a tied observedAt by ascending id", () => {
    const states = collapseToChartStates([
      obs(2, 90, "2026-01-01T00:00:00Z"),
      obs(1, 100, "2026-01-01T00:00:00Z"),
    ]);

    expect(states.map((s) => s.price)).toEqual([100, 90]);
  });
});

describe("collapseToChartStates — collapsing duplicates", () => {
  it("collapses consecutive observations sharing the same price into one state", () => {
    const states = collapseToChartStates([
      obs(1, 100, "2026-01-01T00:00:00Z"),
      obs(2, 100, "2026-01-02T00:00:00Z"),
      obs(3, 100, "2026-01-03T00:00:00Z"),
    ]);

    expect(states).toHaveLength(1);
    expect(states[0]).toEqual({ price: 100, observedAt: "2026-01-01T00:00:00Z" });
  });

  it("keeps a state that repeats non-consecutively as a separate entry (899 -> 649 -> 899)", () => {
    const states = collapseToChartStates([
      obs(1, 899, "2026-01-01T00:00:00Z"),
      obs(2, 649, "2026-01-02T00:00:00Z"),
      obs(3, 899, "2026-01-03T00:00:00Z"),
    ]);

    expect(states.map((s) => s.price)).toEqual([899, 649, 899]);
  });

  it("keeps the FIRST timestamp of a run of duplicates, not the last", () => {
    const states = collapseToChartStates([
      obs(1, 50, "2026-01-01T00:00:00Z"),
      obs(2, 50, "2026-01-05T00:00:00Z"),
    ]);

    expect(states[0].observedAt).toBe("2026-01-01T00:00:00Z");
  });
});

describe("collapseToChartStates — size handling", () => {
  it("handles zero observations", () => {
    expect(collapseToChartStates([])).toEqual([]);
  });

  it("handles a single observation", () => {
    const states = collapseToChartStates([obs(1, 42, "2026-01-01T00:00:00Z")]);

    expect(states).toEqual([{ price: 42, observedAt: "2026-01-01T00:00:00Z" }]);
  });

  it("handles many observations, collapsing to exactly the number of real price changes", () => {
    const start = Date.parse("2026-01-01T00:00:00Z");
    const raw = Array.from({ length: 50 }, (_, index) =>
      obs(index, index % 2 === 0 ? 100 : 105, new Date(start + index * 3_600_000).toISOString())
    );

    const states = collapseToChartStates(raw);

    // Every consecutive pair alternates, so every raw observation is its own state.
    expect(states).toHaveLength(50);
    expect(states.every((s) => s.price === 100 || s.price === 105)).toBe(true);
  });
});
