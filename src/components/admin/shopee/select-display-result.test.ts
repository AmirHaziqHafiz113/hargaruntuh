import { describe, expect, it } from "vitest";

import { extractCapturedResult, selectDisplayResult } from "./select-display-result";
import type { ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import type { AnalyzeShopeeLinkResult, ShopeeManualFacts } from "@/shopee/types";

const NEEDS_PRODUCT_DATA_RESULT: AnalyzeShopeeLinkResult = {
  status: "NEEDS_PRODUCT_DATA",
  reason: "Could not read the product title from the Shopee page.",
  shopId: "12345",
  itemId: "67890",
};

const BROWSER_RESOLUTION_REQUIRED_RESULT: AnalyzeShopeeLinkResult = {
  status: "BROWSER_RESOLUTION_REQUIRED",
  reason: "Shopee's server redirect did not expose the product identity.",
};

const FACTS: ShopeeManualFacts = {
  marketplace: "shopee",
  itemId: "67890",
  shopId: "12345",
  title: "Razer Barracuda X",
  canonicalUrl: "https://shopee.com.my/razer-barracuda-x-i.12345.67890",
  affiliateUrl: "https://shope.ee/abc123",
  imageUrl: null,
  currentPrice: 274.88,
  priceQualifier: "NORMAL",
  referencePrice: null,
  currency: "MYR",
  availability: "in_stock",
  shopName: null,
};

const STRONG_DEAL_RESULT: AnalyzeShopeeLinkResult = {
  status: "STRONG_DEAL",
  facts: FACTS,
  discountPercent: 47,
  savingsAmount: 244.12,
  score: 85,
  verdictReason: "Real Malaysia retail savings of ~47%.",
};

function actionResult(result: AnalyzeShopeeLinkResult): ShopeeIntakeActionState {
  return { status: "result", result };
}

const IDLE: ShopeeIntakeActionState = { status: "idle" };
const ERROR: ShopeeIntakeActionState = { status: "error", message: "Something went wrong." };

describe("selectDisplayResult", () => {
  // Test A: initial server result NEEDS_PRODUCT_DATA, no capture yet -> the failure/capture-bridge result is what's shown.
  it("A: shows the NEEDS_PRODUCT_DATA result (drives the fallback/capture UI) when no capture has succeeded yet", () => {
    const displayed = selectDisplayResult(actionResult(NEEDS_PRODUCT_DATA_RESULT), null);

    expect(displayed).toBe(NEEDS_PRODUCT_DATA_RESULT);
  });

  it("shows BROWSER_RESOLUTION_REQUIRED the same way, with no capture yet", () => {
    const displayed = selectDisplayResult(actionResult(BROWSER_RESOLUTION_REQUIRED_RESULT), null);

    expect(displayed).toBe(BROWSER_RESOLUTION_REQUIRED_RESULT);
  });

  // Test B: browser capture succeeds -> the captured result is shown.
  it("B: shows the captured result once browser capture has succeeded", () => {
    const displayed = selectDisplayResult(actionResult(NEEDS_PRODUCT_DATA_RESULT), STRONG_DEAL_RESULT);

    expect(displayed).toBe(STRONG_DEAL_RESULT);
  });

  // Test C: after B, the stale NEEDS_PRODUCT_DATA result is never what's returned — exactly one result is ever shown.
  it("C: never returns the stale NEEDS_PRODUCT_DATA result once a captured result exists — only one result is ever shown at a time", () => {
    const displayed = selectDisplayResult(actionResult(NEEDS_PRODUCT_DATA_RESULT), STRONG_DEAL_RESULT);

    expect(displayed?.status).not.toBe("NEEDS_PRODUCT_DATA");
    expect(displayed).not.toBe(NEEDS_PRODUCT_DATA_RESULT);
  });

  // Test E: an existing, non-capture successful analysis is unaffected by this change.
  it("E: an ordinary successful (non-capture) analysis is returned unchanged when no capture ever ran", () => {
    const displayed = selectDisplayResult(actionResult(STRONG_DEAL_RESULT), null);

    expect(displayed).toBe(STRONG_DEAL_RESULT);
  });

  it("returns null when there is nothing to show (idle, no capture)", () => {
    expect(selectDisplayResult(IDLE, null)).toBeNull();
  });

  it("returns null on a top-level error state with no capture", () => {
    expect(selectDisplayResult(ERROR, null)).toBeNull();
  });

  it("a captured result still wins even over a top-level error state", () => {
    expect(selectDisplayResult(ERROR, STRONG_DEAL_RESULT)).toBe(STRONG_DEAL_RESULT);
  });
});

describe("extractCapturedResult", () => {
  it("extracts the result from a successful captured analysis", () => {
    expect(extractCapturedResult(actionResult(STRONG_DEAL_RESULT))).toBe(STRONG_DEAL_RESULT);
  });

  // Test D: a failed/errored captured analysis never produces a result to report to the parent.
  it("D: returns null for a failed/errored captured analysis — a capture failure never overwrites the current display", () => {
    expect(extractCapturedResult(ERROR)).toBeNull();
  });

  it("returns null for an idle captured-analysis state", () => {
    expect(extractCapturedResult(IDLE)).toBeNull();
  });
});
