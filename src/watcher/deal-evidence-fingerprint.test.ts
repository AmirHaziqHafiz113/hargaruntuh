import { describe, expect, it } from "vitest";

import { computeDealEvidenceFingerprint, type DealEvidenceFacts } from "./deal-evidence-fingerprint";

function facts(overrides: Partial<DealEvidenceFacts> = {}): DealEvidenceFacts {
  return {
    identity: "https://www.senheng.com.my/product/samsung-65-tv",
    currentPrice: 3199,
    referencePrice: 4999,
    previousObservedPrice: null,
    availability: "in_stock",
    currentPriceEvidence: "SCHEMA_ORG_PRICE_SPECIFICATION",
    referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE",
    ...overrides,
  };
}

describe("computeDealEvidenceFingerprint", () => {
  it("is deterministic — identical facts always produce the identical fingerprint", () => {
    expect(computeDealEvidenceFingerprint(facts())).toBe(computeDealEvidenceFingerprint(facts()));
  });

  it("is versioned", () => {
    expect(computeDealEvidenceFingerprint(facts())).toMatch(/^v1:/);
  });

  it("changes when currentPrice changes (RM3199 -> RM2999)", () => {
    const before = computeDealEvidenceFingerprint(facts({ currentPrice: 3199 }));
    const after = computeDealEvidenceFingerprint(facts({ currentPrice: 2999 }));

    expect(before).not.toBe(after);
  });

  it("changes when referencePrice changes", () => {
    const before = computeDealEvidenceFingerprint(facts({ referencePrice: 4999 }));
    const after = computeDealEvidenceFingerprint(facts({ referencePrice: 5999 }));

    expect(before).not.toBe(after);
  });

  it("changes when availability changes", () => {
    const before = computeDealEvidenceFingerprint(facts({ availability: "in_stock" }));
    const after = computeDealEvidenceFingerprint(facts({ availability: "out_of_stock" }));

    expect(before).not.toBe(after);
  });

  it("changes when identity (productUrl) changes", () => {
    const before = computeDealEvidenceFingerprint(facts({ identity: "https://www.example.com/product/a" }));
    const after = computeDealEvidenceFingerprint(facts({ identity: "https://www.example.com/product/b" }));

    expect(before).not.toBe(after);
  });

  it("changes when evidence type changes even at the same prices (e.g. RETAILER_REFERENCE -> PREVIOUS_OBSERVED_PRICE)", () => {
    const before = computeDealEvidenceFingerprint(facts({ referencePriceEvidence: "SCHEMA_ORG_LIST_PRICE" }));
    const after = computeDealEvidenceFingerprint(facts({ referencePriceEvidence: "PREVIOUS_OBSERVED_PRICE" }));

    expect(before).not.toBe(after);
  });
});
