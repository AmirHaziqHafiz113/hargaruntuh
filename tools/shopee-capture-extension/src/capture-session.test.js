// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { DEFAULT_CAPTURE_BUDGET_MS, UNSUPPORTED_PAGE_GRACE_MS, decideCaptureTick, hasActiveCaptureSession, runCaptureTick } from "./capture-session";

function parse(html) {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
}

const PRODUCT_DOC = parse(`
  <h1>Haier 20KG Washer</h1>
  <del>RM150</del>
  <div class="price-current">RM100</div>
`);

const SESSION = { captureId: "cap-1", shopId: "1782513713", itemId: "42534045317" };

describe("decideCaptureTick", () => {
  it("K: matching shopId/itemId with a ready product page returns ok with facts", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result).toMatchObject({
      status: "ok",
      facts: { title: "Haier 20KG Washer", currentPrice: 100, referencePrice: 150, shopId: "1782513713", itemId: "42534045317" },
    });
    // No Price Breakdown popup in this fixture — never added when absent.
    expect(result.facts).not.toHaveProperty("priceBreakdown");
  });

  it("attaches priceBreakdown to a successful capture when the popup is also open", () => {
    const docWithBreakdown = parse(`
      <h1>Razer BlackShark V2 X</h1>
      <div class="price-current">RM88.91</div>
      <div class="price-breakdown-popup">
        <div class="row"><span>Original Price</span><span>RM649.00</span></div>
        <div class="row"><span>Product Discount</span><span>-RM556.09</span></div>
        <div class="row"><span>Shop Voucher Discount</span><span>-RM4.00</span></div>
        <div class="row"><span>Estimated Price</span><span>RM88.91</span></div>
      </div>
    `);

    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: docWithBreakdown,
      elapsedMs: 500,
    });

    expect(result).toMatchObject({
      status: "ok",
      facts: { priceBreakdown: { originalPrice: 649, productDiscount: 556.09, shopVoucherDiscount: 4, estimatedPrice: 88.91 } },
    });
  });

  it("L: a shopId mismatch reports CAPTURE_IDENTITY_MISMATCH", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/000000/42534045317",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result).toEqual({ status: "CAPTURE_IDENTITY_MISMATCH" });
  });

  it("M: an itemId mismatch reports CAPTURE_IDENTITY_MISMATCH", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/999999",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result).toEqual({ status: "CAPTURE_IDENTITY_MISMATCH" });
  });

  it("reports pending while the page has not yet shown any identifiable product URL, within the grace period", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/universal-link?deferred=1",
      doc: parse(`<div class="spinner">Loading</div>`),
      elapsedMs: UNSUPPORTED_PAGE_GRACE_MS - 1,
    });

    expect(result).toEqual({ status: "pending" });
  });

  it("reports CAPTURE_UNSUPPORTED_PAGE once the grace period elapses with no identifiable product URL", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/cart",
      doc: parse(`<div>Your cart is empty</div>`),
      elapsedMs: UNSUPPORTED_PAGE_GRACE_MS + 1,
    });

    expect(result).toEqual({ status: "CAPTURE_UNSUPPORTED_PAGE" });
  });

  it("reports pending while identity matches but the product facts have not rendered yet, before the budget elapses", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: parse(`<div class="spinner">Loading</div>`),
      elapsedMs: 2000,
    });

    expect(result).toEqual({ status: "pending" });
  });

  it("reports CAPTURE_TIMEOUT once the full budget elapses with identity confirmed but no usable facts", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: parse(`<div class="spinner">Loading</div>`),
      elapsedMs: DEFAULT_CAPTURE_BUDGET_MS,
    });

    expect(result).toEqual({ status: "CAPTURE_TIMEOUT" });
  });

  it("reports CAPTURE_INCOMPLETE immediately for an ambiguous multi-variant price, without waiting out the budget", () => {
    const ambiguousDoc = parse(`
      <h1>Multi Variant</h1>
      <div class="variant-a"><div class="price-current">RM80</div></div>
      <div class="variant-b"><div class="price-current">RM120</div></div>
    `);

    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: ambiguousDoc,
      elapsedMs: 300,
    });

    expect(result.status).toBe("CAPTURE_INCOMPLETE");
  });
});

describe("hasActiveCaptureSession", () => {
  it("is true for a well-formed session", () => {
    expect(hasActiveCaptureSession(SESSION)).toBe(true);
  });

  it("N: is false when there is no active capture context", () => {
    expect(hasActiveCaptureSession(null)).toBe(false);
    expect(hasActiveCaptureSession(undefined)).toBe(false);
  });

  it("is false for a malformed session object", () => {
    expect(hasActiveCaptureSession({ captureId: "x" })).toBe(false);
    expect(hasActiveCaptureSession({})).toBe(false);
  });
});

describe("runCaptureTick", () => {
  it("N: does nothing (returns null) when there is no active capture context", () => {
    const result = runCaptureTick(null, {
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result).toBeNull();
  });

  it("O: does not capture or report anything during arbitrary Shopee browsing with no session", () => {
    const result = runCaptureTick(undefined, {
      locationHref: "https://shopee.com.my/some-random-category-page",
      doc: parse(`<h1>Random Category</h1><div class="price-current">RM50</div>`),
      elapsedMs: 100,
    });

    expect(result).toBeNull();
  });

  it("P: only a genuine user-initiated capture session activates extraction", () => {
    const result = runCaptureTick(SESSION, {
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result).toMatchObject({ status: "ok" });
  });
});
