import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * R: "DeepSeek = 0, Tavily = 0, Redis = 0, external analytics APIs = 0" —
 * structural source-text check (this codebase has no live way to prove
 * "zero calls happened" at runtime for a feature with no such calls in the
 * first place; reading the source is the same technique already used for
 * migration-content checks elsewhere in this repo). Every file this
 * feature added or touched is scanned for the forbidden identifiers.
 */
const FILES = [
  "src/lib/go/visitor-hash.ts",
  "src/lib/go/device.ts",
  "src/lib/go/country.ts",
  "src/lib/go/sanitize.ts",
  "src/lib/go/record-click.ts",
  "src/lib/go/resolve-listing.ts",
  "src/lib/go/build-go-href.ts",
  "src/app/go/[listingId]/route.ts",
  "src/lib/admin/analytics/aggregate.ts",
  "src/lib/admin/analytics/queries.ts",
  "src/lib/admin/analytics/date-range.ts",
  "src/social/destination.ts",
];

const FORBIDDEN_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: "DeepSeek", pattern: /deepseek/i },
  { label: "Tavily", pattern: /tavily/i },
  { label: "Redis", pattern: /\bredis\b|ioredis/i },
  { label: "a third-party analytics SDK", pattern: /google-analytics|segment\.io|mixpanel|amplitude|posthog|gtag\(/i },
];

describe("R: Affiliate Click Analytics uses zero DeepSeek/Tavily/Redis/external-analytics calls", () => {
  for (const relativePath of FILES) {
    it(`${relativePath} never references DeepSeek, Tavily, Redis, or a third-party analytics SDK`, () => {
      const source = readFileSync(join(__dirname, "..", "..", "..", relativePath), "utf8");

      for (const { label, pattern } of FORBIDDEN_PATTERNS) {
        expect(pattern.test(source), `${relativePath} unexpectedly references ${label}`).toBe(false);
      }
    });
  }
});
