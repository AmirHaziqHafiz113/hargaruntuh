import { describe, expect, it } from "vitest";

import { verifyUnknownRetailerCandidate, type VerifyUnknownRetailerInput } from "./unknown-retailer-verification";

function baseInput(overrides: Partial<VerifyUnknownRetailerInput> = {}): VerifyUnknownRetailerInput {
  return {
    url: "https://coolgadgets.com.my/product/razer-barracuda-x",
    title: "Razer Barracuda X Wireless Gaming Headset",
    currency: "MYR",
    availability: "in_stock",
    pageConfirmation: "confirmed_product",
    identityConfidence: "HIGH",
    ...overrides,
  };
}

describe("verifyUnknownRetailerCandidate", () => {
  // Test B: unknown domain, exact product, valid MYR, product-shaped URL, confirmed product page -> qualifies (VERIFIED_UNKNOWN_RETAILER).
  it("B: a genuine unknown-domain product page with every deterministic signal present qualifies", () => {
    const result = verifyUnknownRetailerCandidate(baseInput());

    expect(result.qualifies).toBe(true);
  });

  // Test A: page cannot be confirmed as a genuine product page -> rejected.
  it("A: a page the extractor could only weakly confirm (probable_product) is rejected", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ pageConfirmation: "probable_product" }));

    expect(result.qualifies).toBe(false);
  });

  // Test C: a random blog/review page with an RM price mentioned -> rejected outright (marketplace/social/blog/forum/review excluded).
  it("C: a blog/review-shaped URL mentioning a price is rejected regardless of any other signal", () => {
    const result = verifyUnknownRetailerCandidate(
      baseInput({ url: "https://techsite.my/blog/razer-barracuda-x-review", title: "Razer Barracuda X Review - RM329 Worth It?" })
    );

    expect(result.qualifies).toBe(false);
  });

  it("rejects a non-HTTPS URL", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ url: "http://coolgadgets.com.my/product/razer-barracuda-x" }));

    expect(result.qualifies).toBe(false);
  });

  it("rejects a URL that isn't structurally product-shaped", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ url: "https://coolgadgets.com.my/razer-barracuda-x" }));

    expect(result.qualifies).toBe(false);
  });

  it("rejects a non-MYR price", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ currency: "USD" }));

    expect(result.qualifies).toBe(false);
  });

  it("rejects an out-of-stock product", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ availability: "out_of_stock" }));

    expect(result.qualifies).toBe(false);
  });

  it("rejects anything below HIGH identity confidence", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "MEDIUM" }));

    expect(result.qualifies).toBe(false);
  });

  it("rejects a generic hosted-store platform domain even when everything else passes", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ url: "https://random-store.myshopify.com/product/razer-barracuda-x" }));

    expect(result.qualifies).toBe(false);
  });

  it("never consults any AI/DeepSeek path — the check is synchronous and pure", () => {
    expect(verifyUnknownRetailerCandidate).not.toHaveProperty("then");

    const result = verifyUnknownRetailerCandidate(baseInput());

    expect(result).not.toBeInstanceOf(Promise);
  });
});
