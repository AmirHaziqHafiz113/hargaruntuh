import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Static, source-level guarantee for the cleanup task's section 6 ("Market
 * comparison only for marketplaces"): the website-watcher's deal-candidate
 * creation and verification pipelines must NEVER import Malaysia
 * retail-market-benchmark or Tavily code, since that acquisition path
 * (src/shopee/market/*) is Shopee-marketplace-only and must never run
 * Tavily discovery just to compare an ordinary retailer (Senheng, OnKing,
 * ...) against another retailer. Same "read raw import lines, not doc
 * comments" technique already established by
 * src/watcher/architectural-boundaries.test.ts.
 */

const DEALS_DIR = join(__dirname);

const WEBSITE_WATCHER_DEAL_FILES = ["website-candidate.ts", "verify-website-candidate.ts"];

function readSource(file: string): string {
  return readFileSync(join(DEALS_DIR, file), "utf8");
}

/** Only the actual `import ... from "..."` lines — deliberately excludes doc-comment prose, which legitimately mentions "Tavily"/"market" when explaining why THIS module never touches them. */
function importLines(source: string): string {
  return source
    .split("\n")
    .filter((line) => /^\s*import\b/.test(line))
    .join("\n");
}

describe("website watcher deal pipeline — never touches Malaysia retail-market benchmark / Tavily acquisition (cleanup task section 6)", () => {
  it.each(WEBSITE_WATCHER_DEAL_FILES)("%s does not import src/shopee/market/* (the Tavily-based benchmark acquisition path)", (file) => {
    const imports = importLines(readSource(file));

    expect(imports).not.toMatch(/shopee\/market/i);
  });

  it.each(WEBSITE_WATCHER_DEAL_FILES)("%s does not import anything Tavily-related", (file) => {
    const imports = importLines(readSource(file));

    expect(imports).not.toMatch(/tavily/i);
  });

  it.each(WEBSITE_WATCHER_DEAL_FILES)("%s does not import the Shopee manual deal-write/analyze pipeline either", (file) => {
    const imports = importLines(readSource(file));

    expect(imports).not.toMatch(/shopee\/(analyze|deal-write|recheck)/i);
  });
});
