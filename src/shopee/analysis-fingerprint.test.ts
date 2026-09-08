import { describe, expect, it } from "vitest";

import { computeAnalysisFingerprint, type AnalysisFingerprintInput } from "./analysis-fingerprint";

function baseInput(overrides: Partial<AnalysisFingerprintInput> = {}): AnalysisFingerprintInput {
  return {
    marketplaceSlug: "shopee",
    externalProductId: "456",
    externalMerchantId: "123",
    variantId: "default",
    currentPrice: 100,
    availability: "in_stock",
    medianRetailPrice: 150,
    lowestRetailPrice: 140,
    sellerListedOriginalPrice: 150,
    marketConfidence: "HIGH",
    acceptedRetailerEvidence: [
      { merchantName: "Machines", url: "https://machines.com.my/p", price: 140, identityConfidence: "HIGH" },
      { merchantName: "Lazada", url: "https://lazada.com.my/p", price: 155, identityConfidence: "MEDIUM" },
    ],
    cheaperElsewhere: false,
    discountPercent: 33.3,
    savingsAmount: 50,
    ...overrides,
  };
}

describe("computeAnalysisFingerprint", () => {
  it("is deterministic — the same facts always produce the same fingerprint", () => {
    const a = computeAnalysisFingerprint(baseInput());
    const b = computeAnalysisFingerprint(baseInput());

    expect(a).toBe(b);
  });

  it("is independent of accepted-evidence array order", () => {
    const evidence = baseInput().acceptedRetailerEvidence;
    const reversed = [...evidence].reverse();

    const a = computeAnalysisFingerprint(baseInput({ acceptedRetailerEvidence: evidence }));
    const b = computeAnalysisFingerprint(baseInput({ acceptedRetailerEvidence: reversed }));

    expect(a).toBe(b);
  });

  it("P: changes when the current price changes", () => {
    const a = computeAnalysisFingerprint(baseInput());
    const b = computeAnalysisFingerprint(baseInput({ currentPrice: 95 }));

    expect(a).not.toBe(b);
  });

  it("Q: changes when the market benchmark (median/lowest/confidence) changes", () => {
    const a = computeAnalysisFingerprint(baseInput());
    const b = computeAnalysisFingerprint(baseInput({ medianRetailPrice: 160 }));
    const c = computeAnalysisFingerprint(baseInput({ marketConfidence: "MEDIUM" }));

    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it("changes when accepted retailer evidence changes (a source added/removed/repriced)", () => {
    const a = computeAnalysisFingerprint(baseInput());
    const b = computeAnalysisFingerprint(
      baseInput({
        acceptedRetailerEvidence: [{ merchantName: "Machines", url: "https://machines.com.my/p", price: 141, identityConfidence: "HIGH" }],
      })
    );

    expect(a).not.toBe(b);
  });

  it("changes when availability changes", () => {
    const a = computeAnalysisFingerprint(baseInput());
    const b = computeAnalysisFingerprint(baseInput({ availability: "out_of_stock" }));

    expect(a).not.toBe(b);
  });

  it("changes when cheaperElsewhere or discount/savings figures change", () => {
    const a = computeAnalysisFingerprint(baseInput());
    const b = computeAnalysisFingerprint(baseInput({ cheaperElsewhere: true }));
    const c = computeAnalysisFingerprint(baseInput({ discountPercent: 40 }));

    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it("never throws and produces a non-empty hex string", () => {
    const fingerprint = computeAnalysisFingerprint(baseInput());

    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });
});
