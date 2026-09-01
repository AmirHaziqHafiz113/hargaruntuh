import { describe, expect, it } from "vitest";

import { selectPeriodicRecheckCandidates, type DealHubProductRecheckCandidate } from "./periodic-recheck";

function candidate(overrides: Partial<DealHubProductRecheckCandidate> = {}): DealHubProductRecheckCandidate {
  return {
    url: "https://www.example.com/product/a",
    discountPercent: null,
    hasPriorityDealStatus: false,
    lastObservedAt: null,
    ...overrides,
  };
}

describe("selectPeriodicRecheckCandidates — bounded (task item 4)", () => {
  it("never returns more than MAX_DEAL_PRODUCT_RECHECKS_PER_TICK (3) even with many eligible candidates", () => {
    const candidates = Array.from({ length: 24 }, (_, index) =>
      candidate({ url: `https://www.example.com/product/${index}`, discountPercent: index })
    );

    const selected = selectPeriodicRecheckCandidates(candidates);

    expect(selected).toHaveLength(3);
  });

  it("respects a custom, smaller limit", () => {
    const candidates = [candidate({ url: "a" }), candidate({ url: "b" })];

    expect(selectPeriodicRecheckCandidates(candidates, 1)).toHaveLength(1);
  });

  it("returns nothing for a zero/negative limit", () => {
    expect(selectPeriodicRecheckCandidates([candidate()], 0)).toEqual([]);
  });

  it("returns every candidate when there are fewer than the limit", () => {
    expect(selectPeriodicRecheckCandidates([candidate({ url: "a" }), candidate({ url: "b" })])).toHaveLength(2);
  });
});

describe("selectPeriodicRecheckCandidates — priority 1: largest displayed discount", () => {
  it("picks the largest discountPercent first", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/low", discountPercent: 5 }),
      candidate({ url: "https://www.example.com/product/high", discountPercent: 36 }),
      candidate({ url: "https://www.example.com/product/mid", discountPercent: 17 }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/high");
  });

  it("treats a null discount as lower priority than any observed discount", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/none", discountPercent: null }),
      candidate({ url: "https://www.example.com/product/small", discountPercent: 1 }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/small");
  });
});

describe("selectPeriodicRecheckCandidates — priority 2: existing candidate/active deal gets priority", () => {
  it("prefers a product with hasPriorityDealStatus over an equal-discount one without, when discounts tie", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/no-deal", discountPercent: 20, hasPriorityDealStatus: false }),
      candidate({ url: "https://www.example.com/product/has-deal", discountPercent: 20, hasPriorityDealStatus: true }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/has-deal");
  });

  it("discount still outranks deal status when they disagree (priority 1 before priority 2)", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/bigger-discount", discountPercent: 40, hasPriorityDealStatus: false }),
      candidate({ url: "https://www.example.com/product/has-deal", discountPercent: 10, hasPriorityDealStatus: true }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/bigger-discount");
  });
});

describe("selectPeriodicRecheckCandidates — priority 3: oldest detail-page price observation", () => {
  it("prefers the OLDEST observation when discount and deal status both tie", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/fresh", discountPercent: 15, lastObservedAt: "2026-08-30T00:00:00Z" }),
      candidate({ url: "https://www.example.com/product/stale", discountPercent: 15, lastObservedAt: "2026-01-01T00:00:00Z" }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/stale");
  });

  it("treats a never-observed product (null) as older than any observed timestamp", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/observed", discountPercent: 15, lastObservedAt: "2020-01-01T00:00:00Z" }),
      candidate({ url: "https://www.example.com/product/never-observed", discountPercent: 15, lastObservedAt: null }),
    ];

    const selected = selectPeriodicRecheckCandidates(candidates, 1);

    expect(selected[0].url).toBe("https://www.example.com/product/never-observed");
  });
});

describe("selectPeriodicRecheckCandidates — deterministic rotation (task's own explicit requirement)", () => {
  it("produces the identical order for the identical input, every call", () => {
    const candidates = [
      candidate({ url: "https://www.example.com/product/b", discountPercent: 10 }),
      candidate({ url: "https://www.example.com/product/a", discountPercent: 10 }),
      candidate({ url: "https://www.example.com/product/c", discountPercent: 10 }),
    ];

    const first = selectPeriodicRecheckCandidates(candidates, 3).map((c) => c.url);
    const second = selectPeriodicRecheckCandidates([...candidates], 3).map((c) => c.url);

    expect(first).toEqual(second);
    // Full tie on discount/deal-status/observation -> alphabetical url tiebreak.
    expect(first).toEqual([
      "https://www.example.com/product/a",
      "https://www.example.com/product/b",
      "https://www.example.com/product/c",
    ]);
  });

  it("is never affected by the input array's own iteration order (sorted purely by priority fields)", () => {
    const a = candidate({ url: "https://www.example.com/product/a", discountPercent: 30 });
    const b = candidate({ url: "https://www.example.com/product/b", discountPercent: 10 });

    expect(selectPeriodicRecheckCandidates([a, b], 1)[0].url).toBe(a.url);
    expect(selectPeriodicRecheckCandidates([b, a], 1)[0].url).toBe(a.url);
  });

  it("guarantees full rotation over time: rechecking a product refreshes its observation to the FRESHEST, dropping it to the back of the next selection", () => {
    const now = new Date().toISOString();
    const candidates = [
      candidate({ url: "https://www.example.com/product/a", discountPercent: 10, lastObservedAt: "2020-01-01T00:00:00Z" }),
      candidate({ url: "https://www.example.com/product/b", discountPercent: 10, lastObservedAt: "2021-01-01T00:00:00Z" }),
    ];

    const firstTick = selectPeriodicRecheckCandidates(candidates, 1);
    expect(firstTick[0].url).toBe("https://www.example.com/product/a");

    // Simulate the recheck refreshing product a's own observation.
    const afterRecheck = candidates.map((c) => (c.url === firstTick[0].url ? { ...c, lastObservedAt: now } : c));
    const secondTick = selectPeriodicRecheckCandidates(afterRecheck, 1);

    expect(secondTick[0].url).toBe("https://www.example.com/product/b");
  });
});

describe("selectPeriodicRecheckCandidates — eligibility is entirely the caller's own responsibility (never a catalogue crawler)", () => {
  it("only ever selects from the exact candidate pool it was given — an empty pool (e.g. an ordinary catalogue page with no validated hub) yields nothing", () => {
    expect(selectPeriodicRecheckCandidates([])).toEqual([]);
  });
});
