// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import {
  CAPTURE_OPERATION_TIMEOUT_MS,
  IDENTITY_MISMATCH_SETTLE_MS,
  UNSUPPORTED_PAGE_GRACE_MS,
  decideCaptureTick,
  hasActiveCaptureSession,
  isShopeeLoginPage,
  runCaptureTick,
} from "./capture-session";

function parse(html) {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
}

const PRODUCT_DOC = parse(`
  <h1>Haier 20KG Washer</h1>
  <del>RM150</del>
  <div class="price-current">RM100</div>
`);

const AMBIGUOUS_DOC = parse(`
  <h1>Multi Variant</h1>
  <div class="variant-a"><div class="price-current">RM80</div></div>
  <div class="variant-b"><div class="price-current">RM120</div></div>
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

  // Cross-item worker-tab race fix (production bug: alternating
  // CAPTURE_IDENTITY_MISMATCH on the reused worker tab, always fixed by a
  // manual Retry) — a mismatch is no longer instantly terminal on tick one;
  // see IDENTITY_MISMATCH_SETTLE_MS's own doc for the full root-cause
  // explanation. Tests L/M below now assert the bounded-retry shape;
  // terminal-after-settling is covered separately further down.
  it("L: a shopId mismatch on the very first tick is retryable (pending), not instantly terminal", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/000000/42534045317",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result).toEqual({ status: "pending", identityMismatchFirstSeenAtMs: 500, mismatchDiagnostic: "IDENTITY_MISMATCH_RETRY" });
  });

  it("M: an itemId mismatch on the very first tick is retryable (pending), not instantly terminal", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/999999",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result).toEqual({ status: "pending", identityMismatchFirstSeenAtMs: 500, mismatchDiagnostic: "IDENTITY_MISMATCH_RETRY" });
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
      elapsedMs: CAPTURE_OPERATION_TIMEOUT_MS,
    });

    expect(result).toEqual({ status: "CAPTURE_TIMEOUT" });
  });

  // Production bug fix (task Part 6/11 D/F): background-tab bulk-queue
  // capture was closing/failing because THIS exact condition used to
  // terminate on the very first tick, well before a throttled background
  // tab had finished hydrating — a Shopee-selected default variant price
  // often only resolves the ambiguity a little later.
  it("D: an ambiguous multi-variant price does NOT terminate early — it stays pending (retryable) while the deadline remains", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: AMBIGUOUS_DOC,
      elapsedMs: 300,
    });

    expect(result).toEqual({ status: "pending" });
  });

  it("D: still pending well into the capture window, as long as the deadline hasn't been reached", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: AMBIGUOUS_DOC,
      elapsedMs: CAPTURE_OPERATION_TIMEOUT_MS - 1,
    });

    expect(result).toEqual({ status: "pending" });
  });

  it("F: reports CAPTURE_INCOMPLETE only once the authoritative deadline is reached with the ambiguity still unresolved", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: AMBIGUOUS_DOC,
      elapsedMs: CAPTURE_OPERATION_TIMEOUT_MS,
    });

    expect(result.status).toBe("CAPTURE_INCOMPLETE");
  });

  it("E: resolves to a real success once a later tick shows the ambiguity gone (e.g. Shopee's own JS settled on a default variant)", () => {
    const resolvedDoc = PRODUCT_DOC;

    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: resolvedDoc,
      elapsedMs: 3000,
    });

    expect(result.status).toBe("ok");
  });
});

describe("decideCaptureTick — cross-item worker-tab race fix (task section 5/10)", () => {
  const EXPECTED = { shopId: "1782513713", itemId: "42534045317" };
  const WRONG_PRODUCT_HREF = "https://shopee.com.my/opaanlp/000000/999999";
  const CORRECT_PRODUCT_HREF = "https://shopee.com.my/opaanlp/1782513713/42534045317";

  it("C: item 2's first capture still sees item 1's (wrong) identity — treated as transient, stays pending, tab remains open (no terminal status)", () => {
    const result = decideCaptureTick({ expected: EXPECTED, locationHref: WRONG_PRODUCT_HREF, doc: PRODUCT_DOC, elapsedMs: 400 });

    expect(result.status).toBe("pending");
    expect(result.identityMismatchFirstSeenAtMs).toBe(400);
  });

  it("D: item 2 later resolves to the correct identity — succeeds automatically, no manual Retry needed", () => {
    const tick1 = decideCaptureTick({ expected: EXPECTED, locationHref: WRONG_PRODUCT_HREF, doc: PRODUCT_DOC, elapsedMs: 400 });

    expect(tick1.status).toBe("pending");

    // Shopee's own redirect/hydration settles onto the correct product a
    // few ticks later — the SAME session, no new capture/session needed.
    const tick2 = decideCaptureTick({
      expected: EXPECTED,
      locationHref: CORRECT_PRODUCT_HREF,
      doc: PRODUCT_DOC,
      elapsedMs: 1200,
      identityMismatchFirstSeenAtMs: tick1.identityMismatchFirstSeenAtMs,
    });

    expect(tick2.status).toBe("ok");
    expect(tick2.facts).toMatchObject({ shopId: "1782513713", itemId: "42534045317" });
  });

  it("E: a stable, final page that genuinely has the wrong product eventually becomes terminal IDENTITY_MISMATCH once the settle window elapses", () => {
    const tick1 = decideCaptureTick({ expected: EXPECTED, locationHref: WRONG_PRODUCT_HREF, doc: PRODUCT_DOC, elapsedMs: 0 });

    expect(tick1.status).toBe("pending");

    const stillWithinSettle = decideCaptureTick({
      expected: EXPECTED,
      locationHref: WRONG_PRODUCT_HREF,
      doc: PRODUCT_DOC,
      elapsedMs: IDENTITY_MISMATCH_SETTLE_MS - 1,
      identityMismatchFirstSeenAtMs: tick1.identityMismatchFirstSeenAtMs,
    });

    expect(stillWithinSettle.status).toBe("pending");

    const settledOut = decideCaptureTick({
      expected: EXPECTED,
      locationHref: WRONG_PRODUCT_HREF,
      doc: PRODUCT_DOC,
      elapsedMs: IDENTITY_MISMATCH_SETTLE_MS,
      identityMismatchFirstSeenAtMs: tick1.identityMismatchFirstSeenAtMs,
    });

    expect(settledOut).toEqual({ status: "CAPTURE_IDENTITY_MISMATCH", actualShopId: "000000", actualItemId: "999999" });
  });

  it("never weakens genuine identity protection: a mismatch that started right at the full capture budget is still immediately terminal", () => {
    const result = decideCaptureTick({
      expected: EXPECTED,
      locationHref: WRONG_PRODUCT_HREF,
      doc: PRODUCT_DOC,
      elapsedMs: CAPTURE_OPERATION_TIMEOUT_MS,
    });

    expect(result).toEqual({ status: "CAPTURE_IDENTITY_MISMATCH", actualShopId: "000000", actualItemId: "999999" });
  });

  it("the settle window is strictly shorter than the full capture budget — a genuinely wrong product still fails fast, not after the full 45s", () => {
    expect(IDENTITY_MISMATCH_SETTLE_MS).toBeLessThan(CAPTURE_OPERATION_TIMEOUT_MS);
  });
});

describe("isShopeeLoginPage", () => {
  it("G: recognises Shopee's own login path as deterministic evidence", () => {
    expect(isShopeeLoginPage("https://shopee.com.my/buyer/login?next=%2F")).toBe(true);
  });

  it("G: recognises a verification/security-challenge path", () => {
    expect(isShopeeLoginPage("https://shopee.com.my/verify/abc123")).toBe(true);
  });

  it("never flags an ordinary product page", () => {
    expect(isShopeeLoginPage("https://shopee.com.my/opaanlp/1782513713/42534045317")).toBe(false);
  });

  it("never throws on a malformed URL — fails safe to false", () => {
    expect(isShopeeLoginPage("not a url")).toBe(false);
  });
});

describe("decideCaptureTick — login wall detection (task Part 6/11 G)", () => {
  it("G: a confirmed login page reports CAPTURE_LOGIN_REQUIRED immediately, never waits out the budget", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/buyer/login?next=%2Fproduct%2F1782513713%2F42534045317",
      doc: parse(`<div>Please log in</div>`),
      elapsedMs: 100,
    });

    expect(result).toEqual({ status: "CAPTURE_LOGIN_REQUIRED" });
  });

  it("never infers CAPTURE_LOGIN_REQUIRED from a merely ambiguous/incomplete extraction on an ordinary product URL", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: AMBIGUOUS_DOC,
      elapsedMs: 300,
    });

    expect(result.status).not.toBe("CAPTURE_LOGIN_REQUIRED");
  });
});

describe("decideCaptureTick — DISCOVER_IDENTITY_CAPTURE (expected shopId/itemId null)", () => {
  const DISCOVER_EXPECTED = { shopId: null, itemId: null };

  it("D: an expected identity of null/null never mismatches, regardless of what the page resolves to", () => {
    const result = decideCaptureTick({
      expected: DISCOVER_EXPECTED,
      locationHref: "https://shopee.com.my/opaanlp/1782513713/42534045317",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result.status).not.toBe("CAPTURE_IDENTITY_MISMATCH");
  });

  it("E: the browser eventually reaches /product/{shopId}/{itemId} — discovers that identity and captures normally", () => {
    const result = decideCaptureTick({
      expected: DISCOVER_EXPECTED,
      locationHref: "https://shopee.com.my/product/1782513713/42534045317",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result).toMatchObject({
      status: "ok",
      facts: { title: "Haier 20KG Washer", currentPrice: 100, shopId: "1782513713", itemId: "42534045317" },
    });
  });

  it("F: the browser stays on a category/search page with no recognisable product identity — CAPTURE_UNSUPPORTED_PAGE once the grace period elapses", () => {
    const result = decideCaptureTick({
      expected: DISCOVER_EXPECTED,
      locationHref: "https://shopee.com.my/Health-Beauty-cat.11000168?mmp_pid=affiliate_int_1&utm_source=an_1",
      doc: parse(`<h1>Health & Beauty</h1><div class="price-current">RM50</div>`),
      elapsedMs: UNSUPPORTED_PAGE_GRACE_MS + 1,
    });

    expect(result).toEqual({ status: "CAPTURE_UNSUPPORTED_PAGE" });
  });

  it("stays pending on a category page within the grace period, never guessing an identity from mmp_pid/utm_*/the category number", () => {
    const result = decideCaptureTick({
      expected: DISCOVER_EXPECTED,
      locationHref: "https://shopee.com.my/Health-Beauty-cat.11000168?mmp_pid=affiliate_int_1&utm_source=an_1",
      doc: parse(`<h1>Health & Beauty</h1>`),
      elapsedMs: UNSUPPORTED_PAGE_GRACE_MS - 1,
    });

    expect(result).toEqual({ status: "pending" });
  });

  it("L: a normal VERIFIED_IDENTITY_CAPTURE session is completely unaffected by discover-mode support (still bounded-retryable, not instantly terminal)", () => {
    const result = decideCaptureTick({
      expected: { shopId: "1782513713", itemId: "42534045317" },
      locationHref: "https://shopee.com.my/opaanlp/000000/42534045317",
      doc: PRODUCT_DOC,
      elapsedMs: 500,
    });

    expect(result.status).toBe("pending");
    expect(result.mismatchDiagnostic).toBe("IDENTITY_MISMATCH_RETRY");
  });
});

describe("hasActiveCaptureSession — discover-identity sessions", () => {
  it("accepts a session with both shopId/itemId null (discover mode)", () => {
    expect(hasActiveCaptureSession({ captureId: "cap-1", shopId: null, itemId: null })).toBe(true);
  });

  it("rejects a session with only ONE of shopId/itemId null — never a mixed state", () => {
    expect(hasActiveCaptureSession({ captureId: "cap-1", shopId: null, itemId: "123" })).toBe(false);
    expect(hasActiveCaptureSession({ captureId: "cap-1", shopId: "123", itemId: null })).toBe(false);
  });
});

describe("decideCaptureTick — automatic Price Breakdown reveal (task Part 2)", () => {
  const EXPECTED = { shopId: "1782513713", itemId: "42534045317" };
  const LOCATION_HREF = "https://shopee.com.my/opaanlp/1782513713/42534045317";

  function razerDocWithTrigger() {
    return parse(`
      <h1>Razer BlackShark V2 X</h1>
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <button class="pb-trigger"></button>
      </div>
    `);
  }

  function appendBreakdownPopup(doc) {
    const popup = doc.createElement("div");

    popup.className = "price-breakdown-popup";
    popup.innerHTML = `
      <div class="row"><span>Original Price</span><span>RM649.00</span></div>
      <div class="row"><span>Product Discount</span><span>-RM556.09</span></div>
      <div class="row"><span>Shop Voucher Discount</span><span>-RM4.00</span></div>
      <div class="row"><span>Estimated Price</span><span>RM88.91</span></div>
    `;
    doc.body.appendChild(popup);
  }

  it("A: reads an already-mounted, product-scoped hidden popup directly — no hover, single tick", () => {
    const doc = parse(`
      <h1>Razer BlackShark V2 X</h1>
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <button aria-describedby="pb-popup">i</button>
      </div>
      <div id="pb-popup" hidden>
        <div class="row"><span>Original Price</span><span>RM649.00</span></div>
        <div class="row"><span>Product Discount</span><span>-RM556.09</span></div>
        <div class="row"><span>Shop Voucher Discount</span><span>-RM4.00</span></div>
        <div class="row"><span>Estimated Price</span><span>RM88.91</span></div>
      </div>
    `);

    const result = decideCaptureTick({ expected: EXPECTED, locationHref: LOCATION_HREF, doc, elapsedMs: 500 });

    expect(result).toMatchObject({
      status: "ok",
      breakdownDiagnostic: "found_existing",
      facts: { priceBreakdown: { originalPrice: 649, productDiscount: 556.09, shopVoucherDiscount: 4, estimatedPrice: 88.91 } },
    });
  });

  it("B/I: no popup yet — automatically hovers the trigger, and the very next tick reads the revealed popup (Razer exact numbers)", () => {
    const doc = razerDocWithTrigger();
    const trigger = doc.querySelector(".pb-trigger");

    trigger.addEventListener("mouseover", () => appendBreakdownPopup(doc));

    const tick1 = decideCaptureTick({ expected: EXPECTED, locationHref: LOCATION_HREF, doc, elapsedMs: 500 });

    expect(tick1).toEqual({
      status: "pending",
      breakdownRevealAttempted: true,
      breakdownRevealAttemptedAtMs: 500,
      breakdownDiagnostic: "trigger_found_hover_dispatched",
    });

    const tick2 = decideCaptureTick({
      expected: EXPECTED,
      locationHref: LOCATION_HREF,
      doc,
      elapsedMs: 900,
      breakdownRevealAttempted: tick1.breakdownRevealAttempted,
      breakdownRevealAttemptedAtMs: tick1.breakdownRevealAttemptedAtMs,
    });

    expect(tick2).toMatchObject({
      status: "ok",
      breakdownDiagnostic: "popup_found_after_hover",
      facts: {
        title: "Razer BlackShark V2 X",
        currentPrice: 88.91,
        priceBreakdown: { originalPrice: 649, productDiscount: 556.09, shopVoucherDiscount: 4, estimatedPrice: 88.91 },
      },
    });
  });

  it("G: the automatic reveal never dispatches a click on the trigger", () => {
    const doc = razerDocWithTrigger();
    const trigger = doc.querySelector(".pb-trigger");
    let clicked = false;

    trigger.addEventListener("click", () => {
      clicked = true;
    });

    decideCaptureTick({ expected: EXPECTED, locationHref: LOCATION_HREF, doc, elapsedMs: 500 });

    expect(clicked).toBe(false);
  });

  it("C: bounded polling captures the popup once it appears on a LATER tick, still within the 2s reveal-wait budget", () => {
    const doc = razerDocWithTrigger();

    const tick1 = decideCaptureTick({ expected: EXPECTED, locationHref: LOCATION_HREF, doc, elapsedMs: 500 });

    expect(tick1.status).toBe("pending");

    // 200ms later, the popup still hasn't rendered — must keep waiting, not
    // give up or re-attempt the hover.
    const tick2 = decideCaptureTick({
      expected: EXPECTED,
      locationHref: LOCATION_HREF,
      doc,
      elapsedMs: 700,
      breakdownRevealAttempted: tick1.breakdownRevealAttempted,
      breakdownRevealAttemptedAtMs: tick1.breakdownRevealAttemptedAtMs,
    });

    expect(tick2).toEqual({ status: "pending", breakdownRevealAttempted: true, breakdownRevealAttemptedAtMs: 500 });

    // Popup materializes (simulating Shopee's own SPA render finishing).
    appendBreakdownPopup(doc);

    const tick3 = decideCaptureTick({
      expected: EXPECTED,
      locationHref: LOCATION_HREF,
      doc,
      elapsedMs: 900,
      breakdownRevealAttempted: tick2.breakdownRevealAttempted,
      breakdownRevealAttemptedAtMs: tick2.breakdownRevealAttemptedAtMs,
    });

    expect(tick3).toMatchObject({ status: "ok", breakdownDiagnostic: "popup_found_after_hover" });
  });

  it("F: a trigger exists but the popup never appears — capture still succeeds with priceBreakdown simply absent, never CAPTURE_TIMEOUT", () => {
    const doc = razerDocWithTrigger();

    const tick1 = decideCaptureTick({ expected: EXPECTED, locationHref: LOCATION_HREF, doc, elapsedMs: 500 });

    expect(tick1.status).toBe("pending");

    // The bounded 2s reveal-wait budget elapses with no popup ever appended.
    const tick2 = decideCaptureTick({
      expected: EXPECTED,
      locationHref: LOCATION_HREF,
      doc,
      elapsedMs: 500 + 2000,
      breakdownRevealAttempted: tick1.breakdownRevealAttempted,
      breakdownRevealAttemptedAtMs: tick1.breakdownRevealAttemptedAtMs,
    });

    expect(tick2.status).toBe("ok");
    expect(tick2.facts).not.toHaveProperty("priceBreakdown");
    expect(tick2.breakdownDiagnostic).toBe("unavailable_timeout");
  });

  it("no trigger at all — finalizes immediately as ok without a priceBreakdown, single tick, no waiting", () => {
    const doc = parse(`
      <h1>Haier 20KG Washer</h1>
      <div class="price-current">RM100</div>
    `);

    const result = decideCaptureTick({ expected: EXPECTED, locationHref: LOCATION_HREF, doc, elapsedMs: 500 });

    expect(result).toMatchObject({ status: "ok", breakdownDiagnostic: "unavailable_no_trigger" });
    expect(result.facts).not.toHaveProperty("priceBreakdown");
  });

  it("H: only ONE bounded reveal attempt happens across several polling ticks", () => {
    const doc = razerDocWithTrigger();
    const trigger = doc.querySelector(".pb-trigger");
    let hoverCount = 0;

    trigger.addEventListener("mouseover", () => {
      hoverCount += 1;
    });

    let state = { breakdownRevealAttempted: false, breakdownRevealAttemptedAtMs: null };

    // Simulate ~5 polling ticks (roughly the 400ms-interval cadence over the
    // 2s reveal-wait window) — the trigger must only ever be hovered once.
    for (const elapsedMs of [400, 800, 1200, 1600, 2000]) {
      const result = decideCaptureTick({
        expected: EXPECTED,
        locationHref: LOCATION_HREF,
        doc,
        elapsedMs,
        breakdownRevealAttempted: state.breakdownRevealAttempted,
        breakdownRevealAttemptedAtMs: state.breakdownRevealAttemptedAtMs,
      });

      if (result.status === "pending") {
        state = { breakdownRevealAttempted: result.breakdownRevealAttempted, breakdownRevealAttemptedAtMs: result.breakdownRevealAttemptedAtMs };
      }
    }

    expect(hoverCount).toBe(1);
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
