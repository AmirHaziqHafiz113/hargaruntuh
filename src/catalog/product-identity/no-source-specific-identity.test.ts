import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Structural proof (task section 8/18): "The same item should match
 * regardless of source. Do not use marketplace/source_id/seller/retailer
 * hostname as reasons two otherwise-identical products must be separate."
 */
describe("resolveCanonicalProductIdentity — source-independent by construction", () => {
  it("its own input/candidate types carry no marketplace/source/hostname field", () => {
    const source = readFileSync(join(__dirname, "resolve-canonical-product-identity.ts"), "utf8");

    for (const forbidden of ["marketplaceId", "marketplaceSlug", "sourceId", "retailerHostname"]) {
      expect(source).not.toMatch(new RegExp(`\\b${forbidden}\\s*[?:]`));
    }
  });

  it("W: candidate narrowing is bounded, not a full catalogue scan", () => {
    const source = readFileSync(join(__dirname, "candidates.ts"), "utf8");

    expect(source).toMatch(/CANDIDATE_QUERY_LIMIT/);
    expect(source).toMatch(/\.limit\(CANDIDATE_QUERY_LIMIT\)/);
  });

  it("V: every product-creating path bottoms out through resolveOrCreateProduct in the ingestion repository", () => {
    const source = readFileSync(join(__dirname, "..", "..", "ingestion", "repository.ts"), "utf8");

    // Only ONE call site ever creates a product without going through the
    // resolver first — inside resolveOrCreateProduct itself (the fallback
    // for NO_MATCH/AMBIGUOUS/CONFLICT). persistListing must reach the
    // resolver-aware function, never call createProduct directly.
    expect(source).toMatch(/resolveOrCreateProduct\(listing, context\)/);
    // createProduct itself is only ever called from within resolveOrCreateProduct's
    // own NO_MATCH/AMBIGUOUS/CONFLICT fallback — never a second direct call site.
    expect((source.match(/\bcreateProduct\(/g) ?? []).length).toBe(2);
  });
});
