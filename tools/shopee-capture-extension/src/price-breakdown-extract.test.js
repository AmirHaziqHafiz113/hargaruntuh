// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { extractShopeePriceBreakdown } from "./price-breakdown-extract";

function parse(html) {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
}

function breakdownPopup({
  originalPrice = "RM649.00",
  productDiscount = "-RM556.09",
  shopVoucherDiscount = "-RM4.00",
  voucherDiscount = null,
  estimatedPrice = "RM88.91",
} = {}) {
  return `
    <div class="price-breakdown-popup">
      <div class="row"><span>Original Price</span><span>${originalPrice}</span></div>
      ${productDiscount !== null ? `<div class="row"><span>Product Discount</span><span>${productDiscount}</span></div>` : ""}
      ${shopVoucherDiscount !== null ? `<div class="row"><span>Shop Voucher Discount</span><span>${shopVoucherDiscount}</span></div>` : ""}
      ${voucherDiscount !== null ? `<div class="row"><span>Voucher Discount</span><span>${voucherDiscount}</span></div>` : ""}
      <div class="row"><span>Estimated Price</span><span>${estimatedPrice}</span></div>
    </div>
  `;
}

describe("extractShopeePriceBreakdown", () => {
  it("the exact production Razer example: Original 649, Product Discount 556.09, Shop Voucher 4, Estimated 88.91", () => {
    const doc = parse(breakdownPopup());

    expect(extractShopeePriceBreakdown(doc)).toEqual({
      ready: true,
      facts: { originalPrice: 649, productDiscount: 556.09, shopVoucherDiscount: 4, voucherDiscount: null, estimatedPrice: 88.91 },
    });
  });

  it("reports not-ready before the popup has rendered at all", () => {
    expect(extractShopeePriceBreakdown(parse(`<div>Loading...</div>`))).toEqual({ ready: false });
  });

  it("distinguishes 'Shop Voucher Discount' from a separate generic 'Voucher Discount' row", () => {
    const doc = parse(breakdownPopup({ shopVoucherDiscount: "-RM4.00", voucherDiscount: "-RM6.00" }));

    const result = extractShopeePriceBreakdown(doc);

    expect(result).toMatchObject({ ready: true, facts: { shopVoucherDiscount: 4, voucherDiscount: 6 } });
  });

  it("reads a combined label+value in a single node", () => {
    const doc = parse(`
      <div class="popup">
        <div>Original Price RM649.00</div>
        <div>Product Discount -RM556.09</div>
      </div>
    `);

    expect(extractShopeePriceBreakdown(doc)).toMatchObject({ ready: true, facts: { originalPrice: 649, productDiscount: 556.09 } });
  });

  it("ignores an unrelated RM amount with no matching label", () => {
    const doc = parse(breakdownPopup() + `<div class="banner">Free shipping over RM50.00!</div>`);

    const result = extractShopeePriceBreakdown(doc);

    expect(result).toMatchObject({ ready: true, facts: { originalPrice: 649, productDiscount: 556.09, estimatedPrice: 88.91 } });
  });

  it("ignores a hidden Price Breakdown popup entirely", () => {
    const doc = parse(`<div class="price-breakdown-popup" hidden>${breakdownPopup()}</div>`);

    expect(extractShopeePriceBreakdown(doc)).toEqual({ ready: false });
  });

  it("never reads labels out of raw <script>/<style> content", () => {
    const doc = parse(`<script>window.__STATE__ = "Original Price RM9999.00";</script>` + breakdownPopup());

    expect(extractShopeePriceBreakdown(doc)).toMatchObject({ facts: { originalPrice: 649 } });
  });

  it("optional fields default to null when Shopee doesn't show them", () => {
    const doc = parse(`
      <div class="popup">
        <div class="row"><span>Original Price</span><span>RM649.00</span></div>
      </div>
    `);

    expect(extractShopeePriceBreakdown(doc)).toEqual({
      ready: true,
      facts: { originalPrice: 649, productDiscount: null, shopVoucherDiscount: null, voucherDiscount: null, estimatedPrice: null },
    });
  });
});
