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

  it("A: reads a HIDDEN popup directly, no hover required, when it is clearly product-scoped via aria-describedby", () => {
    const doc = parse(`
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <button aria-describedby="pb-popup">i</button>
      </div>
      <div id="pb-popup" hidden>${breakdownPopup()}</div>
    `);

    expect(extractShopeePriceBreakdown(doc)).toEqual({
      ready: true,
      facts: { originalPrice: 649, productDiscount: 556.09, shopVoucherDiscount: 4, voucherDiscount: null, estimatedPrice: 88.91 },
    });
  });

  it("A: reads a HIDDEN popup that self-identifies via role=\"tooltip\", no ARIA referrer needed", () => {
    const doc = parse(`<div role="tooltip" hidden>${breakdownPopup()}</div>`);

    expect(extractShopeePriceBreakdown(doc)).toMatchObject({ ready: true, facts: { originalPrice: 649 } });
  });

  it("aria-controls referrer works the same as aria-describedby", () => {
    const doc = parse(`
      <button aria-controls="pb-popup-2">i</button>
      <div id="pb-popup-2" hidden>${breakdownPopup()}</div>
    `);

    expect(extractShopeePriceBreakdown(doc)).toMatchObject({ ready: true, facts: { originalPrice: 649 } });
  });

  it("an aria-describedby/aria-controls target with no readable Original Price is never trusted just because it's linked", () => {
    const doc = parse(`
      <button aria-describedby="unrelated-tooltip">i</button>
      <div id="unrelated-tooltip" hidden>Free returns within 15 days</div>
    `);

    expect(extractShopeePriceBreakdown(doc)).toEqual({ ready: false });
  });

  it("coherent container: a 'Product Discount' label sitting in an unrelated, far-away part of the page is never mixed into the real popup's reading", () => {
    const doc = parse(`
      ${breakdownPopup({ productDiscount: null })}
      <div class="totally-unrelated-section">
        <span>Product Discount</span><span>-RM9999.00</span>
      </div>
    `);

    const result = extractShopeePriceBreakdown(doc);

    // The real popup never showed a Product Discount row at all — the
    // unrelated section's own "Product Discount -RM9999.00" must NOT leak
    // into this reading just because the label text matches somewhere else
    // on the page.
    expect(result).toMatchObject({ ready: true, facts: { originalPrice: 649, productDiscount: null } });
  });
});
