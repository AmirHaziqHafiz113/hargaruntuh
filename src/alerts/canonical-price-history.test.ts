import { describe, expect, it } from "vitest";

import {
  deriveCanonicalProductPriceStates,
  deriveProductPriceStateContext,
  type ListingPriceObservation,
} from "./canonical-price-history";

function obs(listingId: string, price: number, observedAt: string, observationId: number): ListingPriceObservation {
  return { listingId, price, observedAt, observationId };
}

describe("deriveCanonicalProductPriceStates — scenario A: a non-cheapest listing's own drop is NOT a product-level drop", () => {
  it("Shopee 600 -> 590, Lazada stays 550: canonical minimum never leaves 550", () => {
    const observations = [
      obs("shopee", 600, "2026-01-01T00:00:00.000Z", 1),
      obs("lazada", 550, "2026-01-01T00:00:01.000Z", 2),
      obs("shopee", 590, "2026-01-02T00:00:00.000Z", 3),
    ];

    const states = deriveCanonicalProductPriceStates(observations);

    // Two states only: [600] then [550] — the shopee 590 observation never
    // changes the minimum (lazada's 550 is still lower), so it produces NO
    // third state.
    expect(states.map((s) => s.price)).toEqual([600, 550]);

    const context = deriveProductPriceStateContext(states, 550);

    expect(context.previousDistinctPrice).toBe(600);
    // The most recent state change was caused by lazada reaching 550, not
    // by shopee's later, irrelevant 590 observation.
    expect(context.currentStateAnchor).toEqual({ listingId: "lazada", observationId: 2 });
  });
});

describe("deriveCanonicalProductPriceStates — scenario B: the cheapest listing's own drop IS a product-level drop", () => {
  it("Shopee stays 600, Lazada 550 -> 540: canonical minimum drops from 550 to 540", () => {
    const observations = [
      obs("shopee", 600, "2026-01-01T00:00:00.000Z", 1),
      obs("lazada", 550, "2026-01-01T00:00:01.000Z", 2),
      obs("lazada", 540, "2026-01-02T00:00:00.000Z", 3),
    ];

    const states = deriveCanonicalProductPriceStates(observations);

    expect(states.map((s) => s.price)).toEqual([600, 550, 540]);

    const context = deriveProductPriceStateContext(states, 540);

    expect(context.previousDistinctPrice).toBe(550);
    expect(context.currentStateAnchor).toEqual({ listingId: "lazada", observationId: 3 });
  });
});

describe("deriveProductPriceStateContext — scenario C: not a new all-time low", () => {
  it("historical product low 500, current product low 520: 520 is not below 500", () => {
    // "b" set the historical low of 500, then rose again so it no longer
    // holds the minimum; "a" then settles at 520 as the new cheapest.
    const states = deriveCanonicalProductPriceStates([
      obs("a", 600, "2026-01-01T00:00:00.000Z", 1),
      obs("b", 500, "2026-01-02T00:00:00.000Z", 2),
      obs("b", 600, "2026-01-03T00:00:00.000Z", 3),
      obs("a", 520, "2026-01-04T00:00:00.000Z", 4),
    ]);

    const context = deriveProductPriceStateContext(states, 520);

    expect(context.priorAllTimeLow).toBe(500);
    expect(520 < (context.priorAllTimeLow as number)).toBe(false);
  });
});

describe("deriveProductPriceStateContext — scenario D: a genuine new all-time low", () => {
  it("historical product low 500, current product low 490: 490 is a new low", () => {
    const states = deriveCanonicalProductPriceStates([
      obs("a", 600, "2026-01-01T00:00:00.000Z", 1),
      obs("b", 500, "2026-01-02T00:00:00.000Z", 2),
      obs("a", 490, "2026-01-03T00:00:00.000Z", 3),
    ]);

    const context = deriveProductPriceStateContext(states, 490);

    expect(context.priorAllTimeLow).toBe(500);
    expect(490 < (context.priorAllTimeLow as number)).toBe(true);
  });
});

describe("deriveProductPriceStateContext — scenario E: first product observation is neither a drop nor a new low", () => {
  it("a single observation produces no comparable history", () => {
    const states = deriveCanonicalProductPriceStates([obs("a", 500, "2026-01-01T00:00:00.000Z", 1)]);

    expect(states).toHaveLength(1);

    const context = deriveProductPriceStateContext(states, 500);

    expect(context.previousDistinctPrice).toBeNull();
    expect(context.priorAllTimeLow).toBeNull();
    // Still a valid anchor — a genuine (if history-less) observation.
    expect(context.currentStateAnchor).toEqual({ listingId: "a", observationId: 1 });
  });
});

describe("deriveCanonicalProductPriceStates — scenario F: the cheapest marketplace changes but the canonical minimum does not", () => {
  it("Lazada matches Shopee's price, then Shopee rises: the minimum stays 550 throughout, just held by a different listing", () => {
    const observations = [
      obs("shopee", 550, "2026-01-01T00:00:00.000Z", 1),
      obs("lazada", 600, "2026-01-01T00:00:01.000Z", 2),
      obs("lazada", 550, "2026-01-02T00:00:00.000Z", 3),
      obs("shopee", 700, "2026-01-03T00:00:00.000Z", 4),
    ];

    const states = deriveCanonicalProductPriceStates(observations);

    // Only ONE state: [550] — lazada's 600 never becomes the min (shopee's
    // 550 already holds it), lazada's later 550 matches the existing min
    // (no change), and shopee's 700 doesn't move the min either (lazada's
    // 550 still holds it). No trigger anywhere in this sequence.
    expect(states.map((s) => s.price)).toEqual([550]);

    const context = deriveProductPriceStateContext(states, 550);

    expect(context.previousDistinctPrice).toBeNull();
    expect(context.priorAllTimeLow).toBeNull();
  });
});

describe("deriveProductPriceStateContext — repeated same product-low state does not trigger", () => {
  it("two listings independently reaching the same already-current minimum produces no new state", () => {
    const states = deriveCanonicalProductPriceStates([
      obs("a", 500, "2026-01-01T00:00:00.000Z", 1),
      obs("b", 500, "2026-01-02T00:00:00.000Z", 2),
    ]);

    // Both observations settle on the same minimum (500) — one state only.
    expect(states.map((s) => s.price)).toEqual([500]);
  });
});

describe("deriveProductPriceStateContext — distrust stale history", () => {
  it("returns nulls when the derived series does not agree with the live current price", () => {
    const states = deriveCanonicalProductPriceStates([obs("a", 600, "2026-01-01T00:00:00.000Z", 1)]);

    // Live price says 550, but history hasn't caught up yet.
    const context = deriveProductPriceStateContext(states, 550);

    expect(context).toEqual({ previousDistinctPrice: null, priorAllTimeLow: null, currentStateAnchor: null });
  });

  it("returns nulls for an empty state series", () => {
    expect(deriveProductPriceStateContext([], 500)).toEqual({
      previousDistinctPrice: null,
      priorAllTimeLow: null,
      currentStateAnchor: null,
    });
  });
});
