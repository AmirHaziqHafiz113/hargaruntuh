import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Production incident hardening (task Part F, sections 3M/3N/9, tests
 * G/H/I): the public site must render from persisted DB data only — never
 * canonical-identity resolution, never a live DeepSeek/Tavily call, never a
 * live retailer fetch during a public read. Structural "read the actual
 * source" check, the same technique already established elsewhere in this
 * codebase (e.g. src/deals/website-market-comparison-boundary.test.ts).
 */
const PUBLIC_QUERY_FILES = [
  "public-product.ts",
  "public-product-catalog.ts",
  "public-product-search.ts",
  "related.ts",
  "selection.ts",
];

const FORBIDDEN_IMPORT_PATTERNS = [
  /from ["']@\/catalog\/product-identity/,
  /from ["']@\/ai\/deepseek/,
  /from ["']@\/shopee\/market\/tavily/,
  /from ["']@\/ingestion\/adapters\/web-crawl\/discovery\/fetch["']/,
  /from ["']@\/watcher\//,
  /from ["']@\/ingestion\/repository["']/,
  // J: usage-event persistence (best-effort, DB-writing) must never sit on
  // the public read path — a slow/failing write there could add latency or
  // (if ever awaited without its own defense-in-depth) block a read.
  /from ["']@\/lib\/observability\/usage-events["']/,
  // Shopee Priority Refresh Scheduler (task section 15 / letter W): the
  // public site must NEVER query or import the refresh queue — no public
  // page waits on this scheduler, and no read here can ever trigger or
  // depend on a Shopee refresh decision.
  /from ["']@\/shopee\/refresh-queue["']/,
  // Daily Social Deal Desk (task Part 36: "the public website must not
  // depend on Social Desk tables/data"): a public read must never import
  // the Desk's own admin query/action/AI-caption modules.
  /from ["']@\/lib\/admin\/social-desk\//,
  /from ["']@\/social\/ai-caption["']/,
];

describe("public product query modules never trigger identity resolution, AI, or live network fetches", () => {
  it.each(PUBLIC_QUERY_FILES)("%s imports none of: canonical identity, DeepSeek, Tavily, safeFetchText, watcher, ingestion repository", (file) => {
    const source = readFileSync(join(__dirname, file), "utf8");

    for (const pattern of FORBIDDEN_IMPORT_PATTERNS) {
      expect(source).not.toMatch(pattern);
    }
  });
});
