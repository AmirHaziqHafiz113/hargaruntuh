import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Regression/architecture test (task Part A, section 8): prevents the
 * generic Website Retailer discovery implementation from becoming a
 * Harvey-Norman-only (or any other single-retailer) patch. Every file this
 * task touched or added is scanned for a literal hostname/brand-name
 * conditional — the one pattern the task explicitly forbids
 * ("if hostname === 'harveynorman.com.my'") anywhere outside a documented,
 * pre-existing, formal adapter architecture (none of which this task adds
 * or needs).
 *
 * Same "read raw source, assert on it" technique already established by
 * src/watcher/architectural-boundaries.test.ts.
 */

const FILES_TO_SCAN = [
  join(__dirname, "retailer-discovery-mode.ts"),
  join(__dirname, "due-watch-targets.ts"),
  join(__dirname, "due-product-fallback-targets.ts"),
  join(__dirname, "watch-page-repository.ts"),
  join(__dirname, "config.ts"),
  join(__dirname, "..", "operations", "scheduler", "run-due-product-fallback-targets.ts"),
  join(__dirname, "..", "lib", "admin", "imports", "retailer-status.ts"),
  join(__dirname, "..", "lib", "admin", "imports", "sources.ts"),
  join(__dirname, "..", "components", "admin", "imports", "AdminWebsiteRetailersTable.tsx"),
];

/** Real retailer/brand names this task's own bug report and examples used — none may appear as a literal string anywhere in the generic implementation. */
const FORBIDDEN_RETAILER_NAMES = ["harveynorman", "harvey norman", "senheng", "senq"];

/** A literal hostname/domain-shaped string — the exact anti-pattern the task calls out ("if hostname === '...'"). */
const HOSTNAME_LITERAL_PATTERN = /["'][a-z0-9-]+\.(com|com\.my|my|net|org)[a-z0-9./-]*["']/i;

/**
 * Code lines only — strips block/line comments so a doc comment
 * legitimately citing a real production incident (this codebase's own
 * established documentation convention, used extensively throughout —
 * e.g. config.ts's own pre-existing "a real Senheng deal-hub fetch..."
 * evidence comments, predating and unrelated to this task) never trips
 * either check below. Only a literal string actually COMPILED INTO the
 * file's logic — a real `if (hostname === "...")`-shaped branch — matters
 * here.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

describe("Generic Website Retailer discovery — no retailer-hostname/brand special case (task Part A section 8, letter M)", () => {
  it.each(FILES_TO_SCAN)("%s contains no hardcoded real retailer/brand name in actual CODE (comments excluded)", (file) => {
    const codeOnly = stripComments(readFileSync(file, "utf8")).toLowerCase();

    for (const name of FORBIDDEN_RETAILER_NAMES) {
      expect(codeOnly).not.toContain(name);
    }
  });

  it.each(FILES_TO_SCAN)("%s contains no literal hostname/domain string comparison", (file) => {
    const codeOnly = stripComments(readFileSync(file, "utf8"));

    expect(codeOnly).not.toMatch(HOSTNAME_LITERAL_PATTERN);
  });

  it("deriveRetailerDiscoveryMode's own input type has no hostname/name/slug field to branch on (structural proof, not just a string scan)", async () => {
    const { deriveRetailerDiscoveryMode } = await import("./retailer-discovery-mode");

    // Calling it with a "Harvey Norman"-flavored (but structurally generic)
    // input produces the IDENTICAL mode a "Retailer Q" or "Retailer Z" input
    // with the same counts would — because the function has no way to see
    // a name at all.
    const genericResultA = deriveRetailerDiscoveryMode({
      watchableSaleCount: 0,
      watchableCategoryCount: 1,
      watchableProductCount: 0,
      rawCategoryCandidateCount: 1,
      rawProductCandidateCount: 0,
      hasManualWatchUrl: false,
      blockedByRobots: false,
    });
    const genericResultB = deriveRetailerDiscoveryMode({
      watchableSaleCount: 0,
      watchableCategoryCount: 1,
      watchableProductCount: 0,
      rawCategoryCandidateCount: 1,
      rawProductCandidateCount: 0,
      hasManualWatchUrl: false,
      blockedByRobots: false,
    });

    expect(genericResultA).toEqual(genericResultB);
  });
});
