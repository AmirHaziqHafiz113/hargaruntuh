import { describe, expect, it } from "vitest";

import { confirmProduct, type ConfirmationSignals } from "./confirm";

function signals(overrides: Partial<ConfirmationSignals> = {}): ConfirmationSignals {
  return {
    titlePresent: true,
    structuredProductType: false,
    ogTypeProduct: false,
    strongProductUrl: false,
    availabilityKnown: false,
    skuPresent: false,
    imagePresent: false,
    ...overrides,
  };
}

describe("confirmProduct", () => {
  it("confirms at high confidence for a structured Product type with a SKU", () => {
    const result = confirmProduct(signals({ structuredProductType: true, skuPresent: true }));

    expect(result.outcome).toBe("confirmed_product");
    expect(result.confirmedProduct).toBe(true);
    expect(result.confirmationConfidence).toBeGreaterThanOrEqual(0.9);
  });

  it("confirms at high confidence for a structured Product type WITHOUT a SKU — SKU is never required", () => {
    const result = confirmProduct(signals({ structuredProductType: true, skuPresent: false }));

    expect(result.outcome).toBe("confirmed_product");
    expect(result.confirmationConfidence).toBeGreaterThanOrEqual(0.8);
  });

  it("confirms a weaker signal (og:type=product or strong URL) when corroborated by availability, SKU, or an image", () => {
    const withAvailability = confirmProduct(signals({ ogTypeProduct: true, availabilityKnown: true }));
    const withUrlAndSku = confirmProduct(signals({ strongProductUrl: true, skuPresent: true }));
    const withImage = confirmProduct(signals({ ogTypeProduct: true, imagePresent: true }));

    for (const result of [withAvailability, withUrlAndSku, withImage]) {
      expect(result.outcome).toBe("confirmed_product");
      expect(result.confirmationConfidence).toBeGreaterThanOrEqual(0.6);
      expect(result.confirmationConfidence).toBeLessThan(0.85);
    }
  });

  it("matches the task's own worked example: product URL + og:type=product + title + availability -> confirmed", () => {
    const result = confirmProduct(signals({ strongProductUrl: true, ogTypeProduct: true, availabilityKnown: true }));

    expect(result.outcome).toBe("confirmed_product");
  });

  it("is only probable — not confirmed — when a weak signal exists with a title but no corroborating signal", () => {
    const result = confirmProduct(signals({ strongProductUrl: true }));

    expect(result.outcome).toBe("probable_product");
    expect(result.confirmedProduct).toBe(false);
    expect(result.confirmationConfidence).toBeGreaterThan(0);
    expect(result.confirmationConfidence).toBeLessThan(0.6);
  });

  it("matches the task's own worked example: product URL alone (no title) is NOT enough", () => {
    const result = confirmProduct(signals({ titlePresent: false, strongProductUrl: true }));

    expect(result.outcome).toBe("not_product");
    expect(result.confirmationConfidence).toBe(0);
  });

  it("matches the task's own worked example: an article merely containing a product name/price is NOT enough", () => {
    // Title present (the article has one), but no type/URL signal at all —
    // price is never one of this function's inputs in the first place.
    const result = confirmProduct(signals({ titlePresent: true }));

    expect(result.outcome).toBe("not_product");
  });

  it("is not_product whenever there is no title at all, regardless of other signals", () => {
    const result = confirmProduct(signals({ titlePresent: false, structuredProductType: true, skuPresent: true }));

    expect(result.outcome).toBe("not_product");
  });

  it("never reports a confidence of 1 — no signal combination is ever claimed as certain", () => {
    const combinations: ConfirmationSignals[] = [
      signals({ structuredProductType: true, skuPresent: true }),
      signals({ structuredProductType: true }),
      signals({ ogTypeProduct: true, availabilityKnown: true, skuPresent: true, imagePresent: true }),
      signals({ strongProductUrl: true }),
    ];

    for (const combination of combinations) {
      expect(confirmProduct(combination).confirmationConfidence).toBeLessThan(1);
    }
  });

  it("always returns a non-empty evidence list", () => {
    for (const combination of [signals(), signals({ structuredProductType: true }), signals({ titlePresent: false })]) {
      expect(confirmProduct(combination).confirmationEvidence.length).toBeGreaterThan(0);
    }
  });
});
