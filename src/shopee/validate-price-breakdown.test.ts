import { describe, expect, it } from "vitest";

import { validateShopeePriceBreakdown } from "./validate-price-breakdown";

describe("validateShopeePriceBreakdown", () => {
  // A. The exact production Razer example.
  it("A: Original 649, Product Discount 556.09, Shop Voucher 4, Estimated 88.91", () => {
    const result = validateShopeePriceBreakdown({
      originalPrice: 649,
      productDiscount: 556.09,
      shopVoucherDiscount: 4,
      estimatedPrice: 88.91,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        marketplaceReferencePrice: 649,
        productDiscount: 556.09,
        marketplaceBasePrice: 92.91,
        conditionalVoucherSavings: 4,
        conditionalCheckoutPrice: 88.91,
      },
    });
  });

  it("computes marketplaceBasePrice = 649 - 556.09 = 92.91, NOT 88.91", () => {
    const result = validateShopeePriceBreakdown({ originalPrice: 649, productDiscount: 556.09, shopVoucherDiscount: 4, estimatedPrice: 88.91 });

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.value.marketplaceBasePrice).toBe(92.91);
      expect(result.value.marketplaceBasePrice).not.toBe(88.91);
    }
  });

  // B. Voucher-only "discount" — no genuine product markdown.
  it("B: Original 649, Voucher 100, Product Discount 0 -> NO_PRODUCT_DISCOUNT", () => {
    const result = validateShopeePriceBreakdown({ originalPrice: 649, voucherDiscount: 100, productDiscount: 0 });

    expect(result).toMatchObject({ ok: false, code: "NO_PRODUCT_DISCOUNT" });
  });

  it("an absent Product Discount also resolves NEEDS_PRODUCT_DATA, never a guess", () => {
    const result = validateShopeePriceBreakdown({ originalPrice: 649, voucherDiscount: 100 });

    expect(result).toMatchObject({ ok: false, code: "NEEDS_PRODUCT_DATA" });
  });

  // C. Arithmetic mismatch.
  it("C: Estimated Price contradicts Original Price minus the captured discounts -> PRICE_BREAKDOWN_INCONSISTENT", () => {
    const result = validateShopeePriceBreakdown({
      originalPrice: 649,
      productDiscount: 556.09,
      shopVoucherDiscount: 4,
      estimatedPrice: 50,
    });

    expect(result).toMatchObject({ ok: false, code: "PRICE_BREAKDOWN_INCONSISTENT" });
  });

  it("rejects when Product Discount is not smaller than Original Price", () => {
    const result = validateShopeePriceBreakdown({ originalPrice: 100, productDiscount: 150 });

    expect(result).toMatchObject({ ok: false, code: "PRICE_BREAKDOWN_INCONSISTENT" });
  });

  it("accepts within the RM0.02 rounding tolerance", () => {
    const result = validateShopeePriceBreakdown({
      originalPrice: 649,
      productDiscount: 556.09,
      shopVoucherDiscount: 4,
      estimatedPrice: 88.9,
    });

    expect(result.ok).toBe(true);
  });

  it("sums Shop Voucher Discount and Voucher Discount into conditionalVoucherSavings", () => {
    const result = validateShopeePriceBreakdown({ originalPrice: 300, productDiscount: 100, shopVoucherDiscount: 5, voucherDiscount: 10 });

    expect(result).toMatchObject({ ok: true, value: { conditionalVoucherSavings: 15, conditionalCheckoutPrice: 185 } });
  });

  it("leaves conditionalVoucherSavings/conditionalCheckoutPrice null when no voucher is present", () => {
    const result = validateShopeePriceBreakdown({ originalPrice: 300, productDiscount: 100 });

    expect(result).toMatchObject({ ok: true, value: { conditionalVoucherSavings: null, conditionalCheckoutPrice: null } });
  });

  it("rejects a missing/invalid Original Price", () => {
    expect(validateShopeePriceBreakdown({ productDiscount: 100 })).toMatchObject({ ok: false, code: "NEEDS_PRODUCT_DATA" });
    expect(validateShopeePriceBreakdown({ originalPrice: -5, productDiscount: 100 })).toMatchObject({ ok: false, code: "NEEDS_PRODUCT_DATA" });
  });

  it("rejects a non-object payload", () => {
    expect(validateShopeePriceBreakdown(null as never)).toMatchObject({ ok: false, code: "NEEDS_PRODUCT_DATA" });
  });
});
