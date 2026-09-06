// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { dispatchHoverReveal, findPriceBreakdownTrigger } from "./price-breakdown-reveal";

function parse(html) {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
}

describe("findPriceBreakdownTrigger", () => {
  it("finds a button trigger sitting next to the main price", () => {
    const doc = parse(`
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <button class="pb-trigger" aria-label="Price breakdown"></button>
      </div>
    `);

    const trigger = findPriceBreakdownTrigger(doc, 88.91);

    expect(trigger).not.toBeNull();
    expect(trigger.className).toBe("pb-trigger");
  });

  it("finds an svg icon trigger sitting next to the main price", () => {
    const doc = parse(`
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <svg class="pb-icon"></svg>
      </div>
    `);

    const trigger = findPriceBreakdownTrigger(doc, 88.91);

    expect(trigger).not.toBeNull();
    expect(trigger.tagName).toBe("svg");
  });

  it("D: an unrelated voucher-section tooltip trigger elsewhere on the page is never selected", () => {
    const doc = parse(`
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <button class="pb-trigger"></button>
      </div>
      <div class="shop-vouchers-section">
        <span>Shop Vouchers</span>
        <button class="voucher-tooltip-trigger">?</button>
      </div>
    `);

    const trigger = findPriceBreakdownTrigger(doc, 88.91);

    expect(trigger.className).toBe("pb-trigger");
  });

  it("E: a recommendation card's own tooltip trigger is never selected, even with a coincidentally identical price", () => {
    const doc = parse(`
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <button class="pb-trigger"></button>
      </div>
      <div class="recommend-section">
        <div class="price-current">RM88.91</div>
        <button class="recommend-tooltip-trigger">?</button>
      </div>
    `);

    const trigger = findPriceBreakdownTrigger(doc, 88.91);

    expect(trigger.className).toBe("pb-trigger");
  });

  it("never selects the purchase action button (Add to Cart / Buy Now) even if it sits near the price", () => {
    const doc = parse(`
      <div class="price-row">
        <div class="price-current">RM88.91</div>
        <button>Add to Cart</button>
      </div>
    `);

    expect(findPriceBreakdownTrigger(doc, 88.91)).toBeNull();
  });

  it("F: returns null when there is no trigger-like element near the price at all", () => {
    const doc = parse(`
      <div class="price-row">
        <div class="price-current">RM88.91</div>
      </div>
    `);

    expect(findPriceBreakdownTrigger(doc, 88.91)).toBeNull();
  });

  it("returns null when the given currentPrice cannot be located on the page", () => {
    const doc = parse(`<div class="price-current">RM88.91</div><button class="pb-trigger"></button>`);

    expect(findPriceBreakdownTrigger(doc, 999)).toBeNull();
  });
});

describe("dispatchHoverReveal", () => {
  it("dispatches pointerover, mouseover, and mouseenter, in that order", () => {
    const doc = parse(`<button class="pb-trigger"></button>`);
    const trigger = doc.querySelector(".pb-trigger");
    const seen = [];

    for (const type of ["pointerover", "mouseover", "mouseenter"]) {
      trigger.addEventListener(type, () => seen.push(type));
    }

    dispatchHoverReveal(trigger);

    expect(seen).toEqual(["pointerover", "mouseover", "mouseenter"]);
  });

  it("G: never dispatches a click event", () => {
    const doc = parse(`<button class="pb-trigger"></button>`);
    const trigger = doc.querySelector(".pb-trigger");
    const clickSpy = () => {
      throw new Error("click must never be dispatched by a hover reveal");
    };

    trigger.addEventListener("click", clickSpy);

    expect(() => dispatchHoverReveal(trigger)).not.toThrow();
  });

  it("mouseover bubbles to an ancestor listener", () => {
    const doc = parse(`<div class="price-row"><button class="pb-trigger"></button></div>`);
    const trigger = doc.querySelector(".pb-trigger");
    const row = doc.querySelector(".price-row");
    let bubbled = false;

    row.addEventListener("mouseover", () => {
      bubbled = true;
    });

    dispatchHoverReveal(trigger);

    expect(bubbled).toBe(true);
  });
});
