import { describe, expect, it } from "vitest";

import type { ShopeeCatalogItem } from "../../types";
import { evaluateApifyCandidatePreFilter } from "./prefilter";

function item(overrides: Partial<ShopeeCatalogItem> = {}): ShopeeCatalogItem {
  return { itemId: "1", shopId: "2", title: "T", shopName: "S", currentPrice: 75, originalPrice: 100, rating: 4.7, ...overrides };
}

describe("evaluateApifyCandidatePreFilter", () => {
  it("passes a 25%+ listed discount with rating >= 4.5", () => {
    expect(evaluateApifyCandidatePreFilter(item())).toEqual({ pass: true, reason: "PASSED", listedDiscountPercent: 25 });
  });

  it("passes when rating is absent", () => {
    expect(evaluateApifyCandidatePreFilter(item({ rating: undefined })).pass).toBe(true);
  });

  it("passes at exactly rating 4.5", () => {
    expect(evaluateApifyCandidatePreFilter(item({ rating: 4.5 })).pass).toBe(true);
  });

  it("fails a discount below 25%", () => {
    expect(evaluateApifyCandidatePreFilter(item({ currentPrice: 80 }))).toMatchObject({ pass: false, reason: "DISCOUNT_BELOW_MINIMUM", listedDiscountPercent: 20 });
  });

  it("fails a rating below 4.5", () => {
    expect(evaluateApifyCandidatePreFilter(item({ rating: 4.4 }))).toMatchObject({ pass: false, reason: "RATING_BELOW_MINIMUM" });
  });

  it("fails when original price is missing, equal to, or below the current price", () => {
    expect(evaluateApifyCandidatePreFilter(item({ originalPrice: undefined })).reason).toBe("NO_ORIGINAL_PRICE");
    expect(evaluateApifyCandidatePreFilter(item({ originalPrice: 75 })).reason).toBe("ORIGINAL_NOT_ABOVE_CURRENT");
    expect(evaluateApifyCandidatePreFilter(item({ originalPrice: 50 })).reason).toBe("ORIGINAL_NOT_ABOVE_CURRENT");
  });

  it.each([0, -1, Number.NaN, "10" as unknown as number])("fails an invalid current price %p", (bad) => {
    expect(evaluateApifyCandidatePreFilter(item({ currentPrice: bad })).reason).toBe("INVALID_CURRENT_PRICE");
  });
});
