import { describe, expect, it, vi } from "vitest";

import { createNoOpDealJudge } from "./deal-judge";
import type { DealJudgeInput } from "./types";

function baseInput(overrides: Partial<DealJudgeInput> = {}): DealJudgeInput {
  return {
    product: { externalProductId: "sku-1", title: "Widget", productUrl: "https://www.example.com/product/widget", brand: null },
    currentPrice: 89,
    referencePrice: 129,
    discountPercent: 31.01,
    savingsAmount: 40,
    availability: "in_stock",
    retailer: { sourceId: "source-1", marketplaceSlug: "senheng", name: "Senheng" },
    provenance: { watchPageUrl: "https://www.example.com/hot-deals" },
    affiliateAvailable: false,
    ...overrides,
  };
}

describe("createNoOpDealJudge — deterministic, no external AI call (task item 6/16)", () => {
  it("never calls fetch/an external API", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const judge = createNoOpDealJudge();

    await judge.evaluate(baseInput());

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("returns STRONG_DEAL for a large, well-evidenced discount", () => {
    const verdict = judgeSync(baseInput({ discountPercent: 40, savingsAmount: 100 }));

    expect(verdict.verdict).toBe("STRONG_DEAL");
    expect(verdict.score).toBeGreaterThanOrEqual(50);
  });

  it("returns WATCH for a modest, borderline discount", () => {
    const verdict = judgeSync(baseInput({ discountPercent: 10, savingsAmount: 10 }));

    expect(verdict.verdict).toBe("WATCH");
  });

  it("returns IGNORE for an out-of-stock product regardless of how good the discount looks", () => {
    const verdict = judgeSync(baseInput({ discountPercent: 60, savingsAmount: 500, availability: "out_of_stock" }));

    expect(verdict.verdict).toBe("IGNORE");
    expect(verdict.score).toBe(0);
  });

  it("is deterministic — the same input always produces the same verdict", () => {
    const input = baseInput({ discountPercent: 22, savingsAmount: 33 });

    expect(judgeSync(input)).toEqual(judgeSync(input));
  });

  it("affiliate availability does not change the verdict or score — priority only, never truth (task item 8/13)", () => {
    const withAffiliate = judgeSync(baseInput({ affiliateAvailable: true }));
    const withoutAffiliate = judgeSync(baseInput({ affiliateAvailable: false }));

    expect(withAffiliate).toEqual(withoutAffiliate);
  });

  it("every score is within 0-100", () => {
    const verdict = judgeSync(baseInput({ discountPercent: 95, savingsAmount: 5000 }));

    expect(verdict.score).toBeLessThanOrEqual(100);
    expect(verdict.score).toBeGreaterThanOrEqual(0);
  });
});

function judgeSync(input: DealJudgeInput) {
  const result = createNoOpDealJudge().evaluate(input);

  if (result instanceof Promise) {
    throw new Error("expected the no-op judge to be synchronous");
  }

  return result;
}
