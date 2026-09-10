import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * H (cleanup task section 7): "no public hardcoded dummy cards remain."
 * Static, source-level guarantee that no public page or product/deal-card
 * component contains a hardcoded fake product literal (a mock array
 * standing in for real database inventory, or a "Test Product"/"Demo"/
 * "Lorem"/"Placeholder"-style fixture name baked directly into JSX/props)
 * — every public surface must render only actual database-backed
 * product/deal inventory (verified via src/lib/products/*, src/lib/deals/*
 * elsewhere in this codebase, none of which are touched by this file).
 *
 * Confirmed by a full-repo audit (this task's own investigation) that no
 * such hardcoded array exists today — this test locks that in, the same
 * technique already established by src/watcher/architectural-boundaries.test.ts
 * (read raw source, assert on it, no live render needed).
 */

const PUBLIC_APP_DIR = join(__dirname, "..", "app", "(public)");
const CARD_COMPONENT_FILES = [
  join(__dirname, "ui", "DealCard.tsx"),
  join(__dirname, "ui", "CategoryCard.tsx"),
  join(__dirname, "ui", "MarketplaceCard.tsx"),
  join(__dirname, "ui", "DealImage.tsx"),
  join(__dirname, "home", "TrendingDealsSection.tsx"),
  join(__dirname, "home", "DealSectionFallback.tsx"),
  join(__dirname, "products", "ProductSearchCard.tsx"),
  join(__dirname, "deals", "DealLandingContent.tsx"),
  join(__dirname, "deals", "DealsStateMessage.tsx"),
];

/** Suspicious literal product/fixture names a hardcoded mock card would plausibly use. Deliberately does NOT include "fixture" alone — legitimate doc comments in this codebase reference the fixture SYSTEM by name without embedding fake product data. */
const FORBIDDEN_LITERALS = [
  "Test Product",
  "Demo Product",
  "Sample Product",
  "Example Product",
  "Lorem ipsum",
  "Placeholder Product",
  "Cheapskit Development Test Product",
];

function listTsxFilesRecursive(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stats = statSync(fullPath);

    if (stats.isDirectory()) {
      files.push(...listTsxFilesRecursive(fullPath));
    } else if (entry.endsWith(".tsx") && !entry.endsWith(".test.tsx")) {
      files.push(fullPath);
    }
  }

  return files;
}

describe("public pages never contain a hardcoded dummy product array (task section 2/7, letter H)", () => {
  const publicPageFiles = listTsxFilesRecursive(PUBLIC_APP_DIR);

  it.each(publicPageFiles)("%s contains no forbidden dummy-product literal", (file) => {
    const source = readFileSync(file, "utf8");

    for (const literal of FORBIDDEN_LITERALS) {
      expect(source).not.toContain(literal);
    }
  });

  it.each(publicPageFiles)("%s contains no hardcoded mock-product array (a literal array of objects with a product-shaped 'name'/'price' pair)", (file) => {
    const source = readFileSync(file, "utf8");

    // A hardcoded mock array would look like `const products = [{ name: ...,
    // price: ... }]` or similar — a literal array of object literals
    // containing both a name-ish and price-ish key together. Real pages in
    // this codebase only ever render data returned from a query function
    // (src/lib/products/*, src/lib/deals/*), never an inline literal shaped
    // like a product.
    expect(source).not.toMatch(/=\s*\[\s*\{[^}]*\b(name|title)\s*:\s*["'`][^"'`]+["'`][^}]*\bprice\s*:\s*\d/i);
  });
});

describe("product/deal card components never contain a hardcoded dummy product array (task section 2/7, letter H)", () => {
  it.each(CARD_COMPONENT_FILES)("%s contains no forbidden dummy-product literal", (file) => {
    const source = readFileSync(file, "utf8");

    for (const literal of FORBIDDEN_LITERALS) {
      expect(source).not.toContain(literal);
    }
  });
});
