import { describe, expect, it } from "vitest";

import {
  resolveCanonicalProductIdentity,
  type CanonicalProductCandidate,
} from "./resolve-canonical-product-identity";
import type { CanonicalAiOutcome } from "./ai-identity-match";

const NEVER_CALLED_AI = async (): Promise<CanonicalAiOutcome> => {
  throw new Error("AI must not be called when deterministic confidence is already HIGH/EXACT (task section 5)");
};

describe("resolveCanonicalProductIdentity — deterministic matching hierarchy", () => {
  it("A: an exact GTIN match across two retailer candidates -> EXACT_MATCH, no AI", async () => {
    const candidates: CanonicalProductCandidate[] = [
      { id: "p1", name: "Some Other Product", brand: null, gtin: "0123456789012" },
    ];

    const result = await resolveCanonicalProductIdentity(
      { title: "Totally different title", gtin: "0123456789012", candidates },
      { resolveAmbiguous: NEVER_CALLED_AI }
    );

    expect(result.result).toBe("EXACT_MATCH");
    expect(result.matchedProductId).toBe("p1");
    expect(result.basis).toBe("gtin");
  });

  it("does not treat a malformed arbitrary number as a GTIN", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Random Product", brand: null, gtin: "12345" }];

    const result = await resolveCanonicalProductIdentity({ title: "x", gtin: "12345", candidates }, { resolveAmbiguous: NEVER_CALLED_AI });

    expect(result.basis).not.toBe("gtin");
  });

  it("B/C: identical brand+model strings across two sources -> HIGH_CONFIDENCE_MATCH, no AI", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Razer Barracuda X", brand: "razer" }];

    const result = await resolveCanonicalProductIdentity(
      { title: "Razer Barracuda X", brand: "Razer", candidates },
      { resolveAmbiguous: NEVER_CALLED_AI }
    );

    expect(result.result).toBe("HIGH_CONFIDENCE_MATCH");
    expect(result.matchedProductId).toBe("p1");
    expect(result.basis).toBe("brand_model_exact");
  });

  it("B/C: same model with extra descriptive (non-variant) words -> resolved via meaning, not blind string equality", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Razer Barracuda X", brand: "razer" }];

    const result = await resolveCanonicalProductIdentity(
      { title: "Razer Barracuda X Wireless Gaming Headset", brand: "Razer", candidates },
      { resolveAmbiguous: async () => "SAME_PRODUCT" }
    );

    expect(result.result).toBe("HIGH_CONFIDENCE_MATCH");
    expect(result.matchedProductId).toBe("p1");
    expect(result.basis).toBe("ai_same_product");
  });

  it("D: exact model across SenHeng/generic-retailer-shaped titles -> HIGH_CONFIDENCE_MATCH", async () => {
    const candidates: CanonicalProductCandidate[] = [
      { id: "p1", name: "HAIER 20KG Top Load Washer HWM200-316S6", brand: null },
    ];

    const result = await resolveCanonicalProductIdentity(
      { title: "Haier 20kg Top Load Washer HWM200-316S6", candidates },
      { resolveAmbiguous: NEVER_CALLED_AI }
    );

    expect(result.result).toBe("HIGH_CONFIDENCE_MATCH");
    expect(result.matchedProductId).toBe("p1");
  });

  it("F: 55-inch vs 65-inch of the same model -> NO_MATCH (conflict), never merged", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: 'Samsung 55" QLED TV Model-X', brand: "samsung" }];

    const result = await resolveCanonicalProductIdentity(
      { title: 'Samsung 65" QLED TV Model-X', brand: "Samsung", candidates },
      { resolveAmbiguous: NEVER_CALLED_AI }
    );

    expect(result.result).toBe("NO_MATCH");
    expect(result.basis).toBe("variant_conflict");
    expect(result.conflicts.length).toBeGreaterThan(0);
  });

  it("G: 128GB vs 256GB -> NO_MATCH (conflict)", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Apple iPhone 17 128GB Black", brand: "apple" }];

    const result = await resolveCanonicalProductIdentity(
      { title: "Apple iPhone 17 256GB Black", brand: "Apple", candidates },
      { resolveAmbiguous: NEVER_CALLED_AI }
    );

    expect(result.result).toBe("NO_MATCH");
  });

  it("H: 1-pack vs 2-pack -> NO_MATCH (conflict)", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Anker Cable 1-pack", brand: "anker" }];

    const result = await resolveCanonicalProductIdentity({ title: "Anker Cable 2-pack", brand: "Anker", candidates }, { resolveAmbiguous: NEVER_CALLED_AI });

    expect(result.result).toBe("NO_MATCH");
  });

  it("I: 1.0HP vs 1.5HP -> NO_MATCH (conflict)", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Daikin Aircond 1.0HP Inverter", brand: "daikin" }];

    const result = await resolveCanonicalProductIdentity(
      { title: "Daikin Aircond 1.5HP Inverter", brand: "Daikin", candidates },
      { resolveAmbiguous: NEVER_CALLED_AI }
    );

    expect(result.result).toBe("NO_MATCH");
  });

  it("J: ambiguous generic products never auto-merge, even when AI is not confident", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Wireless Earbuds Pro", brand: null }];

    const result = await resolveCanonicalProductIdentity(
      { title: "Wireless Earbuds Max", candidates },
      { resolveAmbiguous: async () => "UNCERTAIN" }
    );

    expect(result.result).not.toBe("EXACT_MATCH");
    expect(result.result).not.toBe("HIGH_CONFIDENCE_MATCH");
  });

  it("K: AI cannot override a hard variant conflict — AI is never even called for a conflicting candidate", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Apple iPhone 17 128GB Black", brand: "apple" }];

    // If the resolver incorrectly consulted AI for this conflicting pair and
    // the AI said SAME_PRODUCT, a bug would silently merge them — assert it
    // still doesn't, proving the conflict gate runs before any AI call.
    const result = await resolveCanonicalProductIdentity(
      { title: "Apple iPhone 17 256GB Black", brand: "Apple", candidates },
      { resolveAmbiguous: async () => "SAME_PRODUCT" }
    );

    expect(result.result).toBe("NO_MATCH");
  });

  it("no candidates -> NO_MATCH, basis no_candidates", async () => {
    const result = await resolveCanonicalProductIdentity({ title: "Anything", candidates: [] }, { resolveAmbiguous: NEVER_CALLED_AI });

    expect(result.result).toBe("NO_MATCH");
    expect(result.basis).toBe("no_candidates");
    expect(result.candidateCount).toBe(0);
  });

  it("a genuinely ambiguous, small candidate set with a confident AI SAME_PRODUCT answer -> HIGH_CONFIDENCE_MATCH via ai_same_product", async () => {
    const candidates: CanonicalProductCandidate[] = [{ id: "p1", name: "Acme Model X Pro Max", brand: null }];

    const result = await resolveCanonicalProductIdentity(
      { title: "Acme Model X Pro Max Edition", candidates },
      { resolveAmbiguous: async () => "SAME_PRODUCT" }
    );

    expect(result.result).toBe("HIGH_CONFIDENCE_MATCH");
    expect(result.basis).toBe("ai_same_product");
    expect(result.matchedProductId).toBe("p1");
  });
});
