import { describe, expect, it } from "vitest";

import { dealQualification } from "@/deals/config";

import { passesCheapDealFilter } from "./deal-filter";

describe("passesCheapDealFilter — trustworthy discount reaches the deterministic filter (task item 5/14)", () => {
  it("passes a genuine discount that clears the discount-percent threshold", () => {
    const result = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129 });

    expect(result.passes).toBe(true);
    expect(result.discountPercent).toBeGreaterThanOrEqual(dealQualification.minDiscountPercent);
    expect(result.evidenceType).toBe("RETAILER_REFERENCE");
  });

  it("passes on savings alone (OR, not AND) even when the discount percent is well below the percent threshold", () => {
    // RM10 off a RM1000 item: only a 1% discount (below minDiscountPercent)
    // but the absolute saving alone clears minSavingsAmount — item 5's own
    // explicit OR requirement.
    const result = passesCheapDealFilter({ currentPrice: 990, referencePrice: 1000 });

    expect(result.discountPercent).toBe(1);
    expect(result.discountPercent).toBeLessThan(dealQualification.minDiscountPercent);
    expect(result.savingsAmount).toBe(10);
    expect(result.savingsAmount).toBeGreaterThanOrEqual(dealQualification.minSavingsAmount);
    expect(result.passes).toBe(true);
  });

  it("rejects a discount below BOTH thresholds", () => {
    // ~2% off, RM2 savings — clears neither dealQualification threshold.
    const result = passesCheapDealFilter({ currentPrice: 98, referencePrice: 100 });

    expect(result.passes).toBe(false);
  });
});

describe("passesCheapDealFilter — fake/installment/reference noise rejected (task item 14)", () => {
  it("rejects when there is no reference price at all (e.g. an installment amount, never a was-price)", () => {
    const result = passesCheapDealFilter({ currentPrice: 1999, referencePrice: null });

    expect(result).toEqual({
      passes: false,
      discountPercent: null,
      savingsAmount: null,
      evidenceType: null,
      reason: "NO_REFERENCE_OR_PREVIOUS_PRICE",
      facts: { currentPrice: 1999, referencePrice: null, previousObservedPrice: null },
    });
  });

  it("rejects when current price is missing (unobservable)", () => {
    const result = passesCheapDealFilter({ currentPrice: null, referencePrice: 129 });

    expect(result.passes).toBe(false);
    expect(result.reason).toBe("NO_CURRENT_PRICE");
  });

  it("rejects a reference price that is not actually higher than current (no real discount)", () => {
    const equal = passesCheapDealFilter({ currentPrice: 100, referencePrice: 100 });
    const inverted = passesCheapDealFilter({ currentPrice: 120, referencePrice: 100 });

    expect(equal.passes).toBe(false);
    expect(equal.reason).toBe("CURRENT_NOT_BELOW_REFERENCE");
    expect(inverted.passes).toBe(false);
    expect(inverted.reason).toBe("CURRENT_NOT_BELOW_REFERENCE");
  });

  it("rejects a non-finite or non-positive reference price as if no reference existed at all", () => {
    const zero = passesCheapDealFilter({ currentPrice: 50, referencePrice: 0 });
    const nan = passesCheapDealFilter({ currentPrice: 50, referencePrice: Number.NaN });

    expect(zero.passes).toBe(false);
    expect(zero.reason).toBe("NO_REFERENCE_OR_PREVIOUS_PRICE");
    expect(nan.passes).toBe(false);
    expect(nan.reason).toBe("NO_REFERENCE_OR_PREVIOUS_PRICE");
  });

  it("rejects a genuine but below-both-thresholds drop as BELOW_THRESHOLD, and still reports the actual computed shortfall", () => {
    // ~2% off, RM2 savings — clears neither dealQualification threshold.
    const result = passesCheapDealFilter({ currentPrice: 98, referencePrice: 100 });

    expect(result.passes).toBe(false);
    expect(result.reason).toBe("BELOW_THRESHOLD");
    expect(result.discountPercent).toBe(2);
    expect(result.savingsAmount).toBe(2);
  });
});

describe("passesCheapDealFilter — first retailer RRP observation does not activate a deal (task item 9/14)", () => {
  it("only ever reports whether a candidate is worth a deeper look — it has no concept of deals.status at all", () => {
    const result = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129 });

    expect(result).not.toHaveProperty("status");
    expect(result).not.toHaveProperty("activated");
    expect(Object.keys(result).sort()).toEqual(["discountPercent", "evidenceType", "facts", "passes", "reason", "savingsAmount"]);
  });
});

describe("passesCheapDealFilter — Path A: Cheapskit's own observed price drop (Step 1 Part 6/7)", () => {
  it("qualifies purely from previousObservedPrice, with no detail-page reference price at all (price-hidden hub)", () => {
    const result = passesCheapDealFilter({ currentPrice: 3199, referencePrice: null, previousObservedPrice: 4999 });

    expect(result.passes).toBe(true);
    expect(result.evidenceType).toBe("OBSERVED_DROP");
    expect(result.discountPercent).toBeCloseTo(36, 0);
    expect(result.savingsAmount).toBe(1800);
  });

  it("Path A is preferred over Path B when both would otherwise qualify", () => {
    const result = passesCheapDealFilter({ currentPrice: 3199, referencePrice: 4999, previousObservedPrice: 4999 });

    expect(result.evidenceType).toBe("OBSERVED_DROP");
  });

  it("falls back to Path B when Path A does not qualify (previousObservedPrice not actually higher)", () => {
    const result = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129, previousObservedPrice: 90 });

    expect(result.passes).toBe(true);
    expect(result.evidenceType).toBe("RETAILER_REFERENCE");
  });

  it("omitting previousObservedPrice entirely preserves pre-Step-1 Path-B-only behavior", () => {
    const withUndefined = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129 });
    const withNull = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129, previousObservedPrice: null });

    expect(withUndefined).toEqual(withNull);
    expect(withUndefined.evidenceType).toBe("RETAILER_REFERENCE");
  });

  it("rejects when neither path clears the threshold", () => {
    const result = passesCheapDealFilter({ currentPrice: 98, referencePrice: 100, previousObservedPrice: 99 });

    expect(result.passes).toBe(false);
    expect(result.evidenceType).toBeNull();
    expect(result.reason).toBe("BELOW_THRESHOLD");
  });
});

describe("passesCheapDealFilter — rejection reason taxonomy (production-diagnosis follow-up)", () => {
  it("NO_CURRENT_PRICE takes priority over everything else", () => {
    const result = passesCheapDealFilter({ currentPrice: null, referencePrice: null, previousObservedPrice: null });

    expect(result.reason).toBe("NO_CURRENT_PRICE");
  });

  it("NO_REFERENCE_OR_PREVIOUS_PRICE when both evidence sources are absent (the likely production cold-start cause)", () => {
    const result = passesCheapDealFilter({ currentPrice: 3199, referencePrice: null, previousObservedPrice: null });

    expect(result.reason).toBe("NO_REFERENCE_OR_PREVIOUS_PRICE");
  });

  it("CURRENT_NOT_BELOW_REFERENCE when a usable reference exists but current price is not genuinely lower", () => {
    const result = passesCheapDealFilter({ currentPrice: 3199, referencePrice: 3199, previousObservedPrice: null });

    expect(result.reason).toBe("CURRENT_NOT_BELOW_REFERENCE");
  });

  it("facts echoes the exact inputs verbatim, including on a passing result", () => {
    const result = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129, previousObservedPrice: 200 });

    expect(result.facts).toEqual({ currentPrice: 89, referencePrice: 129, previousObservedPrice: 200 });
    expect(result.reason).toBeNull();
  });
});

describe("passesCheapDealFilter — availability precedence (currentPrice=null diagnosis follow-up Part 8)", () => {
  it("UNAVAILABLE takes priority over NO_CURRENT_PRICE — a definitively out-of-stock product is rejected before any price evidence is evaluated", () => {
    const result = passesCheapDealFilter({ currentPrice: null, referencePrice: null, availability: "out_of_stock" });

    expect(result.passes).toBe(false);
    expect(result.reason).toBe("UNAVAILABLE");
  });

  it("UNAVAILABLE takes priority even when the product otherwise has a genuine qualifying discount — never spend AI/deal math on an out-of-stock product", () => {
    const result = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129, availability: "out_of_stock" });

    expect(result.passes).toBe(false);
    expect(result.reason).toBe("UNAVAILABLE");
  });

  it("in_stock never triggers UNAVAILABLE — falls through to normal price evaluation", () => {
    const result = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129, availability: "in_stock" });

    expect(result.passes).toBe(true);
    expect(result.reason).toBeNull();
  });

  it("omitting availability entirely preserves pre-Part-8 behavior (never rejects on availability grounds)", () => {
    const withUndefined = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129 });
    const withUnknown = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129, availability: "unknown" });

    expect(withUndefined.passes).toBe(true);
    expect(withUnknown.passes).toBe(true);
  });

  it("preorder/backorder are NOT treated as definitively unavailable — only out_of_stock is", () => {
    const preorder = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129, availability: "preorder" });
    const backorder = passesCheapDealFilter({ currentPrice: 89, referencePrice: 129, availability: "backorder" });

    expect(preorder.reason).toBeNull();
    expect(backorder.reason).toBeNull();
  });
});
