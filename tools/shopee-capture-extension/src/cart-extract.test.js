// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { extractShopeeCartFacts } from "./cart-extract";

function parse(html) {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
}

function cartRow({ checked = true, price = "RM119.99", href = "https://shopee.com.my/opaanlp/1782513713/42534045317", qty = null } = {}) {
  return `
    <div class="cart-row">
      <input type="checkbox" ${checked ? "checked" : ""} />
      <a href="${href}">Razer Product</a>
      <div class="row-price">${price}</div>
      ${qty !== null ? `<input type="number" value="${qty}" />` : ""}
    </div>
  `;
}

function discountDetailPanel({
  subtotal = "RM300.00",
  productDiscount = "-RM180.01",
  voucherDiscount = "-RM10.00",
  saved = "-RM190.01",
  totalAmount = "RM109.99",
  hidden = false,
} = {}) {
  return `
    <div class="discount-detail-panel" ${hidden ? "hidden" : ""}>
      <h3>Discount Detail</h3>
      <div class="row"><span>Subtotal</span><span>${subtotal}</span></div>
      <div class="row"><span>Product Discount</span><span>${productDiscount}</span></div>
      <div class="row"><span>Voucher Discount</span><span>${voucherDiscount}</span></div>
      <div class="row"><span>Saved</span><span>${saved}</span></div>
      <div class="row"><span>Total Amount</span><span>${totalAmount}</span></div>
    </div>
  `;
}

describe("extractShopeeCartFacts", () => {
  it("the exact production Razer example: one payable item, quantity 1, full breakdown", () => {
    const doc = parse(cartRow() + discountDetailPanel());

    const result = extractShopeeCartFacts(doc);

    expect(result).toEqual({
      ready: true,
      facts: {
        subtotal: 300,
        productDiscount: 180.01,
        voucherDiscount: 10,
        saved: 190.01,
        totalAmount: 109.99,
        payableSelectedCount: 1,
        quantity: null,
        itemShopId: "1782513713",
        itemItemId: "42534045317",
      },
    });
  });

  it("reports not-ready before the Discount Detail panel has rendered at all", () => {
    const doc = parse(cartRow());

    expect(extractShopeeCartFacts(doc)).toEqual({ ready: false });
  });

  it("reads a combined label+value in a single node (e.g. 'Subtotal RM300.00')", () => {
    const doc = parse(`
      <div class="discount-detail-panel">
        <div>Subtotal RM300.00</div>
        <div>Product Discount -RM180.01</div>
      </div>
    `);

    const result = extractShopeeCartFacts(doc);

    expect(result).toMatchObject({ ready: true, facts: { subtotal: 300, productDiscount: 180.01 } });
  });

  // C. Two selected payable products.
  it("C: two selected payable products report payableSelectedCount 2", () => {
    const doc = parse(
      `<div class="cart-row"><input type="checkbox" checked /><div class="row-price">RM100.00</div></div>` +
        `<div class="cart-row"><input type="checkbox" checked /><div class="row-price">RM50.00</div></div>` +
        discountDetailPanel()
    );

    const result = extractShopeeCartFacts(doc);

    expect(result).toMatchObject({ ready: true, facts: { payableSelectedCount: 2, itemShopId: null, itemItemId: null } });
  });

  // D. A free RM0 gift is allowed and excluded from the payable count.
  it("D: a free RM0 gift alongside one payable product still reports payableSelectedCount 1", () => {
    const doc = parse(
      cartRow({ price: "RM119.99" }) +
        `<div class="cart-row"><input type="checkbox" checked /><div class="row-price">RM0.00</div></div>` +
        discountDetailPanel()
    );

    const result = extractShopeeCartFacts(doc);

    expect(result).toMatchObject({ ready: true, facts: { payableSelectedCount: 1 } });
  });

  it("does not count an unchecked (not selected) cart row", () => {
    const doc = parse(
      cartRow() +
        `<div class="cart-row"><input type="checkbox" /><div class="row-price">RM999.00</div></div>` +
        discountDetailPanel()
    );

    const result = extractShopeeCartFacts(doc);

    expect(result).toMatchObject({ ready: true, facts: { payableSelectedCount: 1 } });
  });

  // E. Quantity is read raw (not divided) — the server decides whether a per-unit split is confident.
  it("E: reads a raw quantity of 2 from the payable row's quantity input", () => {
    const doc = parse(cartRow({ qty: 2 }) + discountDetailPanel());

    const result = extractShopeeCartFacts(doc);

    expect(result).toMatchObject({ ready: true, facts: { quantity: 2, payableSelectedCount: 1 } });
  });

  // H. Unrelated RM amounts elsewhere on the page are never picked up as labeled evidence.
  it("H: an unrelated RM amount with no matching label is ignored", () => {
    const doc = parse(
      cartRow() +
        `<div class="promo-banner">Free shipping over RM50.00!</div>` +
        discountDetailPanel()
    );

    const result = extractShopeeCartFacts(doc);

    // The banner text never matches any of the five labels, so it can never
    // contaminate subtotal/productDiscount/etc regardless of its own RM figure.
    expect(result).toMatchObject({
      ready: true,
      facts: { subtotal: 300, productDiscount: 180.01, voucherDiscount: 10, saved: 190.01, totalAmount: 109.99 },
    });
  });

  // I. A hidden/template Discount Detail panel is ignored entirely.
  it("I: a hidden Discount Detail panel is not read at all", () => {
    const doc = parse(cartRow() + discountDetailPanel({ hidden: true }));

    expect(extractShopeeCartFacts(doc)).toEqual({ ready: false });
  });

  it("never reads discount labels out of raw <script>/<template> content", () => {
    const doc = parse(
      cartRow() +
        `<script>window.__STATE__ = "Subtotal RM999.00, Product Discount -RM500.00";</script>` +
        discountDetailPanel()
    );

    const result = extractShopeeCartFacts(doc);

    expect(result).toMatchObject({ ready: true, facts: { subtotal: 300, productDiscount: 180.01 } });
  });

  it("optional fields (voucherDiscount/saved/totalAmount) default to null when not shown", () => {
    const doc = parse(`
      <div class="discount-detail-panel">
        <div class="row"><span>Subtotal</span><span>RM300.00</span></div>
        <div class="row"><span>Product Discount</span><span>-RM180.01</span></div>
      </div>
    `);

    const result = extractShopeeCartFacts(doc);

    expect(result).toMatchObject({
      ready: true,
      facts: { subtotal: 300, productDiscount: 180.01, voucherDiscount: null, saved: null, totalAmount: null },
    });
  });
});
