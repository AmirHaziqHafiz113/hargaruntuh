import { describe, expect, it } from "vitest";

import { calculateMerchandisingPriority } from "./merchandising-priority";

function baseInput(overrides: Partial<Parameters<typeof calculateMerchandisingPriority>[0]> = {}) {
  return {
    dealScore: 70,
    affiliateAvailable: false,
    freshnessHours: 24,
    discountPercent: 30,
    savingsAmount: 100,
    ...overrides,
  };
}

describe("calculateMerchandisingPriority — commercial priority, separate from deal quality (task section 9)", () => {
  it("gives an affiliate-available deal a strictly higher priority than an otherwise-identical non-affiliate deal", () => {
    const withAffiliate = calculateMerchandisingPriority(baseInput({ affiliateAvailable: true }));
    const withoutAffiliate = calculateMerchandisingPriority(baseInput({ affiliateAvailable: false }));

    expect(withAffiliate).toBeGreaterThan(withoutAffiliate);
  });

  it("gives a fresher deal a strictly higher priority than an otherwise-identical stale one", () => {
    const fresh = calculateMerchandisingPriority(baseInput({ freshnessHours: 1 }));
    const stale = calculateMerchandisingPriority(baseInput({ freshnessHours: 200 }));

    expect(fresh).toBeGreaterThan(stale);
  });

  it("gives a higher deal-engine score a strictly higher priority, all else equal", () => {
    const higher = calculateMerchandisingPriority(baseInput({ dealScore: 90 }));
    const lower = calculateMerchandisingPriority(baseInput({ dealScore: 40 }));

    expect(higher).toBeGreaterThan(lower);
  });

  it("never lets affiliate unavailability push a genuinely high-quality deal below a low-quality affiliate one on score alone — dealScore still dominates the weighting", () => {
    const highQualityNoAffiliate = calculateMerchandisingPriority({
      dealScore: 95,
      affiliateAvailable: false,
      freshnessHours: 1,
      discountPercent: 50,
      savingsAmount: 250,
    });
    const lowQualityWithAffiliate = calculateMerchandisingPriority({
      dealScore: 10,
      affiliateAvailable: true,
      freshnessHours: 200,
      discountPercent: 5,
      savingsAmount: 10,
    });

    expect(highQualityNoAffiliate).toBeGreaterThan(lowQualityWithAffiliate);
  });

  it("treats a missing discountPercent/savingsAmount as zero contribution, never throwing or producing NaN", () => {
    const result = calculateMerchandisingPriority(baseInput({ discountPercent: null, savingsAmount: null }));

    expect(Number.isFinite(result)).toBe(true);
  });

  it("treats a non-finite freshnessHours as unknown (no bonus), never NaN", () => {
    const result = calculateMerchandisingPriority(baseInput({ freshnessHours: Number.NaN }));

    expect(Number.isFinite(result)).toBe(true);
  });

  it("is a pure function — the same input always produces the same output", () => {
    const input = baseInput();

    expect(calculateMerchandisingPriority(input)).toBe(calculateMerchandisingPriority(input));
  });
});
