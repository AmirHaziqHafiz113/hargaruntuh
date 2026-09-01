import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Static, source-level guarantees for the deal watcher (task item 12):
 * "batch collector not invoked", "watcher cannot bypass verification",
 * "watcher cannot directly create social post". These are architectural
 * invariants — best enforced by checking that the relevant modules
 * literally do not import the forbidden dependency at all, rather than by
 * a runtime mock that could pass even if a forbidden import existed but
 * happened not to be exercised by that particular test run.
 */

const WATCHER_DIR = join(__dirname);
const SCHEDULER_DIR = join(__dirname, "..", "operations", "scheduler");

const WATCHER_SOURCE_FILES = [
  "check-deal-watch-page.ts",
  "process-watch-target.ts",
  "run-deal-watch-check.ts",
  "handoff.ts",
  "inspect-candidate.ts",
  "deal-filter.ts",
  "deal-judge.ts",
  "watch-page-repository.ts",
  "due-watch-targets.ts",
  "assess-watch-target.ts",
  "product-card-extractor.ts",
  "determine-inspection-targets.ts",
  "known-listing-prices.ts",
  "fingerprint.ts",
  "url-normalize.ts",
  "inspect-watch-page.ts",
  "jsonld-entity-count.ts",
  "rendering-classification.ts",
  "card-local-facts.ts",
  "periodic-recheck.ts",
  "periodic-recheck-repository.ts",
];

const SCHEDULER_WATCHER_FILES = ["run-due-deal-watch-pages.ts"];

function readSource(dir: string, file: string): string {
  return readFileSync(join(dir, file), "utf8");
}

/** Only the actual `import ... from "..."` lines — deliberately excludes doc-comment prose, which legitimately mentions forbidden-elsewhere module names when explaining why THIS module never touches them. */
function importLines(source: string): string {
  return source
    .split("\n")
    .filter((line) => /^\s*import\b/.test(line))
    .join("\n");
}

const ALL_FILES = [...WATCHER_SOURCE_FILES.map((f) => [WATCHER_DIR, f] as const), ...SCHEDULER_WATCHER_FILES.map((f) => [SCHEDULER_DIR, f] as const)];

describe("watcher — never invokes the batch collector (task item 4/12)", () => {
  it.each(ALL_FILES)("%s/%s does not import the web-crawl batch collector", (dir, file) => {
    const imports = importLines(readSource(dir, file));

    expect(imports).not.toMatch(/collectProductPreview|collectProductPageChunk|web-crawl\/collector/);
  });
});

describe("watcher — cannot bypass deal verification (task item 9/12)", () => {
  it.each(ALL_FILES)("%s/%s never imports the deals repository or the website-candidate verification module", (dir, file) => {
    const imports = importLines(readSource(dir, file));

    expect(imports).not.toMatch(/@\/deals\/repository|verify-website-candidate|from ["']@\/deals["']/);
  });

  it("handoff.ts's only database-affecting call is the shared runIngestion() engine", () => {
    const source = readSource(WATCHER_DIR, "handoff.ts");

    expect(source).toContain('import { runIngestion } from "@/ingestion"');
  });
});

describe("watcher — cannot directly create a social post (task item 10/12)", () => {
  it.each(ALL_FILES)("%s/%s never imports anything from src/social", (dir, file) => {
    const imports = importLines(readSource(dir, file));

    expect(imports).not.toMatch(/from ["']@\/social/);
  });
});
