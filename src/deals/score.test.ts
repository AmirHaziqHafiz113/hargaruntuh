import { describe, expect, it } from "vitest";

import { assessDeal, findPreviousDistinctPrice } from "./score";
import type { PriceObservation } from "./types";

function observation(id: number, price: number, observedAt: string): PriceObservation {
  return { id, price, observedAt };
}

describe("findPreviousDistinctPrice — the observed-price rule (task item 3/4)", () => {
  it("returns null for a listing's first-ever observation — never creates a deal from a single data point", () => {
    // A single observation, matching the current price — there is nothing to compare against yet.
    const observations = [observation(1, 599, "2026-01-02T00:00:00Z")];

    expect(findPreviousDistinctPrice(observations, 599)).toBeNull();
  });

  it("returns null when the same price has been observed twice with no distinct value in between", () => {
    const observations = [
      observation(2, 599, "2026-01-03T00:00:00Z"),
      observation(1, 599, "2026-01-02T00:00:00Z"),
    ];

    expect(findPreviousDistinctPrice(observations, 599)).toBeNull();
  });

  it("returns the immediately preceding DISTINCT observed price for a genuine second, later drop", () => {
    // First crawl: 699. Second, later crawl: 599 (a real drop).
    const observations = [
      observation(2, 599, "2026-01-05T00:00:00Z"),
      observation(1, 699, "2026-01-02T00:00:00Z"),
    ];

    expect(findPreviousDistinctPrice(observations, 599)).toBe(699);
  });

  it("never even accepts a reference/RRP price as an observation — its input shape has no such field", () => {
    // PriceObservation carries only { id, price, observedAt } — a retailer's
    // crossed-out/RRP price is never part of this history at all, by type,
    // not merely by convention. This test documents that structural
    // guarantee rather than exercising a runtime branch.
    const observation1: PriceObservation = { id: 1, price: 599, observedAt: "2026-01-02T00:00:00Z" };

    expect(Object.keys(observation1)).toEqual(["id", "price", "observedAt"]);
  });
});

describe("assessDeal — unaffected by source; the website policy is applied elsewhere (source-policy.ts)", () => {
  it("qualifies a drop that clears both thresholds and scores it high enough to reach 'active' (before any source policy is applied)", () => {
    const result = assessDeal({ currentPrice: 400, previousPrice: 699, rating: 4.5, reviewCount: 500 });

    expect(result.qualifies).toBe(true);
    expect(result.status).toBe("active");
  });

  it("does not qualify a drop below both thresholds", () => {
    const result = assessDeal({ currentPrice: 695, previousPrice: 699, rating: null, reviewCount: null });

    expect(result.qualifies).toBe(false);
    expect(result.status).toBeNull();
  });
});
