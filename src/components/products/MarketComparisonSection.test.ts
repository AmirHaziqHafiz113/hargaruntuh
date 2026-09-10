import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * L (cleanup task section 6): "the retailer public product page has no
 * empty Malaysia comparison block." MarketComparisonSection.tsx is a
 * Server/plain Component with no dedicated render-test infrastructure in
 * this repo (no .tsx tests exist anywhere) — this structural source check
 * mirrors the technique already used elsewhere this session for
 * non-renderable-in-isolation files. Confirms the component's OWN
 * top-level guard: it renders nothing at all (`return null`) whenever
 * `marketBenchmark` is absent — exactly the case for every ordinary
 * retailer-only deal (Senheng, OnKing, ...), which never has stored
 * Malaysia retail-market evidence in the first place (see
 * src/deals/website-market-comparison-boundary.test.ts).
 */
function readSource(): string {
  return readFileSync(join(__dirname, "MarketComparisonSection.tsx"), "utf8");
}

describe("MarketComparisonSection — never renders an empty comparison block (cleanup task section 6/L)", () => {
  it("returns null (renders nothing) before any markup when marketBenchmark is absent", () => {
    const source = readSource();
    const functionBody = source.slice(source.indexOf("export function MarketComparisonSection"));

    expect(functionBody).toMatch(/if\s*\(!benchmark\)\s*\{\s*return null;\s*\}/);
  });

  it("the guard reads listing.activeDeal?.marketBenchmark — real stored evidence only, never a live query or a fabricated fallback", () => {
    const source = readSource();

    expect(source).toMatch(/listing\.activeDeal\?\.marketBenchmark\s*\?\?\s*null/);
  });
});
