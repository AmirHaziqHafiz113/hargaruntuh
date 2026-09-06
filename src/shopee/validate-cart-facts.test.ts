import { describe, expect, it } from "vitest";

import { validateShopeeCartFacts } from "./validate-cart-facts";

const PRODUCTION_EXAMPLE = {
  subtotal: 300,
  productDiscount: 180.01,
  voucherDiscount: 10,
  saved: 190.01,
  totalAmount: 109.99,
  payableSelectedCount: 1,
  quantity: 1,
};

describe("validateShopeeCartFacts", () => {
  it("the exact production Razer example: RM300 -> RM119.99 -> RM109.99", () => {
    const result = validateShopeeCartFacts(PRODUCTION_EXAMPLE);

    expect(result).toEqual({
      ok: true,
      value: {
        referencePrice: 300,
        productDiscount: 180.01,
        baseProductPrice: 119.99,
        voucherDiscount: 10,
        checkoutPrice: 109.99,
        itemShopId: null,
        itemItemId: null,
      },
    });
  });

  // A. Valid — the same shape as the worked example, restated explicitly.
  it("A: Subtotal 300, Product Discount 180.01, Voucher 10, Total 109.99 is valid", () => {
    const result = validateShopeeCartFacts(PRODUCTION_EXAMPLE);

    expect(result.ok).toBe(true);
  });

  // B. No genuine product discount — voucher-only "savings" must be rejected.
  it("B: Subtotal 300, Product Discount 0, Voucher 50 -> NO_PRODUCT_DISCOUNT", () => {
    const result = validateShopeeCartFacts({
      subtotal: 300,
      productDiscount: 0,
      voucherDiscount: 50,
      payableSelectedCount: 1,
      quantity: 1,
    });

    expect(result).toMatchObject({ ok: false, code: "NO_PRODUCT_DISCOUNT" });
  });

  it("B2: an absent Product Discount also resolves NO_PRODUCT_DISCOUNT, never a guess", () => {
    const result = validateShopeeCartFacts({
      subtotal: 300,
      voucherDiscount: 50,
      payableSelectedCount: 1,
      quantity: 1,
    });

    expect(result).toMatchObject({ ok: false, code: "CART_CAPTURE_INCOMPLETE" });
  });

  // C. Multiple payable products contributing to the subtotal.
  it("C: 2 selected payable products -> CART_CAPTURE_AMBIGUOUS", () => {
    const result = validateShopeeCartFacts({ ...PRODUCTION_EXAMPLE, payableSelectedCount: 2 });

    expect(result).toMatchObject({ ok: false, code: "CART_CAPTURE_AMBIGUOUS" });
  });

  it("payableSelectedCount missing/unreadable -> CART_CAPTURE_AMBIGUOUS (fail-safe default)", () => {
    const withoutCount = { ...PRODUCTION_EXAMPLE, payableSelectedCount: undefined };

    expect(validateShopeeCartFacts(withoutCount)).toMatchObject({ ok: false, code: "CART_CAPTURE_AMBIGUOUS" });
  });

  // D. A free RM0 gift is allowed — it's the EXTENSION's job to exclude it
  // from payableSelectedCount (see cart-extract.test.js); at the server
  // boundary this is simply payableSelectedCount === 1 as normal.
  it("D: payableSelectedCount 1 (a free RM0 gift already excluded upstream) is treated normally", () => {
    const result = validateShopeeCartFacts(PRODUCTION_EXAMPLE);

    expect(result.ok).toBe(true);
  });

  // E. Quantity 2 but the amounts don't divide into a confident per-unit value.
  it("E: quantity 2 with a Product Discount that does not divide cleanly -> CART_CAPTURE_AMBIGUOUS", () => {
    const result = validateShopeeCartFacts({
      subtotal: 300,
      productDiscount: 180.01,
      payableSelectedCount: 1,
      quantity: 2,
    });

    expect(result).toMatchObject({ ok: false, code: "CART_CAPTURE_AMBIGUOUS" });
  });

  it("quantity 2 that DOES divide cleanly is accepted as a per-unit value", () => {
    const result = validateShopeeCartFacts({
      subtotal: 600,
      productDiscount: 360,
      payableSelectedCount: 1,
      quantity: 2,
    });

    expect(result).toMatchObject({ ok: true, value: { referencePrice: 300, productDiscount: 180, baseProductPrice: 120 } });
  });

  // F. Total Amount contradicts Subtotal minus discounts.
  it("F: Subtotal 300, Product Discount 180, Voucher 10, Total 150 -> CART_CAPTURE_INCONSISTENT", () => {
    const result = validateShopeeCartFacts({
      subtotal: 300,
      productDiscount: 180,
      voucherDiscount: 10,
      totalAmount: 150,
      payableSelectedCount: 1,
      quantity: 1,
    });

    expect(result).toMatchObject({ ok: false, code: "CART_CAPTURE_INCONSISTENT" });
  });

  // G. Saved does not match the sum of the two discounts.
  it("G: Saved does not approximately equal Product Discount + Voucher Discount -> CART_CAPTURE_INCONSISTENT", () => {
    const result = validateShopeeCartFacts({
      ...PRODUCTION_EXAMPLE,
      saved: 999,
    });

    expect(result).toMatchObject({ ok: false, code: "CART_CAPTURE_INCONSISTENT" });
  });

  it("accepts Saved/Total Amount within the RM0.02 rounding tolerance", () => {
    const result = validateShopeeCartFacts({ ...PRODUCTION_EXAMPLE, saved: 190.0, totalAmount: 110.0 });

    expect(result.ok).toBe(true);
  });

  it("passes through a best-effort item identity when present", () => {
    const result = validateShopeeCartFacts({ ...PRODUCTION_EXAMPLE, itemShopId: "1782513713", itemItemId: "42534045317" });

    expect(result).toMatchObject({ ok: true, value: { itemShopId: "1782513713", itemItemId: "42534045317" } });
  });

  it("rejects a non-object payload", () => {
    expect(validateShopeeCartFacts(null as never)).toMatchObject({ ok: false, code: "CART_CAPTURE_INCOMPLETE" });
  });

  it("rejects a missing/invalid subtotal", () => {
    expect(validateShopeeCartFacts({ ...PRODUCTION_EXAMPLE, subtotal: undefined })).toMatchObject({
      ok: false,
      code: "CART_CAPTURE_INCOMPLETE",
    });
    expect(validateShopeeCartFacts({ ...PRODUCTION_EXAMPLE, subtotal: -5 })).toMatchObject({
      ok: false,
      code: "CART_CAPTURE_INCOMPLETE",
    });
  });

  it("rejects when the product discount is not smaller than the subtotal", () => {
    const result = validateShopeeCartFacts({
      subtotal: 100,
      productDiscount: 150,
      payableSelectedCount: 1,
      quantity: 1,
    });

    expect(result).toMatchObject({ ok: false, code: "CART_CAPTURE_INCONSISTENT" });
  });
});
