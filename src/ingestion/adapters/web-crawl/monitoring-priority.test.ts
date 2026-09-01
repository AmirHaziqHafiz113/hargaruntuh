import { describe, expect, it } from "vitest";

import { hasTrustworthyDiscountSignal, isPromoPageProvenance } from "./monitoring-priority";

describe("isPromoPageProvenance — promo-page product provenance (task item 3)", () => {
  it("recognizes a product discovered from a /hot-deals/ page", () => {
    expect(isPromoPageProvenance("https://www.example.com/hot-deals/")).toBe(true);
  });

  it("recognizes a product discovered from a /clearance/ page", () => {
    expect(isPromoPageProvenance("https://www.example.com/clearance/")).toBe(true);
  });

  it("recognizes /warehouse-sale/ via the existing 'sale' token match", () => {
    expect(isPromoPageProvenance("https://www.example.com/warehouse-sale/")).toBe(true);
  });

  it("does not treat an ordinary category page as promo provenance", () => {
    expect(isPromoPageProvenance("https://www.example.com/category/electronics/")).toBe(false);
  });

  it("does not treat an article/blog page as promo provenance, even if it mentions a sale in passing", () => {
    // "salesperson" must not word-match "sales" — classify.ts's own \b boundary already guarantees this.
    expect(isPromoPageProvenance("https://www.example.com/blog/meet-our-salesperson/")).toBe(false);
  });

  it("returns false for null (no provenance recorded)", () => {
    expect(isPromoPageProvenance(null)).toBe(false);
  });

  it("returns false for an unparseable discoveredFrom value, without throwing", () => {
    expect(isPromoPageProvenance("not a url")).toBe(false);
  });
});

describe("hasTrustworthyDiscountSignal — deal-signal screening (task item 4)", () => {
  it("is true when the current price is genuinely lower than a valid reference price", () => {
    expect(hasTrustworthyDiscountSignal({ currentPrice: 599, referencePrice: 899 })).toBe(true);
  });

  it("is false when there is no reference price at all — never invents a discount", () => {
    expect(hasTrustworthyDiscountSignal({ currentPrice: 599, referencePrice: null })).toBe(false);
  });

  it("is false when there is no current price", () => {
    expect(hasTrustworthyDiscountSignal({ currentPrice: null, referencePrice: 899 })).toBe(false);
  });

  it("is false when the current price is not actually lower (price recovered / equal)", () => {
    expect(hasTrustworthyDiscountSignal({ currentPrice: 899, referencePrice: 899 })).toBe(false);
  });

  it("is false when the reference price is somehow lower than current (an inverted/fake reference)", () => {
    expect(hasTrustworthyDiscountSignal({ currentPrice: 899, referencePrice: 599 })).toBe(false);
  });

  it("is false for a zero or negative reference price — a fake/invalid reference is rejected, never treated as a discount", () => {
    expect(hasTrustworthyDiscountSignal({ currentPrice: 599, referencePrice: 0 })).toBe(false);
    expect(hasTrustworthyDiscountSignal({ currentPrice: -10, referencePrice: 899 })).toBe(false);
  });

  it("is false for a non-finite value", () => {
    expect(hasTrustworthyDiscountSignal({ currentPrice: Number.NaN, referencePrice: 899 })).toBe(false);
  });
});
