import { describe, expect, it } from "vitest";

import { normalizeProductIdentity } from "./tokens";
import { detectVariantConflict } from "./variant-conflict";
import { resolveCanonicalProductIdentity, type CanonicalProductCandidate } from "./resolve-canonical-product-identity";

describe("task's own synthetic validation examples", () => {
  it("Shopee 'Haier 20KG Top Load Washer MODEL-X' vs SenHeng 'Haier 20kg Top Load Washer MODEL-X' -> 1 product, 2 listings", async () => {
    const existing: CanonicalProductCandidate[] = [{ id: "shopee-created-product", name: "Haier 20KG Top Load Washer MODEL-X", brand: null }];

    const result = await resolveCanonicalProductIdentity(
      { title: "Haier 20kg Top Load Washer MODEL-X", candidates: existing },
      { resolveAmbiguous: async () => { throw new Error("should not need AI for this exact case"); } }
    );

    expect(result.result).toBe("HIGH_CONFIDENCE_MATCH");
    expect(result.matchedProductId).toBe("shopee-created-product");
  });

  it("55-inch MODEL-X vs 65-inch MODEL-X -> 2 products (conflict, never merged)", async () => {
    const a = normalizeProductIdentity("55-inch MODEL-X");
    const b = normalizeProductIdentity("65-inch MODEL-X");

    expect(detectVariantConflict(a, b).conflict).toBe(true);

    const existing: CanonicalProductCandidate[] = [{ id: "product-55-inch", name: "55-inch MODEL-X", brand: null }];
    const result = await resolveCanonicalProductIdentity(
      { title: "65-inch MODEL-X", candidates: existing },
      { resolveAmbiguous: async () => { throw new Error("AI must never be consulted for a conflicting candidate"); } }
    );

    expect(result.result).toBe("NO_MATCH");
    expect(result.basis).toBe("variant_conflict");
  });
});
