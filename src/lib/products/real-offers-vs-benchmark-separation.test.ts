import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Production-safety hardening pass, task section 4: confirms — by reading
 * the actual source, not by assumption — that (a) an unavailable listing
 * is excluded from the public product query itself (never merely excluded
 * from "best price" after being fetched), and (b) real Cheapskit offers
 * (ProductListingsTable) and Malaysia market-benchmark evidence
 * (MarketComparisonSection) are two separate components, never one.
 */
describe("public product page — real offers vs market benchmark", () => {
  it("Q/R: getPublicProductBySlug excludes inactive listings at the query level (not just at display time)", () => {
    const source = readFileSync(join(__dirname, "public-product.ts"), "utf8");
    const occurrences = source.match(/\.eq\("listings\.is_active",\s*true\)/g) ?? [];

    expect(occurrences.length).toBeGreaterThan(0);
  });

  it("R: the real-offers table and the market-benchmark section are two separate component files, never one merged renderer", () => {
    const offersSource = readFileSync(join(__dirname, "..", "..", "components", "products", "ProductListingsTable.tsx"), "utf8");
    const benchmarkSource = readFileSync(join(__dirname, "..", "..", "components", "products", "MarketComparisonSection.tsx"), "utf8");

    // The real-offers table never imports or renders the benchmark section,
    // and vice versa — they compose independently on the page, not as one
    // another's child.
    expect(offersSource).not.toMatch(/MarketComparisonSection/);
    expect(benchmarkSource).not.toMatch(/ProductListingsTable/);
  });
});
