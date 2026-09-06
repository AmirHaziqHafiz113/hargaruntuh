// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { DEFAULT_CART_CAPTURE_BUDGET_MS, decideCartCaptureTick, hasActiveCartCaptureSession, runCartCaptureTick } from "./cart-capture-session";

function parse(html) {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
}

const READY_DOC = parse(`
  <div class="cart-row">
    <input type="checkbox" checked />
    <a href="https://shopee.com.my/opaanlp/1782513713/42534045317">Product</a>
    <div class="row-price">RM119.99</div>
  </div>
  <div class="discount-detail-panel">
    <div class="row"><span>Subtotal</span><span>RM300.00</span></div>
    <div class="row"><span>Product Discount</span><span>-RM180.01</span></div>
  </div>
`);

const NOT_READY_DOC = parse(`<div class="spinner">Loading cart...</div>`);

describe("decideCartCaptureTick", () => {
  it("resolves ok with facts once the panel is readable", () => {
    const result = decideCartCaptureTick({ doc: READY_DOC, elapsedMs: 1000 });

    expect(result).toMatchObject({ status: "ok", facts: { subtotal: 300, productDiscount: 180.01 } });
  });

  it("cross-checks identity when both the row and the session expose one, rejecting a mismatch", () => {
    const result = decideCartCaptureTick({ expected: { shopId: "999999", itemId: "888888" }, doc: READY_DOC, elapsedMs: 1000 });

    expect(result).toEqual({ status: "CART_CAPTURE_IDENTITY_MISMATCH" });
  });

  it("proceeds normally when the expected identity matches", () => {
    const result = decideCartCaptureTick({ expected: { shopId: "1782513713", itemId: "42534045317" }, doc: READY_DOC, elapsedMs: 1000 });

    expect(result.status).toBe("ok");
  });

  it("proceeds without blocking when no identity is obtainable from the row at all", () => {
    const noIdentityDoc = parse(`
      <div class="discount-detail-panel">
        <div class="row"><span>Subtotal</span><span>RM300.00</span></div>
        <div class="row"><span>Product Discount</span><span>-RM180.01</span></div>
      </div>
    `);

    const result = decideCartCaptureTick({ expected: { shopId: "1782513713", itemId: "42534045317" }, doc: noIdentityDoc, elapsedMs: 1000 });

    expect(result.status).toBe("ok");
  });

  it("reports pending while the panel has not rendered, before the budget elapses", () => {
    const result = decideCartCaptureTick({ doc: NOT_READY_DOC, elapsedMs: 5000 });

    expect(result).toEqual({ status: "pending" });
  });

  it("reports CART_CAPTURE_TIMEOUT once the full budget elapses with nothing readable", () => {
    const result = decideCartCaptureTick({ doc: NOT_READY_DOC, elapsedMs: DEFAULT_CART_CAPTURE_BUDGET_MS });

    expect(result).toEqual({ status: "CART_CAPTURE_TIMEOUT" });
  });
});

describe("hasActiveCartCaptureSession / runCartCaptureTick", () => {
  it("does nothing (returns null) when there is no active session", () => {
    expect(hasActiveCartCaptureSession(null)).toBe(false);
    expect(runCartCaptureTick(null, { doc: READY_DOC, elapsedMs: 1000 })).toBeNull();
  });

  it("activates extraction only for a genuine active session", () => {
    const session = { captureId: "cap1", shopId: "1782513713", itemId: "42534045317" };

    const result = runCartCaptureTick(session, { doc: READY_DOC, elapsedMs: 1000 });

    expect(result).toMatchObject({ status: "ok" });
  });
});
