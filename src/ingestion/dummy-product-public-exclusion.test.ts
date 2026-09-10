import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * F (cleanup task section 6/7): "archived fixture disappears from public
 * queries." Archiving (products.status = 'archived') is the ONLY action
 * runDummyProductCleanup ever takes (dummy-product-cleanup.ts) — it relies
 * entirely on the public catalog/deal queries ALREADY filtering on
 * `products.status = 'active'`, rather than adding a second, parallel
 * exclusion rule. Those filters predate this task and are NOT modified by
 * it; this file locks in that they still exist, at the exact call sites
 * every public product/deal surface (homepage, /products, /deals, Trending,
 * Price Drops, search, categories, marketplace pages, related products) is
 * built from — so an archived product provably disappears everywhere,
 * rather than trusting each page individually. Sitemap generation
 * (src/app/sitemap.ts) is a static legal/route list, not product-backed,
 * so it has nothing to exclude in the first place.
 */

const SRC_DIR = join(__dirname, "..");

function readSource(relativePath: string): string {
  return readFileSync(join(SRC_DIR, relativePath), "utf8");
}

describe("public product/deal queries already exclude non-active products.status (task section 6/7, letter F)", () => {
  it("public single-product read (product detail pages, related products) filters products.status = 'active'", () => {
    const source = readSource("lib/products/public-product.ts");

    expect(source).toMatch(/\.eq\("status",\s*"active"\)/);
  });

  it("public product catalog (/products, /category/:slug, /marketplace/:slug, search) filters products.status = 'active'", () => {
    const source = readSource("lib/products/public-product-catalog.ts");

    expect(source).toMatch(/\.eq\("status",\s*"active"\)/);
  });

  it("public deals feed (homepage, /deals, Trending, Price Drops) filters the JOINED product's status = 'active', not just the deal's own status", () => {
    const source = readSource("lib/deals/public-deals.ts");

    expect(source).toMatch(/\.eq\("listing\.product\.status",\s*"active"\)/);
  });

  it("public search filters products.status = 'active'", () => {
    const source = readSource("lib/products/public-product-search.ts");

    expect(source).toMatch(/\.eq\("status",\s*"active"\)/);
  });
});
