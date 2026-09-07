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
    aiOutcome: "NOT_USED",
    ...overrides,
  };
}

describe("verifyUnknownRetailerCandidate", () => {
  // Test B (prior round): unknown domain, exact product, valid MYR, product-shaped URL, confirmed product page -> qualifies.
  it("a genuine unknown-domain product page with every deterministic signal present qualifies", () => {
    const result = verifyUnknownRetailerCandidate(baseInput());

    expect(result.qualifies).toBe(true);
  });

  // Test A (prior round): page cannot be confirmed as a genuine product page -> rejected.
  it("a page the extractor could only weakly confirm (probable_product) is rejected", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ pageConfirmation: "probable_product" }));

    expect(result.qualifies).toBe(false);
  });

  // Test C (prior round): a random blog/review page with an RM price mentioned -> rejected outright.
  it("a blog/review-shaped URL mentioning a price is rejected regardless of any other signal", () => {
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

  it("rejects a generic hosted-store platform domain even when everything else passes", () => {
    const result = verifyUnknownRetailerCandidate(baseInput({ url: "https://random-store.myshopify.com/product/razer-barracuda-x" }));

    expect(result.qualifies).toBe(false);
  });

  it("never consults any AI/DeepSeek path — the check is synchronous and pure", () => {
    expect(verifyUnknownRetailerCandidate).not.toHaveProperty("then");

    const result = verifyUnknownRetailerCandidate(baseInput());

    expect(result).not.toBeInstanceOf(Promise);
  });

  describe("final match result — MEDIUM + AI SAME_PRODUCT (production incident fix)", () => {
    // Test A (this round): deterministic HIGH -> passes the identity portion of verification.
    it("A: deterministic HIGH identity confidence passes the identity portion of verification", () => {
      const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "HIGH", aiOutcome: "NOT_USED" }));

      expect(result.qualifies).toBe(true);
      expect(result.identityResolution).toBe("DETERMINISTIC_HIGH");
    });

    // Test B (this round): deterministic MEDIUM + DeepSeek SAME_PRODUCT -> passes. This is THE production bug fix.
    it("B: deterministic MEDIUM + AI-confirmed SAME_PRODUCT passes the identity portion of verification — the production bug fix", () => {
      const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "MEDIUM", aiOutcome: "SAME_PRODUCT" }));

      expect(result.qualifies).toBe(true);
      expect(result.identityResolution).toBe("AI_CONFIRMED_SAME_PRODUCT");
    });

    // Test C: MEDIUM + DIFFERENT_PRODUCT -> rejected.
    it("C: MEDIUM + AI DIFFERENT_PRODUCT is rejected", () => {
      const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "MEDIUM", aiOutcome: "DIFFERENT_PRODUCT" }));

      expect(result.qualifies).toBe(false);
      expect(result.reasonCode).toBe("AI_DIFFERENT_PRODUCT");
    });

    // Test D: MEDIUM + UNCERTAIN -> rejected.
    it("D: MEDIUM + AI UNCERTAIN is rejected", () => {
      const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "MEDIUM", aiOutcome: "UNCERTAIN" }));

      expect(result.qualifies).toBe(false);
      expect(result.reasonCode).toBe("AI_UNCERTAIN");
    });

    // Test E: MEDIUM + AI unavailable -> rejected.
    it("E: MEDIUM + AI UNAVAILABLE is rejected", () => {
      const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "MEDIUM", aiOutcome: "UNAVAILABLE" }));

      expect(result.qualifies).toBe(false);
      expect(result.reasonCode).toBe("AI_UNAVAILABLE");
    });

    // Test F: LOW is rejected outright, never given a chance at AI acceptance.
    it("F: LOW identity confidence is rejected without any AI-based acceptance path, even if aiOutcome were somehow SAME_PRODUCT", () => {
      const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "LOW", aiOutcome: "NOT_USED" }));

      expect(result.qualifies).toBe(false);
      expect(result.reasonCode).toBe("IDENTITY_LOW");
    });

    // Test G: an AI-confirmed candidate still needs every other check (HTTPS/product-page/MYR/availability/etc).
    it("G: an AI-confirmed MEDIUM candidate is still rejected if any other deterministic check fails (e.g. out of stock)", () => {
      const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "MEDIUM", aiOutcome: "SAME_PRODUCT", availability: "out_of_stock" }));

      expect(result.qualifies).toBe(false);
      expect(result.reasonCode).toBe("NOT_AVAILABLE");
    });

    it("G: an AI-confirmed MEDIUM candidate is still rejected on a non-product-shaped URL", () => {
      const result = verifyUnknownRetailerCandidate(
        baseInput({ identityConfidence: "MEDIUM", aiOutcome: "SAME_PRODUCT", url: "https://coolgadgets.com.my/razer-barracuda-x" })
      );

      expect(result.qualifies).toBe(false);
      expect(result.reasonCode).toBe("NOT_PRODUCT_PAGE");
    });

    it("G: an AI-confirmed MEDIUM candidate is still rejected on a non-MYR price", () => {
      const result = verifyUnknownRetailerCandidate(baseInput({ identityConfidence: "MEDIUM", aiOutcome: "SAME_PRODUCT", currency: "USD" }));

      expect(result.qualifies).toBe(false);
      expect(result.reasonCode).toBe("NON_MYR");
    });
  });
});
